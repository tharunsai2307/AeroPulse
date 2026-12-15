package ingestion

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/alerts"
	"github.com/aeropulse/drone-telemetry-engine/internal/config"
	"github.com/aeropulse/drone-telemetry-engine/internal/livestate"
	"github.com/aeropulse/drone-telemetry-engine/internal/metrics"
	"github.com/aeropulse/drone-telemetry-engine/internal/storage"
	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
	"github.com/nats-io/nats.go/jetstream"
)

// Pipeline pulls telemetry messages from NATS JetStream, validates them,
// updates live state, evaluates low-battery alerts, and forwards them to the BatchWriter.
type Pipeline struct {
	consumer    jetstream.Consumer
	cfg         config.ServerConfig
	liveState   *livestate.Manager
	alerts      *alerts.Manager
	batchWriter *storage.BatchWriter
	metrics     *metrics.Metrics
	logger      *slog.Logger
	msgQueue    chan jetstream.Msg
}

// NewPipeline creates a concurrent JetStream ingestion pipeline.
func NewPipeline(
	consumer jetstream.Consumer,
	cfg config.ServerConfig,
	liveState *livestate.Manager,
	alertsMgr *alerts.Manager,
	batchWriter *storage.BatchWriter,
	m *metrics.Metrics,
	logger *slog.Logger,
) *Pipeline {
	return &Pipeline{
		consumer:    consumer,
		cfg:         cfg,
		liveState:   liveState,
		alerts:      alertsMgr,
		batchWriter: batchWriter,
		metrics:     m,
		logger:      logger,
		msgQueue:    make(chan jetstream.Msg, cfg.IngestionQueueSize),
	}
}

// Run starts the JetStream pull loop and fixed worker pool, blocking until ctx is cancelled
// and all in-flight queued messages are handed off to BatchWriter.
func (p *Pipeline) Run(ctx context.Context) {
	var workersWG sync.WaitGroup
	workersWG.Add(p.cfg.IngestionWorkers)

	for i := 0; i < p.cfg.IngestionWorkers; i++ {
		go func() {
			defer workersWG.Done()
			p.workerLoop(ctx)
		}()
	}

	p.fetchLoop(ctx)
	close(p.msgQueue)
	workersWG.Wait()
}

func (p *Pipeline) fetchLoop(ctx context.Context) {
	for {
		if ctx.Err() != nil {
			return
		}

		msgs, err := p.consumer.Fetch(p.cfg.NATSFetchBatch, jetstream.FetchMaxWait(p.cfg.NATSFetchMaxWait))
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			if !errors.Is(err, context.DeadlineExceeded) {
				if p.metrics != nil {
					p.metrics.ConsumerErrors.Inc()
				}
				p.logger.Warn("jetstream fetch error", slog.String("error", err.Error()))
				select {
				case <-time.After(250 * time.Millisecond):
				case <-ctx.Done():
					return
				}
			}
			continue
		}

		for msg := range msgs.Messages() {
			select {
			case p.msgQueue <- msg:
				if p.metrics != nil {
					p.metrics.QueueBacklog.WithLabelValues("ingestion").Set(float64(len(p.msgQueue)))
				}
			case <-ctx.Done():
				// Nak unqueued message so JetStream can redeliver on restart.
				_ = msg.Nak()
				return
			}
		}

		if err := msgs.Error(); err != nil && !errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
			if p.metrics != nil {
				p.metrics.ConsumerErrors.Inc()
			}
			p.logger.Warn("jetstream message batch error", slog.String("error", err.Error()))
		}
	}
}

func (p *Pipeline) workerLoop(ctx context.Context) {
	for msg := range p.msgQueue {
		if p.metrics != nil {
			p.metrics.QueueBacklog.WithLabelValues("ingestion").Set(float64(len(p.msgQueue)))
		}
		p.processMessage(ctx, msg)
	}
}

func (p *Pipeline) processMessage(ctx context.Context, msg jetstream.Msg) {
	start := time.Now()
	receivedAt := start.UTC()

	if p.metrics != nil {
		p.metrics.TelemetryReceived.Inc()
	}

	var pkt telemetry.Packet
	if err := json.Unmarshal(msg.Data(), &pkt); err != nil {
		if p.metrics != nil {
			p.metrics.TelemetryInvalid.Inc()
		}
		p.logger.Debug("dropping malformed telemetry json", slog.String("error", err.Error()))
		_ = msg.Term()
		return
	}

	if err := pkt.Validate(); err != nil {
		if p.metrics != nil {
			p.metrics.TelemetryInvalid.Inc()
		}
		p.logger.Debug("dropping invalid telemetry packet",
			slog.String("drone_id", pkt.DroneID),
			slog.String("error", err.Error()),
		)
		_ = msg.Term()
		return
	}

	if p.metrics != nil {
		p.metrics.TelemetryValid.Inc()
	}

	state, isStale := p.liveState.Update(pkt, receivedAt)

	if !isStale && pkt.BatteryPct < p.cfg.LowBatteryThreshold {
		alertCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		p.alerts.Evaluate(alertCtx, pkt, state.FlightID)
		cancel()
	}

	if p.metrics != nil {
		p.metrics.IngestionLatency.Observe(time.Since(start).Seconds())
	}

	// Enqueue into bounded storage writer; Ack is deferred until DB COPY commit succeeds.
	err := p.batchWriter.Enqueue(ctx, storage.BatchItem{
		Packet:     pkt,
		ReceivedAt: receivedAt,
		Ack:        msg,
	})
	if err != nil {
		_ = msg.Nak()
	}
}

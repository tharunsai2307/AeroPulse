package storage

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/config"
	"github.com/aeropulse/drone-telemetry-engine/internal/metrics"
	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// AckHandler is called after a message is durably persisted (ack=true) or permanently failed (ack=false).
type AckHandler interface {
	Ack() error
	Nak() error
}

// BatchItem represents a single validated telemetry packet awaiting batched persistence.
type BatchItem struct {
	Packet     telemetry.Packet
	ReceivedAt time.Time
	Ack        AckHandler
}

// BatchWriter buffers incoming telemetry into bounded batches and persists them via PostgreSQL COPY.
type BatchWriter struct {
	pool    *pgxpool.Pool
	cfg     config.ServerConfig
	metrics *metrics.Metrics
	logger  *slog.Logger
	queue   chan BatchItem
}

// NewBatchWriter creates a new BatchWriter with a bounded internal queue.
func NewBatchWriter(pool *pgxpool.Pool, cfg config.ServerConfig, m *metrics.Metrics, logger *slog.Logger) *BatchWriter {
	return &BatchWriter{
		pool:    pool,
		cfg:     cfg,
		metrics: m,
		logger:  logger,
		queue:   make(chan BatchItem, cfg.StorageQueueSize),
	}
}

// Enqueue adds a telemetry item to the bounded storage queue, blocking if full to apply backpressure.
func (w *BatchWriter) Enqueue(ctx context.Context, item BatchItem) error {
	select {
	case w.queue <- item:
		if w.metrics != nil {
			w.metrics.QueueBacklog.WithLabelValues("storage").Set(float64(len(w.queue)))
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Run processes queued items in batches until ctx is cancelled, then drains remaining items.
func (w *BatchWriter) Run(ctx context.Context) {
	batch := make([]BatchItem, 0, w.cfg.BatchSize)
	timer := time.NewTimer(w.cfg.BatchFlushInterval)
	defer timer.Stop()

	flush := func(flushCtx context.Context) {
		if len(batch) == 0 {
			return
		}
		w.persistWithRetry(flushCtx, batch)
		batch = batch[:0]
	}

	resetTimer := func() {
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timer.Reset(w.cfg.BatchFlushInterval)
	}

	for {
		select {
		case <-ctx.Done():
			// Drain bounded queue and flush remaining items during graceful shutdown.
			drainCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			for {
				select {
				case item := <-w.queue:
					batch = append(batch, item)
					if len(batch) >= w.cfg.BatchSize {
						flush(drainCtx)
					}
				default:
					flush(drainCtx)
					cancel()
					return
				}
			}

		case item := <-w.queue:
			if w.metrics != nil {
				w.metrics.QueueBacklog.WithLabelValues("storage").Set(float64(len(w.queue)))
			}
			batch = append(batch, item)
			if len(batch) >= w.cfg.BatchSize {
				flush(ctx)
				resetTimer()
			}

		case <-timer.C:
			flush(ctx)
			timer.Reset(w.cfg.BatchFlushInterval)
		}
	}
}

func (w *BatchWriter) persistWithRetry(ctx context.Context, batch []BatchItem) {
	var lastErr error
	for attempt := 0; attempt <= w.cfg.BatchMaxRetries; attempt++ {
		if attempt > 0 {
			backoff := w.cfg.BatchRetryBaseDelay * time.Duration(1<<(attempt-1))
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				w.nakBatch(batch)
				return
			}
		}

		writeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		err := w.copyBatch(writeCtx, batch)
		cancel()
		if err == nil {
			w.ackBatch(batch)
			return
		}

		lastErr = err
		if w.metrics != nil {
			w.metrics.DBBatchErrors.Inc()
		}
		w.logger.Warn("batch write failed, retrying",
			slog.Int("attempt", attempt+1),
			slog.Int("batch_size", len(batch)),
			slog.String("error", err.Error()),
		)
	}

	w.logger.Error("batch write exhausted retries, naking messages for redelivery",
		slog.Int("batch_size", len(batch)),
		slog.String("error", lastErr.Error()),
	)
	w.nakBatch(batch)
}

func (w *BatchWriter) copyBatch(ctx context.Context, batch []BatchItem) error {
	start := time.Now()

	tx, err := w.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	// Stage rows into a session-local temp table using PostgreSQL COPY, then merge
	// idempotently into the hypertable to prevent duplicate-key failures on replay.
	_, err = tx.Exec(ctx, `
		CREATE TEMP TABLE _telemetry_stage (
			drone_id             TEXT NOT NULL,
			ts                   TIMESTAMPTZ NOT NULL,
			timestamp_ns         BIGINT NOT NULL,
			lat                  DOUBLE PRECISION NOT NULL,
			lon                  DOUBLE PRECISION NOT NULL,
			altitude_m           DOUBLE PRECISION NOT NULL,
			velocity_mps         DOUBLE PRECISION NOT NULL,
			battery_pct          DOUBLE PRECISION NOT NULL,
			flight_mode          TEXT NOT NULL,
			received_at          TIMESTAMPTZ NOT NULL,
			heading_deg          DOUBLE PRECISION NOT NULL,
			remaining_flight_sec INTEGER NOT NULL,
			gps_signal_pct       DOUBLE PRECISION NOT NULL,
			network_signal_pct   DOUBLE PRECISION NOT NULL,
			motor_health_pct     DOUBLE PRECISION NOT NULL,
			sensor_health_pct    DOUBLE PRECISION NOT NULL,
			internal_temp_c      DOUBLE PRECISION NOT NULL,
			flight_state         TEXT NOT NULL,
			mission_id           TEXT NOT NULL
		) ON COMMIT DROP
	`)
	if err != nil {
		return fmt.Errorf("create temp stage table: %w", err)
	}

	rows := make([][]any, len(batch))
	for i, item := range batch {
		p := item.Packet
		rows[i] = []any{
			p.DroneID,
			p.EventTime(),
			p.TimestampNS,
			p.Lat,
			p.Lon,
			p.AltitudeM,
			p.VelocityMPS,
			p.BatteryPct,
			string(p.FlightMode),
			item.ReceivedAt.UTC(),
			p.HeadingDeg,
			p.RemainingFlightSec,
			p.GPSSignalPct,
			p.NetworkSignalPct,
			p.MotorHealthPct,
			p.SensorHealthPct,
			p.InternalTempC,
			string(p.FlightState),
			p.MissionID,
		}
	}

	cols := []string{
		"drone_id", "ts", "timestamp_ns", "lat", "lon",
		"altitude_m", "velocity_mps", "battery_pct", "flight_mode", "received_at",
		"heading_deg", "remaining_flight_sec", "gps_signal_pct", "network_signal_pct",
		"motor_health_pct", "sensor_health_pct", "internal_temp_c", "flight_state", "mission_id",
	}
	if _, err := tx.CopyFrom(ctx, pgx.Identifier{"_telemetry_stage"}, cols, pgx.CopyFromRows(rows)); err != nil {
		return fmt.Errorf("copy into stage: %w", err)
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO drone_telemetry (
			drone_id, ts, timestamp_ns, lat, lon,
			altitude_m, velocity_mps, battery_pct, flight_mode, received_at,
			heading_deg, remaining_flight_sec, gps_signal_pct, network_signal_pct,
			motor_health_pct, sensor_health_pct, internal_temp_c, flight_state, mission_id
		)
		SELECT DISTINCT ON (drone_id, ts)
			drone_id, ts, timestamp_ns, lat, lon,
			altitude_m, velocity_mps, battery_pct, flight_mode, received_at,
			heading_deg, remaining_flight_sec, gps_signal_pct, network_signal_pct,
			motor_health_pct, sensor_health_pct, internal_temp_c, flight_state, mission_id
		FROM _telemetry_stage
		ORDER BY drone_id, ts, received_at DESC
		ON CONFLICT (drone_id, ts) DO NOTHING
	`)
	if err != nil {
		return fmt.Errorf("merge stage into drone_telemetry: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit batch tx: %w", err)
	}

	elapsed := time.Since(start)
	if w.metrics != nil {
		w.metrics.DBBatchSize.Observe(float64(len(batch)))
		w.metrics.DBBatchWriteDuration.Observe(elapsed.Seconds())
		now := time.Now().UTC()
		for _, item := range batch {
			e2e := now.Sub(item.Packet.EventTime()).Seconds()
			if e2e >= 0 {
				w.metrics.PersistenceE2ELatency.Observe(e2e)
			}
		}
	}

	return nil
}

func (w *BatchWriter) ackBatch(batch []BatchItem) {
	for _, item := range batch {
		if item.Ack != nil {
			if err := item.Ack.Ack(); err != nil {
				if w.metrics != nil {
					w.metrics.ConsumerErrors.Inc()
				}
				w.logger.Warn("failed to ack JetStream message", slog.String("error", err.Error()))
			}
		}
		if w.metrics != nil {
			w.metrics.TelemetryProcessed.Inc()
		}
	}
}

func (w *BatchWriter) nakBatch(batch []BatchItem) {
	for _, item := range batch {
		if item.Ack != nil {
			if err := item.Ack.Nak(); err != nil && w.metrics != nil {
				w.metrics.ConsumerErrors.Inc()
			}
		}
	}
}

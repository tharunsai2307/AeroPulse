package metrics

import (
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

// Metrics holds all Prometheus collectors for the telemetry engine.
type Metrics struct {
	TelemetryReceived      prometheus.Counter
	TelemetryValid         prometheus.Counter
	TelemetryInvalid       prometheus.Counter
	TelemetryProcessed     prometheus.Counter
	IngestionLatency       prometheus.Histogram
	PersistenceE2ELatency  prometheus.Histogram
	DBBatchSize            prometheus.Histogram
	DBBatchWriteDuration   prometheus.Histogram
	DBBatchErrors          prometheus.Counter
	QueueBacklog           *prometheus.GaugeVec
	ActiveDrones           prometheus.Gauge
	OfflineDrones          prometheus.Gauge
	LowBatteryAlerts       prometheus.Counter
	ConsumerErrors         prometheus.Counter
	CacheHits              prometheus.Counter
	CacheMisses            prometheus.Counter
}

// New registers and returns the Prometheus metrics suite.
func New(reg prometheus.Registerer) *Metrics {
	if reg == nil {
		reg = prometheus.DefaultRegisterer
	}
	factory := promauto.With(reg)

	return &Metrics{
		TelemetryReceived: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_telemetry_received_total",
			Help: "Total number of raw telemetry messages received from JetStream.",
		}),
		TelemetryValid: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_telemetry_valid_total",
			Help: "Total number of valid telemetry messages.",
		}),
		TelemetryInvalid: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_telemetry_invalid_total",
			Help: "Total number of malformed or out-of-bounds telemetry messages.",
		}),
		TelemetryProcessed: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_telemetry_processed_total",
			Help: "Total number of telemetry messages persisted and acknowledged.",
		}),
		IngestionLatency: factory.NewHistogram(prometheus.HistogramOpts{
			Name:    "aeropulse_ingestion_processing_duration_seconds",
			Help:    "Server-side ingestion processing latency from dequeue to state update and enqueue.",
			Buckets: []float64{0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0},
		}),
		PersistenceE2ELatency: factory.NewHistogram(prometheus.HistogramOpts{
			Name:    "aeropulse_persistence_e2e_duration_seconds",
			Help:    "End-to-end latency from packet event timestamp to database batch commit.",
			Buckets: []float64{0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0},
		}),
		DBBatchSize: factory.NewHistogram(prometheus.HistogramOpts{
			Name:    "aeropulse_db_batch_size",
			Help:    "Number of telemetry rows per database COPY batch.",
			Buckets: []float64{1, 10, 50, 100, 250, 500, 1000, 2000},
		}),
		DBBatchWriteDuration: factory.NewHistogram(prometheus.HistogramOpts{
			Name:    "aeropulse_db_batch_write_duration_seconds",
			Help:    "Duration of database batch COPY + commit operations.",
			Buckets: []float64{0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0},
		}),
		DBBatchErrors: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_db_batch_errors_total",
			Help: "Total number of failed database batch write attempts.",
		}),
		QueueBacklog: factory.NewGaugeVec(prometheus.GaugeOpts{
			Name: "aeropulse_queue_backlog",
			Help: "Current number of items queued in bounded internal buffers.",
		}, []string{"queue"}),
		ActiveDrones: factory.NewGauge(prometheus.GaugeOpts{
			Name: "aeropulse_active_drones",
			Help: "Current number of drones in ACTIVE state.",
		}),
		OfflineDrones: factory.NewGauge(prometheus.GaugeOpts{
			Name: "aeropulse_offline_drones",
			Help: "Current number of drones in OFFLINE state.",
		}),
		LowBatteryAlerts: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_low_battery_alerts_total",
			Help: "Total number of deduplicated low-battery alerts triggered.",
		}),
		ConsumerErrors: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_consumer_errors_total",
			Help: "Total number of NATS JetStream consumer fetch or ack errors.",
		}),
		CacheHits: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_cache_hits_total",
			Help: "Total number of Redis cache hits.",
		}),
		CacheMisses: factory.NewCounter(prometheus.CounterOpts{
			Name: "aeropulse_cache_misses_total",
			Help: "Total number of Redis cache misses.",
		}),
	}
}

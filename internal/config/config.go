package config

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

// ServerConfig holds all configuration for the telemetry ingestion and API server.
type ServerConfig struct {
	HTTPAddr        string
	LogLevel        string
	ShutdownTimeout time.Duration

	NATSURL             string
	NATSStream          string
	NATSSubject         string
	NATSDurable         string
	NATSFetchBatch      int
	NATSFetchMaxWait    time.Duration
	NATSAckWait         time.Duration
	NATSMaxAckPending   int
	IngestionWorkers    int
	IngestionQueueSize  int

	DatabaseURL string
	DBMaxConns  int32
	DBMinConns  int32

	BatchSize           int
	BatchFlushInterval  time.Duration
	StorageQueueSize    int
	BatchMaxRetries     int
	BatchRetryBaseDelay time.Duration

	OfflineTimeout       time.Duration
	OfflineSweepInterval time.Duration
	LowBatteryThreshold  float64

	RedisURL      string
	JWTSecret     string
	TokenTTL      time.Duration
	DefaultAdmin  string
	DefaultPass   string
}

// SimulatorConfig holds all configuration for the virtual drone fleet simulator.
type SimulatorConfig struct {
	NATSURL          string
	NATSSubjectRoot  string
	NATSStream       string
	LogLevel         string
	DroneCount       int
	FrequencyHz      int
	Seed             int64
	JitterMax        time.Duration
	OutOfOrderProb   float64
	BatteryDropProb  float64
	DisconnectProb   float64
	ReconnectAfter   time.Duration
	Duration         time.Duration
	ReportInterval   time.Duration
}

// LoadServerConfig reads server configuration from environment variables with defaults.
func LoadServerConfig() (ServerConfig, error) {
	cfg := ServerConfig{
		HTTPAddr:             getEnv("HTTP_ADDR", ":8080"),
		LogLevel:             getEnv("LOG_LEVEL", "info"),
		ShutdownTimeout:      getDuration("SHUTDOWN_TIMEOUT", 15*time.Second),
		NATSURL:              getEnv("NATS_URL", "nats://localhost:4222"),
		NATSStream:           getEnv("NATS_STREAM", "TELEMETRY"),
		NATSSubject:          getEnv("NATS_SUBJECT", "telemetry.drones.>"),
		NATSDurable:          getEnv("NATS_DURABLE", "telemetry-ingestor"),
		NATSFetchBatch:       getInt("NATS_FETCH_BATCH", 256),
		NATSFetchMaxWait:     getDuration("NATS_FETCH_MAX_WAIT", 250*time.Millisecond),
		NATSAckWait:          getDuration("NATS_ACK_WAIT", 30*time.Second),
		NATSMaxAckPending:    getInt("NATS_MAX_ACK_PENDING", 4096),
		IngestionWorkers:     getInt("INGESTION_WORKERS", 8),
		IngestionQueueSize:   getInt("INGESTION_QUEUE_SIZE", 4096),
		DatabaseURL:          getEnv("DATABASE_URL", "postgres://aeropulse:aeropulse@localhost:5432/aeropulse?sslmode=disable"),
		DBMaxConns:           int32(getInt("DB_MAX_CONNS", 16)),
		DBMinConns:           int32(getInt("DB_MIN_CONNS", 2)),
		BatchSize:            getInt("BATCH_SIZE", 500),
		BatchFlushInterval:   getDuration("BATCH_FLUSH_INTERVAL", 250*time.Millisecond),
		StorageQueueSize:     getInt("STORAGE_QUEUE_SIZE", 4096),
		BatchMaxRetries:      getInt("BATCH_MAX_RETRIES", 5),
		BatchRetryBaseDelay:  getDuration("BATCH_RETRY_BASE_DELAY", 200*time.Millisecond),
		OfflineTimeout:       getDuration("OFFLINE_TIMEOUT", 10*time.Second),
		OfflineSweepInterval: getDuration("OFFLINE_SWEEP_INTERVAL", 1*time.Second),
		LowBatteryThreshold:  getFloat("LOW_BATTERY_THRESHOLD", 15.0),
		RedisURL:             getEnv("REDIS_URL", "redis://localhost:6379/0"),
		JWTSecret:            getEnv("JWT_SECRET", "aeropulse-dev-secret-change-in-prod"),
		TokenTTL:             getDuration("TOKEN_TTL", 24*time.Hour),
		DefaultAdmin:         getEnv("DEFAULT_ADMIN_USER", "operator"),
		DefaultPass:          getEnv("DEFAULT_ADMIN_PASS", "aeropulse123"),
	}

	if cfg.IngestionWorkers <= 0 {
		return cfg, fmt.Errorf("INGESTION_WORKERS must be > 0, got %d", cfg.IngestionWorkers)
	}
	if cfg.BatchSize <= 0 {
		return cfg, fmt.Errorf("BATCH_SIZE must be > 0, got %d", cfg.BatchSize)
	}
	if cfg.StorageQueueSize <= 0 {
		return cfg, fmt.Errorf("STORAGE_QUEUE_SIZE must be > 0, got %d", cfg.StorageQueueSize)
	}
	return cfg, nil
}

// LoadSimulatorConfig reads simulator configuration from environment variables with defaults.
func LoadSimulatorConfig() (SimulatorConfig, error) {
	cfg := SimulatorConfig{
		NATSURL:         getEnv("NATS_URL", "nats://localhost:4222"),
		NATSSubjectRoot: getEnv("NATS_SUBJECT_ROOT", "telemetry.drones"),
		NATSStream:      getEnv("NATS_STREAM", "TELEMETRY"),
		LogLevel:        getEnv("LOG_LEVEL", "info"),
		DroneCount:      getInt("SIM_DRONE_COUNT", 100),
		FrequencyHz:     getInt("SIM_FREQUENCY_HZ", 10),
		Seed:            getInt64("SIM_SEED", 42),
		JitterMax:       time.Duration(getInt("SIM_JITTER_MAX_MS", 40)) * time.Millisecond,
		OutOfOrderProb:  getFloat("SIM_OUT_OF_ORDER_PROB", 0.02),
		BatteryDropProb: getFloat("SIM_BATTERY_DROP_PROB", 0.0005),
		DisconnectProb:  getFloat("SIM_DISCONNECT_PROB", 0.0005),
		ReconnectAfter:  getDuration("SIM_RECONNECT_AFTER", 12*time.Second),
		Duration:        getDuration("SIM_DURATION", 0),
		ReportInterval:  getDuration("SIM_REPORT_INTERVAL", 5*time.Second),
	}

	if cfg.DroneCount <= 0 {
		return cfg, fmt.Errorf("SIM_DRONE_COUNT must be > 0, got %d", cfg.DroneCount)
	}
	if cfg.FrequencyHz <= 0 {
		return cfg, fmt.Errorf("SIM_FREQUENCY_HZ must be > 0, got %d", cfg.FrequencyHz)
	}
	return cfg, nil
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func getInt(key string, fallback int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return fallback
}

func getInt64(key string, fallback int64) int64 {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			return n
		}
	}
	return fallback
}

func getFloat(key string, fallback float64) float64 {
	if v := os.Getenv(key); v != "" {
		if f, err := strconv.ParseFloat(v, 64); err == nil {
			return f
		}
	}
	return fallback
}

func getDuration(key string, fallback time.Duration) time.Duration {
	if v := os.Getenv(key); v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			return d
		}
	}
	return fallback
}

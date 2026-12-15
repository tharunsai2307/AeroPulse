package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/alerts"
	"github.com/aeropulse/drone-telemetry-engine/internal/api"
	"github.com/aeropulse/drone-telemetry-engine/internal/auth"
	"github.com/aeropulse/drone-telemetry-engine/internal/cache"
	"github.com/aeropulse/drone-telemetry-engine/internal/config"
	"github.com/aeropulse/drone-telemetry-engine/internal/ingestion"
	"github.com/aeropulse/drone-telemetry-engine/internal/livestate"
	"github.com/aeropulse/drone-telemetry-engine/internal/messaging"
	"github.com/aeropulse/drone-telemetry-engine/internal/metrics"
	"github.com/aeropulse/drone-telemetry-engine/internal/storage"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
)

func main() {
	cfg, err := config.LoadServerConfig()
	if err != nil {
		slog.Error("failed to load server config", slog.String("error", err.Error()))
		os.Exit(1)
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: parseLogLevel(cfg.LogLevel),
	}))

	rootCtx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := connectDBWithRetry(rootCtx, cfg, logger)
	if err != nil {
		logger.Error("failed to connect to TimescaleDB", slog.String("error", err.Error()))
		os.Exit(1)
	}
	defer pool.Close()

	if err := ensureSchema(rootCtx, pool); err != nil {
		logger.Error("failed to ensure database schema", slog.String("error", err.Error()))
		os.Exit(1)
	}

	nc, js, err := messaging.Connect(cfg.NATSURL, "aeropulse-server", logger)
	if err != nil {
		logger.Error("failed to connect to NATS", slog.String("error", err.Error()))
		os.Exit(1)
	}
	defer nc.Close()

	setupCtx, setupCancel := context.WithTimeout(rootCtx, 15*time.Second)
	stream, err := messaging.EnsureStream(setupCtx, js, cfg.NATSStream, cfg.NATSSubject)
	if err != nil {
		setupCancel()
		logger.Error("failed to ensure JetStream stream", slog.String("error", err.Error()))
		os.Exit(1)
	}
	consumer, err := messaging.EnsureConsumer(
		setupCtx,
		stream,
		cfg.NATSDurable,
		cfg.NATSSubject,
		cfg.NATSAckWait,
		cfg.NATSMaxAckPending,
	)
	setupCancel()
	if err != nil {
		logger.Error("failed to ensure JetStream consumer", slog.String("error", err.Error()))
		os.Exit(1)
	}

	m := metrics.New(prometheus.DefaultRegisterer)

	cacheStore, err := cache.Connect(rootCtx, cfg.RedisURL, m)
	if err != nil {
		logger.Warn("redis unavailable, running without distributed cache", slog.String("error", err.Error()))
		cacheStore = nil
	} else {
		defer cacheStore.Close()
		logger.Info("connected to Redis cache", slog.String("url", cfg.RedisURL))
	}

	authSvc := auth.NewService(pool, cacheStore, cfg.JWTSecret, cfg.TokenTTL)
	if err := authSvc.EnsureDefaultUser(rootCtx, cfg.DefaultAdmin, cfg.DefaultPass); err != nil {
		logger.Warn("failed to seed default operator user", slog.String("error", err.Error()))
	}

	liveState := livestate.NewManager(cfg.OfflineTimeout)
	alertsMgr := alerts.NewManager(pool, cfg.LowBatteryThreshold, m, logger)
	liveState.SetStatusChangeHandler(func(droneID, flightID, newStatus string, batteryPct float64) {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if newStatus == livestate.StatusOffline {
			alertsMgr.RecordStatusTransition(ctx, droneID, flightID, alerts.AlertTypeDroneOffline, "WARNING", "No telemetry received for >10s", batteryPct)
		} else if newStatus == livestate.StatusActive {
			alertsMgr.RecordStatusTransition(ctx, droneID, flightID, alerts.AlertTypeConnectionRestored, "INFO", "Telemetry link restored", batteryPct)
		}
	})
	batchWriter := storage.NewBatchWriter(pool, cfg, m, logger)
	repo := storage.NewRepository(pool)
	pipeline := ingestion.NewPipeline(consumer, cfg, liveState, alertsMgr, batchWriter, m, logger)
	apiServer := api.NewServer(liveState, repo, alertsMgr, cacheStore, authSvc, nc, logger)

	httpServer := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           apiServer.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	// Start background subsystems with coordinated shutdown contexts.
	sweeperCtx, cancelSweeper := context.WithCancel(context.Background())
	writerCtx, cancelWriter := context.WithCancel(context.Background())
	ingestCtx, cancelIngest := context.WithCancel(context.Background())

	var sweeperWG, writerWG, ingestWG sync.WaitGroup

	sweeperWG.Add(1)
	go func() {
		defer sweeperWG.Done()
		liveState.StartOfflineSweeper(sweeperCtx, cfg.OfflineSweepInterval, func(active, offline int) {
			m.ActiveDrones.Set(float64(active))
			m.OfflineDrones.Set(float64(offline))
		})
	}()

	sweeperWG.Add(1)
	go func() {
		defer sweeperWG.Done()
		livestate.StartIntelligenceMonitor(sweeperCtx, pool, liveState, nc, logger)
	}()

	sweeperWG.Add(1)
	go func() {
		defer sweeperWG.Done()
		liveState.StartRedisSync(sweeperCtx, cacheStore, 250*time.Millisecond)
	}()

	writerWG.Add(1)
	go func() {
		defer writerWG.Done()
		batchWriter.Run(writerCtx)
	}()

	ingestWG.Add(1)
	go func() {
		defer ingestWG.Done()
		pipeline.Run(ingestCtx)
	}()

	go func() {
		logger.Info("telemetry server listening", slog.String("addr", cfg.HTTPAddr))
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("http server error", slog.String("error", err.Error()))
			stop()
		}
	}()

	<-rootCtx.Done()
	logger.Info("shutting down telemetry server")

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancelShutdown()

	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		logger.Warn("http server shutdown error", slog.String("error", err.Error()))
	}

	// Ordered shutdown: stop ingestion and wait for workers to enqueue remaining items,
	// then stop BatchWriter to flush the final batch to TimescaleDB.
	cancelIngest()
	ingestWG.Wait()

	cancelWriter()
	writerWG.Wait()

	cancelSweeper()
	sweeperWG.Wait()

	logger.Info("telemetry server stopped cleanly")
}

func connectDBWithRetry(ctx context.Context, cfg config.ServerConfig, logger *slog.Logger) (*pgxpool.Pool, error) {
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return nil, err
	}
	poolCfg.MaxConns = cfg.DBMaxConns
	poolCfg.MinConns = cfg.DBMinConns

	var lastErr error
	for attempt := 1; attempt <= 15; attempt++ {
		pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
		if err == nil {
			pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			pingErr := pool.Ping(pingCtx)
			cancel()
			if pingErr == nil {
				return pool, nil
			}
			lastErr = pingErr
			pool.Close()
		} else {
			lastErr = err
		}

		logger.Warn("waiting for TimescaleDB readiness",
			slog.Int("attempt", attempt),
			slog.String("error", lastErr.Error()),
		)
		select {
		case <-time.After(2 * time.Second):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return nil, lastErr
}

func ensureSchema(ctx context.Context, pool *pgxpool.Pool) error {
	migrations := []string{
		"001_initial_schema.sql",
		"002_auth_sharding_indexes.sql",
		"003_simulation_missions_events.sql",
	}
	for _, name := range migrations {
		sqlBytes, err := os.ReadFile("/app/migrations/" + name)
		if err != nil {
			sqlBytes, err = os.ReadFile("migrations/" + name)
			if err != nil {
				return err
			}
		}
		if _, err := pool.Exec(ctx, string(sqlBytes)); err != nil {
			return err
		}
	}
	return nil
}

func parseLogLevel(lvl string) slog.Level {
	switch lvl {
	case "debug":
		return slog.LevelDebug
	case "warn":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

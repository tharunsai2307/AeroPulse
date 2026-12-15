package main

import (
	"context"
	"flag"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/config"
	"github.com/aeropulse/drone-telemetry-engine/internal/messaging"
	"github.com/aeropulse/drone-telemetry-engine/internal/simulator"
)

func main() {
	cfg, err := config.LoadSimulatorConfig()
	if err != nil {
		slog.Error("failed to load simulator config", slog.String("error", err.Error()))
		os.Exit(1)
	}

	dronesFlag := flag.Int("drones", cfg.DroneCount, "number of virtual drones to simulate")
	hzFlag := flag.Int("hz", cfg.FrequencyHz, "telemetry emission frequency per drone in Hz")
	seedFlag := flag.Int64("seed", cfg.Seed, "random seed for reproducible simulation")
	durationFlag := flag.Duration("duration", cfg.Duration, "optional simulation duration (0 = run until interrupted)")
	flag.Parse()

	cfg.DroneCount = *dronesFlag
	cfg.FrequencyHz = *hzFlag
	cfg.Seed = *seedFlag
	cfg.Duration = *durationFlag

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: parseLogLevel(cfg.LogLevel),
	}))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	nc, js, err := messaging.Connect(cfg.NATSURL, "aeropulse-simulator", logger)
	if err != nil {
		logger.Error("failed to connect to NATS", slog.String("error", err.Error()))
		os.Exit(1)
	}
	defer nc.Close()

	ensureCtx, ensureCancel := context.WithTimeout(ctx, 10*time.Second)
	if _, err := messaging.EnsureStream(ensureCtx, js, cfg.NATSStream, cfg.NATSSubjectRoot+".>"); err != nil {
		ensureCancel()
		logger.Error("failed to ensure JetStream stream", slog.String("error", err.Error()))
		os.Exit(1)
	}
	ensureCancel()

	logger.Info("starting drone fleet simulator",
		slog.Int("drones", cfg.DroneCount),
		slog.Int("frequency_hz", cfg.FrequencyHz),
		slog.Int("target_rate_msg_per_sec", cfg.DroneCount*cfg.FrequencyHz),
		slog.Int64("seed", cfg.Seed),
		slog.Duration("duration", cfg.Duration),
	)

	fleet := simulator.NewFleet(cfg, nc, js, logger)
	if err := fleet.Run(ctx); err != nil {
		logger.Error("simulator exited with error", slog.String("error", err.Error()))
		os.Exit(1)
	}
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

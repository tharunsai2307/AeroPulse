package messaging

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

// Connect establishes a resilient NATS connection and JetStream context.
func Connect(url, clientName string, logger *slog.Logger) (*nats.Conn, jetstream.JetStream, error) {
	opts := []nats.Option{
		nats.Name(clientName),
		nats.MaxReconnects(-1),
		nats.ReconnectWait(500 * time.Millisecond),
		nats.Timeout(5 * time.Second),
		nats.DisconnectErrHandler(func(_ *nats.Conn, err error) {
			if err != nil && logger != nil {
				logger.Warn("nats disconnected", slog.String("error", err.Error()))
			}
		}),
		nats.ReconnectHandler(func(nc *nats.Conn) {
			if logger != nil {
				logger.Info("nats reconnected", slog.String("url", nc.ConnectedUrl()))
			}
		}),
	}

	nc, err := nats.Connect(url, opts...)
	if err != nil {
		return nil, nil, fmt.Errorf("connect nats: %w", err)
	}

	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, nil, fmt.Errorf("init jetstream: %w", err)
	}

	return nc, js, nil
}

// EnsureStream creates or updates the JetStream stream for drone telemetry.
// Bounded LimitsPolicy retention protects broker disk under prolonged downstream outages.
func EnsureStream(ctx context.Context, js jetstream.JetStream, streamName, subject string) (jetstream.Stream, error) {
	cfg := jetstream.StreamConfig{
		Name:        streamName,
		Description: "Drone flight telemetry stream",
		Subjects:    []string{subject},
		Storage:     jetstream.FileStorage,
		Retention:   jetstream.LimitsPolicy,
		MaxBytes:    1 << 30, // 1 GiB cap
		MaxAge:      1 * time.Hour,
		Discard:     jetstream.DiscardOld,
		Replicas:    1,
	}

	stream, err := js.CreateOrUpdateStream(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create/update stream %s: %w", streamName, err)
	}
	return stream, nil
}

// EnsureConsumer creates or updates a durable pull consumer with explicit acks and bounded pending acks.
func EnsureConsumer(
	ctx context.Context,
	stream jetstream.Stream,
	durable string,
	filterSubject string,
	ackWait time.Duration,
	maxAckPending int,
) (jetstream.Consumer, error) {
	cfg := jetstream.ConsumerConfig{
		Durable:       durable,
		AckPolicy:     jetstream.AckExplicitPolicy,
		AckWait:       ackWait,
		MaxAckPending: maxAckPending,
		DeliverPolicy: jetstream.DeliverAllPolicy,
		FilterSubject: filterSubject,
		MaxDeliver:    -1,
	}

	consumer, err := stream.CreateOrUpdateConsumer(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create/update consumer %s: %w", durable, err)
	}
	return consumer, nil
}

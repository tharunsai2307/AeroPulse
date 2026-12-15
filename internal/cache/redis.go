package cache

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/metrics"
	"github.com/redis/go-redis/v9"
)

// Store wraps a Redis client for distributed caching and session storage.
type Store struct {
	client  *redis.Client
	metrics *metrics.Metrics
}

// Connect establishes a Redis connection and verifies connectivity.
func Connect(ctx context.Context, redisURL string, m *metrics.Metrics) (*Store, error) {
	opts, err := redis.ParseURL(redisURL)
	if err != nil {
		return nil, fmt.Errorf("parse redis url: %w", err)
	}
	client := redis.NewClient(opts)
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := client.Ping(pingCtx).Err(); err != nil {
		_ = client.Close()
		return nil, fmt.Errorf("ping redis: %w", err)
	}
	return &Store{client: client, metrics: m}, nil
}

// Close closes the underlying Redis connection pool.
func (s *Store) Close() error {
	if s == nil || s.client == nil {
		return nil
	}
	return s.client.Close()
}

// Ping verifies Redis health.
func (s *Store) Ping(ctx context.Context) error {
	if s == nil || s.client == nil {
		return errors.New("redis client not initialized")
	}
	return s.client.Ping(ctx).Err()
}

// GetJSON retrieves and unmarshals a cached value by key.
func (s *Store) GetJSON(ctx context.Context, key string, dst any) bool {
	if s == nil || s.client == nil {
		return false
	}
	val, err := s.client.Get(ctx, key).Bytes()
	if err != nil {
		if s.metrics != nil {
			s.metrics.CacheMisses.Inc()
		}
		return false
	}
	if err := json.Unmarshal(val, dst); err != nil {
		if s.metrics != nil {
			s.metrics.CacheMisses.Inc()
		}
		return false
	}
	if s.metrics != nil {
		s.metrics.CacheHits.Inc()
	}
	return true
}

// SetJSON marshals and stores a value in Redis with the given TTL.
func (s *Store) SetJSON(ctx context.Context, key string, val any, ttl time.Duration) {
	if s == nil || s.client == nil {
		return
	}
	raw, err := json.Marshal(val)
	if err != nil {
		return
	}
	_ = s.client.Set(ctx, key, raw, ttl).Err()
}

// SetSession records an active JWT session ID in Redis for distributed validation/revocation.
func (s *Store) SetSession(ctx context.Context, jti, username string, ttl time.Duration) error {
	if s == nil || s.client == nil {
		return nil
	}
	return s.client.Set(ctx, "aeropulse:session:"+jti, username, ttl).Err()
}

// HasSession checks whether a JWT session ID is still active in Redis.
func (s *Store) HasSession(ctx context.Context, jti string) (bool, error) {
	if s == nil || s.client == nil {
		return true, nil
	}
	n, err := s.client.Exists(ctx, "aeropulse:session:"+jti).Result()
	return n > 0, err
}

// DeleteSession revokes a JWT session ID in Redis.
func (s *Store) DeleteSession(ctx context.Context, jti string) error {
	if s == nil || s.client == nil {
		return nil
	}
	return s.client.Del(ctx, "aeropulse:session:"+jti).Err()
}

// HSetBatch pipelines multiple hash field updates in a single round-trip.
func (s *Store) HSetBatch(ctx context.Context, key string, fields map[string][]byte) error {
	if s == nil || s.client == nil || len(fields) == 0 {
		return nil
	}
	pipe := s.client.Pipeline()
	for field, val := range fields {
		pipe.HSet(ctx, key, field, val)
	}
	_, err := pipe.Exec(ctx)
	return err
}

// HGetAll retrieves all fields from a Redis hash.
func (s *Store) HGetAll(ctx context.Context, key string) (map[string]string, error) {
	if s == nil || s.client == nil {
		return nil, nil
	}
	return s.client.HGetAll(ctx, key).Result()
}

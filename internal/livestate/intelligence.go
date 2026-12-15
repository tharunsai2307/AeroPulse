package livestate

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"
)

// SimulationEvent represents a persisted operational/simulation event.
type SimulationEvent struct {
	ID          int64     `json:"id"`
	DroneID     string    `json:"drone_id"`
	EventType   string    `json:"event_type"`
	Severity    string    `json:"severity"`
	Description string    `json:"description"`
	ActionTaken string    `json:"action_taken"`
	OccurredAt  time.Time `json:"occurred_at"`
}

const (
	geofenceCenterLat = 37.7749
	geofenceCenterLon = -122.4194
	geofenceRadiusM   = 5500.0
	minSeparationM    = 25.0
	minVerticalSepM   = 10.0
)

// StartIntelligenceMonitor subscribes to simulator events and runs periodic geofence & separation checks.
func StartIntelligenceMonitor(
	ctx context.Context,
	pool *pgxpool.Pool,
	mgr *Manager,
	nc *nats.Conn,
	logger *slog.Logger,
) {
	if nc != nil {
		sub, err := nc.Subscribe("aeropulse.sim.events", func(msg *nats.Msg) {
			var evt SimulationEvent
			if err := json.Unmarshal(msg.Data, &evt); err != nil {
				return
			}
			dbCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			defer cancel()
			_, err := pool.Exec(dbCtx, `
				INSERT INTO simulation_events (drone_id, event_type, severity, description, action_taken, occurred_at)
				VALUES ($1, $2, $3, $4, $5, $6)
			`, evt.DroneID, evt.EventType, evt.Severity, evt.Description, evt.ActionTaken, evt.OccurredAt)
			if err != nil && logger != nil {
				logger.Debug("failed to persist sim event", slog.String("error", err.Error()))
			}
		})
		if err == nil {
			defer func() { _ = sub.Unsubscribe() }()
		}
	}

	var mu sync.Mutex
	cooldowns := make(map[string]time.Time)

	shouldEmit := func(key string) bool {
		mu.Lock()
		defer mu.Unlock()
		now := time.Now()
		if last, ok := cooldowns[key]; ok && now.Sub(last) < 30*time.Second {
			return false
		}
		cooldowns[key] = now
		return true
	}

	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			active := mgr.ActiveDrones()
			for i := 0; i < len(active); i++ {
				a := active[i]
				if haversineMeters(a.Lat, a.Lon, geofenceCenterLat, geofenceCenterLon) > geofenceRadiusM {
					if shouldEmit("geofence:" + a.DroneID) {
						_, _ = pool.Exec(ctx, `
							INSERT INTO simulation_events (drone_id, event_type, severity, description, action_taken)
							VALUES ($1, 'GEOFENCE_VIOLATION', 'CRITICAL', $2, 'RETURNING_HOME')
						`, a.DroneID, fmt.Sprintf("Exceeded %.0fm operational geofence radius", geofenceRadiusM))
					}
				}

				if a.AltitudeM < 5.0 {
					continue
				}
				for j := i + 1; j < len(active); j++ {
					b := active[j]
					if b.AltitudeM < 5.0 {
						continue
					}
					horiz := haversineMeters(a.Lat, a.Lon, b.Lat, b.Lon)
					vert := math.Abs(a.AltitudeM - b.AltitudeM)
					if horiz < minSeparationM && vert < minVerticalSepM {
						if shouldEmit("sep:" + a.DroneID + ":" + b.DroneID) {
							_, _ = pool.Exec(ctx, `
								INSERT INTO simulation_events (drone_id, event_type, severity, description, action_taken)
								VALUES ($1, 'COLLISION_RISK', 'WARNING', $2, 'ALTITUDE_SEPARATION')
							`, a.DroneID, fmt.Sprintf("Proximity %.1fm to %s (Δalt %.1fm)", horiz, b.DroneID, vert))
						}
					}
				}
			}
		}
	}
}

func haversineMeters(lat1, lon1, lat2, lon2 float64) float64 {
	const earthR = 6371000.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLon := (lon2 - lon1) * math.Pi / 180.0
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180.0)*math.Cos(lat2*math.Pi/180.0)*
			math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * earthR * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}

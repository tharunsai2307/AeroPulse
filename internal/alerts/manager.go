package alerts

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/metrics"
	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	AlertTypeLowBattery         = "LOW_BATTERY"
	AlertTypeDroneOffline       = "DRONE_OFFLINE"
	AlertTypeConnectionRestored = "CONNECTION_RESTORED"
	AlertTypeTelemetryAnomaly   = "TELEMETRY_ANOMALY"
)

// Alert represents a persisted operational alert record.
type Alert struct {
	ID             int64      `json:"id"`
	DroneID        string     `json:"drone_id"`
	FlightID       string     `json:"flight_id"`
	AlertType      string     `json:"alert_type"`
	Severity       string     `json:"severity"`
	Message        string     `json:"message"`
	BatteryPct     float64    `json:"battery_pct"`
	TriggeredAt    time.Time  `json:"triggered_at"`
	Acknowledged   bool       `json:"acknowledged"`
	AcknowledgedAt *time.Time `json:"acknowledged_at,omitempty"`
}

// Manager evaluates low-battery conditions and deduplicates alerts per flight in PostgreSQL.
type Manager struct {
	pool      *pgxpool.Pool
	threshold float64
	metrics   *metrics.Metrics
	logger    *slog.Logger

	// Fast-path in-memory cache of already-alerted droneID:flightID pairs.
	// PostgreSQL UNIQUE (drone_id, flight_id, alert_type) remains the source of truth
	// across restarts and concurrent workers.
	mu      sync.RWMutex
	alerted map[string]struct{}
}

// NewManager creates a new low-battery alert manager.
func NewManager(pool *pgxpool.Pool, threshold float64, m *metrics.Metrics, logger *slog.Logger) *Manager {
	return &Manager{
		pool:      pool,
		threshold: threshold,
		metrics:   m,
		logger:    logger,
		alerted:   make(map[string]struct{}),
	}
}

// Evaluate checks whether the packet triggers a new low-battery alert for the given flightID.
func (m *Manager) Evaluate(ctx context.Context, pkt telemetry.Packet, flightID string) {
	if pkt.BatteryPct >= m.threshold || flightID == "" {
		return
	}

	cacheKey := pkt.DroneID + ":" + flightID
	m.mu.RLock()
	_, seen := m.alerted[cacheKey]
	m.mu.RUnlock()
	if seen {
		return
	}

	var insertedID int64
	msg := fmt.Sprintf("Battery dropped to %.1f%% during %s", pkt.BatteryPct, pkt.FlightMode)
	err := m.pool.QueryRow(ctx, `
		INSERT INTO low_battery_alerts (drone_id, flight_id, alert_type, severity, message, battery_pct, triggered_at)
		VALUES ($1, $2, $3, 'CRITICAL', $4, $5, $6)
		ON CONFLICT (drone_id, flight_id, alert_type) DO NOTHING
		RETURNING id
	`, pkt.DroneID, flightID, AlertTypeLowBattery, msg, pkt.BatteryPct, pkt.EventTime()).Scan(&insertedID)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Already persisted in DB (e.g., before a server restart).
			m.markAlerted(cacheKey)
			return
		}
		m.logger.Error("failed to persist low-battery alert",
			slog.String("drone_id", pkt.DroneID),
			slog.String("flight_id", flightID),
			slog.String("error", err.Error()),
		)
		return
	}

	m.markAlerted(cacheKey)
	if m.metrics != nil {
		m.metrics.LowBatteryAlerts.Inc()
	}
	m.logger.Warn("low-battery alert triggered",
		slog.Int64("alert_id", insertedID),
		slog.String("drone_id", pkt.DroneID),
		slog.String("flight_id", flightID),
		slog.Float64("battery_pct", pkt.BatteryPct),
	)
}

func (m *Manager) markAlerted(key string) {
	m.mu.Lock()
	m.alerted[key] = struct{}{}
	m.mu.Unlock()
}

// RecordStatusTransition persists a deduplicated DRONE_OFFLINE or CONNECTION_RESTORED alert.
func (m *Manager) RecordStatusTransition(ctx context.Context, droneID, flightID, alertType, severity, message string, batteryPct float64) {
	if m.pool == nil || droneID == "" || flightID == "" {
		return
	}
	_, err := m.pool.Exec(ctx, `
		INSERT INTO low_battery_alerts (drone_id, flight_id, alert_type, severity, message, battery_pct, triggered_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW())
		ON CONFLICT (drone_id, flight_id, alert_type) DO NOTHING
	`, droneID, flightID, alertType, severity, message, batteryPct)
	if err != nil && m.logger != nil {
		m.logger.Debug("failed to persist status transition alert", slog.String("error", err.Error()))
	}
}

// ListAlerts returns persisted alerts ordered by triggered_at DESC with optional drone_id filter.
func (m *Manager) ListAlerts(ctx context.Context, droneID string, limit, offset int) ([]Alert, int, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}

	var total int
	var rows pgx.Rows
	var err error

	if droneID != "" {
		err = m.pool.QueryRow(ctx,
			`SELECT COUNT(*) FROM low_battery_alerts WHERE drone_id = $1`, droneID).Scan(&total)
		if err != nil {
			return nil, 0, fmt.Errorf("count alerts: %w", err)
		}
		rows, err = m.pool.Query(ctx, `
			SELECT id, drone_id, flight_id, alert_type, severity, message, battery_pct, triggered_at, acknowledged, acknowledged_at
			FROM low_battery_alerts
			WHERE drone_id = $1
			ORDER BY triggered_at DESC
			LIMIT $2 OFFSET $3
		`, droneID, limit, offset)
	} else {
		err = m.pool.QueryRow(ctx, `SELECT COUNT(*) FROM low_battery_alerts`).Scan(&total)
		if err != nil {
			return nil, 0, fmt.Errorf("count alerts: %w", err)
		}
		rows, err = m.pool.Query(ctx, `
			SELECT id, drone_id, flight_id, alert_type, severity, message, battery_pct, triggered_at, acknowledged, acknowledged_at
			FROM low_battery_alerts
			ORDER BY triggered_at DESC
			LIMIT $1 OFFSET $2
		`, limit, offset)
	}
	if err != nil {
		return nil, 0, fmt.Errorf("query alerts: %w", err)
	}
	defer rows.Close()

	alertsList := make([]Alert, 0, limit)
	for rows.Next() {
		var a Alert
		if err := rows.Scan(
			&a.ID, &a.DroneID, &a.FlightID, &a.AlertType, &a.Severity,
			&a.Message, &a.BatteryPct, &a.TriggeredAt, &a.Acknowledged, &a.AcknowledgedAt,
		); err != nil {
			return nil, 0, fmt.Errorf("scan alert: %w", err)
		}
		alertsList = append(alertsList, a)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate alerts: %w", err)
	}

	return alertsList, total, nil
}

// AcknowledgeAlert marks an alert as acknowledged in PostgreSQL.
func (m *Manager) AcknowledgeAlert(ctx context.Context, id int64) (Alert, error) {
	var a Alert
	err := m.pool.QueryRow(ctx, `
		UPDATE low_battery_alerts
		SET acknowledged = TRUE, acknowledged_at = NOW()
		WHERE id = $1
		RETURNING id, drone_id, flight_id, alert_type, severity, message, battery_pct, triggered_at, acknowledged, acknowledged_at
	`, id).Scan(
		&a.ID, &a.DroneID, &a.FlightID, &a.AlertType, &a.Severity,
		&a.Message, &a.BatteryPct, &a.TriggeredAt, &a.Acknowledged, &a.AcknowledgedAt,
	)
	if err != nil {
		return Alert{}, err
	}
	return a, nil
}

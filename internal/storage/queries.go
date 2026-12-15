package storage

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// FlightPathPoint represents a single 1-second downsampled coordinate bucket along a flight path.
type FlightPathPoint struct {
	Bucket      time.Time `json:"bucket"`
	Lat         float64   `json:"lat"`
	Lon         float64   `json:"lon"`
	AltitudeM   float64   `json:"altitude_m"`
	VelocityMPS float64   `json:"velocity_mps"`
	BatteryPct  float64   `json:"battery_pct"`
	FlightMode  string    `json:"flight_mode"`
}

// Repository provides historical time-series queries against TimescaleDB.
type Repository struct {
	pool *pgxpool.Pool
}

// NewRepository creates a new storage query repository.
func NewRepository(pool *pgxpool.Pool) *Repository {
	return &Repository{pool: pool}
}

// Pool returns the underlying pgxpool.Pool.
func (r *Repository) Pool() *pgxpool.Pool {
	return r.pool
}

// Ping verifies database connectivity.
func (r *Repository) Ping(ctx context.Context) error {
	return r.pool.Ping(ctx)
}

// FlightPath queries historical telemetry for a drone and downsamples it into 1-second buckets
// using TimescaleDB time_bucket aggregation, ordered chronologically.
func (r *Repository) FlightPath(ctx context.Context, droneID string, from, to time.Time) ([]FlightPathPoint, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT
			time_bucket('1 second', ts) AS bucket,
			AVG(lat) AS lat,
			AVG(lon) AS lon,
			AVG(altitude_m) AS altitude_m,
			AVG(velocity_mps) AS velocity_mps,
			LAST(battery_pct, ts) AS battery_pct,
			LAST(flight_mode, ts) AS flight_mode
		FROM drone_telemetry
		WHERE drone_id = $1
		  AND ts >= $2
		  AND ts <= $3
		GROUP BY bucket
		ORDER BY bucket ASC
	`, droneID, from.UTC(), to.UTC())
	if err != nil {
		return nil, fmt.Errorf("query flight path: %w", err)
	}
	defer rows.Close()

	points := make([]FlightPathPoint, 0, 256)
	for rows.Next() {
		var pt FlightPathPoint
		if err := rows.Scan(
			&pt.Bucket,
			&pt.Lat,
			&pt.Lon,
			&pt.AltitudeM,
			&pt.VelocityMPS,
			&pt.BatteryPct,
			&pt.FlightMode,
		); err != nil {
			return nil, fmt.Errorf("scan flight path point: %w", err)
		}
		points = append(points, pt)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate flight path: %w", err)
	}

	return points, nil
}

package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/livestate"
	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
)

func TestActiveDronesEndpoint(t *testing.T) {
	ls := livestate.NewManager(10 * time.Second)
	now := time.Now().UTC()
	ls.Update(telemetry.Packet{
		DroneID:     "drone-001",
		TimestampNS: now.UnixNano(),
		Lat:         37.7749,
		Lon:         -122.4194,
		AltitudeM:   120,
		VelocityMPS: 15,
		BatteryPct:  88,
		FlightMode:  telemetry.FlightModeMISSION,
	}, now)

	srv := NewServer(ls, nil, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	req := httptest.NewRequest(http.MethodGet, "/api/v1/drones/active", nil)
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}

	var body struct {
		Count  int                    `json:"count"`
		Drones []livestate.DroneState `json:"drones"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("invalid json response: %v", err)
	}
	if body.Count != 1 || len(body.Drones) != 1 || body.Drones[0].DroneID != "drone-001" {
		t.Fatalf("unexpected response body: %+v", body)
	}
}

func TestFlightPathValidation(t *testing.T) {
	ls := livestate.NewManager(10 * time.Second)
	srv := NewServer(ls, nil, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))

	cases := []struct {
		name string
		url  string
		want int
	}{
		{"invalid from", "/api/v1/drones/drone-001/flight-path?from=not-a-time", http.StatusBadRequest},
		{"from after to", "/api/v1/drones/drone-001/flight-path?from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z", http.StatusBadRequest},
		{"range > 24h", "/api/v1/drones/drone-001/flight-path?from=2026-01-01T00:00:00Z&to=2026-01-03T00:00:00Z", http.StatusBadRequest},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.url, nil)
			rec := httptest.NewRecorder()
			srv.Handler().ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("expected %d, got %d (%s)", tc.want, rec.Code, rec.Body.String())
			}
		})
	}
}

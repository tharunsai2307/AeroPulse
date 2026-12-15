package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/alerts"
	"github.com/aeropulse/drone-telemetry-engine/internal/livestate"
	"github.com/aeropulse/drone-telemetry-engine/internal/storage"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"
	"github.com/nats-io/nats.go"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

const maxFlightPathRange = 24 * time.Hour

// Server exposes the REST API, health check, and Prometheus metrics endpoints.
type Server struct {
	liveState *livestate.Manager
	repo      *storage.Repository
	alerts    *alerts.Manager
	natsConn  *nats.Conn
	logger    *slog.Logger
	mux       *http.ServeMux
}

// NewServer constructs the HTTP router and handlers.
func NewServer(
	liveState *livestate.Manager,
	repo *storage.Repository,
	alertsMgr *alerts.Manager,
	nc *nats.Conn,
	logger *slog.Logger,
) *Server {
	s := &Server{
		liveState: liveState,
		repo:      repo,
		alerts:    alertsMgr,
		natsConn:  nc,
		logger:    logger,
		mux:       http.NewServeMux(),
	}

	s.mux.HandleFunc("GET /api/v1/drones", s.handleAllDrones)
	s.mux.HandleFunc("GET /api/v1/drones/active", s.handleActiveDrones)
	s.mux.HandleFunc("GET /api/v1/drones/{id}/flight-path", s.handleFlightPath)
	s.mux.HandleFunc("GET /api/v1/alerts", s.handleListAlerts)
	s.mux.HandleFunc("POST /api/v1/alerts/{id}/ack", s.handleAckAlert)
	s.mux.HandleFunc("GET /ws/telemetry", s.handleTelemetryWS)
	s.mux.HandleFunc("GET /health", s.handleHealth)
	s.mux.Handle("GET /metrics", promhttp.Handler())

	return s
}

// Handler returns the root http.Handler wrapped with CORS headers.
func (s *Server) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		s.mux.ServeHTTP(w, r)
	})
}

func (s *Server) handleAllDrones(w http.ResponseWriter, _ *http.Request) {
	drones := s.liveState.AllDrones()
	writeJSON(w, http.StatusOK, map[string]any{
		"count":  len(drones),
		"drones": drones,
	})
}

func (s *Server) handleActiveDrones(w http.ResponseWriter, _ *http.Request) {
	drones := s.liveState.ActiveDrones()
	writeJSON(w, http.StatusOK, map[string]any{
		"count":  len(drones),
		"drones": drones,
	})
}

func (s *Server) handleFlightPath(w http.ResponseWriter, r *http.Request) {
	droneID := r.PathValue("id")
	if droneID == "" {
		writeError(w, http.StatusBadRequest, "drone id is required")
		return
	}

	now := time.Now().UTC()
	from := now.Add(-15 * time.Minute)
	to := now

	if rawFrom := r.URL.Query().Get("from"); rawFrom != "" {
		parsed, err := time.Parse(time.RFC3339Nano, rawFrom)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid 'from' timestamp; expected RFC3339")
			return
		}
		from = parsed.UTC()
	}

	if rawTo := r.URL.Query().Get("to"); rawTo != "" {
		parsed, err := time.Parse(time.RFC3339Nano, rawTo)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid 'to' timestamp; expected RFC3339")
			return
		}
		to = parsed.UTC()
	}

	if !from.Before(to) {
		writeError(w, http.StatusBadRequest, "'from' must be strictly before 'to'")
		return
	}
	if to.Sub(from) > maxFlightPathRange {
		writeError(w, http.StatusBadRequest, "requested time range exceeds maximum of 24h")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	points, err := s.repo.FlightPath(ctx, droneID, from, to)
	if err != nil {
		s.logger.Error("flight path query failed",
			slog.String("drone_id", droneID),
			slog.String("error", err.Error()),
		)
		writeError(w, http.StatusInternalServerError, "failed to query flight path")
		return
	}

	if points == nil {
		points = []storage.FlightPathPoint{}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"drone_id":        droneID,
		"from":            from.Format(time.RFC3339Nano),
		"to":              to.Format(time.RFC3339Nano),
		"bucket_interval": "1s",
		"count":           len(points),
		"points":          points,
	})
}

func (s *Server) handleListAlerts(w http.ResponseWriter, r *http.Request) {
	droneID := r.URL.Query().Get("drone_id")
	limit := parseIntQuery(r, "limit", 50)
	offset := parseIntQuery(r, "offset", 0)

	if limit <= 0 || limit > 500 {
		writeError(w, http.StatusBadRequest, "limit must be between 1 and 500")
		return
	}
	if offset < 0 {
		writeError(w, http.StatusBadRequest, "offset must be >= 0")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	list, total, err := s.alerts.ListAlerts(ctx, droneID, limit, offset)
	if err != nil {
		s.logger.Error("alerts query failed", slog.String("error", err.Error()))
		writeError(w, http.StatusInternalServerError, "failed to query alerts")
		return
	}
	if list == nil {
		list = []alerts.Alert{}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"total":  total,
		"limit":  limit,
		"offset": offset,
		"alerts": list,
	})
}

func (s *Server) handleAckAlert(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid alert id")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	alert, err := s.alerts.AcknowledgeAlert(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "alert not found")
			return
		}
		s.logger.Error("acknowledge alert failed", slog.Int64("id", id), slog.String("error", err.Error()))
		writeError(w, http.StatusInternalServerError, "failed to acknowledge alert")
		return
	}

	writeJSON(w, http.StatusOK, alert)
}

var wsUpgrader = websocket.Upgrader{
	CheckOrigin: func(_ *http.Request) bool { return true },
}

func (s *Server) handleTelemetryWS(w http.ResponseWriter, r *http.Request) {
	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()

	// Send initial snapshot immediately.
	sendSnapshot := func() error {
		drones := s.liveState.AllDrones()
		return conn.WriteJSON(map[string]any{
			"type":      "fleet_snapshot",
			"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
			"count":     len(drones),
			"drones":    drones,
		})
	}

	if err := sendSnapshot(); err != nil {
		return
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()

	for {
		select {
		case <-done:
			return
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if err := sendSnapshot(); err != nil {
				return
			}
		}
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	natsStatus := "ok"
	if s.natsConn == nil || !s.natsConn.IsConnected() {
		natsStatus = "unavailable"
	}

	dbStatus := "ok"
	if s.repo == nil {
		dbStatus = "unavailable"
	} else if err := s.repo.Ping(ctx); err != nil {
		dbStatus = "unavailable"
	}

	statusCode := http.StatusOK
	overall := "healthy"
	if natsStatus != "ok" || dbStatus != "ok" {
		statusCode = http.StatusServiceUnavailable
		overall = "degraded"
	}

	writeJSON(w, statusCode, map[string]any{
		"status": overall,
		"dependencies": map[string]string{
			"nats":        natsStatus,
			"timescaledb": dbStatus,
		},
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
	})
}

func parseIntQuery(r *http.Request, key string, fallback int) int {
	raw := r.URL.Query().Get(key)
	if raw == "" {
		return fallback
	}
	val, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return val
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{
		"error": msg,
	})
}

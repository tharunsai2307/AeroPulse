package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/alerts"
	"github.com/aeropulse/drone-telemetry-engine/internal/auth"
	"github.com/aeropulse/drone-telemetry-engine/internal/cache"
	"github.com/aeropulse/drone-telemetry-engine/internal/livestate"
	"github.com/aeropulse/drone-telemetry-engine/internal/simulator"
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
	cache     *cache.Store
	auth      *auth.Service
	natsConn  *nats.Conn
	logger    *slog.Logger
	mux       *http.ServeMux
}

// NewServer constructs the HTTP router and handlers.
func NewServer(
	liveState *livestate.Manager,
	repo *storage.Repository,
	alertsMgr *alerts.Manager,
	cacheStore *cache.Store,
	authSvc *auth.Service,
	nc *nats.Conn,
	logger *slog.Logger,
) *Server {
	s := &Server{
		liveState: liveState,
		repo:      repo,
		alerts:    alertsMgr,
		cache:     cacheStore,
		auth:      authSvc,
		natsConn:  nc,
		logger:    logger,
		mux:       http.NewServeMux(),
	}

	// Public auth & observability endpoints
	s.mux.HandleFunc("POST /api/v1/auth/login", s.handleLogin)
	s.mux.HandleFunc("POST /api/v1/auth/register", s.handleRegister)
	s.mux.HandleFunc("GET /health", s.handleHealth)
	s.mux.Handle("GET /metrics", promhttp.Handler())

	// Protected operational endpoints
	s.mux.HandleFunc("POST /api/v1/auth/logout", s.requireAuth(s.handleLogout))
	s.mux.HandleFunc("GET /api/v1/auth/me", s.requireAuth(s.handleMe))
	s.mux.HandleFunc("GET /api/v1/drones", s.requireAuth(s.handleAllDrones))
	s.mux.HandleFunc("GET /api/v1/drones/active", s.requireAuth(s.handleActiveDrones))
	s.mux.HandleFunc("GET /api/v1/drones/{id}/flight-path", s.requireAuth(s.handleFlightPath))
	s.mux.HandleFunc("GET /api/v1/alerts", s.requireAuth(s.handleListAlerts))
	s.mux.HandleFunc("POST /api/v1/alerts/{id}/ack", s.requireAuth(s.handleAckAlert))
	s.mux.HandleFunc("GET /api/v1/missions", s.requireAuth(s.handleListMissions))
	s.mux.HandleFunc("POST /api/v1/missions", s.requireAuth(s.handleCreateMission))
	s.mux.HandleFunc("GET /api/v1/events", s.requireAuth(s.handleListEvents))
	s.mux.HandleFunc("GET /api/v1/environment", s.requireAuth(s.handleGetEnvironment))
	s.mux.HandleFunc("POST /api/v1/environment", s.requireAuth(s.handleSetEnvironment))
	s.mux.HandleFunc("POST /api/v1/simulations/fault", s.requireAuth(s.handleInjectFault))
	s.mux.HandleFunc("POST /api/v1/simulations/control", s.requireAuth(s.handleSimControl))
	s.mux.HandleFunc("GET /ws/telemetry", s.requireAuth(s.handleTelemetryWS))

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

func (s *Server) handleActiveDrones(w http.ResponseWriter, r *http.Request) {
	const cacheKey = "aeropulse:drones:active"
	var cached map[string]any
	if s.cache != nil && s.cache.GetJSON(r.Context(), cacheKey, &cached) {
		w.Header().Set("X-Cache", "HIT")
		writeJSON(w, http.StatusOK, cached)
		return
	}

	drones := s.liveState.ActiveDrones()
	payload := map[string]any{
		"count":  len(drones),
		"drones": drones,
	}
	if s.cache != nil {
		s.cache.SetJSON(r.Context(), cacheKey, payload, 1*time.Second)
	}
	w.Header().Set("X-Cache", "MISS")
	writeJSON(w, http.StatusOK, payload)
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

	cacheKey := fmt.Sprintf("aeropulse:flightpath:%s:%d:%d", droneID, from.Unix(), to.Unix())
	var cached map[string]any
	if s.cache != nil && s.cache.GetJSON(ctx, cacheKey, &cached) {
		w.Header().Set("X-Cache", "HIT")
		writeJSON(w, http.StatusOK, cached)
		return
	}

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

	payload := map[string]any{
		"drone_id":        droneID,
		"from":            from.Format(time.RFC3339Nano),
		"to":              to.Format(time.RFC3339Nano),
		"bucket_interval": "1s",
		"count":           len(points),
		"points":          points,
	}
	if s.cache != nil {
		s.cache.SetJSON(ctx, cacheKey, payload, 30*time.Second)
	}
	w.Header().Set("X-Cache", "MISS")
	writeJSON(w, http.StatusOK, payload)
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

	redisStatus := "ok"
	if s.cache == nil {
		redisStatus = "disabled"
	} else if err := s.cache.Ping(ctx); err != nil {
		redisStatus = "unavailable"
	}

	statusCode := http.StatusOK
	overall := "healthy"
	if natsStatus != "ok" || dbStatus != "ok" || redisStatus == "unavailable" {
		statusCode = http.StatusServiceUnavailable
		overall = "degraded"
	}

	writeJSON(w, statusCode, map[string]any{
		"status": overall,
		"dependencies": map[string]string{
			"nats":        natsStatus,
			"timescaledb": dbStatus,
			"redis":       redisStatus,
		},
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
	})
}

type contextKey string

const claimsContextKey contextKey = "auth_claims"

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.auth == nil {
			next(w, r)
			return
		}
		token := extractToken(r)
		if token == "" {
			writeError(w, http.StatusUnauthorized, "missing authentication token")
			return
		}
		claims, err := s.auth.VerifyToken(r.Context(), token)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "invalid or expired token")
			return
		}
		ctx := context.WithValue(r.Context(), claimsContextKey, claims)
		next(w, r.WithContext(ctx))
	}
}

func extractToken(r *http.Request) string {
	if authz := r.Header.Get("Authorization"); strings.HasPrefix(authz, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(authz, "Bearer "))
	}
	if tok := r.URL.Query().Get("token"); tok != "" {
		return tok
	}
	return ""
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeError(w, http.StatusServiceUnavailable, "auth service unavailable")
		return
	}
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	res, err := s.auth.Login(r.Context(), body.Username, body.Password)
	if err != nil {
		if errors.Is(err, auth.ErrInvalidCredentials) {
			writeError(w, http.StatusUnauthorized, err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "login failed")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeError(w, http.StatusServiceUnavailable, "auth service unavailable")
		return
	}
	var body struct {
		Username string `json:"username"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	res, err := s.auth.Register(r.Context(), body.Username, body.Email, body.Password)
	if err != nil {
		if errors.Is(err, auth.ErrUserExists) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if s.auth != nil {
		_ = s.auth.Logout(r.Context(), extractToken(r))
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "logged_out"})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	claims, ok := r.Context().Value(claimsContextKey).(auth.Claims)
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":       claims.Sub,
		"username": claims.Username,
		"email":    claims.Email,
		"role":     claims.Role,
	})
}

func (s *Server) handleListMissions(w http.ResponseWriter, r *http.Request) {
	if s.repo == nil || s.repo.Pool() == nil {
		writeJSON(w, http.StatusOK, map[string]any{"missions": []any{}})
		return
	}
	droneID := r.URL.Query().Get("drone_id")
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var rows pgx.Rows
	var err error
	if droneID != "" {
		rows, err = s.repo.Pool().Query(ctx, `
			SELECT mission_id, drone_id, mission_type, status, priority, start_lat, start_lon, dest_lat, dest_lon, min_altitude_m, max_altitude_m, started_at, completed_at
			FROM missions WHERE drone_id = $1 ORDER BY created_at DESC LIMIT 100
		`, droneID)
	} else {
		rows, err = s.repo.Pool().Query(ctx, `
			SELECT mission_id, drone_id, mission_type, status, priority, start_lat, start_lon, dest_lat, dest_lon, min_altitude_m, max_altitude_m, started_at, completed_at
			FROM missions ORDER BY created_at DESC LIMIT 100
		`)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to query missions")
		return
	}
	defer rows.Close()

	type missionRow struct {
		MissionID    string     `json:"mission_id"`
		DroneID      string     `json:"drone_id"`
		MissionType  string     `json:"mission_type"`
		Status       string     `json:"status"`
		Priority     string     `json:"priority"`
		StartLat     float64    `json:"start_lat"`
		StartLon     float64    `json:"start_lon"`
		DestLat      float64    `json:"dest_lat"`
		DestLon      float64    `json:"dest_lon"`
		MinAltitudeM float64    `json:"min_altitude_m"`
		MaxAltitudeM float64    `json:"max_altitude_m"`
		StartedAt    time.Time  `json:"started_at"`
		CompletedAt  *time.Time `json:"completed_at,omitempty"`
	}
	list := make([]missionRow, 0)
	for rows.Next() {
		var m missionRow
		if err := rows.Scan(&m.MissionID, &m.DroneID, &m.MissionType, &m.Status, &m.Priority, &m.StartLat, &m.StartLon, &m.DestLat, &m.DestLon, &m.MinAltitudeM, &m.MaxAltitudeM, &m.StartedAt, &m.CompletedAt); err == nil {
			list = append(list, m)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": len(list), "missions": list})
}

func (s *Server) handleCreateMission(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DroneID     string `json:"drone_id"`
		MissionType string `json:"mission_type"`
		Priority    string `json:"priority"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.DroneID == "" {
		writeError(w, http.StatusBadRequest, "drone_id is required")
		return
	}

	var target *livestate.DroneState
	for _, d := range s.liveState.AllDrones() {
		if d.DroneID == body.DroneID {
			copyD := d
			target = &copyD
			break
		}
	}
	if target == nil {
		writeError(w, http.StatusNotFound, "drone not found")
		return
	}
	if target.BatteryPct < 25.0 || target.MotorHealthPct < 60.0 {
		writeError(w, http.StatusConflict, fmt.Sprintf("mission feasibility check failed: battery=%.1f%%, motor_health=%.1f%%", target.BatteryPct, target.MotorHealthPct))
		return
	}

	rng := rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), 42))
	plan := simulator.GenerateMission(body.DroneID, int(time.Now().Unix()%10000), target.Lat, target.Lon, simulator.MissionType(body.MissionType), rng)
	if body.Priority != "" {
		plan.Priority = body.Priority
	}

	wpJSON, _ := json.Marshal(plan.Waypoints)
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	if s.repo != nil && s.repo.Pool() != nil {
		_, err := s.repo.Pool().Exec(ctx, `
			INSERT INTO missions (mission_id, drone_id, mission_type, status, priority, start_lat, start_lon, dest_lat, dest_lon, waypoints_json, min_altitude_m, max_altitude_m)
			VALUES ($1, $2, $3, 'ACTIVE', $4, $5, $6, $7, $8, $9, $10, $11)
		`, plan.MissionID, plan.DroneID, string(plan.MissionType), plan.Priority, plan.StartLat, plan.StartLon, plan.DestLat, plan.DestLon, string(wpJSON), plan.MinAltitudeM, plan.MaxAltitudeM)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to persist mission")
			return
		}
	}

	if s.natsConn != nil {
		if raw, err := json.Marshal(plan); err == nil {
			_ = s.natsConn.Publish("aeropulse.sim.mission", raw)
		}
	}

	writeJSON(w, http.StatusCreated, plan)
}

func (s *Server) handleListEvents(w http.ResponseWriter, r *http.Request) {
	if s.repo == nil || s.repo.Pool() == nil {
		writeJSON(w, http.StatusOK, map[string]any{"events": []any{}})
		return
	}
	droneID := r.URL.Query().Get("drone_id")
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var rows pgx.Rows
	var err error
	if droneID != "" {
		rows, err = s.repo.Pool().Query(ctx, `
			SELECT id, drone_id, event_type, severity, description, action_taken, occurred_at
			FROM simulation_events WHERE drone_id = $1 ORDER BY occurred_at DESC LIMIT 100
		`, droneID)
	} else {
		rows, err = s.repo.Pool().Query(ctx, `
			SELECT id, drone_id, event_type, severity, description, action_taken, occurred_at
			FROM simulation_events ORDER BY occurred_at DESC LIMIT 100
		`)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to query simulation events")
		return
	}
	defer rows.Close()

	list := make([]livestate.SimulationEvent, 0)
	for rows.Next() {
		var e livestate.SimulationEvent
		if err := rows.Scan(&e.ID, &e.DroneID, &e.EventType, &e.Severity, &e.Description, &e.ActionTaken, &e.OccurredAt); err == nil {
			list = append(list, e)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": len(list), "events": list})
}

func (s *Server) handleGetEnvironment(w http.ResponseWriter, r *http.Request) {
	env := simulator.PresetEnvironment("NORMAL")
	if s.repo != nil && s.repo.Pool() != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		_ = s.repo.Pool().QueryRow(ctx, `
			SELECT preset, wind_speed_mps, wind_dir_deg, rain_intensity, visibility_m, ambient_temp_c, gps_interference, network_interference
			FROM environment_state WHERE id = 1
		`).Scan(&env.Preset, &env.WindSpeedMPS, &env.WindDirDeg, &env.RainIntensity, &env.VisibilityM, &env.AmbientTempC, &env.GPSInterference, &env.NetworkInterference)
	}
	writeJSON(w, http.StatusOK, env)
}

func (s *Server) handleSetEnvironment(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Preset              string   `json:"preset"`
		WindSpeedMPS        *float64 `json:"wind_speed_mps"`
		WindDirDeg          *float64 `json:"wind_dir_deg"`
		RainIntensity       *float64 `json:"rain_intensity"`
		VisibilityM         *float64 `json:"visibility_m"`
		AmbientTempC        *float64 `json:"ambient_temp_c"`
		GPSInterference     *float64 `json:"gps_interference"`
		NetworkInterference *float64 `json:"network_interference"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	env := simulator.PresetEnvironment(strings.ToUpper(body.Preset))
	if body.WindSpeedMPS != nil {
		env.WindSpeedMPS = *body.WindSpeedMPS
		env.Preset = "CUSTOM"
	}
	if body.WindDirDeg != nil {
		env.WindDirDeg = *body.WindDirDeg
	}
	if body.RainIntensity != nil {
		env.RainIntensity = *body.RainIntensity
		env.Preset = "CUSTOM"
	}
	if body.VisibilityM != nil {
		env.VisibilityM = *body.VisibilityM
	}
	if body.AmbientTempC != nil {
		env.AmbientTempC = *body.AmbientTempC
	}
	if body.GPSInterference != nil {
		env.GPSInterference = *body.GPSInterference
		env.Preset = "CUSTOM"
	}
	if body.NetworkInterference != nil {
		env.NetworkInterference = *body.NetworkInterference
		env.Preset = "CUSTOM"
	}
	if s.repo != nil && s.repo.Pool() != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		_, _ = s.repo.Pool().Exec(ctx, `
			INSERT INTO environment_state (id, preset, wind_speed_mps, wind_dir_deg, rain_intensity, visibility_m, ambient_temp_c, gps_interference, network_interference, updated_at)
			VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, NOW())
			ON CONFLICT (id) DO UPDATE SET
				preset = EXCLUDED.preset,
				wind_speed_mps = EXCLUDED.wind_speed_mps,
				wind_dir_deg = EXCLUDED.wind_dir_deg,
				rain_intensity = EXCLUDED.rain_intensity,
				visibility_m = EXCLUDED.visibility_m,
				ambient_temp_c = EXCLUDED.ambient_temp_c,
				gps_interference = EXCLUDED.gps_interference,
				network_interference = EXCLUDED.network_interference,
				updated_at = NOW()
		`, env.Preset, env.WindSpeedMPS, env.WindDirDeg, env.RainIntensity, env.VisibilityM, env.AmbientTempC, env.GPSInterference, env.NetworkInterference)
	}
	if s.natsConn != nil {
		if raw, err := json.Marshal(env); err == nil {
			_ = s.natsConn.Publish("aeropulse.sim.environment", raw)
		}
	}
	writeJSON(w, http.StatusOK, env)
}

func (s *Server) handleInjectFault(w http.ResponseWriter, r *http.Request) {
	var cmd simulator.FaultCommand
	if err := json.NewDecoder(r.Body).Decode(&cmd); err != nil || cmd.DroneID == "" || cmd.FaultType == "" {
		writeError(w, http.StatusBadRequest, "drone_id and fault_type are required")
		return
	}
	if s.natsConn != nil {
		if raw, err := json.Marshal(cmd); err == nil {
			_ = s.natsConn.Publish("aeropulse.sim.fault", raw)
		}
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"status":     "fault_dispatched",
		"drone_id":   cmd.DroneID,
		"fault_type": cmd.FaultType,
	})
}

func (s *Server) handleSimControl(w http.ResponseWriter, r *http.Request) {
	var cmd simulator.SimControlCommand
	if err := json.NewDecoder(r.Body).Decode(&cmd); err != nil || cmd.Action == "" {
		writeError(w, http.StatusBadRequest, "action is required")
		return
	}
	cmd.Action = strings.ToUpper(cmd.Action)
	if s.natsConn != nil {
		if raw, err := json.Marshal(cmd); err == nil {
			_ = s.natsConn.Publish("aeropulse.sim.control", raw)
		}
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"status": "control_dispatched",
		"action": cmd.Action,
		"speed":  cmd.Speed,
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

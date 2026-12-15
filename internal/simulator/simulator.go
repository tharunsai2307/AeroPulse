package simulator

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"math/rand/v2"
	"sync"
	"sync/atomic"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/config"
	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

// Stats tracks live simulator counters.
type Stats struct {
	Generated    atomic.Int64
	Published    atomic.Int64
	Errors       atomic.Int64
	OutOfOrder   atomic.Int64
	BatteryDrops atomic.Int64
	Disconnects  atomic.Int64
	ActiveDrones atomic.Int64
}

// FaultCommand is sent over NATS to inject a controllable failure on a drone.
type FaultCommand struct {
	DroneID   string `json:"drone_id"`
	FaultType string `json:"fault_type"`
}

// SimControlCommand controls global simulator playback (pause, resume, reset, speed).
type SimControlCommand struct {
	Action string  `json:"action"` // "PAUSE", "RESUME", "RESET", "SPEED"
	Speed  float64 `json:"speed,omitempty"`
}

// SimEventMessage is published to NATS when a simulation fault or lifecycle event occurs.
type SimEventMessage struct {
	DroneID     string    `json:"drone_id"`
	EventType   string    `json:"event_type"`
	Severity    string    `json:"severity"`
	Description string    `json:"description"`
	ActionTaken string    `json:"action_taken"`
	OccurredAt  time.Time `json:"occurred_at"`
}

var droneModels = []string{
	"AeroPulse-X4",
	"Surveyor-Pro",
	"HeavyLift-M8",
	"SAR-Scout",
}

// Fleet runs virtual drones concurrently and publishes telemetry to NATS JetStream.
type Fleet struct {
	cfg    config.SimulatorConfig
	nc     *nats.Conn
	js     jetstream.JetStream
	logger *slog.Logger
	stats  Stats

	envMu sync.RWMutex
	env   Environment

	paused   atomic.Bool
	speedMul atomic.Int64 // stored as speed * 100 (e.g. 100 = 1.0x)
	resetSeq atomic.Int64

	ctrlMu      sync.RWMutex
	faultChans  map[string]chan FaultCommand
	missionChs  map[string]chan MissionPlan
}

// NewFleet creates a new scenario-driven drone fleet simulator.
func NewFleet(cfg config.SimulatorConfig, nc *nats.Conn, js jetstream.JetStream, logger *slog.Logger) *Fleet {
	f := &Fleet{
		cfg:        cfg,
		nc:         nc,
		js:         js,
		logger:     logger,
		env:        PresetEnvironment("NORMAL"),
		faultChans: make(map[string]chan FaultCommand, cfg.DroneCount),
		missionChs: make(map[string]chan MissionPlan, cfg.DroneCount),
	}
	f.speedMul.Store(100)
	return f
}

// Stats returns a pointer to the atomic simulator statistics.
func (f *Fleet) Stats() *Stats {
	return &f.stats
}

// Run starts all virtual drone goroutines and blocks until ctx is cancelled or duration elapses.
func (f *Fleet) Run(ctx context.Context) error {
	runCtx := ctx
	var cancel context.CancelFunc
	if f.cfg.Duration > 0 {
		runCtx, cancel = context.WithTimeout(ctx, f.cfg.Duration)
		defer cancel()
	}

	// Pre-allocate per-drone control channels before launching goroutines.
	for i := 0; i < f.cfg.DroneCount; i++ {
		id := fmt.Sprintf("drone-%03d", i+1)
		f.faultChans[id] = make(chan FaultCommand, 8)
		f.missionChs[id] = make(chan MissionPlan, 4)
	}

	f.subscribeControlSubjects(runCtx)

	var wg sync.WaitGroup
	wg.Add(f.cfg.DroneCount)

	tickInterval := time.Second / time.Duration(f.cfg.FrequencyHz)
	stagger := tickInterval / time.Duration(max(f.cfg.DroneCount, 1))

	for i := 0; i < f.cfg.DroneCount; i++ {
		droneIdx := i
		go func() {
			defer wg.Done()
			if stagger > 0 {
				select {
				case <-time.After(time.Duration(droneIdx) * stagger):
				case <-runCtx.Done():
					return
				}
			}
			f.runDrone(runCtx, droneIdx)
		}()
	}

	wg.Add(1)
	go func() {
		defer wg.Done()
		f.reportLoop(runCtx)
	}()

	wg.Wait()

	select {
	case <-f.js.PublishAsyncComplete():
	case <-time.After(3 * time.Second):
	}

	f.logger.Info("simulator stopped",
		slog.Int64("generated", f.stats.Generated.Load()),
		slog.Int64("published", f.stats.Published.Load()),
		slog.Int64("errors", f.stats.Errors.Load()),
		slog.Int64("out_of_order", f.stats.OutOfOrder.Load()),
		slog.Int64("battery_drops", f.stats.BatteryDrops.Load()),
		slog.Int64("disconnects", f.stats.Disconnects.Load()),
	)
	return nil
}

func (f *Fleet) subscribeControlSubjects(ctx context.Context) {
	nc := f.nc
	if nc == nil {
		return
	}

	subEnv, err := nc.Subscribe("aeropulse.sim.environment", func(msg *nats.Msg) {
		var next Environment
		if err := json.Unmarshal(msg.Data, &next); err == nil {
			f.envMu.Lock()
			f.env = next
			f.envMu.Unlock()
			f.logger.Info("updated simulation environment", slog.String("preset", next.Preset))
		}
	})
	if err == nil {
		go func() {
			<-ctx.Done()
			_ = subEnv.Unsubscribe()
		}()
	}

	subFault, err := nc.Subscribe("aeropulse.sim.fault", func(msg *nats.Msg) {
		var cmd FaultCommand
		if err := json.Unmarshal(msg.Data, &cmd); err == nil {
			f.ctrlMu.RLock()
			ch := f.faultChans[cmd.DroneID]
			f.ctrlMu.RUnlock()
			if ch != nil {
				select {
				case ch <- cmd:
				default:
				}
			}
		}
	})
	if err == nil {
		go func() {
			<-ctx.Done()
			_ = subFault.Unsubscribe()
		}()
	}

	subMission, err := nc.Subscribe("aeropulse.sim.mission", func(msg *nats.Msg) {
		var plan MissionPlan
		if err := json.Unmarshal(msg.Data, &plan); err == nil {
			f.ctrlMu.RLock()
			ch := f.missionChs[plan.DroneID]
			f.ctrlMu.RUnlock()
			if ch != nil {
				select {
				case ch <- plan:
				default:
				}
			}
		}
	})
	if err == nil {
		go func() {
			<-ctx.Done()
			_ = subMission.Unsubscribe()
		}()
	}

	subCtrl, err := nc.Subscribe("aeropulse.sim.control", func(msg *nats.Msg) {
		var ctrl SimControlCommand
		if err := json.Unmarshal(msg.Data, &ctrl); err != nil {
			return
		}
		switch ctrl.Action {
		case "PAUSE":
			f.paused.Store(true)
			f.emitEvent("fleet", "SIM_PAUSED", "INFO", "Simulation paused by operator", "PAUSED")
		case "RESUME":
			f.paused.Store(false)
			f.emitEvent("fleet", "SIM_RESUMED", "INFO", "Simulation resumed by operator", "RESUMED")
		case "RESET":
			f.paused.Store(false)
			f.speedMul.Store(100)
			f.resetSeq.Add(1)
			f.emitEvent("fleet", "SIM_RESET", "INFO", "Simulation fleet state reset to nominal", "RESET")
		case "SPEED":
			if ctrl.Speed >= 0.25 && ctrl.Speed <= 4.0 {
				f.speedMul.Store(int64(ctrl.Speed * 100))
				f.emitEvent("fleet", "SIM_SPEED", "INFO", fmt.Sprintf("Simulation speed set to %.2fx", ctrl.Speed), "SPEED_UPDATED")
			}
		}
	})
	if err == nil {
		go func() {
			<-ctx.Done()
			_ = subCtrl.Unsubscribe()
		}()
	}
}

func (f *Fleet) getEnv() Environment {
	f.envMu.RLock()
	defer f.envMu.RUnlock()
	return f.env
}

func (f *Fleet) emitEvent(droneID, eventType, severity, desc, action string) {
	nc := f.nc
	if nc == nil {
		return
	}
	evt := SimEventMessage{
		DroneID:     droneID,
		EventType:   eventType,
		Severity:    severity,
		Description: desc,
		ActionTaken: action,
		OccurredAt:  time.Now().UTC(),
	}
	if raw, err := json.Marshal(evt); err == nil {
		_ = nc.Publish("aeropulse.sim.events", raw)
	}
}

type droneState struct {
	id                 string
	model              string
	homeLat            float64
	homeLon            float64
	lat                float64
	lon                float64
	headingDeg         float64
	altitudeM          float64
	velocityMPS        float64
	batteryPct         float64
	remainingFlightSec int
	gpsSignalPct       float64
	networkSignalPct   float64
	motorHealthPct     float64
	sensorHealthPct    float64
	internalTempC      float64
	flightState        telemetry.FlightState
	mission            MissionPlan
	waypointIdx        int
	missionSeq         int
	stateTicks         int
	lastEventNS        int64
}

func (f *Fleet) runDrone(ctx context.Context, idx int) {
	rng := rand.New(rand.NewPCG(uint64(f.cfg.Seed)+uint64(idx)*7919, uint64(idx+1)*104729))

	id := fmt.Sprintf("drone-%03d", idx+1)
	homeLat := 37.7749 + (rng.Float64()-0.5)*0.06
	homeLon := -122.4194 + (rng.Float64()-0.5)*0.06

	state := droneState{
		id:                 id,
		model:              droneModels[idx%len(droneModels)],
		homeLat:            homeLat,
		homeLon:            homeLon,
		lat:                homeLat,
		lon:                homeLon,
		headingDeg:         rng.Float64() * 360.0,
		altitudeM:          0,
		velocityMPS:        0,
		batteryPct:         75.0 + rng.Float64()*25.0,
		remainingFlightSec: 1800,
		gpsSignalPct:       98.0,
		networkSignalPct:   99.0,
		motorHealthPct:     98.0 + rng.Float64()*2.0,
		sensorHealthPct:    98.0 + rng.Float64()*2.0,
		internalTempC:      24.0,
		flightState:        telemetry.StateGrounded,
		missionSeq:         1,
		stateTicks:         rng.IntN(30),
	}
	state.mission = GenerateMission(id, state.missionSeq, homeLat, homeLon, "", rng)

	subject := fmt.Sprintf("%s.%s", f.cfg.NATSSubjectRoot, state.id)
	interval := time.Second / time.Duration(f.cfg.FrequencyHz)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	faultCh := f.faultChans[id]
	missionCh := f.missionChs[id]
	lastReset := f.resetSeq.Load()

	f.stats.ActiveDrones.Add(1)
	connected := true
	defer func() {
		if connected {
			f.stats.ActiveDrones.Add(-1)
		}
	}()

	for {
		select {
		case <-ctx.Done():
			return
		case cmd := <-faultCh:
			f.applyFault(&state, cmd)
			if cmd.FaultType == "COMM_LOSS" {
				connected = false
				f.stats.ActiveDrones.Add(-1)
				f.stats.Disconnects.Add(1)
				select {
				case <-time.After(f.cfg.ReconnectAfter):
					connected = true
					f.stats.ActiveDrones.Add(1)
					f.emitEvent(state.id, "CONNECTION_RESTORED", "INFO", "Communication link restored", "RESUMED_TELEMETRY")
				case <-ctx.Done():
					return
				}
			}
		case plan := <-missionCh:
			state.mission = plan
			state.waypointIdx = 0
			if state.flightState == telemetry.StateGrounded || state.flightState == telemetry.StateCharging {
				if next, err := Transition(state.flightState, telemetry.StatePreflightCheck); err == nil {
					state.flightState = next
					state.stateTicks = 0
				}
			} else if CanTransition(state.flightState, telemetry.StateCruising) {
				state.flightState = telemetry.StateCruising
				state.stateTicks = 0
			}
		case <-ticker.C:
		}

		// Probabilistic mid-flight disconnection anomaly
		if f.cfg.DisconnectProb > 0 && rng.Float64() < f.cfg.DisconnectProb {
			connected = false
			f.stats.ActiveDrones.Add(-1)
			f.stats.Disconnects.Add(1)
			f.emitEvent(state.id, "COMM_LOSS", "WARNING", "Simulated mid-flight telemetry link drop", "AWAITING_RECONNECT")

			select {
			case <-time.After(f.cfg.ReconnectAfter):
				connected = true
				f.stats.ActiveDrones.Add(1)
				f.emitEvent(state.id, "CONNECTION_RESTORED", "INFO", "Telemetry link re-established", "RESUMED_TELEMETRY")
			case <-ctx.Done():
				return
			}
			continue
		}

		if f.cfg.JitterMax > 0 {
			jitter := time.Duration(rng.Int64N(int64(f.cfg.JitterMax)))
			if jitter > 0 {
				select {
				case <-time.After(jitter):
				case <-ctx.Done():
					return
				}
			}
		}

		if curReset := f.resetSeq.Load(); curReset != lastReset {
			lastReset = curReset
			state.lat = homeLat
			state.lon = homeLon
			state.altitudeM = 0
			state.velocityMPS = 0
			state.batteryPct = 95.0
			state.motorHealthPct = 100.0
			state.sensorHealthPct = 100.0
			state.gpsSignalPct = 98.0
			state.networkSignalPct = 99.0
			state.internalTempC = 24.0
			state.flightState = telemetry.StateGrounded
			state.stateTicks = 0
		}

		if f.paused.Load() {
			continue
		}

		speedFactor := float64(f.speedMul.Load()) / 100.0
		if speedFactor <= 0 {
			speedFactor = 1.0
		}
		effectiveDT := time.Duration(float64(interval) * speedFactor)
		f.advancePhysics(&state, rng, effectiveDT)

		tsNS := time.Now().UTC().UnixNano()
		if state.lastEventNS > 0 && f.cfg.OutOfOrderProb > 0 && rng.Float64() < f.cfg.OutOfOrderProb {
			lag := time.Duration(200+rng.IntN(1600)) * time.Millisecond
			tsNS = state.lastEventNS - lag.Nanoseconds()
			f.stats.OutOfOrder.Add(1)
		} else {
			state.lastEventNS = tsNS
		}

		pkt := telemetry.Packet{
			DroneID:            state.id,
			Model:              state.model,
			TimestampNS:        tsNS,
			Lat:                state.lat,
			Lon:                state.lon,
			AltitudeM:          math.Round(state.altitudeM*100) / 100,
			VelocityMPS:        math.Round(state.velocityMPS*100) / 100,
			HeadingDeg:         math.Round(state.headingDeg*10) / 10,
			BatteryPct:         math.Round(state.batteryPct*100) / 100,
			RemainingFlightSec: state.remainingFlightSec,
			GPSSignalPct:       math.Round(state.gpsSignalPct*10) / 10,
			NetworkSignalPct:   math.Round(state.networkSignalPct*10) / 10,
			MotorHealthPct:     math.Round(state.motorHealthPct*10) / 10,
			SensorHealthPct:    math.Round(state.sensorHealthPct*10) / 10,
			InternalTempC:      math.Round(state.internalTempC*10) / 10,
			FlightMode:         ToFlightMode(state.flightState),
			FlightState:        state.flightState,
			MissionID:          state.mission.MissionID,
			MissionType:        string(state.mission.MissionType),
		}

		payload, err := json.Marshal(pkt)
		if err != nil {
			f.stats.Errors.Add(1)
			continue
		}

		f.stats.Generated.Add(1)
		if _, err := f.js.PublishAsync(subject, payload); err != nil {
			f.stats.Errors.Add(1)
			continue
		}
		f.stats.Published.Add(1)
	}
}

func (f *Fleet) applyFault(s *droneState, cmd FaultCommand) {
	switch cmd.FaultType {
	case "GPS_DEGRADATION":
		s.gpsSignalPct = 32.0
		if next, err := Transition(s.flightState, telemetry.StateHovering); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "GPS_DEGRADATION", "WARNING", "GPS signal degraded to 32%", "HOVERING_HOLD")
	case "COMM_LOSS":
		f.emitEvent(s.id, "COMM_LOSS", "CRITICAL", "Injected communication link loss", "DISCONNECTED_AUTONOMOUS_HOLD")
	case "BATTERY_DEGRADATION":
		s.batteryPct = 11.5
		f.stats.BatteryDrops.Add(1)
		if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "BATTERY_DEGRADATION", "CRITICAL", "Sudden battery cell voltage drop (<15%)", "RETURNING_HOME")
	case "MOTOR_FAILURE":
		s.motorHealthPct = 42.0
		if next, err := Transition(s.flightState, telemetry.StateEmergency); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "MOTOR_FAILURE", "CRITICAL", "Motor efficiency dropped to 42%", "EMERGENCY_LANDING")
	case "SENSOR_MALFUNCTION":
		s.sensorHealthPct = 48.0
		if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "SENSOR_MALFUNCTION", "WARNING", "IMU/barometer sensor drift detected", "RETURNING_HOME")
	case "OVERHEATING":
		s.internalTempC = 78.5
		if next, err := Transition(s.flightState, telemetry.StateHovering); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "OVERHEATING", "CRITICAL", "Internal ESC temperature exceeded 75°C", "THROTTLE_REDUCTION_HOVER")
	case "GEOFENCE_VIOLATION":
		s.lat += 0.045
		if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "GEOFENCE_VIOLATION", "CRITICAL", "Aircraft breached operational geofence boundary", "FORCED_RTL")
	}
}

func (f *Fleet) advancePhysics(s *droneState, rng *rand.Rand, dt time.Duration) {
	sec := dt.Seconds()
	s.stateTicks++
	env := f.getEnv()

	// Environmental RF signal effects + gradual recovery
	targetGPS := math.Max(15.0, 100.0*(1.0-env.GPSInterference)-rng.Float64()*2.0)
	targetNet := math.Max(15.0, 100.0*(1.0-env.NetworkInterference)-rng.Float64()*2.0)
	s.gpsSignalPct += (targetGPS - s.gpsSignalPct) * 0.08
	s.networkSignalPct += (targetNet - s.networkSignalPct) * 0.08

	// Sudden battery drop anomaly (<15%) during active flight
	if s.flightState != telemetry.StateGrounded &&
		s.flightState != telemetry.StateCharging &&
		s.batteryPct >= 15.0 &&
		f.cfg.BatteryDropProb > 0 &&
		rng.Float64() < f.cfg.BatteryDropProb {
		s.batteryPct = 9.0 + rng.Float64()*5.0
		f.stats.BatteryDrops.Add(1)
		if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
			s.flightState = next
			s.stateTicks = 0
		}
		f.emitEvent(s.id, "BATTERY_DEGRADATION", "CRITICAL", fmt.Sprintf("Sudden battery drop to %.1f%%", s.batteryPct), "RETURNING_HOME")
	}

	// Internal temperature dynamics
	loadFactor := s.velocityMPS / 15.0
	targetTemp := env.AmbientTempC + 12.0 + loadFactor*18.0
	s.internalTempC += (targetTemp - s.internalTempC) * 0.03

	// State machine progression
	switch s.flightState {
	case telemetry.StateGrounded:
		s.velocityMPS = 0
		s.altitudeM = 0
		if s.batteryPct < 85.0 {
			if next, err := Transition(s.flightState, telemetry.StateCharging); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		} else if s.stateTicks >= 20 {
			if next, err := Transition(s.flightState, telemetry.StatePreflightCheck); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateCharging:
		s.velocityMPS = 0
		s.altitudeM = 0
		s.batteryPct = min(100.0, s.batteryPct+3.5*sec)
		s.motorHealthPct = min(100.0, s.motorHealthPct+0.5*sec)
		s.sensorHealthPct = min(100.0, s.sensorHealthPct+0.5*sec)
		if s.batteryPct >= 95.0 {
			s.missionSeq++
			s.mission = GenerateMission(s.id, s.missionSeq, s.homeLat, s.homeLon, "", rng)
			s.waypointIdx = 0
			if next, err := Transition(s.flightState, telemetry.StatePreflightCheck); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StatePreflightCheck:
		s.velocityMPS = 0
		s.altitudeM = 0
		if s.stateTicks >= 15 && s.gpsSignalPct > 50 && s.motorHealthPct > 70 {
			if next, err := Transition(s.flightState, telemetry.StateTakingOff); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateTakingOff:
		s.altitudeM = min(25.0, s.altitudeM+6.0*sec)
		s.velocityMPS = min(4.0, s.velocityMPS+2.0*sec)
		if s.altitudeM >= 20.0 {
			if next, err := Transition(s.flightState, telemetry.StateClimbing); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateClimbing:
		targetAlt := s.mission.MinAltitudeM + 20.0
		s.altitudeM = min(targetAlt, s.altitudeM+7.5*sec)
		s.velocityMPS = min(10.0, s.velocityMPS+1.5*sec)
		if s.altitudeM >= targetAlt-1.0 {
			if next, err := Transition(s.flightState, telemetry.StateCruising); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateCruising:
		s.navigateTowardWaypoint(s.mission.Waypoints[0], 13.0, env, sec)
		if s.stateTicks >= 30 || s.distanceTo(s.mission.Waypoints[0]) < 25.0 {
			if next, err := Transition(s.flightState, telemetry.StateMissionExecution); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateHovering:
		s.velocityMPS = max(0.0, s.velocityMPS-4.0*sec)
		if s.stateTicks >= 40 && s.gpsSignalPct > 60 && s.internalTempC < 65 {
			if next, err := Transition(s.flightState, telemetry.StateMissionExecution); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		} else if s.stateTicks >= 80 {
			if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateMissionExecution:
		if s.waypointIdx >= len(s.mission.Waypoints) {
			if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
			break
		}
		wp := s.mission.Waypoints[s.waypointIdx]
		s.navigateTowardWaypoint(wp, 12.5, env, sec)
		if s.distanceTo(wp) < 20.0 {
			s.waypointIdx++
		}
		if s.batteryPct < 22.0 {
			if next, err := Transition(s.flightState, telemetry.StateReturningHome); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateReturningHome:
		home := Waypoint{Lat: s.homeLat, Lon: s.homeLon, AltitudeM: 45.0}
		s.navigateTowardWaypoint(home, 11.5, env, sec)
		if s.distanceTo(home) < 25.0 {
			if next, err := Transition(s.flightState, telemetry.StateLanding); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateLanding:
		s.velocityMPS = max(0.0, s.velocityMPS-3.0*sec)
		s.altitudeM = max(0.0, s.altitudeM-5.5*sec)
		if s.altitudeM <= 0.3 {
			s.altitudeM = 0
			s.velocityMPS = 0
			if next, err := Transition(s.flightState, telemetry.StateCharging); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}

	case telemetry.StateEmergency:
		s.velocityMPS = max(0.0, s.velocityMPS-5.0*sec)
		s.altitudeM = max(0.0, s.altitudeM-8.0*sec)
		if s.altitudeM <= 0.3 {
			s.altitudeM = 0
			s.velocityMPS = 0
			if next, err := Transition(s.flightState, telemetry.StateGrounded); err == nil {
				s.flightState = next
				s.stateTicks = 0
			}
		}
	}

	// Dynamic battery consumption based on flight state, wind, rain, and temperature
	drainPerSec := 0.01
	if s.altitudeM > 0 {
		windPenalty := 1.0 + (env.WindSpeedMPS * 0.025)
		rainPenalty := 1.0 + (env.RainIntensity * 0.18)
		tempPenalty := 1.0
		if env.AmbientTempC < 10.0 {
			tempPenalty = 1.15
		}
		baseDraw := 0.08 + (s.velocityMPS * 0.008)
		drainPerSec = baseDraw * windPenalty * rainPenalty * tempPenalty
		s.batteryPct = max(0.0, s.batteryPct-drainPerSec*sec)
	}
	if drainPerSec > 0 {
		s.remainingFlightSec = int(s.batteryPct / drainPerSec)
	}
}

func (s *droneState) navigateTowardWaypoint(wp Waypoint, cruiseSpeed float64, env Environment, sec float64) {
	dLatM := (wp.Lat - s.lat) * 111320.0
	dLonM := (wp.Lon - s.lon) * (111320.0 * math.Cos(s.lat*math.Pi/180.0))
	bearingRad := math.Atan2(dLonM, dLatM)
	s.headingDeg = math.Mod(bearingRad*180.0/math.Pi+360.0, 360.0)

	// Wind headwind/tailwind component
	windRad := env.WindDirDeg * math.Pi / 180.0
	headwind := env.WindSpeedMPS * math.Cos(bearingRad-windRad)
	effectiveSpeed := max(3.5, cruiseSpeed-0.35*headwind)
	s.velocityMPS = effectiveSpeed

	stepM := effectiveSpeed * sec
	s.lat += (stepM * math.Cos(bearingRad)) / 111320.0
	s.lon += (stepM * math.Sin(bearingRad)) / (111320.0 * math.Cos(s.lat*math.Pi/180.0))
	s.altitudeM += (wp.AltitudeM - s.altitudeM) * min(1.0, 0.5*sec)
}

func (s *droneState) distanceTo(wp Waypoint) float64 {
	dLatM := (wp.Lat - s.lat) * 111320.0
	dLonM := (wp.Lon - s.lon) * (111320.0 * math.Cos(s.lat*math.Pi/180.0))
	return math.Hypot(dLatM, dLonM)
}

func (f *Fleet) reportLoop(ctx context.Context) {
	ticker := time.NewTicker(f.cfg.ReportInterval)
	defer ticker.Stop()

	var lastPublished int64
	lastTime := time.Now()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			cur := f.stats.Published.Load()
			elapsed := now.Sub(lastTime).Seconds()
			rate := 0.0
			if elapsed > 0 {
				rate = float64(cur-lastPublished) / elapsed
			}
			lastPublished = cur
			lastTime = now

			f.logger.Info("simulator stats",
				slog.Int64("active_drones", f.stats.ActiveDrones.Load()),
				slog.Int64("generated", f.stats.Generated.Load()),
				slog.Int64("published", cur),
				slog.Float64("rate_msg_per_sec", math.Round(rate*10)/10),
				slog.Int64("errors", f.stats.Errors.Load()),
				slog.Int64("out_of_order", f.stats.OutOfOrder.Load()),
				slog.Int64("battery_drops", f.stats.BatteryDrops.Load()),
				slog.Int64("disconnects", f.stats.Disconnects.Load()),
			)
		}
	}
}

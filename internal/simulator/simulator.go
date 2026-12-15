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
	"github.com/nats-io/nats.go/jetstream"
)

// Stats tracks live simulator counters.
type Stats struct {
	Generated     atomic.Int64
	Published     atomic.Int64
	Errors        atomic.Int64
	OutOfOrder    atomic.Int64
	BatteryDrops  atomic.Int64
	Disconnects   atomic.Int64
	ActiveDrones  atomic.Int64
}

// Fleet runs virtual drones concurrently and publishes telemetry to NATS JetStream.
type Fleet struct {
	cfg    config.SimulatorConfig
	js     jetstream.JetStream
	logger *slog.Logger
	stats  Stats
}

// NewFleet creates a new drone fleet simulator.
func NewFleet(cfg config.SimulatorConfig, js jetstream.JetStream, logger *slog.Logger) *Fleet {
	return &Fleet{
		cfg:    cfg,
		js:     js,
		logger: logger,
	}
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

	var wg sync.WaitGroup
	wg.Add(f.cfg.DroneCount)

	// Stagger initial drone startup slightly over one tick interval to avoid thundering herd.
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

	// Periodic stats reporter.
	wg.Add(1)
	go func() {
		defer wg.Done()
		f.reportLoop(runCtx)
	}()

	wg.Wait()

	// Wait briefly for pending async JetStream acks before returning.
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

type droneState struct {
	id          string
	lat         float64
	lon         float64
	headingRad  float64
	altitudeM   float64
	velocityMPS float64
	batteryPct  float64
	mode        telemetry.FlightMode
	modeTicks   int
	lastEventNS int64
}

func (f *Fleet) runDrone(ctx context.Context, idx int) {
	// Per-drone deterministic PRNG (zero lock contention).
	rng := rand.New(rand.NewPCG(uint64(f.cfg.Seed)+uint64(idx)*7919, uint64(idx+1)*104729))

	state := droneState{
		id:          fmt.Sprintf("drone-%03d", idx+1),
		lat:         37.7749 + (rng.Float64()-0.5)*0.08,
		lon:         -122.4194 + (rng.Float64()-0.5)*0.08,
		headingRad:  rng.Float64() * 2 * math.Pi,
		altitudeM:   0,
		velocityMPS: 0,
		batteryPct:  75.0 + rng.Float64()*25.0,
		mode:        telemetry.FlightModeIDLE,
		modeTicks:   rng.IntN(30),
	}

	subject := fmt.Sprintf("%s.%s", f.cfg.NATSSubjectRoot, state.id)
	interval := time.Second / time.Duration(f.cfg.FrequencyHz)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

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
		case <-ticker.C:
		}

		// Simulate mid-flight disconnection and subsequent recovery.
		if f.cfg.DisconnectProb > 0 && rng.Float64() < f.cfg.DisconnectProb {
			connected = false
			f.stats.ActiveDrones.Add(-1)
			f.stats.Disconnects.Add(1)
			f.logger.Debug("drone disconnected", slog.String("drone_id", state.id))

			select {
			case <-time.After(f.cfg.ReconnectAfter):
				connected = true
				f.stats.ActiveDrones.Add(1)
				f.logger.Debug("drone reconnected", slog.String("drone_id", state.id))
			case <-ctx.Done():
				return
			}
			continue
		}

		// Optional transmission jitter (capped to avoid drifting below target rate).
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

		f.advanceState(&state, rng, interval)

		tsNS := time.Now().UTC().UnixNano()
		if state.lastEventNS > 0 && f.cfg.OutOfOrderProb > 0 && rng.Float64() < f.cfg.OutOfOrderProb {
			// Emit an older timestamp (200ms..1800ms behind) to simulate out-of-order delivery.
			lag := time.Duration(200+rng.IntN(1600)) * time.Millisecond
			tsNS = state.lastEventNS - lag.Nanoseconds()
			f.stats.OutOfOrder.Add(1)
		} else {
			state.lastEventNS = tsNS
		}

		pkt := telemetry.Packet{
			DroneID:     state.id,
			TimestampNS: tsNS,
			Lat:         state.lat,
			Lon:         state.lon,
			AltitudeM:   math.Round(state.altitudeM*100) / 100,
			VelocityMPS: math.Round(state.velocityMPS*100) / 100,
			BatteryPct:  math.Round(state.batteryPct*100) / 100,
			FlightMode:  state.mode,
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

func (f *Fleet) advanceState(s *droneState, rng *rand.Rand, dt time.Duration) {
	sec := dt.Seconds()
	s.modeTicks++

	// Sudden battery drop anomaly (<15%) during flight.
	if s.mode != telemetry.FlightModeIDLE && s.batteryPct >= 15.0 && f.cfg.BatteryDropProb > 0 && rng.Float64() < f.cfg.BatteryDropProb {
		s.batteryPct = 8.0 + rng.Float64()*6.5
		s.mode = telemetry.FlightModeRTL
		s.modeTicks = 0
		f.stats.BatteryDrops.Add(1)
	}

	switch s.mode {
	case telemetry.FlightModeIDLE:
		s.velocityMPS = 0
		s.altitudeM = 0
		// Recharge on ground before next flight.
		s.batteryPct = min(100.0, s.batteryPct+2.5*sec)
		if s.modeTicks >= 50 && s.batteryPct >= 80.0 {
			s.mode = telemetry.FlightModeTAKEOFF
			s.modeTicks = 0
		}

	case telemetry.FlightModeTAKEOFF:
		s.altitudeM = min(120.0, s.altitudeM+8.0*sec)
		s.velocityMPS = min(6.0, s.velocityMPS+2.0*sec)
		s.batteryPct = max(0.0, s.batteryPct-0.18*sec)
		if s.altitudeM >= 80.0 || s.modeTicks >= 120 {
			s.mode = telemetry.FlightModeMISSION
			s.modeTicks = 0
		}

	case telemetry.FlightModeMISSION:
		s.headingRad += (rng.Float64() - 0.5) * 0.15
		targetAlt := 100.0 + 20.0*math.Sin(float64(s.modeTicks)*0.05)
		s.altitudeM += (targetAlt - s.altitudeM) * 0.1
		s.velocityMPS = 12.0 + rng.Float64()*4.0
		s.batteryPct = max(0.0, s.batteryPct-0.15*sec)
		if s.batteryPct < 20.0 || s.modeTicks >= 600 {
			s.mode = telemetry.FlightModeRTL
			s.modeTicks = 0
		}

	case telemetry.FlightModeRTL:
		s.velocityMPS = 10.0
		s.altitudeM = max(0.0, s.altitudeM-6.0*sec)
		s.batteryPct = max(0.0, s.batteryPct-0.12*sec)
		if s.altitudeM <= 0.5 {
			s.altitudeM = 0
			s.velocityMPS = 0
			s.mode = telemetry.FlightModeIDLE
			s.modeTicks = 0
		}
	}

	// Update lat/lon based on velocity and heading (~111,320m per degree latitude).
	if s.velocityMPS > 0 {
		dist := s.velocityMPS * sec
		dLat := (dist * math.Cos(s.headingRad)) / 111320.0
		dLon := (dist * math.Sin(s.headingRad)) / (111320.0 * math.Cos(s.lat*math.Pi/180.0))
		s.lat += dLat
		s.lon += dLon
	}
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

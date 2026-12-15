package livestate

import (
	"context"
	"fmt"
	"hash/fnv"
	"sort"
	"sync"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
)

const (
	StatusActive  = "ACTIVE"
	StatusOffline = "OFFLINE"
	numShards     = 16
)

// DroneState represents the latest known state of a single drone.
type DroneState struct {
	DroneID            string                `json:"drone_id"`
	Model              string                `json:"model,omitempty"`
	Lat                float64               `json:"lat"`
	Lon                float64               `json:"lon"`
	AltitudeM          float64               `json:"altitude_m"`
	VelocityMPS        float64               `json:"velocity_mps"`
	HeadingDeg         float64               `json:"heading_deg"`
	BatteryPct         float64               `json:"battery_pct"`
	RemainingFlightSec int                   `json:"remaining_flight_sec"`
	GPSSignalPct       float64               `json:"gps_signal_pct"`
	NetworkSignalPct   float64               `json:"network_signal_pct"`
	MotorHealthPct     float64               `json:"motor_health_pct"`
	SensorHealthPct    float64               `json:"sensor_health_pct"`
	InternalTempC      float64               `json:"internal_temp_c"`
	FlightMode         telemetry.FlightMode  `json:"flight_mode"`
	FlightState        telemetry.FlightState `json:"flight_state,omitempty"`
	MissionID          string                `json:"mission_id,omitempty"`
	MissionType        string                `json:"mission_type,omitempty"`
	LastEventNS        int64                 `json:"last_event_ns"`
	LastSeen           time.Time             `json:"last_seen"`
	Status             string                `json:"status"`
	FlightID           string                `json:"flight_id,omitempty"`
	flightSeq          uint64
}

type shard struct {
	mu     sync.RWMutex
	drones map[string]*DroneState
}

// Manager maintains concurrent in-memory live state for all drones using sharded locks.
type Manager struct {
	shards         [numShards]shard
	offlineTimeout time.Duration
	onStatusChange func(droneID, flightID, newStatus string, batteryPct float64)
}

// NewManager creates a new live-state manager with the given offline expiration timeout.
func NewManager(offlineTimeout time.Duration) *Manager {
	m := &Manager{
		offlineTimeout: offlineTimeout,
	}
	for i := range m.shards {
		m.shards[i].drones = make(map[string]*DroneState)
	}
	return m
}

// SetStatusChangeHandler registers a callback invoked when a drone transitions between ACTIVE and OFFLINE.
func (m *Manager) SetStatusChangeHandler(fn func(droneID, flightID, newStatus string, batteryPct float64)) {
	m.onStatusChange = fn
}

func (m *Manager) getShard(droneID string) *shard {
	h := fnv.New32a()
	_, _ = h.Write([]byte(droneID))
	return &m.shards[h.Sum32()%numShards]
}

// Update applies a validated telemetry packet to the drone's live state.
// Stale out-of-order packets (TimestampNS < LastEventNS) do not overwrite newer telemetry fields,
// though server-side LastSeen and ACTIVE status are still refreshed.
func (m *Manager) Update(pkt telemetry.Packet, receivedAt time.Time) (state DroneState, isStale bool) {
	sh := m.getShard(pkt.DroneID)
	sh.mu.Lock()
	defer sh.mu.Unlock()

	existing, ok := sh.drones[pkt.DroneID]
	if !ok {
		st := &DroneState{
			DroneID:            pkt.DroneID,
			Model:              pkt.Model,
			Lat:                pkt.Lat,
			Lon:                pkt.Lon,
			AltitudeM:          pkt.AltitudeM,
			VelocityMPS:        pkt.VelocityMPS,
			HeadingDeg:         pkt.HeadingDeg,
			BatteryPct:         pkt.BatteryPct,
			RemainingFlightSec: pkt.RemainingFlightSec,
			GPSSignalPct:       pkt.GPSSignalPct,
			NetworkSignalPct:   pkt.NetworkSignalPct,
			MotorHealthPct:     pkt.MotorHealthPct,
			SensorHealthPct:    pkt.SensorHealthPct,
			InternalTempC:      pkt.InternalTempC,
			FlightMode:         pkt.FlightMode,
			FlightState:        pkt.FlightState,
			MissionID:          pkt.MissionID,
			MissionType:        pkt.MissionType,
			LastEventNS:        pkt.TimestampNS,
			LastSeen:           receivedAt,
			Status:             StatusActive,
			flightSeq:          1,
			FlightID:           fmt.Sprintf("%s-flight-1", pkt.DroneID),
		}
		sh.drones[pkt.DroneID] = st
		return *st, false
	}

	wasOffline := existing.Status == StatusOffline
	existing.LastSeen = receivedAt
	existing.Status = StatusActive

	// Prevent older out-of-order timestamps from overwriting newer live state.
	if pkt.TimestampNS < existing.LastEventNS {
		if wasOffline {
			existing.flightSeq++
			existing.FlightID = fmt.Sprintf("%s-flight-%d", pkt.DroneID, existing.flightSeq)
		}
		return *existing, true
	}

	// Identify new flight boundaries for alert deduplication:
	// 1. Reconnecting after being marked OFFLINE (>10s silence).
	// 2. Transitioning out of IDLE into TAKEOFF or MISSION.
	// 3. Battery recharged significantly from low (<20%) to healthy (>=50%).
	newFlight := wasOffline ||
		(existing.FlightMode == telemetry.FlightModeIDLE &&
			(pkt.FlightMode == telemetry.FlightModeTAKEOFF || pkt.FlightMode == telemetry.FlightModeMISSION)) ||
		(existing.BatteryPct < 20.0 && pkt.BatteryPct >= 50.0)

	if newFlight {
		existing.flightSeq++
		existing.FlightID = fmt.Sprintf("%s-flight-%d", pkt.DroneID, existing.flightSeq)
	}

	if wasOffline && m.onStatusChange != nil {
		go m.onStatusChange(pkt.DroneID, existing.FlightID, StatusActive, pkt.BatteryPct)
	}

	if pkt.Model != "" {
		existing.Model = pkt.Model
	}
	existing.Lat = pkt.Lat
	existing.Lon = pkt.Lon
	existing.AltitudeM = pkt.AltitudeM
	existing.VelocityMPS = pkt.VelocityMPS
	existing.HeadingDeg = pkt.HeadingDeg
	existing.BatteryPct = pkt.BatteryPct
	existing.RemainingFlightSec = pkt.RemainingFlightSec
	existing.GPSSignalPct = pkt.GPSSignalPct
	existing.NetworkSignalPct = pkt.NetworkSignalPct
	existing.MotorHealthPct = pkt.MotorHealthPct
	existing.SensorHealthPct = pkt.SensorHealthPct
	existing.InternalTempC = pkt.InternalTempC
	existing.FlightMode = pkt.FlightMode
	existing.FlightState = pkt.FlightState
	existing.MissionID = pkt.MissionID
	existing.MissionType = pkt.MissionType
	existing.LastEventNS = pkt.TimestampNS

	return *existing, false
}

// SweepOffline marks drones that have exceeded offlineTimeout without telemetry as OFFLINE
// and returns the current active and offline drone counts.
func (m *Manager) SweepOffline(now time.Time) (activeCount, offlineCount int) {
	for i := range m.shards {
		sh := &m.shards[i]
		sh.mu.Lock()
		for _, st := range sh.drones {
			if st.Status == StatusActive && now.Sub(st.LastSeen) > m.offlineTimeout {
				st.Status = StatusOffline
				if m.onStatusChange != nil {
					go m.onStatusChange(st.DroneID, st.FlightID, StatusOffline, st.BatteryPct)
				}
			}
			if st.Status == StatusActive {
				activeCount++
			} else {
				offlineCount++
			}
		}
		sh.mu.Unlock()
	}
	return activeCount, offlineCount
}

// StartOfflineSweeper runs SweepOffline periodically until ctx is cancelled.
func (m *Manager) StartOfflineSweeper(ctx context.Context, interval time.Duration, onCounts func(active, offline int)) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			active, offline := m.SweepOffline(now.UTC())
			if onCounts != nil {
				onCounts(active, offline)
			}
		}
	}
}

// ActiveDrones returns a sorted snapshot of all currently ACTIVE drones.
func (m *Manager) ActiveDrones() []DroneState {
	return m.filterDrones(func(st *DroneState) bool {
		return st.Status == StatusActive
	})
}

// AllDrones returns a sorted snapshot of all registered drones (ACTIVE and OFFLINE).
func (m *Manager) AllDrones() []DroneState {
	return m.filterDrones(func(_ *DroneState) bool {
		return true
	})
}

func (m *Manager) filterDrones(pred func(*DroneState) bool) []DroneState {
	result := make([]DroneState, 0, 128)
	for i := range m.shards {
		sh := &m.shards[i]
		sh.mu.RLock()
		for _, st := range sh.drones {
			if pred(st) {
				result = append(result, *st)
			}
		}
		sh.mu.RUnlock()
	}

	sort.Slice(result, func(i, j int) bool {
		return result[i].DroneID < result[j].DroneID
	})
	return result
}

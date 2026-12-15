package telemetry

import (
	"errors"
	"fmt"
	"math"
	"time"
)

// FlightMode represents the high-level operational mode (preserved for API compatibility).
type FlightMode string

const (
	FlightModeIDLE    FlightMode = "IDLE"
	FlightModeTAKEOFF FlightMode = "TAKEOFF"
	FlightModeMISSION FlightMode = "MISSION"
	FlightModeRTL     FlightMode = "RTL"
)

// FlightState represents the detailed 11-state autonomous flight lifecycle.
type FlightState string

const (
	StateGrounded         FlightState = "GROUNDED"
	StatePreflightCheck   FlightState = "PREFLIGHT_CHECK"
	StateTakingOff        FlightState = "TAKING_OFF"
	StateClimbing         FlightState = "CLIMBING"
	StateCruising         FlightState = "CRUISING"
	StateHovering         FlightState = "HOVERING"
	StateMissionExecution FlightState = "MISSION_EXECUTION"
	StateReturningHome    FlightState = "RETURNING_HOME"
	StateLanding          FlightState = "LANDING"
	StateCharging         FlightState = "CHARGING"
	StateEmergency        FlightState = "EMERGENCY"
)

// Packet represents a single telemetry frame emitted by a drone at 10 Hz.
type Packet struct {
	DroneID            string      `json:"drone_id"`
	Model              string      `json:"model,omitempty"`
	TimestampNS        int64       `json:"timestamp_ns"`
	Lat                float64     `json:"lat"`
	Lon                float64     `json:"lon"`
	AltitudeM          float64     `json:"altitude_m"`
	VelocityMPS        float64     `json:"velocity_mps"`
	HeadingDeg         float64     `json:"heading_deg"`
	BatteryPct         float64     `json:"battery_pct"`
	RemainingFlightSec int         `json:"remaining_flight_sec"`
	GPSSignalPct       float64     `json:"gps_signal_pct"`
	NetworkSignalPct   float64     `json:"network_signal_pct"`
	MotorHealthPct     float64     `json:"motor_health_pct"`
	SensorHealthPct    float64     `json:"sensor_health_pct"`
	InternalTempC      float64     `json:"internal_temp_c"`
	FlightMode         FlightMode  `json:"flight_mode"`
	FlightState        FlightState `json:"flight_state,omitempty"`
	MissionID          string      `json:"mission_id,omitempty"`
	MissionType        string      `json:"mission_type,omitempty"`
}

// Validate checks that all telemetry fields are present and within physical bounds.
func (p Packet) Validate() error {
	if p.DroneID == "" {
		return errors.New("drone_id is required")
	}
	if p.TimestampNS <= 0 {
		return errors.New("timestamp_ns must be positive")
	}
	if !isFinite(p.Lat) || p.Lat < -90 || p.Lat > 90 {
		return fmt.Errorf("invalid lat: %v", p.Lat)
	}
	if !isFinite(p.Lon) || p.Lon < -180 || p.Lon > 180 {
		return fmt.Errorf("invalid lon: %v", p.Lon)
	}
	if !isFinite(p.AltitudeM) || p.AltitudeM < -500 || p.AltitudeM > 50000 {
		return fmt.Errorf("invalid altitude_m: %v", p.AltitudeM)
	}
	if !isFinite(p.VelocityMPS) || p.VelocityMPS < 0 || p.VelocityMPS > 500 {
		return fmt.Errorf("invalid velocity_mps: %v", p.VelocityMPS)
	}
	if !isFinite(p.BatteryPct) || p.BatteryPct < 0 || p.BatteryPct > 100 {
		return fmt.Errorf("invalid battery_pct: %v", p.BatteryPct)
	}
	switch p.FlightMode {
	case FlightModeIDLE, FlightModeTAKEOFF, FlightModeMISSION, FlightModeRTL:
	default:
		return fmt.Errorf("invalid flight_mode: %q", p.FlightMode)
	}
	return nil
}

// EventTime converts TimestampNS into a UTC time.Time.
func (p Packet) EventTime() time.Time {
	return time.Unix(0, p.TimestampNS).UTC()
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

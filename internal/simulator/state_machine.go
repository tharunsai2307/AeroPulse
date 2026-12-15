package simulator

import (
	"fmt"

	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
)

// validTransitions defines the strict autonomous flight lifecycle transition graph.
var validTransitions = map[telemetry.FlightState][]telemetry.FlightState{
	telemetry.StateGrounded: {
		telemetry.StatePreflightCheck,
		telemetry.StateCharging,
	},
	telemetry.StateCharging: {
		telemetry.StateGrounded,
		telemetry.StatePreflightCheck,
	},
	telemetry.StatePreflightCheck: {
		telemetry.StateTakingOff,
		telemetry.StateGrounded,
		telemetry.StateEmergency,
	},
	telemetry.StateTakingOff: {
		telemetry.StateClimbing,
		telemetry.StateHovering,
		telemetry.StateLanding,
		telemetry.StateEmergency,
	},
	telemetry.StateClimbing: {
		telemetry.StateCruising,
		telemetry.StateHovering,
		telemetry.StateMissionExecution,
		telemetry.StateReturningHome,
		telemetry.StateEmergency,
	},
	telemetry.StateCruising: {
		telemetry.StateMissionExecution,
		telemetry.StateHovering,
		telemetry.StateReturningHome,
		telemetry.StateEmergency,
	},
	telemetry.StateHovering: {
		telemetry.StateClimbing,
		telemetry.StateCruising,
		telemetry.StateMissionExecution,
		telemetry.StateReturningHome,
		telemetry.StateLanding,
		telemetry.StateEmergency,
	},
	telemetry.StateMissionExecution: {
		telemetry.StateHovering,
		telemetry.StateCruising,
		telemetry.StateReturningHome,
		telemetry.StateEmergency,
	},
	telemetry.StateReturningHome: {
		telemetry.StateLanding,
		telemetry.StateHovering,
		telemetry.StateEmergency,
	},
	telemetry.StateLanding: {
		telemetry.StateGrounded,
		telemetry.StateCharging,
		telemetry.StateHovering,
		telemetry.StateEmergency,
	},
	telemetry.StateEmergency: {
		telemetry.StateLanding,
		telemetry.StateReturningHome,
		telemetry.StateGrounded,
	},
}

// CanTransition returns true if transitioning from -> to is permitted.
func CanTransition(from, to telemetry.FlightState) bool {
	if from == to {
		return true
	}
	for _, allowed := range validTransitions[from] {
		if allowed == to {
			return true
		}
	}
	return false
}

// Transition validates and returns the target state, or an error for impossible transitions.
func Transition(from, to telemetry.FlightState) (telemetry.FlightState, error) {
	if !CanTransition(from, to) {
		return from, fmt.Errorf("invalid flight state transition: %s -> %s", from, to)
	}
	return to, nil
}

// ToFlightMode maps the 11-state lifecycle into the 4-mode summary for API compatibility.
func ToFlightMode(st telemetry.FlightState) telemetry.FlightMode {
	switch st {
	case telemetry.StateGrounded, telemetry.StateCharging, telemetry.StatePreflightCheck:
		return telemetry.FlightModeIDLE
	case telemetry.StateTakingOff, telemetry.StateClimbing:
		return telemetry.FlightModeTAKEOFF
	case telemetry.StateCruising, telemetry.StateHovering, telemetry.StateMissionExecution:
		return telemetry.FlightModeMISSION
	case telemetry.StateReturningHome, telemetry.StateLanding, telemetry.StateEmergency:
		return telemetry.FlightModeRTL
	default:
		return telemetry.FlightModeIDLE
	}
}

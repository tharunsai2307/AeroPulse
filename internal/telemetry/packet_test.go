package telemetry

import (
	"math"
	"testing"
	"time"
)

func TestPacketValidate(t *testing.T) {
	valid := Packet{
		DroneID:     "drone-001",
		TimestampNS: time.Now().UnixNano(),
		Lat:         37.7749,
		Lon:         -122.4194,
		AltitudeM:   105.5,
		VelocityMPS: 12.3,
		BatteryPct:  87.5,
		FlightMode:  FlightModeMISSION,
	}

	if err := valid.Validate(); err != nil {
		t.Fatalf("expected valid packet to pass, got %v", err)
	}

	cases := []struct {
		name   string
		mutate func(*Packet)
	}{
		{"empty drone_id", func(p *Packet) { p.DroneID = "" }},
		{"zero timestamp", func(p *Packet) { p.TimestampNS = 0 }},
		{"lat out of range", func(p *Packet) { p.Lat = 91.0 }},
		{"lon NaN", func(p *Packet) { p.Lon = math.NaN() }},
		{"negative battery", func(p *Packet) { p.BatteryPct = -1.0 }},
		{"battery > 100", func(p *Packet) { p.BatteryPct = 100.1 }},
		{"negative velocity", func(p *Packet) { p.VelocityMPS = -0.5 }},
		{"invalid flight mode", func(p *Packet) { p.FlightMode = "HOVER" }},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := valid
			tc.mutate(&p)
			if err := p.Validate(); err == nil {
				t.Fatalf("expected validation error for %s", tc.name)
			}
		})
	}
}

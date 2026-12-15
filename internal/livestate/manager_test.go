package livestate

import (
	"sync"
	"testing"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/telemetry"
)

func TestStalePacketProtection(t *testing.T) {
	mgr := NewManager(10 * time.Second)
	t0 := time.Now().UTC()

	newer := telemetry.Packet{
		DroneID:     "drone-001",
		TimestampNS: t0.UnixNano(),
		Lat:         37.78,
		Lon:         -122.42,
		AltitudeM:   100.0,
		VelocityMPS: 14.0,
		BatteryPct:  72.0,
		FlightMode:  telemetry.FlightModeMISSION,
	}
	mgr.Update(newer, t0)

	// Older out-of-order packet arrives 50ms later.
	older := telemetry.Packet{
		DroneID:     "drone-001",
		TimestampNS: t0.Add(-2 * time.Second).UnixNano(),
		Lat:         37.70,
		Lon:         -122.40,
		AltitudeM:   50.0,
		VelocityMPS: 5.0,
		BatteryPct:  80.0,
		FlightMode:  telemetry.FlightModeTAKEOFF,
	}
	st, isStale := mgr.Update(older, t0.Add(50*time.Millisecond))
	if !isStale {
		t.Fatalf("expected older packet to be marked stale")
	}
	if st.Lat != 37.78 || st.AltitudeM != 100.0 || st.FlightMode != telemetry.FlightModeMISSION {
		t.Fatalf("stale packet overwrote newer state: %+v", st)
	}
}

func TestOfflineExpirationAndReconnect(t *testing.T) {
	mgr := NewManager(10 * time.Second)
	t0 := time.Now().UTC()

	pkt := telemetry.Packet{
		DroneID:     "drone-007",
		TimestampNS: t0.UnixNano(),
		Lat:         37.77,
		Lon:         -122.41,
		AltitudeM:   90,
		VelocityMPS: 11,
		BatteryPct:  60,
		FlightMode:  telemetry.FlightModeMISSION,
	}
	st1, _ := mgr.Update(pkt, t0)

	// At +9s, drone is still active.
	active, offline := mgr.SweepOffline(t0.Add(9 * time.Second))
	if active != 1 || offline != 0 {
		t.Fatalf("expected 1 active, 0 offline at 9s; got active=%d offline=%d", active, offline)
	}

	// At +11s, drone exceeds 10s silence and becomes OFFLINE.
	active, offline = mgr.SweepOffline(t0.Add(11 * time.Second))
	if active != 0 || offline != 1 {
		t.Fatalf("expected 0 active, 1 offline at 11s; got active=%d offline=%d", active, offline)
	}

	// Reconnect starts a new flight session and marks drone ACTIVE again.
	pkt2 := pkt
	pkt2.TimestampNS = t0.Add(12 * time.Second).UnixNano()
	st2, _ := mgr.Update(pkt2, t0.Add(12*time.Second))
	if st2.Status != StatusActive {
		t.Fatalf("expected drone to become ACTIVE on reconnect, got %s", st2.Status)
	}
	if st2.FlightID == st1.FlightID {
		t.Fatalf("expected new FlightID after offline reconnect, still %s", st2.FlightID)
	}
}

func TestConcurrentUpdates(t *testing.T) {
	mgr := NewManager(10 * time.Second)
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			now := time.Now().UTC()
			for j := 0; j < 100; j++ {
				mgr.Update(telemetry.Packet{
					DroneID:     "drone-concurrent",
					TimestampNS: now.Add(time.Duration(j) * time.Millisecond).UnixNano(),
					Lat:         37.77,
					Lon:         -122.41,
					AltitudeM:   float64(idx),
					VelocityMPS: 10,
					BatteryPct:  80,
					FlightMode:  telemetry.FlightModeMISSION,
				}, now)
			}
		}(i)
	}
	wg.Wait()

	active := mgr.ActiveDrones()
	if len(active) != 1 {
		t.Fatalf("expected 1 active drone, got %d", len(active))
	}
}

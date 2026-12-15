package livestate

import (
	"context"
	"encoding/json"
	"time"

	"github.com/aeropulse/drone-telemetry-engine/internal/cache"
)

const redisLiveStateKey = "aeropulse:livestate"

// StartRedisSync periodically synchronizes local shard state with Redis so that
// load-balanced telemetry-server replicas share a consistent view of all 100 drones.
func (m *Manager) StartRedisSync(ctx context.Context, store *cache.Store, interval time.Duration) {
	if store == nil {
		return
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.syncOnce(ctx, store)
		}
	}
}

func (m *Manager) syncOnce(ctx context.Context, store *cache.Store) {
	syncCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	// 1. Push local drone states to Redis hash in a single pipeline.
	local := m.AllDrones()
	if len(local) > 0 {
		fields := make(map[string][]byte, len(local))
		for _, d := range local {
			if raw, err := json.Marshal(d); err == nil {
				fields[d.DroneID] = raw
			}
		}
		_ = store.HSetBatch(syncCtx, redisLiveStateKey, fields)
	}

	// 2. Pull any newer drone states written by peer replicas.
	remoteMap, err := store.HGetAll(syncCtx, redisLiveStateKey)
	if err != nil || len(remoteMap) == 0 {
		return
	}

	for _, raw := range remoteMap {
		var remote DroneState
		if err := json.Unmarshal([]byte(raw), &remote); err != nil || remote.DroneID == "" {
			continue
		}
		m.mergeRemote(remote)
	}
}

func (m *Manager) mergeRemote(remote DroneState) {
	sh := m.getShard(remote.DroneID)
	sh.mu.Lock()
	defer sh.mu.Unlock()

	existing, ok := sh.drones[remote.DroneID]
	if !ok {
		copyR := remote
		copyR.flightSeq = 1
		sh.drones[remote.DroneID] = &copyR
		return
	}

	// Only adopt remote state if it has a strictly newer event timestamp or fresher LastSeen.
	if remote.LastEventNS > existing.LastEventNS {
		flightSeq := existing.flightSeq
		copyR := remote
		copyR.flightSeq = flightSeq
		sh.drones[remote.DroneID] = &copyR
	} else if remote.LastSeen.After(existing.LastSeen) {
		existing.LastSeen = remote.LastSeen
		existing.Status = remote.Status
	}
}

package simulator

import (
	"fmt"
	"math"
	"math/rand/v2"
)

type MissionType string

const (
	MissionAgriculturalSurvey      MissionType = "AGRICULTURAL_SURVEY"
	MissionInfrastructureInspection MissionType = "INFRASTRUCTURE_INSPECTION"
	MissionSearchAndRescue         MissionType = "SEARCH_AND_RESCUE"
	MissionDelivery                MissionType = "DELIVERY"
)

type Waypoint struct {
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	AltitudeM float64 `json:"altitude_m"`
}

type MissionPlan struct {
	MissionID    string      `json:"mission_id"`
	DroneID      string      `json:"drone_id"`
	MissionType  MissionType `json:"mission_type"`
	Priority     string      `json:"priority"`
	StartLat     float64     `json:"start_lat"`
	StartLon     float64     `json:"start_lon"`
	DestLat      float64     `json:"dest_lat"`
	DestLon      float64     `json:"dest_lon"`
	Waypoints    []Waypoint  `json:"waypoints"`
	MinAltitudeM float64     `json:"min_altitude_m"`
	MaxAltitudeM float64     `json:"max_altitude_m"`
}

var missionTypes = []MissionType{
	MissionAgriculturalSurvey,
	MissionInfrastructureInspection,
	MissionSearchAndRescue,
	MissionDelivery,
}

// GenerateMission creates a realistic ordered GPS waypoint route for the given mission type.
func GenerateMission(droneID string, seq int, homeLat, homeLon float64, mType MissionType, rng *rand.Rand) MissionPlan {
	if mType == "" {
		mType = missionTypes[rng.IntN(len(missionTypes))]
	}
	id := fmt.Sprintf("msn-%s-%04d", droneID, seq)
	var waypoints []Waypoint
	priority := "NORMAL"
	minAlt, maxAlt := 40.0, 120.0

	switch mType {
	case MissionAgriculturalSurvey:
		// Lawnmower grid pattern
		baseAlt := 55.0
		for row := 0; row < 4; row++ {
			dLat := float64(row+1) * 0.0018
			leftLon := homeLon - 0.002
			rightLon := homeLon + 0.002
			if row%2 == 0 {
				waypoints = append(waypoints,
					Waypoint{Lat: homeLat + dLat, Lon: leftLon, AltitudeM: baseAlt},
					Waypoint{Lat: homeLat + dLat, Lon: rightLon, AltitudeM: baseAlt},
				)
			} else {
				waypoints = append(waypoints,
					Waypoint{Lat: homeLat + dLat, Lon: rightLon, AltitudeM: baseAlt},
					Waypoint{Lat: homeLat + dLat, Lon: leftLon, AltitudeM: baseAlt},
				)
			}
		}

	case MissionInfrastructureInspection:
		// Perimeter orbit around a target structure
		priority = "HIGH"
		centerLat := homeLat + 0.004
		centerLon := homeLon + 0.004
		radius := 0.0015
		for k := 0; k < 6; k++ {
			ang := float64(k) * (2 * math.Pi / 6)
			waypoints = append(waypoints, Waypoint{
				Lat:       centerLat + radius*math.Sin(ang),
				Lon:       centerLon + radius*math.Cos(ang),
				AltitudeM: 75.0 + float64(k%2)*15.0,
			})
		}

	case MissionSearchAndRescue:
		// Expanding box search pattern
		priority = "CRITICAL"
		minAlt, maxAlt = 50.0, 140.0
		for step := 1; step <= 4; step++ {
			off := float64(step) * 0.0014
			waypoints = append(waypoints,
				Waypoint{Lat: homeLat + off, Lon: homeLon + off, AltitudeM: 85.0},
				Waypoint{Lat: homeLat - off, Lon: homeLon + off, AltitudeM: 85.0},
				Waypoint{Lat: homeLat - off, Lon: homeLon - off, AltitudeM: 85.0},
				Waypoint{Lat: homeLat + off, Lon: homeLon - off, AltitudeM: 85.0},
			)
		}

	default: // MissionDelivery
		destLat := homeLat + (rng.Float64()-0.5)*0.016
		destLon := homeLon + (rng.Float64()-0.5)*0.016
		midLat := (homeLat + destLat) / 2
		midLon := (homeLon + destLon) / 2
		waypoints = []Waypoint{
			{Lat: midLat, Lon: midLon, AltitudeM: 95.0},
			{Lat: destLat, Lon: destLon, AltitudeM: 60.0},
			{Lat: homeLat, Lon: homeLon, AltitudeM: 80.0},
		}
	}

	dest := waypoints[len(waypoints)-1]
	return MissionPlan{
		MissionID:    id,
		DroneID:      droneID,
		MissionType:  mType,
		Priority:     priority,
		StartLat:     homeLat,
		StartLon:     homeLon,
		DestLat:      dest.Lat,
		DestLon:      dest.Lon,
		Waypoints:    waypoints,
		MinAltitudeM: minAlt,
		MaxAltitudeM: maxAlt,
	}
}

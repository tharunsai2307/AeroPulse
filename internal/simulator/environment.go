package simulator

// Environment represents configurable simulated weather and RF interference conditions.
// Note: These are simulation parameters for testing and do not represent real-world weather.
type Environment struct {
	Preset              string  `json:"preset"`
	WindSpeedMPS        float64 `json:"wind_speed_mps"`
	WindDirDeg          float64 `json:"wind_dir_deg"`
	RainIntensity       float64 `json:"rain_intensity"`       // 0.0 (dry) to 1.0 (heavy)
	VisibilityM         float64 `json:"visibility_m"`         // meters
	AmbientTempC        float64 `json:"ambient_temp_c"`       // Celsius
	GPSInterference     float64 `json:"gps_interference"`     // 0.0 to 1.0
	NetworkInterference float64 `json:"network_interference"` // 0.0 to 1.0
}

// PresetEnvironment returns a named environmental simulation preset.
func PresetEnvironment(preset string) Environment {
	switch preset {
	case "CHALLENGING":
		return Environment{
			Preset:              "CHALLENGING",
			WindSpeedMPS:        9.5,
			WindDirDeg:          270,
			RainIntensity:       0.35,
			VisibilityM:         3500,
			AmbientTempC:        11.0,
			GPSInterference:     0.15,
			NetworkInterference: 0.12,
		}
	case "ADVERSE":
		return Environment{
			Preset:              "ADVERSE",
			WindSpeedMPS:        16.5,
			WindDirDeg:          315,
			RainIntensity:       0.8,
			VisibilityM:         900,
			AmbientTempC:        4.0,
			GPSInterference:     0.38,
			NetworkInterference: 0.30,
		}
	default:
		return Environment{
			Preset:              "NORMAL",
			WindSpeedMPS:        3.5,
			WindDirDeg:          225,
			RainIntensity:       0.0,
			VisibilityM:         10000,
			AmbientTempC:        21.0,
			GPSInterference:     0.02,
			NetworkInterference: 0.01,
		}
	}
}

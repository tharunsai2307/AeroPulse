import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { DroneState } from '../types/telemetry';
import { formatCoords, formatRelativeTime } from '../utils/format';

interface FleetMapProps {
  drones: DroneState[];
  selectedDroneId: string | null;
  onSelectDrone?: (droneId: string | null) => void;
  followSelected?: boolean;
  pathCoordinates?: Array<[number, number]>;
  waypoints?: Array<{ lat: number; lon: number; label?: string }>;
  destinations?: Array<{ lat: number; lon: number; label?: string }>;
  playbackMarker?: { lat: number; lon: number; label?: string } | null;
  lowBatteryThreshold?: number;
  showLabels?: boolean;
  showGeofence?: boolean;
  showWaypoints?: boolean;
  showPaths?: boolean;
  height?: string;
}

const DARK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'carto-dark': {
      type: 'raster',
      tiles: ['https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap &copy; CARTO',
    },
  },
  layers: [
    {
      id: 'carto-dark-layer',
      type: 'raster',
      source: 'carto-dark',
      minzoom: 0,
      maxzoom: 20,
    },
  ],
};

function circlePolygon(centerLat: number, centerLon: number, radiusM: number, steps = 64): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * 2 * Math.PI;
    const dLat = (radiusM * Math.cos(ang)) / 111320;
    const dLon = (radiusM * Math.sin(ang)) / (111320 * Math.cos((centerLat * Math.PI) / 180));
    coords.push([centerLon + dLon, centerLat + dLat]);
  }
  return coords;
}

export function FleetMap({
  drones,
  selectedDroneId,
  onSelectDrone,
  followSelected = false,
  pathCoordinates,
  waypoints,
  destinations,
  playbackMarker = null,
  lowBatteryThreshold = 15,
  showLabels = true,
  showGeofence = true,
  showWaypoints = true,
  showPaths = true,
  height = '100%',
}: FleetMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const loadedRef = useRef(false);
  const onSelectRef = useRef(onSelectDrone);
  onSelectRef.current = onSelectDrone;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = new maplibregl.Map({
      container: el,
      style: DARK_STYLE,
      center: [-122.4194, 37.7749],
      zoom: 12,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
    mapRef.current = map;

    map.on('load', () => {
      loadedRef.current = true;

      // Operational Geofence & Restricted Zone
      map.addSource('geofence', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [circlePolygon(37.7749, -122.4194, 5500)] },
              properties: { kind: 'boundary' },
            },
            {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [circlePolygon(37.792, -122.398, 650)] },
              properties: { kind: 'restricted' },
            },
          ],
        },
      });
      map.addLayer({
        id: 'geofence-fill',
        type: 'fill',
        source: 'geofence',
        filter: ['==', ['get', 'kind'], 'restricted'],
        paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.12 },
      });
      map.addLayer({
        id: 'geofence-line',
        type: 'line',
        source: 'geofence',
        paint: {
          'line-color': ['case', ['==', ['get', 'kind'], 'restricted'], '#ef4444', '#38bdf8'],
          'line-width': 1.5,
          'line-dasharray': [4, 3],
          'line-opacity': 0.65,
        },
      });

      // Flight path
      map.addSource('flight-path', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'flight-path-line',
        type: 'line',
        source: 'flight-path',
        paint: { 'line-color': '#22d3ee', 'line-width': 2.5, 'line-opacity': 0.85 },
      });

      // Waypoints & Mission Destinations
      map.addSource('waypoints', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'waypoint-points',
        type: 'circle',
        source: 'waypoints',
        paint: {
          'circle-radius': 4,
          'circle-color': '#38bdf8',
          'circle-stroke-width': 1,
          'circle-stroke-color': '#060911',
        },
      });

      map.addSource('destinations', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'destination-points',
        type: 'circle',
        source: 'destinations',
        paint: {
          'circle-radius': 6,
          'circle-color': '#f59e0b',
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#ffffff',
        },
      });

      // Drones + Clustering
      map.addSource('drones', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        cluster: true,
        clusterMaxZoom: 12,
        clusterRadius: 42,
      });

      map.addLayer({
        id: 'drone-clusters',
        type: 'circle',
        source: 'drones',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': '#1d4ed8',
          'circle-radius': ['step', ['get', 'point_count'], 16, 20, 22, 50, 28],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#38bdf8',
          'circle-opacity': 0.85,
        },
      });

      map.addLayer({
        id: 'drone-cluster-count',
        type: 'symbol',
        source: 'drones',
        filter: ['has', 'point_count'],
        layout: { 'text-field': '{point_count_abbreviated}', 'text-size': 12 },
        paint: { 'text-color': '#f8fafc' },
      });

      map.addLayer({
        id: 'drone-points',
        type: 'circle',
        source: 'drones',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], true], 8, 6],
          'circle-color': [
            'case',
            ['==', ['get', 'selected'], true],
            '#22d3ee',
            ['==', ['get', 'stateKind'], 'critical'],
            '#ef4444',
            ['==', ['get', 'stateKind'], 'offline'],
            '#64748b',
            '#10b981',
          ],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], true], 2.5, 1.5],
          'circle-stroke-color': '#060911',
        },
      });

      map.addLayer({
        id: 'drone-id-labels',
        type: 'symbol',
        source: 'drones',
        filter: ['!', ['has', 'point_count']],
        minzoom: 12.5,
        layout: {
          'text-field': ['get', 'drone_id'],
          'text-size': 10,
          'text-offset': [0, 1.3],
        },
        paint: { 'text-color': '#cbd5e1', 'text-halo-color': '#060911', 'text-halo-width': 1 },
      });

      map.addSource('playback-marker', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'playback-point',
        type: 'circle',
        source: 'playback-marker',
        paint: {
          'circle-radius': 8,
          'circle-color': '#f59e0b',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });

      map.on('click', 'drone-clusters', async (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: ['drone-clusters'] });
        const clusterId = features[0]?.properties?.cluster_id;
        const source = map.getSource('drones') as maplibregl.GeoJSONSource | undefined;
        if (source && clusterId !== undefined) {
          const zoom = await source.getClusterExpansionZoom(clusterId);
          const geom = features[0].geometry as GeoJSON.Point;
          map.easeTo({ center: geom.coordinates as [number, number], zoom });
        }
      });

      map.on('click', 'drone-points', (e) => {
        const feature = e.features?.[0];
        const id = feature?.properties?.drone_id as string | undefined;
        if (id) onSelectRef.current?.(id);
      });

      for (const layer of ['drone-points', 'drone-clusters']) {
        map.on('mouseenter', layer, () => {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', layer, () => {
          map.getCanvas().style.cursor = '';
        });
      }
    });

    return () => {
      loadedRef.current = false;
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Layer visibility toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const setVis = (id: string, visible: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    };
    setVis('drone-id-labels', showLabels);
    setVis('geofence-fill', showGeofence);
    setVis('geofence-line', showGeofence);
    setVis('waypoint-points', showWaypoints);
    setVis('destination-points', showWaypoints);
    setVis('flight-path-line', showPaths);
  }, [showLabels, showGeofence, showWaypoints, showPaths]);

  // Update drones
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource('drones') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    src.setData({
      type: 'FeatureCollection',
      features: drones.map((d) => {
        const stateKind =
          d.status === 'OFFLINE'
            ? 'offline'
            : d.battery_pct < lowBatteryThreshold || d.flight_state === 'EMERGENCY'
              ? 'critical'
              : 'active';
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
          properties: { drone_id: d.drone_id, stateKind, selected: d.drone_id === selectedDroneId },
        };
      }),
    });

    const selected = drones.find((d) => d.drone_id === selectedDroneId);
    if (selected) {
      if (followSelected) map.easeTo({ center: [selected.lon, selected.lat], duration: 400 });
      if (!popupRef.current) {
        popupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: false });
        popupRef.current.on('close', () => onSelectRef.current?.(null));
      }
      popupRef.current
        .setLngLat([selected.lon, selected.lat])
        .setHTML(
          `<div class="font-mono text-[11px] space-y-1 min-w-[200px]">
            <div class="flex items-center justify-between border-b border-slate-700 pb-1">
              <span class="font-semibold text-cyan-300">${selected.drone_id}</span>
              <span class="text-slate-400">${selected.flight_state || selected.status}</span>
            </div>
            <div class="flex justify-between"><span class="text-slate-400">Battery</span><span>${selected.battery_pct.toFixed(1)}%</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Alt / Vel</span><span>${selected.altitude_m.toFixed(1)}m · ${selected.velocity_mps.toFixed(1)}m/s</span></div>
            <div class="flex justify-between"><span class="text-slate-400">GPS / Net</span><span>${(selected.gps_signal_pct ?? 100).toFixed(0)}% · ${(selected.network_signal_pct ?? 100).toFixed(0)}%</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Coords</span><span>${formatCoords(selected.lat, selected.lon)}</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Seen</span><span>${formatRelativeTime(selected.last_seen)}</span></div>
          </div>`,
        )
        .addTo(map);
    } else {
      popupRef.current?.remove();
    }
  }, [drones, selectedDroneId, followSelected, lowBatteryThreshold]);

  // Update path, waypoints, destinations, playback
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const pathSrc = map.getSource('flight-path') as maplibregl.GeoJSONSource | undefined;
    if (pathSrc) {
      pathSrc.setData(
        pathCoordinates && pathCoordinates.length >= 2
          ? {
              type: 'FeatureCollection',
              features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: pathCoordinates }, properties: {} }],
            }
          : { type: 'FeatureCollection', features: [] },
      );
    }
    const wpSrc = map.getSource('waypoints') as maplibregl.GeoJSONSource | undefined;
    if (wpSrc) {
      wpSrc.setData({
        type: 'FeatureCollection',
        features: (waypoints ?? []).map((w) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [w.lon, w.lat] },
          properties: { label: w.label ?? '' },
        })),
      });
    }
    const destSrc = map.getSource('destinations') as maplibregl.GeoJSONSource | undefined;
    if (destSrc) {
      destSrc.setData({
        type: 'FeatureCollection',
        features: (destinations ?? []).map((d) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
          properties: { label: d.label ?? '' },
        })),
      });
    }
    const pbSrc = map.getSource('playback-marker') as maplibregl.GeoJSONSource | undefined;
    if (pbSrc) {
      pbSrc.setData(
        playbackMarker
          ? {
              type: 'FeatureCollection',
              features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [playbackMarker.lon, playbackMarker.lat] }, properties: {} }],
            }
          : { type: 'FeatureCollection', features: [] },
      );
    }
  }, [pathCoordinates, waypoints, destinations, playbackMarker]);

  return <div ref={containerRef} style={{ height }} className="w-full rounded-md border border-space-700" />;
}

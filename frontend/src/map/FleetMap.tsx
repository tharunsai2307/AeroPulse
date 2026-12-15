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
  playbackMarker?: { lat: number; lon: number; label?: string } | null;
  lowBatteryThreshold?: number;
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

export function FleetMap({
  drones,
  selectedDroneId,
  onSelectDrone,
  followSelected = false,
  pathCoordinates,
  playbackMarker = null,
  lowBatteryThreshold = 15,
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

      map.addSource('flight-path', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'flight-path-line',
        type: 'line',
        source: 'flight-path',
        paint: {
          'line-color': '#22d3ee',
          'line-width': 2.5,
          'line-opacity': 0.85,
        },
      });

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
        layout: {
          'text-field': '{point_count_abbreviated}',
          'text-size': 12,
        },
        paint: {
          'text-color': '#f8fafc',
        },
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

      map.on('mouseenter', 'drone-points', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'drone-points', () => {
        map.getCanvas().style.cursor = '';
      });
      map.on('mouseenter', 'drone-clusters', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'drone-clusters', () => {
        map.getCanvas().style.cursor = '';
      });
    });

    return () => {
      loadedRef.current = false;
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update drone GeoJSON source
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
            : d.battery_pct < lowBatteryThreshold
              ? 'critical'
              : 'active';
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
          properties: {
            drone_id: d.drone_id,
            stateKind,
            selected: d.drone_id === selectedDroneId,
          },
        };
      }),
    });

    const selected = drones.find((d) => d.drone_id === selectedDroneId);
    if (selected) {
      if (followSelected) {
        map.easeTo({ center: [selected.lon, selected.lat], duration: 400 });
      }
      if (!popupRef.current) {
        popupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: false });
        popupRef.current.on('close', () => onSelectRef.current?.(null));
      }
      popupRef.current
        .setLngLat([selected.lon, selected.lat])
        .setHTML(
          `<div class="font-mono text-[11px] space-y-1 min-w-[190px]">
            <div class="flex items-center justify-between border-b border-slate-700 pb-1">
              <span class="font-semibold text-cyan-300">${selected.drone_id}</span>
              <span class="text-slate-400">${selected.status}</span>
            </div>
            <div class="flex justify-between"><span class="text-slate-400">Mode</span><span>${selected.flight_mode}</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Battery</span><span>${selected.battery_pct.toFixed(1)}%</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Alt / Vel</span><span>${selected.altitude_m.toFixed(1)}m · ${selected.velocity_mps.toFixed(1)}m/s</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Coords</span><span>${formatCoords(selected.lat, selected.lon)}</span></div>
            <div class="flex justify-between"><span class="text-slate-400">Seen</span><span>${formatRelativeTime(selected.last_seen)}</span></div>
          </div>`,
        )
        .addTo(map);
    } else {
      popupRef.current?.remove();
    }
  }, [drones, selectedDroneId, followSelected, lowBatteryThreshold]);

  // Update flight path GeoJSON
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource('flight-path') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!pathCoordinates || pathCoordinates.length < 2) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: pathCoordinates },
          properties: {},
        },
      ],
    });
  }, [pathCoordinates]);

  // Update playback marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource('playback-marker') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!playbackMarker) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [playbackMarker.lon, playbackMarker.lat] },
          properties: {},
        },
      ],
    });
  }, [playbackMarker]);

  return <div ref={containerRef} style={{ height }} className="w-full rounded-md border border-space-700" />;
}

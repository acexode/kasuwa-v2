'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { boundsOf, type MapPoint } from './points';

export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

type Props = { points: MapPoint[]; route?: MapPoint[]; onOpen: (id: string) => void; label: string };

/**
 * Leaflet map with OpenStreetMap tiles (no API key). Loaded lazily by `map-view.tsx`: this is the only file that
 * imports Leaflet, so the library never reaches the critical bundle. Markers are vector circles, so there are no
 * marker image assets to bundle.
 */
export default function MapCanvas({ points, route, onOpen, label }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    if (!host.current) return;
    const map = L.map(host.current, { zoomControl: true, attributionControl: true }).setView([9.08, 8.68], 6); // Nigeria
    L.tileLayer(OSM_TILES, { attribution: OSM_ATTRIBUTION, maxZoom: 19 }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    // Leaflet paints SVG attributes, which cannot take var(): resolve the design tokens to colours once.
    const css = getComputedStyle(document.documentElement);
    const primary = css.getPropertyValue('--color-primary').trim() || 'currentColor';
    const order = new Map((route ?? []).map((p, i) => [p.id, i + 1]));
    for (const p of points) {
      const n = order.get(p.id);
      // Today's visits are numbered jade pins; every other account is a quiet ring.
      const m = n
        ? L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: `<span style="display:flex;width:26px;height:26px;align-items:center;justify-content:center;border-radius:50%;background:var(--color-primary);color:var(--color-fg-on-primary);font:700 12px/1 Inter,system-ui,sans-serif;box-shadow:0 0 0 2px var(--color-surface)">${n}</span>` }) }).addTo(layer)
        : L.circleMarker([p.lat, p.lng], { radius: 6, weight: 2, color: primary, fillColor: css.getPropertyValue('--color-surface').trim() || '#fff', fillOpacity: 1 }).addTo(layer);
      m.bindTooltip(n ? `${n}. ${p.label}` : p.label);
      m.on('click', () => open.current(p.id));
    }
    if (route && route.length > 1) L.polyline(route.map((p) => [p.lat, p.lng] as [number, number]), { color: primary, weight: 3 }).addTo(layer);
    const b = boundsOf(points);
    if (b) map.fitBounds(b, { padding: [32, 32], maxZoom: 15 });
    return () => { map.remove(); };
  }, [points, route]);

  return <div ref={host} role="application" aria-label={label} className="h-full min-h-80 w-full" data-testid="map-canvas" />;
}

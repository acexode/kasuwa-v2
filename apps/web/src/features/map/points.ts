import type { FieldMetadata, RecordRow } from '@/lib/contracts';

export type MapPoint = { id: string; label: string; lat: number; lng: number };

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** Coordinates of a GEOLOCATION value or an ADDRESS composite (`lat`/`lng`). */
export function coordsOf(v: unknown): { lat: number; lng: number } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lat = num(o.lat);
  const lng = num(o.lng);
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** The field a map view plots: the view's own setting, else the first GEOLOCATION field, else the first ADDRESS field. */
export function mapFieldOf(fields: FieldMetadata[], configured?: unknown): string | null {
  const ok = (f: FieldMetadata) => f.isActive && (f.type === 'GEOLOCATION' || f.type === 'ADDRESS');
  return fields.find((f) => f.apiName === configured && ok(f))?.apiName ?? fields.find((f) => f.type === 'GEOLOCATION' && ok(f))?.apiName ?? fields.find(ok)?.apiName ?? null;
}

export function pointsFromRows(rows: RecordRow[], field: string, label: (r: RecordRow) => string): { points: MapPoint[]; unlocated: number } {
  const points: MapPoint[] = [];
  let unlocated = 0;
  for (const r of rows) {
    const c = coordsOf(r[field]);
    if (c) points.push({ id: r.id, label: label(r) || r.id, ...c });
    else unlocated += 1;
  }
  return { points, unlocated };
}

export function boundsOf(points: MapPoint[]): [[number, number], [number, number]] | null {
  if (!points.length) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
}

/** Opens turn-by-turn directions for an ordered list of stops in OpenStreetMap's public router (no key). */
export function directionsUrl(stops: { lat: number; lng: number }[]): string {
  return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${stops.map((s) => `${s.lat}%2C${s.lng}`).join('%3B')}`;
}

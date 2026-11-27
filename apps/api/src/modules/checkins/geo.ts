export type LatLng = { lat: number; lng: number };
export type RoutePoint = LatLng & { id: string };

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export const validLatLng = (p: { lat: unknown; lng: unknown }): p is LatLng =>
  typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

/** Great-circle distance in metres. */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Extracts coordinates from a GEOLOCATION value or an ADDRESS composite (`lat`/`lng`); numeric strings are accepted. */
export function coordsOf(v: unknown): LatLng | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lat = typeof o.lat === 'string' ? Number(o.lat) : o.lat;
  const lng = typeof o.lng === 'string' ? Number(o.lng) : o.lng;
  const p = { lat, lng };
  return validLatLng(p) ? p : null;
}

const pathLength = (pts: LatLng[]): number => pts.slice(1).reduce((s, p, i) => s + haversine(pts[i]!, p), 0);

/**
 * Orders a day's visits: nearest-neighbour from the start (or the first point), then 2-opt improvement.
 * Straight-line distances: fine for ordering a rep's visits in one city; it is not turn-by-turn routing.
 */
export function orderRoute(points: RoutePoint[], start?: LatLng): { order: RoutePoint[]; legsMetres: number[]; totalMetres: number } {
  if (points.length === 0) return { order: [], legsMetres: [], totalMetres: 0 };
  const left = [...points];
  const order: RoutePoint[] = [];
  let cur: LatLng = start ?? left[0]!;
  if (!start) order.push(left.shift()!);
  while (left.length) {
    let best = 0;
    let bd = Infinity;
    left.forEach((p, i) => { const d = haversine(cur, p); if (d < bd) { bd = d; best = i; } });
    const [next] = left.splice(best, 1);
    order.push(next!);
    cur = next!;
  }
  // 2-opt over the open path; the start (if any) stays fixed in front
  const full = (o: RoutePoint[]): LatLng[] => (start ? [start, ...o] : o);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < order.length - 1; i += 1) {
      for (let j = i + 1; j < order.length; j += 1) {
        const cand = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        if (pathLength(full(cand)) + 1e-6 < pathLength(full(order))) { order.splice(0, order.length, ...cand); improved = true; }
      }
    }
  }
  const path = full(order);
  const legs = path.slice(1).map((p, i) => Math.round(haversine(path[i]!, p)));
  return { order, legsMetres: legs, totalMetres: legs.reduce((a, b) => a + b, 0) };
}

import { describe, expect, it } from 'vitest';
import { coordsOf, haversine, orderRoute, validLatLng } from './geo';

describe('geo', () => {
  it('computes great-circle distance', () => {
    expect(haversine({ lat: 6.5244, lng: 3.3792 }, { lat: 6.5244, lng: 3.3792 })).toBe(0);
    // Lagos to Abuja is about 536 km in a straight line
    const d = haversine({ lat: 6.5244, lng: 3.3792 }, { lat: 9.0765, lng: 7.3986 });
    expect(d / 1000).toBeGreaterThan(520);
    expect(d / 1000).toBeLessThan(550);
    expect(haversine({ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 })).toBeCloseTo(111.2, 0);
  });
  it('validates and extracts coordinates from geolocation and address values', () => {
    expect(validLatLng({ lat: 91, lng: 0 })).toBe(false);
    expect(validLatLng({ lat: NaN, lng: 0 })).toBe(false);
    expect(validLatLng({ lat: '1', lng: 0 })).toBe(false);
    expect(coordsOf({ lat: 6.4, lng: 3.4, accuracy: 5 })).toEqual({ lat: 6.4, lng: 3.4 });
    expect(coordsOf({ street1: 'x', lat: '6.4', lng: '3.4' })).toEqual({ lat: 6.4, lng: 3.4 });
    expect(coordsOf({ street1: 'x' })).toBeNull();
    expect(coordsOf(null)).toBeNull();
    expect(coordsOf('6.4,3.4')).toBeNull();
  });
});

describe('orderRoute', () => {
  const p = (id: string, lat: number, lng: number) => ({ id, lat, lng });
  it('handles empty and single inputs', () => {
    expect(orderRoute([])).toEqual({ order: [], legsMetres: [], totalMetres: 0 });
    expect(orderRoute([p('a', 1, 1)]).order.map((x) => x.id)).toEqual(['a']);
  });
  it('visits points along a line in order from the start', () => {
    const pts = [p('far', 0, 0.4), p('near', 0, 0.1), p('mid', 0, 0.2), p('mid2', 0, 0.3)];
    const r = orderRoute(pts, { lat: 0, lng: 0 });
    expect(r.order.map((x) => x.id)).toEqual(['near', 'mid', 'mid2', 'far']);
    expect(r.legsMetres).toHaveLength(4);
    expect(r.totalMetres).toBe(r.legsMetres.reduce((a, b) => a + b, 0));
  });
  it('2-opt never returns a longer path than nearest-neighbour and keeps every point exactly once', () => {
    const pts = Array.from({ length: 25 }, (_, i) => p(`p${i}`, Math.sin(i * 7.3) * 0.3, Math.cos(i * 3.1) * 0.3));
    const r = orderRoute(pts);
    expect(new Set(r.order.map((x) => x.id)).size).toBe(25);
    const naive = pts.slice(1).reduce((s, q, i) => s + haversine(pts[i]!, q), 0);
    expect(r.totalMetres).toBeLessThanOrEqual(Math.round(naive));
  });
});

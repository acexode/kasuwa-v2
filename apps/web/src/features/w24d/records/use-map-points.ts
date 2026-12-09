import { useSampleQuery } from '../sample';
import { SAMPLE_POINTS } from './map-points.fixtures';

/** Mirrors GET /map/points?object=&field=&filter=&limit= -> { data: { points: { id, label, lat, lng }[], unlocated: number } } (apps/api checkins). */
export type MapPoints = { points: { id: string; label: string; lat: number; lng: number }[]; unlocated: number };

export const useMapPoints = (object: string) =>
  useSampleQuery<MapPoints>(['map-points', object], () => ({ populated: SAMPLE_POINTS[object] ?? { points: [], unlocated: 0 }, empty: { points: [], unlocated: 0 } }));

import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/**
 * GET /map/points?object=&field=&filter=&limit= -> { data: { field, points: { id, label, lat, lng }[], unlocated: number } } (apps/api checkins).
 * The API picks the object's geolocation field, or its address field, and answers 422 when it has neither. The page offers
 * check-ins and accounts only.
 */
export type MapPoints = { points: { id: string; label: string; lat: number; lng: number }[]; unlocated: number };

export const useMapPoints = (object: string) =>
  useQuery({
    queryKey: qk(getTenant(), 'map', 'points', object),
    retry: false,
    queryFn: async (): Promise<MapPoints> => {
      const d = (await api.get<{ data: MapPoints }>('/map/points', { query: { object: object === 'checkIn' ? 'checkIn' : 'company', limit: 500 } })).data;
      return { points: d.points, unlocated: d.unlocated };
    },
  });

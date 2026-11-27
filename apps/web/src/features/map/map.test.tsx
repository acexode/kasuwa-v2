import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import map from '../../../messages/en/map.json';
import offline from '../../../messages/en/offline.json';
import type { FieldMetadata } from '@/lib/contracts';
import { setLowBandwidth } from '@/features/offline/low-bandwidth';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { MapView } from './map-view';
import { boundsOf, coordsOf, directionsUrl, mapFieldOf, pointsFromRows } from './points';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

// Leaflet needs a real layout engine; the canvas is covered by a stub that exposes the points it was given.
vi.mock('./map-canvas', () => ({
  default: ({ points, route }: { points: { id: string; label: string }[]; route?: unknown[] }) => <div data-testid="map-canvas" data-points={points.length} data-route={route?.length ?? 0} />,
}));
vi.mock('next/dynamic', () => ({ default: (loader: () => Promise<{ default: unknown }>) => { const C = vi.fn(); void loader; return C; } }));

const f = (apiName: string, type: string, extra: Partial<FieldMetadata> = {}) => ({ id: apiName, apiName, type, isActive: true, isSystem: false, ...extra }) as unknown as FieldMetadata;
const rows = [
  { id: 'a', name: 'Alpha', address: { lat: 6.5, lng: 3.3 } },
  { id: 'b', name: 'Beta', address: { lat: '6.7', lng: '3.5' } },
  { id: 'c', name: 'Gamma', address: { street1: 'no coords' } },
];

describe('map points', () => {
  it('reads coordinates from geolocation and address values, rejecting junk', () => {
    expect(coordsOf({ lat: 1, lng: 2 })).toEqual({ lat: 1, lng: 2 });
    expect(coordsOf({ lat: '1.5', lng: '2.5' })).toEqual({ lat: 1.5, lng: 2.5 });
    expect(coordsOf({ lat: 100, lng: 0 })).toBeNull();
    expect(coordsOf({ lat: NaN, lng: 0 })).toBeNull();
    expect(coordsOf(null)).toBeNull();
    expect(coordsOf('1,2')).toBeNull();
  });
  it('picks the configured field, else a geolocation field, else an address', () => {
    const fields = [f('address', 'ADDRESS'), f('where', 'GEOLOCATION'), f('old', 'GEOLOCATION', { isActive: false })];
    expect(mapFieldOf(fields, 'address')).toBe('address');
    expect(mapFieldOf(fields)).toBe('where');
    expect(mapFieldOf([f('address', 'ADDRESS')])).toBe('address');
    expect(mapFieldOf([f('name', 'TEXT')])).toBeNull();
    expect(mapFieldOf(fields, 'old')).toBe('where');
  });
  it('splits located and unlocated rows and computes bounds and directions', () => {
    const { points, unlocated } = pointsFromRows(rows, 'address', (r) => String(r.name));
    expect(points.map((p) => p.label)).toEqual(['Alpha', 'Beta']);
    expect(unlocated).toBe(1);
    expect(boundsOf(points)).toEqual([[6.5, 3.3], [6.7, 3.5]]);
    expect(boundsOf([])).toBeNull();
    expect(directionsUrl(points)).toContain('route=6.5%2C3.3%3B6.7%2C3.5');
  });
});

describe('MapView', () => {
  const msgs = { ...messages, map, offline };
  const props = { fields: [f('name', 'TEXT'), f('address', 'ADDRESS')], settings: {}, rows, titleField: f('name', 'TEXT'), onOpenRecord: vi.fn() };
  beforeEach(() => { localStorage.clear(); setLowBandwidth(false); props.onOpenRecord.mockClear(); });

  it('lists stops, reports unlocated records, orders a route and opens a record', async () => {
    server.use(http.post('/api/v1/map/route', async ({ request }) => {
      const b = (await request.json()) as { points: { id: string }[] };
      expect(b.points.map((p) => p.id)).toEqual(['a', 'b']);
      return HttpResponse.json({ data: { order: [{ id: 'b' }, { id: 'a' }], totalMetres: 25_300, legsMetres: [25_300] } });
    }));
    renderApp(<MapView {...props} />, { msgs });
    expect(screen.getByText('2 stops')).toBeInTheDocument();
    expect(screen.getByText('1 record has no coordinates and is not shown.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Plan route' }));
    await waitFor(() => expect(screen.getByTestId('route-total')).toHaveTextContent('About 25.3 km'));
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain('Beta');
    await userEvent.click(screen.getByRole('button', { name: /Alpha/ }));
    expect(props.onOpenRecord).toHaveBeenCalledWith(rows[0]);
  });

  it('shows a clear empty state for objects without a location field', () => {
    renderApp(<MapView {...props} fields={[f('name', 'TEXT')]} />, { msgs });
    expect(screen.getByText('Nothing to map')).toBeInTheDocument();
  });

  it('drops the map tiles in low-bandwidth mode and keeps the list', () => {
    setLowBandwidth(true);
    renderApp(<MapView {...props} />, { msgs });
    expect(screen.getByText(/Low-bandwidth mode is on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Alpha/ })).toBeInTheDocument();
  });
});

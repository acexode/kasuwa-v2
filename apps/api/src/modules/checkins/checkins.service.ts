import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { conflict, forbidden, notFound, unprocessable } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { FilesService } from '../files/files.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import { TimelineActivityService } from '../timeline/timeline.service';
import { coordsOf, haversine, orderRoute, validLatLng, type RoutePoint } from './geo';

registerTimelineActivityType({ name: 'checkin.in', label: 'Checked in', icon: 'map-pin' });
registerTimelineActivityType({ name: 'checkin.out', label: 'Checked out', icon: 'map-pin-off' });

const Coord = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).optional() });
export const CheckInSchema = z.object({ object: z.string().min(1), id: z.string().uuid(), location: Coord, photoFileId: z.string().uuid().optional(), note: z.string().max(1000).optional() });
export const CheckOutSchema = z.object({ location: Coord, note: z.string().max(1000).optional() });

const labelOf = (rec: Record<string, unknown>, field: string | null): string => {
  const v = field ? rec[field] : null;
  if (v && typeof v === 'object') return [(v as Record<string, unknown>).firstName, (v as Record<string, unknown>).lastName].filter(Boolean).join(' ');
  return typeof v === 'string' ? v : '';
};

/** Where a record is: its first GEOLOCATION field, else its first ADDRESS field with lat/lng. */
export const locationFieldOf = (fields: { apiName: string; type: string }[]): string | null =>
  fields.find((f) => f.type === 'GEOLOCATION')?.apiName ?? fields.find((f) => f.type === 'ADDRESS')?.apiName ?? null;

@Injectable()
export class CheckinsService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
    private readonly files: FilesService,
    private readonly timeline: TimelineActivityService,
  ) {}

  async checkIn(ctx: RequestContext, input: z.infer<typeof CheckInSchema>) {
    if (!ctx.memberId) throw forbidden('Only workspace members can check in');
    if (input.photoFileId) await this.files.getFile(ctx, input.photoFileId); // proves the file exists in this tenant
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const target = await this.records.get(tx, ctx, input.object, input.id); // read permission on the visited record
      const open = await row<{ id: string }>(tx, sql`select id from check_in where member_id = ${ctx.memberId} and status = 'OPEN' and deleted_at is null limit 1`);
      if (open) throw conflict(`You are already checked in (${open.id}). Check out first.`);
      const idx = await this.metadata.index(ctx.tenantId, tx);
      const meta = idx.object(input.object);
      const there = coordsOf(target[locationFieldOf(meta?.fields ?? []) ?? '']);
      const distance = there ? Math.round(haversine(input.location, there)) : null;
      const created = await this.records.create(tx, ctx, 'checkIn', {
        name: `Visit: ${labelOf(target, meta?.labelIdentifierField ?? null) || input.object}`, targetObject: input.object, targetId: input.id, memberId: ctx.memberId, status: 'OPEN',
        checkedInAt: new Date().toISOString(), location: input.location, distanceFromRecordM: distance, photoFileId: input.photoFileId ?? null, note: input.note ?? null,
        programmeId: (target.programmeId as string | null | undefined) ?? undefined,
      });
      await this.timeline.recordInTx(tx, ctx, {
        name: 'checkin.in', target: { object: input.object, id: input.id }, programmeId: (target.programmeId as string | null) ?? null,
        properties: { distanceM: distance, accuracy: input.location.accuracy ?? null }, linked: { object: 'checkIn', id: created.id as string, name: String(created.name) },
      });
      return created;
    });
  }

  async checkOut(ctx: RequestContext, id: string, input: z.infer<typeof CheckOutSchema>) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.records.get(tx, ctx, 'checkIn', id);
      if (cur.memberId !== ctx.memberId) throw forbidden('Only the person who checked in can check out');
      if (cur.status !== 'OPEN') throw conflict('Already checked out');
      const updated = await this.records.update(tx, ctx, 'checkIn', id, {
        status: 'CLOSED', checkedOutAt: new Date().toISOString(), checkOutLocation: input.location, ...(input.note ? { note: input.note } : {}),
      });
      if (cur.targetId) {
        await this.timeline.recordInTx(tx, ctx, {
          name: 'checkin.out', target: { object: String(cur.targetObject), id: String(cur.targetId) }, programmeId: (cur.programmeId as string | null) ?? null,
          properties: { minutes: Math.max(0, Math.round((Date.now() - new Date(String(cur.checkedInAt)).getTime()) / 60_000)) }, linked: { object: 'checkIn', id, name: String(cur.name) },
        });
      }
      return updated;
    });
  }

  /** The caller's open check-in, if any (drives the "Check out" button after a page reload). */
  async open(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`select id from check_in where member_id = ${ctx.memberId} and status = 'OPEN' and deleted_at is null limit 1`);
      return r ? this.records.get(tx, ctx, 'checkIn', r.id) : null;
    });
  }

  async history(ctx: RequestContext, target: { object: string; id: string }) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, target.object, target.id);
      const ids = await rows<{ id: string }>(tx, sql`select id from check_in where target_object = ${target.object} and target_id = ${target.id} and deleted_at is null order by checked_in_at desc limit 100`);
      const out = [];
      for (const r of ids) out.push(await this.records.get(tx, ctx, 'checkIn', r.id));
      return out;
    });
  }

  /* ---- map ---- */

  /** Records with coordinates for a map. Object/field permissions and programme scoping come from the records engine. */
  async mapPoints(ctx: RequestContext, q: { object: string; field?: string; filter?: Record<string, unknown>; limit?: number }) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const idx = await this.metadata.index(ctx.tenantId, tx);
      const meta = idx.object(q.object);
      if (!meta) throw notFound('Unknown object');
      const field = q.field ?? locationFieldOf(meta.fields);
      if (!field || !meta.fields.some((f) => f.apiName === field && (f.type === 'GEOLOCATION' || f.type === 'ADDRESS'))) {
        throw unprocessable(`${q.object} has no location or address field to map`);
      }
      const max = Math.min(q.limit ?? 500, 1000);
      const points: { id: string; label: string; lat: number; lng: number }[] = [];
      let unlocated = 0;
      let cursor: string | undefined;
      for (let page = 0; page < 5 && points.length + unlocated < max; page += 1) {
        const res = await this.records.list(tx, ctx, q.object, { filter: q.filter as never, limit: 200, cursor });
        for (const r of res.data) {
          const c = coordsOf(r[field]);
          if (c) points.push({ id: r.id as string, label: labelOf(r, meta.labelIdentifierField), ...c });
          else unlocated += 1;
        }
        if (!res.pageInfo.hasNextPage) break;
        cursor = res.pageInfo.endCursor ?? undefined;
      }
      return { field, points: points.slice(0, max), unlocated };
    });
  }

  route(points: RoutePoint[], start?: { lat: number; lng: number }) {
    if (points.some((p) => !validLatLng(p))) throw unprocessable('Invalid coordinates');
    return orderRoute(points, start);
  }
}

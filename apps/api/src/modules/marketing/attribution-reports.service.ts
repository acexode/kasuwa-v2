import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, notFound, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { ATTRIBUTION_MODELS, creditFor, type AttributionModel } from './attribution.service';
import { BroadcastsService } from './broadcasts.service';
import { STAGE_TYPE } from './opportunity-stage';

export const PERIODS = ['q0', 'q1', 'ytd', 'd30', 'd90'] as const;
export const ReportQuery = z.object({ period: z.enum(PERIODS).default('q0') });
const LOOKBACK_DAYS = 180;
const DAY = 86_400_000;

export type PeriodKey = (typeof PERIODS)[number];

/** [from, to) of a period in UTC. q0/q1 are this and the last calendar quarter. */
export function periodRange(key: PeriodKey, now = new Date()): { from: Date; to: Date } {
  const y = now.getUTCFullYear();
  const q = Math.floor(now.getUTCMonth() / 3);
  if (key === 'q0') return { from: new Date(Date.UTC(y, q * 3, 1)), to: new Date(Date.UTC(y, q * 3 + 3, 1)) };
  if (key === 'q1') return { from: new Date(Date.UTC(y, q * 3 - 3, 1)), to: new Date(Date.UTC(y, q * 3, 1)) };
  if (key === 'ytd') return { from: new Date(Date.UTC(y, 0, 1)), to: new Date(now.getTime() + DAY) };
  return { from: new Date(now.getTime() - (key === 'd30' ? 30 : 90) * DAY), to: new Date(now.getTime() + DAY) };
}

export type RawTouch = { person_id: string; channel: string; kind: string; ref_id: string; label: string; at: Date };
export type Credits = Record<AttributionModel, number>;
const zero = (): Credits => ({ first: 0, last: 0, linear: 0, u_shaped: 0 });
const when = (d: Date | string) => +new Date(d);

/** One touch per campaign per deal (the moment the contact first engaged with it), in time order. */
export function collapseTouches(ts: RawTouch[]): RawTouch[] {
  const first = new Map<string, RawTouch>();
  for (const t of [...ts].sort((a, b) => when(a.at) - when(b.at))) {
    const k = `${t.kind}:${t.ref_id}`;
    if (!first.has(k)) first.set(k, t);
  }
  return [...first.values()].sort((a, b) => when(a.at) - when(b.at));
}

/** The most common run of channels (consecutive repeats merged, at most four) across deals, as the "typical path". */
export function typicalPath(paths: string[][]): string[] {
  const count = new Map<string, { path: string[]; n: number }>();
  for (const raw of paths) {
    const p = raw.filter((c, i) => c !== raw[i - 1]).slice(0, 4);
    if (!p.length) continue;
    const k = p.join('>');
    const cur = count.get(k) ?? { path: p, n: 0 };
    cur.n++;
    count.set(k, cur);
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.path.length - b.path.length)[0]?.path ?? [];
}

type Deal = { id: string; name: string; person_id: string; person_name: string; minor: string; close: Date; created: Date };
type Camp = { key: string; kind: string; refId: string; label: string; channel: string; credit: Credits; deals: Set<string> };

/** Every send and capture Kasuwa records, as one stream of (contact, channel, campaign, time). Tenant RLS scopes each table. */
const TOUCHES = sql`
  select d.person_id, b.channel, 'broadcast' as kind, b.id::text as ref_id, b.name as label, d.sent_at as at from broadcast_delivery d join broadcast b on b.id = d.broadcast_id where d.status = 'sent' and d.person_id is not null and d.sent_at is not null
  union all select d.person_id, t.channel, 'abtest', t.id::text, t.name, d.sent_at from ab_test_delivery d join ab_test t on t.id = d.test_id where d.status = 'sent' and d.person_id is not null and d.sent_at is not null
  union all select js.person_id, js.channel, 'journey', j.id::text, j.name, js.sent_at from journey_send js join journey j on j.id = js.journey_id where js.status = 'sent' and js.person_id is not null
  union all select l.person_id, l.channel, 'sequence', s.id::text, s.name, l.sent_at from sequence_send_log l join sequence_enrolment en on en.id = l.enrolment_id join sequence s on s.id = en.sequence_id where l.person_id is not null
  union all select cd.person_id, 'email', 'email', mc.id::text, mc.name, cd.sent_at from campaign_delivery cd join message_campaign mc on mc.id = cd.campaign_id where cd.sent_at is not null and cd.person_id is not null and mc.broadcast_id is null and mc.event_reminder_id is null
  union all select er.person_id, 'events', case when e.kind = 'online' then 'webinar' else 'event' end, e.id::text, e.name, er.created_at from event_registration er join marketing_event e on e.id = er.event_id where er.deleted_at is null and e.deleted_at is null and er.person_id is not null
  union all select fs.person_id, 'forms', 'form', f.id::text, f.name, fs.created_at from form_submission fs join marketing_form f on f.id = fs.form_id where fs.person_id is not null and f.deleted_at is null
  union all select mt.person_id, case when lower(coalesce(mt.medium, '')) in ('email', 'sms', 'whatsapp') then lower(mt.medium) else 'web' end, 'web', coalesce(mt.campaign, mt.source), coalesce(mt.campaign, '(' || mt.source || ')'), mt.touched_at from marketing_touch mt where (mt.campaign is not null or mt.source is not null) and mt.channel <> 'form'`;

const PERSON_NAME = sql`trim(coalesce(p.name->>'firstName', '') || ' ' || coalesce(p.name->>'lastName', ''))`;

/** What a non-highlighted step of a path is called; the web translates these keys. */
function stepKey(t: RawTouch): string {
  return ['journey', 'sequence', 'event', 'webinar', 'form', 'email'].includes(t.kind) ? t.kind : t.channel;
}

/**
 * The attribution reports (W18-C). Touches are not stored separately: they are read from the sends and captures themselves
 * (broadcasts, A/B tests, journeys, sequences, email campaigns, event registrations, form submissions and UTM touches), so the
 * report cannot drift from what was really sent. A won deal is credited to the touches of its point of contact in the 180 days before it closed.
 */
@Injectable()
export class AttributionReportsService {
  constructor(private readonly db: DbService, private readonly broadcasts: BroadcastsService) {}

  private async currency(tx: Tx, tenantId: string): Promise<string> {
    return (await row<{ c: string }>(tx, sql`select default_currency as c from tenant where id = ${tenantId}`))?.c ?? 'NGN';
  }

  private async wonDeals(tx: Tx, tenantId: string, cur: string, from: Date, to: Date) {
    const all = await rows<Deal & { cur: string }>(tx, sql`
      select o.id, o.name, o.point_of_contact_id as person_id, ${PERSON_NAME} as person_name, coalesce(o.amount->>'amountMinor', '0') as minor, coalesce(o.amount->>'currencyCode', ${cur}) as cur,
             coalesce(o.close_date::timestamptz, o.updated_at) as close, o.created_at as created
      from opportunity o left join person p on p.id = o.point_of_contact_id
      where o.tenant_id = ${tenantId} and o.deleted_at is null and ${STAGE_TYPE} = 'WON'
        and coalesce(o.close_date::timestamptz, o.updated_at) >= ${from.toISOString()} and coalesce(o.close_date::timestamptz, o.updated_at) < ${to.toISOString()}`);
    return { deals: all.filter((d) => d.cur === cur), otherCurrency: all.filter((d) => d.cur !== cur).length };
  }

  private async touchesFor(tx: Tx, personIds: string[], from: Date, to: Date): Promise<Map<string, RawTouch[]>> {
    const out = new Map<string, RawTouch[]>();
    if (!personIds.length) return out;
    const ts = await rows<RawTouch>(tx, sql`select * from (${TOUCHES}) t where t.person_id in (select (x)::uuid from jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb) x) and t.at >= ${from.toISOString()} and t.at <= ${to.toISOString()}`);
    for (const t of ts) {
      const l = out.get(t.person_id) ?? [];
      l.push(t);
      out.set(t.person_id, l);
    }
    return out;
  }

  private dealTouches(map: Map<string, RawTouch[]>, d: { person_id: string; close: Date }): RawTouch[] {
    return collapseTouches((map.get(d.person_id) ?? []).filter((t) => when(t.at) <= when(d.close) && when(t.at) >= when(d.close) - LOOKBACK_DAYS * DAY));
  }

  /** Spend in the period: message sends x the tenant's per-message rate, plus recorded costs. Per campaign key. */
  private async costs(ctx: RequestContext, tx: Tx, cur: string, from: Date, to: Date) {
    const f = from.toISOString();
    const t = to.toISOString();
    const rate: Record<string, number> = {};
    let unpriced = 0;
    for (const ch of ['whatsapp', 'sms'] as const) {
      const r = await this.broadcasts.unitRate(ctx, ch);
      if (r.currencyCode === cur) rate[ch] = r.unitMinor;
    }
    const sends = await rows<{ key: string; channel: string; n: number }>(tx, sql`select kind || ':' || ref_id as key, channel, count(*)::int n from (${TOUCHES}) t where t.at >= ${f} and t.at < ${t} and t.channel in ('whatsapp', 'sms') and t.kind in ('broadcast', 'abtest', 'journey', 'sequence') group by 1, 2`);
    const byKey = new Map<string, number>();
    for (const s of sends) {
      if (rate[s.channel] === undefined) { unpriced += s.n; continue; }
      byKey.set(s.key, (byKey.get(s.key) ?? 0) + Math.round(rate[s.channel]! * s.n));
    }
    const entries = await rows<{ ref_type: string; ref_id: string | null; minor: string; currency: string }>(tx, sql`select ref_type, ref_id::text, amount_minor::text as minor, currency from marketing_cost where incurred_on >= ${f}::date and incurred_on < ${t}::date`);
    let other = 0;
    let foreign = 0;
    for (const e of entries) {
      if (e.currency !== cur) { foreign++; continue; }
      if (!e.ref_id) { other += Number(e.minor); continue; }
      const kinds = e.ref_type === 'event' ? ['event', 'webinar'] : e.ref_type === 'campaign' ? ['email'] : e.ref_type === 'broadcast' ? ['broadcast', 'abtest'] : [e.ref_type];
      for (const k of kinds) byKey.set(`${k}:${e.ref_id}`, (byKey.get(`${k}:${e.ref_id}`) ?? 0) + Number(e.minor));
    }
    return { byKey, other, unpriced, foreign };
  }

  /** The whole report: totals, campaigns and channels under every model, the typical path and the model comparison. */
  async overview(ctx: RequestContext, q: unknown) {
    const { period } = parse(ReportQuery, q);
    const { from, to } = periodRange(period);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.currency(tx, ctx.tenantId);
      const { deals, otherCurrency } = await this.wonDeals(tx, ctx.tenantId, cur, from, to);
      const touchMap = await this.touchesFor(tx, [...new Set(deals.map((d) => d.person_id).filter(Boolean))], new Date(from.getTime() - LOOKBACK_DAYS * DAY), to);
      const camps = new Map<string, Camp>();
      const channels = new Map<string, { channel: string; credit: Credits; deals: Set<string> }>();
      const paths: string[][] = [];
      const withEvent: { days: number; amount: number }[] = [];
      const without: { days: number; amount: number }[] = [];
      let touched = 0, touchedMinor = 0, untouched = 0, untouchedMinor = 0, wonMinor = 0;
      for (const d of deals) {
        const minor = Number(d.minor);
        wonMinor += minor;
        const ts = this.dealTouches(touchMap, d);
        if (!ts.length) { untouched++; untouchedMinor += minor; continue; }
        touched++;
        touchedMinor += minor;
        paths.push(ts.map((t) => t.channel));
        (ts.some((t) => t.channel === 'events') ? withEvent : without).push({ days: Math.max(0, (when(d.close) - when(d.created)) / DAY), amount: minor });
        for (const m of ATTRIBUTION_MODELS) {
          const w = creditFor(m, ts.length);
          ts.forEach((t, i) => {
            const key = `${t.kind}:${t.ref_id}`;
            const c = camps.get(key) ?? { key, kind: t.kind, refId: t.ref_id, label: t.label, channel: t.channel, credit: zero(), deals: new Set<string>() };
            c.credit[m] += minor * w[i]!;
            c.deals.add(d.id);
            camps.set(key, c);
            const ch = channels.get(t.channel) ?? { channel: t.channel, credit: zero(), deals: new Set<string>() };
            ch.credit[m] += minor * w[i]!;
            ch.deals.add(d.id);
            channels.set(t.channel, ch);
          });
        }
      }
      // Reach: contacts touched in the period by any campaign, whether or not it closed a deal.
      const reach = await rows<{ key: string; kind: string; ref_id: string; label: string; channel: string; contacts: number; touches: number }>(tx, sql`select kind || ':' || ref_id as key, kind, ref_id, max(label) as label, max(channel) as channel, count(distinct person_id)::int contacts, count(*)::int touches from (${TOUCHES}) t where t.at >= ${from.toISOString()} and t.at < ${to.toISOString()} group by kind, ref_id`);
      const cost = await this.costs(ctx, tx, cur, from, to);
      const campaigns = reach.map((r) => {
        const c = camps.get(r.key);
        return { key: r.key, kind: r.kind, refId: r.ref_id, name: r.label, channel: r.channel, contacts: r.contacts, touches: r.touches, dealsWon: c?.deals.size ?? 0, credit: c?.credit ?? zero(), costMinor: cost.byKey.get(r.key) ?? 0 };
      });
      for (const c of camps.values()) if (!reach.some((r) => r.key === c.key)) campaigns.push({ key: c.key, kind: c.kind, refId: c.refId, name: c.label, channel: c.channel, contacts: 0, touches: 0, dealsWon: c.deals.size, credit: c.credit, costMinor: cost.byKey.get(c.key) ?? 0 });
      campaigns.sort((a, b) => b.credit.linear - a.credit.linear || b.contacts - a.contacts);
      let spend = cost.other;
      for (const v of cost.byKey.values()) spend += v;
      const chanReach = new Map<string, { contacts: number; touches: number; costMinor: number }>();
      for (const c of campaigns) {
        const x = chanReach.get(c.channel) ?? { contacts: 0, touches: 0, costMinor: 0 };
        x.contacts += c.contacts; x.touches += c.touches; x.costMinor += c.costMinor;
        chanReach.set(c.channel, x);
      }
      const opps = await this.createdOpps(tx, ctx.tenantId, cur, from, to);
      const avg = (l: { days: number; amount: number }[], k: 'days' | 'amount') => (l.length ? l.reduce((n, x) => n + x[k], 0) / l.length : null);
      const dE = avg(withEvent, 'days'), dN = avg(without, 'days'), aE = avg(withEvent, 'amount'), aN = avg(without, 'amount');
      const ranked = [...channels.values()].sort((a, b) => b.credit.linear - a.credit.linear);
      const top = ranked[0];
      const share = (m: AttributionModel) => { const t = ranked.reduce((n, c) => n + c.credit[m], 0); return top && t ? top.credit[m] / t : null; };
      const names = new Set([...channels.keys(), ...chanReach.keys(), ...opps.keys()]);
      return {
        period: { key: period, from: from.toISOString(), to: to.toISOString() },
        currencyCode: cur,
        totals: { wonMinor, wonDeals: deals.length, touchedMinor, touchedDeals: touched, untouchedMinor, untouchedDeals: untouched, spendMinor: spend, otherCurrencyDeals: otherCurrency, unpricedMessages: cost.unpriced, foreignCosts: cost.foreign },
        campaigns: campaigns.slice(0, 50),
        channels: [...names].map((channel) => ({
          channel, credit: channels.get(channel)?.credit ?? zero(), deals: channels.get(channel)?.deals.size ?? 0,
          ...(chanReach.get(channel) ?? { contacts: 0, touches: 0, costMinor: 0 }),
          opps: opps.get(channel)?.count ?? zero(), pipeline: opps.get(channel)?.amount ?? zero(),
        })).sort((a, b) => b.credit.linear - a.credit.linear || b.contacts - a.contacts),
        typicalPath: typicalPath(paths),
        eventEffect: dE !== null && dN !== null && aE !== null && aN ? { daysFaster: Math.round(dN - dE), sizeRatio: Math.round((aE / aN) * 10) / 10 } : null,
        modelShare: top ? { channel: top.channel, first: share('first'), last: share('last'), linear: share('linear'), u_shaped: share('u_shaped') } : null,
      };
    });
  }

  /** Opportunities created in the period, credited like won deals (touches up to now for open ones, up to the close for won ones). */
  private async createdOpps(tx: Tx, tenantId: string, cur: string, from: Date, to: Date) {
    const os = await rows<{ id: string; person_id: string; minor: string; cur: string; close: Date }>(tx, sql`
      select o.id, o.point_of_contact_id as person_id, coalesce(o.amount->>'amountMinor', '0') as minor, coalesce(o.amount->>'currencyCode', ${cur}) as cur,
             case when ${STAGE_TYPE} = 'WON' then coalesce(o.close_date::timestamptz, o.updated_at) else now() end as close
      from opportunity o where o.tenant_id = ${tenantId} and o.deleted_at is null and o.point_of_contact_id is not null and ${STAGE_TYPE} <> 'LOST' and o.created_at >= ${from.toISOString()} and o.created_at < ${to.toISOString()}`);
    const byChannel = new Map<string, { count: Credits; amount: Credits }>();
    const touchMap = await this.touchesFor(tx, [...new Set(os.map((o) => o.person_id))], new Date(from.getTime() - LOOKBACK_DAYS * DAY), new Date(to.getTime() + DAY));
    for (const o of os) {
      if (o.cur !== cur) continue;
      const ts = this.dealTouches(touchMap, o);
      if (!ts.length) continue;
      for (const m of ATTRIBUTION_MODELS) {
        const w = creditFor(m, ts.length);
        ts.forEach((t, i) => {
          const c = byChannel.get(t.channel) ?? { count: zero(), amount: zero() };
          c.count[m] += w[i]!;
          c.amount[m] += Number(o.minor) * w[i]!;
          byChannel.set(t.channel, c);
        });
      }
    }
    return byChannel;
  }

  /** One campaign: credit under each model, where it sits in the paths, and the won deals it touched. */
  async campaign(ctx: RequestContext, key: string, q: unknown) {
    const { period } = parse(ReportQuery, q);
    const cut = key.indexOf(':');
    const kind = cut > 0 ? key.slice(0, cut) : '';
    const refId = cut > 0 ? key.slice(cut + 1) : '';
    if (!kind || !refId) throw badRequest('Unknown campaign');
    const { from, to } = periodRange(period);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.currency(tx, ctx.tenantId);
      const meta = await row<{ label: string | null; channel: string | null; at: string | null }>(tx, sql`select max(label) as label, max(channel) as channel, min(at)::text as at from (${TOUCHES}) t where t.kind = ${kind} and t.ref_id = ${refId}`);
      if (!meta?.label) throw notFound('Campaign not found');
      const { deals } = await this.wonDeals(tx, ctx.tenantId, cur, from, to);
      const touchMap = await this.touchesFor(tx, [...new Set(deals.map((d) => d.person_id).filter(Boolean))], new Date(from.getTime() - LOOKBACK_DAYS * DAY), to);
      const credit = zero();
      const hits: { id: string; name: string; person: string; minor: number; close: Date; path: { label: string; mine: boolean }[]; credit: Credits; pos: string }[] = [];
      let first = 0, last = 0, middle = 0;
      for (const d of deals) {
        const ts = this.dealTouches(touchMap, d);
        const idx = ts.findIndex((t) => t.kind === kind && t.ref_id === refId);
        if (idx < 0) continue;
        const c = zero();
        for (const m of ATTRIBUTION_MODELS) { c[m] = Number(d.minor) * creditFor(m, ts.length)[idx]!; credit[m] += c[m]; }
        const pos = ts.length === 1 ? 'only' : idx === 0 ? 'first' : idx === ts.length - 1 ? 'last' : 'middle';
        if (pos === 'first' || pos === 'only') first++;
        if (pos === 'last' || pos === 'only') last++;
        if (pos === 'middle') middle++;
        hits.push({ id: d.id, name: d.name, person: d.person_name, minor: Number(d.minor), close: d.close, path: ts.map((t, i) => ({ label: i === idx ? t.label : stepKey(t), mine: i === idx })), credit: c, pos });
      }
      const reach = await row<{ contacts: number; touches: number }>(tx, sql`select count(distinct person_id)::int contacts, count(*)::int touches from (${TOUCHES}) t where t.kind = ${kind} and t.ref_id = ${refId} and t.at >= ${from.toISOString()} and t.at < ${to.toISOString()}`);
      const cost = await this.costs(ctx, tx, cur, from, to);
      return {
        key, kind, refId, name: meta.label, channel: meta.channel, firstTouchAt: meta.at, currencyCode: cur, period: { key: period, from: from.toISOString(), to: to.toISOString() },
        contacts: reach?.contacts ?? 0, touches: reach?.touches ?? 0, costMinor: cost.byKey.get(key) ?? 0,
        dealsTouched: hits.length, credit, started: first, closed: last, middle,
        deals: hits.sort((a, b) => when(b.close) - when(a.close)).map((h) => ({ id: h.id, name: h.name, contact: h.person, valueMinor: String(h.minor), wonAt: h.close, path: h.path, credit: h.credit, position: h.pos })),
      };
    });
  }

  async addCost(ctx: RequestContext, body: unknown) {
    const b = parse(z.object({
      refType: z.enum(['event', 'form', 'journey', 'broadcast', 'campaign', 'other']),
      refId: z.string().uuid().nullable().optional(),
      label: z.string().trim().min(1).max(200),
      amountMinor: z.string().regex(/^\d+$/),
      currency: z.string().length(3).optional(),
      incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }), body);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = b.currency?.toUpperCase() ?? (await this.currency(tx, ctx.tenantId));
      const r = await row<{ id: string }>(tx, sql`insert into marketing_cost (tenant_id, ref_type, ref_id, label, amount_minor, currency, incurred_on, created_by) values (${ctx.tenantId}, ${b.refType}, ${b.refId ?? null}, ${b.label}, ${b.amountMinor}, ${cur}, ${b.incurredOn ?? sql`current_date`}, ${ctx.memberId ?? null}) returning id`);
      return { id: r!.id };
    });
  }

  async listCosts(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, ref_type as "refType", ref_id as "refId", label, amount_minor::text as "amountMinor", currency, incurred_on::text as "incurredOn" from marketing_cost where tenant_id = ${ctx.tenantId} order by incurred_on desc, created_at desc limit 200`));
  }
}

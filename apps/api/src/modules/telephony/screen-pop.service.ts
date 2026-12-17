import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CcHub } from './cc-hub';
import { numberTail } from './number';
import { OPEN_TICKETS_PORT, type OpenTicketsPort, type TicketBrief } from './ports';

export type PersonMatch = { id: string; name: string; companyId: string | null; companyName: string | null; programmeId: string | null; jobTitle: string | null; namePronunciation: string | null };

/** Matches by the last nine digits so `0803…`, `+234803…` and `234803…` all find the same person. */
type PersonRow = { id: string; name: { firstName?: string; lastName?: string } | null; company_id: string | null; company_name: string | null; programme_id: string | null; job_title: string | null; name_pronunciation: string | null };

/**
 * Matches by the last nine digits so `0803…`, `+234803…` and `234803…` all find the same person.
 * The primary number is looked up on its own so the phone-tail index serves it (about 5 ms);
 * a single query with an OR over the extra numbers scanned the whole table (1-2 s at 100k contacts).
 * Extra numbers are only searched when the primary lookup finds nobody.
 */
export async function findPersonByNumber(tx: Tx, tenantId: string, number: string): Promise<PersonMatch | null> {
  const tail = numberTail(number);
  if (tail.length < 7) return null;
  const cols = sql`select p.id, p.name, p.company_id, c.name as company_name, p.programme_id, p.job_title, p.name_pronunciation
    from person p left join company c on c.id = p.company_id`;
  let r = await row<PersonRow>(tx, sql`${cols}
    where p.tenant_id = ${tenantId} and p.deleted_at is null
      and right(regexp_replace(coalesce(p.phones->>'primaryPhoneNumber', ''), '\D', '', 'g'), 9) = ${tail}
    order by p.updated_at desc limit 1`);
  r ??= await row<PersonRow>(tx, sql`${cols}
    where p.tenant_id = ${tenantId} and p.deleted_at is null and jsonb_typeof(p.phones->'additionalPhones') = 'array'
      and exists (select 1 from jsonb_array_elements(p.phones->'additionalPhones') a
                  where right(regexp_replace(coalesce(a->>'number', a #>> '{}', ''), '\D', '', 'g'), 9) = ${tail})
    order by p.updated_at desc limit 1`);
  if (!r) return null;
  const name = [r.name?.firstName, r.name?.lastName].filter(Boolean).join(' ');
  return { id: r.id, name, companyId: r.company_id, companyName: r.company_name, programmeId: r.programme_id, jobTitle: r.job_title, namePronunciation: r.name_pronunciation };
}

export async function personById(tx: Tx, tenantId: string, id: string): Promise<PersonMatch | null> {
  const r = await row<{ id: string; name: { firstName?: string; lastName?: string } | null; company_id: string | null; company_name: string | null; programme_id: string | null; job_title: string | null; name_pronunciation: string | null }>(tx, sql`
    select p.id, p.name, p.company_id, c.name as company_name, p.programme_id, p.job_title, p.name_pronunciation
    from person p left join company c on c.id = p.company_id where p.tenant_id = ${tenantId} and p.id = ${id} and p.deleted_at is null`);
  if (!r) return null;
  return { id: r.id, name: [r.name?.firstName, r.name?.lastName].filter(Boolean).join(' '), companyId: r.company_id, companyName: r.company_name, programmeId: r.programme_id, jobTitle: r.job_title, namePronunciation: r.name_pronunciation };
}

export type ScreenPop = {
  callId: string;
  externalCallId: string | null;
  direction: string;
  number: string | null;
  contact: PersonMatch | null;
  recentInteractions: { name: string; happenedAt: string; linkedObject: string | null; linkedId: string | null }[];
  openTickets: TicketBrief[];
  extras: Record<string, unknown>;
  resolvedInMs: number;
};

export type PopCall = { id: string; external_call_id: string | null; direction: string; from_number: string | null; to_number: string | null; programme_id: string | null; campaign: string | null; person_id: string | null };
export type PopContributor = (ctx: RequestContext, call: PopCall, person: PersonMatch | null) => Promise<unknown>;

@Injectable()
export class ScreenPopService {
  private readonly contributors = new Map<string, PopContributor>();

  constructor(
    private readonly db: DbService,
    private readonly hub: CcHub,
    @Optional() @Inject(OPEN_TICKETS_PORT) private readonly tickets?: OpenTicketsPort,
  ) {}

  /** Other modules add context to the pop (e.g. the programme script) without telephony importing them. */
  registerContributor(name: string, fn: PopContributor): void {
    this.contributors.set(name, fn);
  }

  async build(tenantId: string, call: PopCall): Promise<ScreenPop> {
    const t0 = performance.now();
    const ctx = systemContext(tenantId);
    const number = call.direction === 'INBOUND' ? call.from_number : call.to_number;
    return this.db.withTenantTx(ctx, async (tx) => {
      const person = (call.person_id ? await personById(tx, tenantId, call.person_id) : null) ?? (number ? await findPersonByNumber(tx, tenantId, number) : null);
      const [recent, openTickets, extras] = await Promise.all([
        person
          ? rows<{ name: string; happened_at: string; linked_object: string | null; linked_id: string | null }>(tx, sql`
              select name, happened_at, linked_object, linked_id from timeline_activity where target_object = 'person' and target_id = ${person.id}
              order by happened_at desc limit 5`)
          : Promise.resolve([]),
        person && this.tickets ? this.tickets.openTickets(ctx, person.id, 5).catch(() => []) : Promise.resolve([] as TicketBrief[]),
        this.runContributors(ctx, call, person),
      ]);
      return {
        callId: call.id, externalCallId: call.external_call_id, direction: call.direction, number, contact: person,
        recentInteractions: recent.map((r) => ({ name: r.name, happenedAt: toIso(r.happened_at), linkedObject: r.linked_object, linkedId: r.linked_id })),
        openTickets, extras, resolvedInMs: Math.round(performance.now() - t0),
      };
    });
  }

  private async runContributors(ctx: RequestContext, call: PopCall, person: PersonMatch | null): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    await Promise.all([...this.contributors].map(async ([k, fn]) => {
      try { out[k] = await fn(ctx, call, person); } catch { out[k] = null; } // one failing contributor must not blank the pop
    }));
    return out;
  }

  /** Pushes a pop to one agent's browser. */
  async push(tenantId: string, memberId: string, call: PopCall): Promise<ScreenPop> {
    const pop = await this.build(tenantId, call);
    await this.hub.publish(tenantId, { type: 'screen-pop', memberId, programmeId: call.programme_id, data: pop });
    return pop;
  }
}

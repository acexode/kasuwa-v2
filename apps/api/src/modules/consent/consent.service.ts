import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { FieldEncryptionService, isEncryptedField } from '../../core/crypto/field-encryption.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, notFound } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, tryGetRequestContext, type RequestContext } from '../../core/request-context/request-context';
import {
  CONSENT_CHANNELS, PHONE_CHANNELS, type CanContactOptions, type ConsentChannel, type ConsentDecision, type ConsentPort, type ConsentPurpose,
  type QuietHoursResult,
} from './consent.port';
import { CALLING_CODES, countryOf, emailsOf, normaliseE164, phonesOf } from './phone';
import { checkQuietHours, isHhmm, windowFor, type QuietHoursOverrides } from './quiet-hours';
import { hashContactPoint, normaliseContactPoint, sqlTexts, sqlUuids, type SubjectType } from './subjects';

const LAWFUL_BASES = ['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'] as const;

export type ComplianceSettings = {
  optInMode: boolean;
  defaultCountry: string;
  defaultTimezone: string;
  quietHours: QuietHoursOverrides;
  regime: string;
  dsarDays: Record<string, number>;
};

export const DEFAULT_SETTINGS: ComplianceSettings = {
  optInMode: true, defaultCountry: 'NG', defaultTimezone: 'Africa/Lagos', quietHours: {}, regime: 'NDPA', dsarDays: {},
};

type SettingsRow = {
  opt_in_mode: boolean; default_country: string; default_timezone: string; quiet_hours: QuietHoursOverrides; regime: string; dsar_days: Record<string, number>;
};

export type ConsentInput = {
  /** Exactly one subject: a contact, a lead, or a bare contact point (email or phone). */
  personId?: string;
  leadId?: string;
  /** Required for a contact-point subject; optional on a lead (the address the consent was given for). */
  contactPoint?: string;
  purpose: string;
  channel: string;
  lawfulBasis?: string;
  source?: string;
  ipAddress?: string;
  textVersion?: string;
  evidence?: Record<string, unknown>;
  expiresAt?: string | null;
};

const deny = (reason: ConsentDecision['reason'], message: string, extra: Partial<ConsentDecision> = {}): ConsentDecision => ({ allowed: false, reason, message, ...extra });

@Injectable()
export class ConsentService implements ConsentPort {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
    private readonly fieldCrypto: FieldEncryptionService,
    private readonly outbox: OutboxService,
  ) {}

  // ---- settings ----------------------------------------------------------------

  async settings(tx: Tx): Promise<ComplianceSettings> {
    const r = await row<SettingsRow>(tx, sql`select opt_in_mode, default_country, default_timezone, quiet_hours, regime, dsar_days from compliance_settings`);
    if (!r) return { ...DEFAULT_SETTINGS };
    return {
      optInMode: r.opt_in_mode, defaultCountry: r.default_country, defaultTimezone: r.default_timezone, quietHours: r.quiet_hours ?? {},
      regime: r.regime, dsarDays: r.dsar_days ?? {},
    };
  }

  async updateSettings(ctx: RequestContext, patch: Partial<ComplianceSettings>): Promise<ComplianceSettings> {
    if (patch.defaultCountry && !CALLING_CODES[patch.defaultCountry]) throw badRequest(`Unsupported country "${patch.defaultCountry}"`);
    for (const [country, w] of Object.entries(patch.quietHours ?? {})) {
      for (const t of [w.start, w.end]) if (t !== undefined && !isHhmm(t)) throw badRequest(`Quiet hours for ${country} must be HH:MM`);
      if (w.timeZone) {
        try {
          new Intl.DateTimeFormat('en', { timeZone: w.timeZone });
        } catch {
          throw badRequest(`Unknown time zone "${w.timeZone}"`);
        }
      }
    }
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.settings(tx);
      const next = { ...cur, ...patch };
      await tx.execute(sql`insert into compliance_settings (tenant_id, opt_in_mode, default_country, default_timezone, quiet_hours, regime, dsar_days, updated_at)
        values (${ctx.tenantId}, ${next.optInMode}, ${next.defaultCountry}, ${next.defaultTimezone}, ${JSON.stringify(next.quietHours)}::jsonb, ${next.regime}, ${JSON.stringify(next.dsarDays)}::jsonb, now())
        on conflict (tenant_id) do update set opt_in_mode = excluded.opt_in_mode, default_country = excluded.default_country,
          default_timezone = excluded.default_timezone, quiet_hours = excluded.quiet_hours, regime = excluded.regime, dsar_days = excluded.dsar_days, updated_at = now()`);
      await this.outbox.emit(tx, ctx, { type: 'config.compliance_settings_updated', payload: { before: cur, after: next } });
      return next;
    });
  }

  // ---- ledger ------------------------------------------------------------------

  private assertChannelPurpose(channel: string, purpose: string): void {
    if (channel !== 'ALL' && !(CONSENT_CHANNELS as readonly string[]).includes(channel)) throw badRequest(`Unknown channel "${channel}"`);
    if (!purpose.trim()) throw badRequest('purpose is required');
  }

  /** One ledger write for any subject. Contact rows go through the generic records layer; lead and contact-point rows are plain inserts. */
  private async write(ctx: RequestContext, tx: Tx, status: 'GRANTED' | 'WITHDRAWN', input: ConsentInput & { lawfulBasis?: string; expiresAt?: string | null }) {
    this.assertChannelPurpose(input.channel, input.purpose);
    const subjects = (input.personId ? 1 : 0) + (input.leadId ? 1 : 0) + (!input.personId && !input.leadId && input.contactPoint ? 1 : 0);
    if (subjects !== 1 || (input.personId && input.leadId)) throw badRequest('Give exactly one of personId, leadId or contactPoint');
    const when = new Date().toISOString();
    const common = {
      purpose: input.purpose, channel: input.channel, lawfulBasis: status === 'GRANTED' ? input.lawfulBasis ?? 'CONSENT' : 'CONSENT', status,
      source: input.source ?? null, ipAddress: input.ipAddress ?? null, textVersion: input.textVersion ?? null, evidence: input.evidence ?? null,
      ...(status === 'GRANTED' ? { grantedAt: when, expiresAt: input.expiresAt ?? null } : { withdrawnAt: when }),
    };
    if (input.personId) return this.records.create(tx, ctx, 'consentRecord', { personId: input.personId, ...common });

    const settings = await this.settings(tx);
    let point: string | null = null;
    const rawPoint = input.contactPoint;
    if (rawPoint) {
      point = normaliseContactPoint(rawPoint, input.channel as ConsentChannel | 'ALL', settings.defaultCountry);
      if (!point) throw badRequest('The contact point is not a valid email address or phone number');
    }
    const type: SubjectType = input.leadId ? 'lead' : 'contact_point';
    const actor = JSON.stringify({ source: ctx.actor.type.toUpperCase(), name: ctx.userName ?? 'System' });
    const ins = await row<{ id: string }>(
      tx,
      sql`insert into consent_record (tenant_id, subject_type, subject_id, contact_point, purpose, channel, lawful_basis, status, source, ip_address, text_version, evidence, granted_at, expires_at, withdrawn_at, created_by, updated_by)
        values (${ctx.tenantId}, ${type}, ${input.leadId ?? null}, ${point}, ${common.purpose}, ${common.channel}, ${common.lawfulBasis}, ${status}, ${common.source}, ${common.ipAddress}, ${common.textVersion},
          ${common.evidence ? JSON.stringify(common.evidence) : null}::jsonb, ${status === 'GRANTED' ? when : null}::timestamptz, ${status === 'GRANTED' ? input.expiresAt ?? null : null}::timestamptz,
          ${status === 'WITHDRAWN' ? when : null}::timestamptz, ${actor}::jsonb, ${actor}::jsonb) returning id`,
    );
    return { id: ins!.id, subjectType: type, subjectId: input.leadId ?? null, contactPoint: point, ...common };
  }

  async grant(ctx: RequestContext, tx: Tx, input: ConsentInput) {
    return this.write(ctx, tx, 'GRANTED', input);
  }

  async withdraw(ctx: RequestContext, tx: Tx, input: Omit<ConsentInput, 'lawfulBasis' | 'expiresAt'>) {
    return this.write(ctx, tx, 'WITHDRAWN', input);
  }

  private async tenantOf(tx: Tx): Promise<string> {
    return (await row<{ t: string }>(tx, sql`select current_setting('app.tenant_id') as t`))!.t;
  }

  /**
   * Everything that speaks for a contact: the leads that are (or match) them and the contact points they use,
   * plus the hashed forms an erasure leaves behind. A consent given on a lead form still governs the same address.
   */
  async scopeOf(tx: Tx, personId: string): Promise<{ leadIds: string[]; points: string[]; tenantId: string }> {
    const tenantId = await this.tenantOf(tx);
    const addrs = (await this.personAddresses(tx, systemContext(tenantId), personId)) ?? { emails: [], phones: [] };
    const points = [...addrs.emails, ...addrs.phones];
    const conds = [sql`converted_person_id = ${personId}`];
    if (addrs.emails.length) conds.push(sql`lower(emails->>'primaryEmail') in (${sqlTexts(addrs.emails)})`);
    if (addrs.phones.length) conds.push(sql`phones->>'primaryPhoneNumber' in (${sqlTexts(addrs.phones)})`);
    const leads = await rows<{ id: string }>(tx, sql`select id from lead where deleted_at is null and (${sql.join(conds, sql` or `)})`);
    return { leadIds: leads.map((l) => l.id), points: [...points, ...points.map((p) => hashContactPoint(tenantId, p))], tenantId };
  }

  private mapLedger(r: Record<string, unknown>[]) {
    return r.map((x) => ({
      id: x.id as string, subjectType: (x.subject_type as SubjectType) ?? 'person', subjectId: (x.subject_id as string | null) ?? null,
      contactPoint: (x.contact_point as string | null) ?? null, purpose: x.purpose as string, channel: x.channel as string, lawfulBasis: x.lawful_basis as string,
      status: x.status as string, source: x.source as string | null, ipAddress: x.ip_address as string | null, textVersion: x.text_version as string | null,
      evidence: x.evidence, carriedFrom: (x.carried_from as string | null) ?? null,
      grantedAt: x.granted_at ? toIso(x.granted_at as string) : null, expiresAt: x.expires_at ? toIso(x.expires_at as string) : null,
      withdrawnAt: x.withdrawn_at ? toIso(x.withdrawn_at as string) : null, createdAt: toIso(x.created_at as string),
    }));
  }

  private ledgerQuery(tx: Tx, conds: SQL[]) {
    return rows<Record<string, unknown>>(
      tx,
      sql`select id, subject_type, subject_id, contact_point, purpose, channel, lawful_basis, status, source, ip_address, text_version, evidence, carried_from, granted_at, expires_at, withdrawn_at, created_at
          from consent_record where deleted_at is null and (${sql.join(conds, sql` or `)}) order by created_at desc, id desc limit 500`,
    );
  }

  /**
   * Headline figures for the consent page: how many contacts have said yes per channel, how many have no ledger row at
   * all, where the last 30 days of grants came from, and the DND list by origin. Counts only; no personal data.
   */
  async summary(tx: Tx) {
    const people = await row<{ contacts: number; whatsapp: number; sms: number; none: number }>(tx, sql`
      with latest as (
        select distinct on (person_id, channel) person_id, channel, status, expires_at
        from consent_record
        where person_id is not null and subject_type = 'person' and purpose = 'marketing' and deleted_at is null
        order by person_id, channel, created_at desc
      ), yes as (
        select person_id, channel from latest where status = 'GRANTED' and (expires_at is null or expires_at > now())
      )
      select
        (select count(*) from person where deleted_at is null)::int as contacts,
        (select count(distinct person_id) from yes where channel in ('WHATSAPP', 'ALL'))::int as whatsapp,
        (select count(distinct person_id) from yes where channel in ('SMS', 'ALL'))::int as sms,
        (select count(*) from person p where p.deleted_at is null and not exists (select 1 from consent_record c where c.person_id = p.id and c.deleted_at is null))::int as none`);
    const sources = await rows<{ source: string | null; n: number }>(tx, sql`
      select coalesce(nullif(source, ''), 'unknown') as source, count(*)::int as n
      from consent_record
      where status = 'GRANTED' and deleted_at is null and created_at > now() - interval '30 days'
      group by 1 order by n desc, source limit 6`);
    const dnd = await rows<{ source: string; n: number; last_at: string | null }>(tx, sql`
      select source, count(*)::int as n, max(created_at) as last_at from dnd_entry where deleted_at is null group by source`);
    const by = (k: string) => dnd.find((d) => d.source === k);
    const nccAt = by('NCC')?.last_at;
    return {
      contacts: people?.contacts ?? 0, whatsappOptIn: people?.whatsapp ?? 0, smsOptIn: people?.sms ?? 0, noConsentRecord: people?.none ?? 0,
      sources: sources.map((r) => ({ source: r.source ?? 'unknown', count: r.n })),
      dnd: { total: dnd.reduce((a, d) => a + d.n, 0), ncc: by('NCC')?.n ?? 0, customerRequest: by('CUSTOMER_REQUEST')?.n ?? 0, tenant: by('TENANT')?.n ?? 0, lastNccAt: nccAt ? toIso(nccAt) : null },
    };
  }

  /** The contact's ledger: their own rows, their leads' rows and the rows on every contact point they use (newest first). */
  async ledger(tx: Tx, personId: string) {
    const { leadIds, points } = await this.scopeOf(tx, personId);
    const conds = [sql`person_id = ${personId}`];
    if (leadIds.length) conds.push(sql`(subject_type = 'lead' and subject_id in (${sqlUuids(leadIds)}))`);
    if (points.length) conds.push(sql`contact_point in (${sqlTexts(points)})`);
    return this.mapLedger(await this.ledgerQuery(tx, conds));
  }

  async leadLedger(tx: Tx, leadId: string) {
    const lead = await row<{ emails: { primaryEmail?: string } | null; phones: { primaryPhoneNumber?: string } | null }>(tx, sql`select emails, phones from lead where id = ${leadId} and deleted_at is null`);
    if (!lead) throw notFound('Lead not found');
    const tenantId = await this.tenantOf(tx);
    const points = [lead.emails?.primaryEmail?.toLowerCase(), lead.phones?.primaryPhoneNumber].filter((x): x is string => !!x);
    const all = [...points, ...points.map((p) => hashContactPoint(tenantId, p))];
    const conds = [sql`(subject_type = 'lead' and subject_id = ${leadId})`];
    if (all.length) conds.push(sql`contact_point in (${sqlTexts(all)})`);
    return this.mapLedger(await this.ledgerQuery(tx, conds));
  }

  /** Rows on one address, whoever uses it. */
  async contactPointLedger(tx: Tx, address: string) {
    const s = await this.settings(tx);
    const point = normaliseContactPoint(address, 'ALL', s.defaultCountry);
    if (!point) throw badRequest('The contact point is not a valid email address or phone number');
    const tenantId = await this.tenantOf(tx);
    return { contactPoint: point, ledger: this.mapLedger(await this.ledgerQuery(tx, [sql`contact_point in (${point}, ${hashContactPoint(tenantId, point)})`])) };
  }

  /** Current standing per purpose and channel: the latest ledger row decides. */
  standingOf(all: ReturnType<ConsentService['mapLedger']>) {
    const latest = new Map<string, (typeof all)[number]>();
    for (const e of all) {
      const key = `${e.purpose}|${e.channel}`;
      if (!latest.has(key)) latest.set(key, e); // ledger is newest first
    }
    const now = Date.now();
    return [...latest.values()].map((e) => ({
      purpose: e.purpose, channel: e.channel, lawfulBasis: e.lawfulBasis, subjectType: e.subjectType,
      status: e.status === 'GRANTED' && e.expiresAt && Date.parse(e.expiresAt) <= now ? 'EXPIRED' : e.status,
      since: e.createdAt, expiresAt: e.expiresAt,
    }));
  }

  async standing(tx: Tx, personId: string) {
    return this.standingOf(await this.ledger(tx, personId));
  }

  // ---- lawful basis for processing (separate from permission to communicate) ----------------------------------

  async recordProcessingBasis(ctx: RequestContext, tx: Tx, input: {
    personId?: string; leadId?: string; lawfulBasis: string; purpose?: string; noticeVersion?: string | null; noticeText?: string | null; source?: string | null; evidence?: Record<string, unknown> | null;
  }): Promise<{ id: string; created: boolean }> {
    if (!!input.personId === !!input.leadId) throw badRequest('Give exactly one of personId or leadId');
    if (!(LAWFUL_BASES as readonly string[]).includes(input.lawfulBasis)) throw badRequest(`Unknown lawful basis "${input.lawfulBasis}"`);
    const purpose = input.purpose?.trim() || 'general';
    const subject = input.personId ? sql`person_id = ${input.personId}` : sql`lead_id = ${input.leadId}`;
    // The same basis under the same notice version is already on file: a re-submission adds nothing.
    const last = await row<{ id: string; lawful_basis: string; notice_version: string | null }>(tx, sql`select id, lawful_basis, notice_version from processing_basis where ${subject} and purpose = ${purpose} order by recorded_at desc, id desc limit 1`);
    if (last && last.lawful_basis === input.lawfulBasis && (last.notice_version ?? null) === (input.noticeVersion ?? null)) return { id: last.id, created: false };
    const r = await row<{ id: string }>(
      tx,
      sql`insert into processing_basis (tenant_id, person_id, lead_id, purpose, lawful_basis, notice_version, notice_text, source, evidence)
        values (${ctx.tenantId}, ${input.personId ?? null}, ${input.leadId ?? null}, ${purpose}, ${input.lawfulBasis}, ${input.noticeVersion ?? null}, ${input.noticeText ?? null}, ${input.source ?? null},
          ${input.evidence ? JSON.stringify(input.evidence) : null}::jsonb) returning id`,
    );
    return { id: r!.id, created: true };
  }

  private mapBasis(r: Record<string, unknown>[]) {
    return r.map((x) => ({
      id: x.id as string, personId: (x.person_id as string | null) ?? null, leadId: (x.lead_id as string | null) ?? null, purpose: x.purpose as string, lawfulBasis: x.lawful_basis as string,
      noticeVersion: (x.notice_version as string | null) ?? null, noticeText: (x.notice_text as string | null) ?? null, source: (x.source as string | null) ?? null,
      evidence: x.evidence ?? null, recordedAt: toIso(x.recorded_at as string),
    }));
  }

  private basisQuery(tx: Tx, conds: SQL[]) {
    return rows<Record<string, unknown>>(
      tx,
      sql`select id, person_id, lead_id, purpose, lawful_basis, notice_version, notice_text, source, evidence, recorded_at from processing_basis
          where ${sql.join(conds, sql` or `)} order by recorded_at desc, id desc limit 200`,
    );
  }

  async processing(tx: Tx, personId: string) {
    const { leadIds } = await this.scopeOf(tx, personId);
    const conds = [sql`person_id = ${personId}`];
    if (leadIds.length) conds.push(sql`lead_id in (${sqlUuids(leadIds)})`);
    return this.mapBasis(await this.basisQuery(tx, conds));
  }

  async leadProcessing(tx: Tx, leadId: string) {
    return this.mapBasis(await this.basisQuery(tx, [sql`lead_id = ${leadId}`]));
  }

  async preferences(tx: Tx, personId: string): Promise<Record<string, boolean>> {
    const r = await rows<{ channel: string; enabled: boolean }>(tx, sql`select channel, enabled from communication_preference where person_id = ${personId}`);
    return Object.fromEntries(CONSENT_CHANNELS.map((c) => [c, r.find((x) => x.channel === c)?.enabled ?? true]));
  }

  async setPreferences(ctx: RequestContext, tx: Tx, personId: string, prefs: Partial<Record<ConsentChannel, boolean>>): Promise<Record<string, boolean>> {
    const p = await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`);
    if (!p) throw notFound('Person not found');
    for (const [channel, enabled] of Object.entries(prefs)) {
      if (!(CONSENT_CHANNELS as readonly string[]).includes(channel)) throw badRequest(`Unknown channel "${channel}"`);
      await tx.execute(sql`insert into communication_preference (tenant_id, person_id, channel, enabled, updated_at) values (${ctx.tenantId}, ${personId}, ${channel}, ${enabled}, now())
        on conflict (tenant_id, person_id, channel) do update set enabled = excluded.enabled, updated_at = now()`);
    }
    await this.outbox.emit(tx, ctx, { type: 'consent.preferences_updated', object: 'person', recordId: personId, payload: { prefs } });
    return this.preferences(tx, personId);
  }

  // ---- decisions ---------------------------------------------------------------

  /** Runs `fn` in a tenant transaction (or the supplied one). Tenant comes from options or the ambient request context. */
  private async run<T>(opts: Pick<CanContactOptions, 'ctx' | 'tenantId' | 'tx'> | undefined, fn: (tx: Tx, ctx: RequestContext) => Promise<T>): Promise<T> {
    const ctx = opts?.ctx ?? (opts?.tenantId ? systemContext(opts.tenantId) : tryGetRequestContext());
    if (!ctx) throw new Error('canContact needs a tenant: pass ctx or tenantId');
    if (opts?.tx) return fn(opts.tx, ctx);
    return this.dbs.withTenantTx(ctx, (tx) => fn(tx, ctx));
  }

  /** Addresses of one contact (decrypted when the workspace encrypts them), for sending an opt-in request. */
  addressesOf(tx: Tx, ctx: RequestContext, personId: string) {
    return this.personAddresses(tx, ctx, personId);
  }

  /** person.emails / person.phones, decrypted when the tenant marked them encrypted. */
  private async personAddresses(tx: Tx, ctx: RequestContext, personId: string): Promise<{ emails: string[]; phones: string[]; defaultCountry: string } | null> {
    const p = await row<{ emails: unknown; phones: unknown }>(tx, sql`select emails, phones from person where id = ${personId} and deleted_at is null`);
    if (!p) return null;
    const obj = (await this.metadata.index(ctx.tenantId, tx)).object('person');
    const reveal = async (field: 'emails' | 'phones', v: unknown): Promise<unknown> => {
      const f = obj?.fields.find((x) => x.apiName === field);
      return f && isEncryptedField(f) ? this.fieldCrypto.reveal(tx, ctx.tenantId, 'person', field, v) : v;
    };
    const s = await this.settings(tx);
    return { emails: emailsOf(await reveal('emails', p.emails)), phones: phonesOf(await reveal('phones', p.phones), s.defaultCountry), defaultCountry: s.defaultCountry };
  }

  async canContact(personId: string, channel: ConsentChannel, purpose: ConsentPurpose, opts: CanContactOptions = {}): Promise<ConsentDecision> {
    try {
      return await this.run(opts, (tx, ctx) => this.decide(tx, ctx, personId, channel, purpose, opts));
    } catch (e) {
      // Fail closed: a broken lookup must never turn into permission to contact.
      return deny('no_consent', `Consent check failed: ${(e as Error).message}`);
    }
  }

  /**
   * The ledger verdict for one address: the newest row among the contact's own rows, the rows of their leads and the rows on
   * this contact point decides. A withdrawal wins a tie. Rows on the point apply to every record that uses it.
   */
  private async ledgerVerdict(
    tx: Tx, tenantId: string, personId: string, leadIds: string[], point: string | null, channel: ConsentChannel, purpose: ConsentPurpose, settings: ComplianceSettings, at: Date,
  ): Promise<ConsentDecision | null> {
    const conds = [sql`person_id = ${personId}`];
    const pointSet = point ? [point, hashContactPoint(tenantId, point)] : [];
    if (leadIds.length) {
      conds.push(point
        ? sql`(subject_type = 'lead' and subject_id in (${sqlUuids(leadIds)}) and (contact_point is null or contact_point in (${sqlTexts(pointSet)})))`
        : sql`(subject_type = 'lead' and subject_id in (${sqlUuids(leadIds)}))`);
    }
    if (point) conds.push(sql`contact_point in (${sqlTexts(pointSet)})`);
    const latest = await row<{ status: string; lawful_basis: string; expires_at: string | null }>(
      tx,
      sql`select status, lawful_basis, expires_at from consent_record
          where purpose = ${purpose} and channel in (${channel}, 'ALL') and deleted_at is null and (${sql.join(conds, sql` or `)})
          order by created_at desc, (status in ('WITHDRAWN', 'DENIED')) desc, id desc limit 1`,
    );
    if (latest && (latest.status === 'WITHDRAWN' || latest.status === 'DENIED')) return deny('consent_withdrawn', `The person ${latest.status === 'DENIED' ? 'refused' : 'withdrew'} consent for ${purpose} on ${channel}`);
    const expired = latest?.status === 'GRANTED' && latest.expires_at !== null && Date.parse(toIso(latest.expires_at)) <= at.getTime();
    const hasConsent = latest?.status === 'GRANTED' && !expired;
    if (purpose === 'marketing' && settings.optInMode && !(hasConsent && latest!.lawful_basis === 'CONSENT')) {
      return expired ? deny('consent_expired', 'Marketing consent has expired') : deny('no_consent', 'Opt-in mode: marketing needs recorded consent');
    }
    return null;
  }

  private async decide(tx: Tx, ctx: RequestContext, personId: string, channel: ConsentChannel, purpose: ConsentPurpose, opts: CanContactOptions): Promise<ConsentDecision> {
    if (!(CONSENT_CHANNELS as readonly string[]).includes(channel)) return deny('no_consent', `Unknown channel "${channel}"`);
    const addrs = await this.personAddresses(tx, ctx, personId);
    if (!addrs) return deny('person_not_found', 'The person does not exist or has been erased');
    const at = opts.at ?? new Date();
    const settings = await this.settings(tx);
    const { leadIds } = await this.scopeOf(tx, personId);

    const isPhone = (PHONE_CHANNELS as readonly string[]).includes(channel);
    const requested = opts.address ? (isPhone ? normaliseE164(opts.address, settings.defaultCountry)?.e164 : opts.address.trim().toLowerCase()) : undefined;
    if (opts.address && !requested) return deny('no_address', 'The address is not valid');
    const candidates = channel === 'PUSH' ? [] : requested ? [requested] : isPhone ? addrs.phones : addrs.emails;

    // 1. Consent ledger, per address: consent given on a lead form or on the address itself counts, and so does an opt-out there.
    const verdicts = new Map<string, ConsentDecision | null>();
    for (const a of candidates.length ? candidates : [null]) {
      verdicts.set(a ?? '', await this.ledgerVerdict(tx, ctx.tenantId, personId, leadIds, a, channel, purpose, settings, at));
    }
    const passing = candidates.filter((a) => !verdicts.get(a));
    if (candidates.length ? !passing.length : verdicts.get('')) {
      const first = candidates.length ? candidates[0]! : '';
      return { ...verdicts.get(first)!, ...(candidates.length ? { address: first } : {}) };
    }

    // 2. Contact's own channel preferences (not for transactional messages).
    if (purpose !== 'transactional') {
      const pref = await row<{ enabled: boolean }>(tx, sql`select enabled from communication_preference where person_id = ${personId} and channel = ${channel}`);
      if (pref && !pref.enabled) return deny('channel_disabled', `The person switched off ${channel} communication`);
    }

    // 3. Address-level checks: any usable address is enough.
    if (channel === 'PUSH') return { allowed: true, reason: 'allowed', message: 'Allowed' };
    if (!candidates.length) return deny('no_address', `The person has no ${isPhone ? 'phone number' : 'email address'}`);

    let first: ConsentDecision | null = null;
    for (const a of passing) {
      const d = isPhone ? await this.checkPhone(tx, a, purpose, at, settings) : await this.checkEmail(tx, a, purpose);
      if (d.allowed) return { ...d, address: a };
      first ??= { ...d, address: a };
    }
    return first!;
  }

  private async checkPhone(tx: Tx, e164: string, purpose: ConsentPurpose, at: Date, s: ComplianceSettings): Promise<ConsentDecision> {
    if (purpose !== 'transactional') {
      if (await this.dndHit(tx, e164, at)) return deny('dnd', 'The number is on a do-not-disturb list');
      const q = checkQuietHours(at, windowFor(countryOf(e164) ?? s.defaultCountry, s.quietHours, s.defaultTimezone));
      if (q.inQuietHours) return deny('quiet_hours', `Outside contact hours (${q.window.start}-${q.window.end} ${q.window.timeZone})`, q.nextAllowedAt ? { retryAt: q.nextAllowedAt.toISOString() } : {});
    }
    return { allowed: true, reason: 'allowed', message: 'Allowed' };
  }

  private async checkEmail(tx: Tx, email: string, purpose: ConsentPurpose): Promise<ConsentDecision> {
    const sup = await row<{ reason: string }>(tx, sql`select reason from email_suppression where lower(email) = ${email} limit 1`);
    if (sup && (purpose !== 'transactional' || sup.reason === 'bounce' || sup.reason === 'complaint')) return deny('suppressed', `The address is suppressed (${sup.reason})`);
    return { allowed: true, reason: 'allowed', message: 'Allowed' };
  }

  private async dndHit(tx: Tx, e164: string, at: Date): Promise<boolean> {
    return !!(await row(tx, sql`select 1 from dnd_entry where e164 = ${e164} and deleted_at is null and (expires_at is null or expires_at > ${at.toISOString()}::timestamptz) limit 1`));
  }

  async isDnd(phone: string, opts?: Pick<CanContactOptions, 'ctx' | 'tenantId' | 'tx'>): Promise<boolean> {
    return this.run(opts, async (tx) => {
      const s = await this.settings(tx);
      const n = normaliseE164(phone, s.defaultCountry);
      if (!n) return true; // an unparseable number cannot be shown to be safe
      return this.dndHit(tx, n.e164, new Date());
    });
  }

  async quietHours(numberOrCountry: string, opts?: Pick<CanContactOptions, 'ctx' | 'tenantId' | 'tx' | 'at'>): Promise<QuietHoursResult> {
    return this.run(opts, async (tx) => {
      const s = await this.settings(tx);
      const country = /^[A-Za-z]{2}$/.test(numberOrCountry) ? numberOrCountry.toUpperCase() : (normaliseE164(numberOrCountry, s.defaultCountry)?.country ?? s.defaultCountry);
      const w = windowFor(country, s.quietHours, s.defaultTimezone);
      const q = checkQuietHours(opts?.at ?? new Date(), w);
      return { inQuietHours: q.inQuietHours, nextAllowedAt: q.nextAllowedAt?.toISOString() ?? null, window: w };
    });
  }
}

import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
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
  personId: string;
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

  async grant(ctx: RequestContext, tx: Tx, input: ConsentInput) {
    this.assertChannelPurpose(input.channel, input.purpose);
    return this.records.create(tx, ctx, 'consentRecord', {
      personId: input.personId, purpose: input.purpose, channel: input.channel, lawfulBasis: input.lawfulBasis ?? 'CONSENT', status: 'GRANTED',
      source: input.source ?? null, ipAddress: input.ipAddress ?? null, textVersion: input.textVersion ?? null, evidence: input.evidence ?? null,
      grantedAt: new Date().toISOString(), expiresAt: input.expiresAt ?? null,
    });
  }

  async withdraw(ctx: RequestContext, tx: Tx, input: Omit<ConsentInput, 'lawfulBasis' | 'expiresAt'>) {
    this.assertChannelPurpose(input.channel, input.purpose);
    return this.records.create(tx, ctx, 'consentRecord', {
      personId: input.personId, purpose: input.purpose, channel: input.channel, lawfulBasis: 'CONSENT', status: 'WITHDRAWN',
      source: input.source ?? null, ipAddress: input.ipAddress ?? null, textVersion: input.textVersion ?? null, evidence: input.evidence ?? null,
      withdrawnAt: new Date().toISOString(),
    });
  }

  async ledger(tx: Tx, personId: string) {
    const r = await rows<Record<string, unknown>>(
      tx,
      sql`select id, purpose, channel, lawful_basis, status, source, ip_address, text_version, evidence, granted_at, expires_at, withdrawn_at, created_at
          from consent_record where person_id = ${personId} and deleted_at is null order by created_at desc, id desc limit 500`,
    );
    return r.map((x) => ({
      id: x.id, purpose: x.purpose, channel: x.channel, lawfulBasis: x.lawful_basis, status: x.status, source: x.source, ipAddress: x.ip_address,
      textVersion: x.text_version, evidence: x.evidence, grantedAt: x.granted_at ? toIso(x.granted_at) : null,
      expiresAt: x.expires_at ? toIso(x.expires_at) : null, withdrawnAt: x.withdrawn_at ? toIso(x.withdrawn_at) : null, createdAt: toIso(x.created_at),
    }));
  }

  /** Current standing per purpose and channel: the latest ledger row decides. */
  async standing(tx: Tx, personId: string) {
    const all = await this.ledger(tx, personId);
    const latest = new Map<string, (typeof all)[number]>();
    for (const e of all) {
      const key = `${e.purpose}|${e.channel}`;
      if (!latest.has(key)) latest.set(key, e); // ledger is newest first
    }
    const now = Date.now();
    return [...latest.values()].map((e) => ({
      purpose: e.purpose, channel: e.channel, lawfulBasis: e.lawfulBasis,
      status: e.status === 'GRANTED' && e.expiresAt && Date.parse(e.expiresAt) <= now ? 'EXPIRED' : e.status,
      since: e.createdAt, expiresAt: e.expiresAt,
    }));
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

  private async decide(tx: Tx, ctx: RequestContext, personId: string, channel: ConsentChannel, purpose: ConsentPurpose, opts: CanContactOptions): Promise<ConsentDecision> {
    if (!(CONSENT_CHANNELS as readonly string[]).includes(channel)) return deny('no_consent', `Unknown channel "${channel}"`);
    const addrs = await this.personAddresses(tx, ctx, personId);
    if (!addrs) return deny('person_not_found', 'The person does not exist or has been erased');
    const at = opts.at ?? new Date();
    const settings = await this.settings(tx);

    // 1. Consent ledger: the latest row for this purpose on this channel (or ALL) decides.
    const latest = await row<{ status: string; lawful_basis: string; expires_at: string | null }>(
      tx,
      sql`select status, lawful_basis, expires_at from consent_record
          where person_id = ${personId} and purpose = ${purpose} and channel in (${channel}, 'ALL') and deleted_at is null
          order by created_at desc, id desc limit 1`,
    );
    if (latest && (latest.status === 'WITHDRAWN' || latest.status === 'DENIED')) return deny('consent_withdrawn', `The person ${latest.status === 'DENIED' ? 'refused' : 'withdrew'} consent for ${purpose} on ${channel}`);
    const expired = latest?.status === 'GRANTED' && latest.expires_at !== null && Date.parse(toIso(latest.expires_at)) <= at.getTime();
    const hasConsent = latest?.status === 'GRANTED' && !expired;
    if (purpose === 'marketing' && settings.optInMode && !(hasConsent && latest!.lawful_basis === 'CONSENT')) {
      return expired ? deny('consent_expired', 'Marketing consent has expired') : deny('no_consent', 'Opt-in mode: marketing needs recorded consent');
    }

    // 2. Contact's own channel preferences (not for transactional messages).
    if (purpose !== 'transactional') {
      const pref = await row<{ enabled: boolean }>(tx, sql`select enabled from communication_preference where person_id = ${personId} and channel = ${channel}`);
      if (pref && !pref.enabled) return deny('channel_disabled', `The person switched off ${channel} communication`);
    }

    // 3. Address-level checks: any usable address is enough.
    if (channel === 'PUSH') return { allowed: true, reason: 'allowed', message: 'Allowed' };
    const isPhone = (PHONE_CHANNELS as readonly string[]).includes(channel);
    const requested = opts.address ? (isPhone ? normaliseE164(opts.address, settings.defaultCountry)?.e164 : opts.address.trim().toLowerCase()) : undefined;
    if (opts.address && !requested) return deny('no_address', 'The address is not valid');
    const candidates = requested ? [requested] : isPhone ? addrs.phones : addrs.emails;
    if (!candidates.length) return deny('no_address', `The person has no ${isPhone ? 'phone number' : 'email address'}`);

    let first: ConsentDecision | null = null;
    for (const a of candidates) {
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

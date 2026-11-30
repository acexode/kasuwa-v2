import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { FormSettings, type FormAudience } from '@kasuwa/shared';
import { DbService, row } from '../../core/db/db.service';
import { badRequest, notFound, ProblemException } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { writeTimeline } from '../workflows/timeline';
import { ActivityService } from '../marketing/activity.service';
import { AttributionService, touchFromParams } from '../marketing/attribution.service';
import { emitMarketing } from '../marketing/emit';
import { JourneysService } from '../marketing/journeys.service';
import { FallbackLeadPort } from '../marketing/lead-fallback';
import { CONSENT_PORT, denyConsentFallback, LEAD_PORT, type ConsentPort, type LeadPort, type LeadResult } from '../marketing/ports';
import { tenantBySlug } from '../marketing/util';
import { VisitorsService } from '../marketing/visitors.service';
import { parseFields, publicFields, utmFrom, validateSubmission } from './form-validation';
import type { Block, PublicForm } from './render';

/** Captcha providers plug in here (Turnstile, hCaptcha...). A form that asks for captcha fails closed when nothing is bound. */
export const CAPTCHA_VERIFIER = Symbol('CAPTCHA_VERIFIER');
export type CaptchaVerifier = { verify(provider: string, token: string, ip?: string): Promise<boolean> };

type FormRow = { id: string; name: string; slug: string; status: string; target: string; fields: unknown; settings: unknown };
export type SubmitMeta = { ip?: string; userAgent?: string };
export type SubmitResult = { ok: true; message: string; redirectUrl?: string; personId?: string | null };

@Injectable()
export class FormsService {
  constructor(
    private readonly db: DbService,
    private readonly fallbackLead: FallbackLeadPort,
    private readonly activity: ActivityService,
    private readonly attribution: AttributionService,
    private readonly journeys: JourneysService,
    private readonly visitors: VisitorsService,
    @Optional() @Inject(LEAD_PORT) private readonly leadPort?: LeadPort,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CAPTCHA_VERIFIER) private readonly captcha?: CaptchaVerifier,
  ) {}

  private get lead(): LeadPort { return this.leadPort ?? this.fallbackLead; }
  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }

  /** Origins from Settings > Workspace that may frame hosted pages (CSP `frame-ancestors`). Only plain origins are returned. */
  async embedOrigins(tenantId: string): Promise<string[]> {
    const t = await this.db.withGlobalTx((tx) => row<{ settings: Record<string, unknown> | null }>(tx, sql`select settings from tenant where id = ${tenantId}`));
    const list = t?.settings?.embedAllowlist;
    return Array.isArray(list) ? list.filter((o): o is string => typeof o === 'string' && /^https?:\/\/[^/\s;,']+$/.test(o)) : [];
  }

  private async publishedForm(tenantId: string, slug: string): Promise<FormRow> {
    const f = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<FormRow>(tx, sql`select id, name, slug, status, target, fields, settings from marketing_form where slug = ${slug} and status = 'published' and deleted_at is null`));
    if (!f) throw notFound('Form not found');
    return f;
  }

  /** Public definition by tenant slug. */
  async publicDefinition(tenantSlug: string, slug: string): Promise<{ tenantId: string; formId: string; form: PublicForm }> {
    const t = await tenantBySlug(this.db, tenantSlug);
    const f = await this.publishedForm(t.id, slug);
    const s = FormSettings.parse(f.settings ?? {});
    return { tenantId: t.id, formId: f.id, form: { name: f.name, slug: f.slug, fields: publicFields(parseFields(f.fields)), successMessage: s.successMessage, redirectUrl: s.redirectUrl, captchaProvider: s.captcha?.provider } };
  }

  /** One row per page load of the hosted page or the embed script, so the forms list can show views and conversion. Never blocks the page. */
  async recordView(tenantId: string, formId: string, source: 'hosted' | 'embed', origin?: string): Promise<void> {
    let host: string | null = null;
    try { host = origin ? new URL(origin).hostname.slice(0, 200) : null; } catch { host = null; }
    await this.db.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`insert into form_view (tenant_id, form_id, source, origin) values (${tenantId}, ${formId}, ${source}, ${host})`)).catch(() => undefined);
  }

  /** Rejects a bad slug or duplicate before the record write; used by the controller on create/update via the generic API hook. */
  validateDefinition(fields: unknown, settings: unknown): string[] {
    const problems: string[] = [];
    try {
      const f = parseFields(fields);
      const keys = new Set<string>();
      for (const x of f) {
        if (keys.has(x.key)) problems.push(`Duplicate field key "${x.key}"`);
        keys.add(x.key);
        if (x.type === 'consent' && !x.consent) problems.push(`Consent field "${x.key}" needs a channel`);
        if (x.type === 'select' && !x.options?.length) problems.push(`Select "${x.key}" needs options`);
      }
      if (!f.some((x) => x.mapTo === 'email' || x.mapTo === 'phone')) problems.push('Map at least one field to email or phone so submissions can be matched to a contact');
    } catch (e) {
      problems.push(String((e as Error).message));
    }
    const s = FormSettings.safeParse(settings ?? {});
    if (!s.success) problems.push(...s.error.issues.map((i) => `settings.${i.path.join('.')}: ${i.message}`));
    return problems;
  }

  async publish(ctx: RequestContext, id: string): Promise<{ status: string }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const f = await row<FormRow>(tx, sql`select id, name, slug, status, target, fields, settings from marketing_form where id = ${id} and deleted_at is null for update`);
      if (!f) throw notFound('Form not found');
      const problems = this.validateDefinition(f.fields, f.settings);
      if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(f.slug)) problems.push('The slug must be 2-60 lowercase letters, digits or dashes');
      if (problems.length) throw badRequest('The form is not valid', problems.map((message) => ({ field: 'fields', message })));
      await tx.execute(sql`update marketing_form set status = 'published', updated_at = now() where id = ${id}`);
      return { status: 'published' };
    });
  }

  /** Public submission. Everything runs as the system actor of the tenant resolved from the slug. */
  async submit(tenantSlug: string, slug: string, body: { data?: Record<string, unknown>; utm?: Record<string, unknown>; visitorId?: string; captchaToken?: string }, meta: SubmitMeta = {}): Promise<SubmitResult> {
    const t = await tenantBySlug(this.db, tenantSlug);
    const form = await this.publishedForm(t.id, slug);
    const settings = FormSettings.parse(form.settings ?? {});
    const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;

    // Honeypot: pretend success so bots learn nothing.
    if (typeof data._hp === 'string' && data._hp.trim()) return { ok: true, message: settings.successMessage };

    if (settings.captcha) {
      if (!this.captcha) throw new ProblemException(503, 'Service Unavailable', 'This form needs a captcha, which is not configured');
      if (!body.captchaToken || !(await this.captcha.verify(settings.captcha.provider, body.captchaToken, meta.ip))) throw badRequest('Captcha check failed');
    }

    const checked = validateSubmission(parseFields(form.fields), data);
    if (checked.errors.length) throw badRequest('Please fix the highlighted fields', checked.errors);
    if (!checked.lead.email && !checked.lead.phone) throw badRequest('An email or phone number is required');
    const utm = utmFrom(data, body.utm);
    const ctx = systemContext(t.id);

    // Forms that never chose an audience keep what their target always did.
    const audience: FormAudience = settings.audience ?? (form.target === 'contact' ? 'contact' : 'lead');
    const leadInput = { ...checked.lead, extra: checked.lead.extra, utm };
    const src = { kind: 'form' as const, id: form.id, name: form.name };
    let captured: LeadResult;
    if (audience === 'lead_and_contact' && this.leadPort) {
      // Contact first (match or create by email or phone), then a lead through dedup.
      const contact = await this.leadPort.captureLead(ctx, leadInput, { ...src, target: 'contact', matchPhone: true });
      const lead = await this.leadPort.captureLead(ctx, leadInput, { ...src, target: 'lead' });
      captured = { personId: contact.personId ?? lead.personId, leadId: lead.leadId ?? null, created: contact.created || lead.created };
    } else {
      captured = await this.lead.captureLead(ctx, leadInput, { ...src, target: audience === 'contact' ? 'contact' : 'lead' });
    }
    const personId = captured.personId;
    const leadId = captured.leadId ?? null;
    const ipHash = meta.ip ? createHash('sha256').update(`${t.id}:${meta.ip}`).digest('hex').slice(0, 24) : null;
    const now = new Date();

    const submissionId = await this.db.withTenantTx(ctx, async (tx) => {
      const consent = checked.consents.map((c) => ({ ...c, at: now.toISOString(), ipHash, userAgent: meta.userAgent?.slice(0, 200) ?? null, formId: form.id }));
      const s = await row<{ id: string }>(tx, sql`insert into form_submission (tenant_id, form_id, person_id, data, utm, consent, visitor_id, outcome)
        values (${t.id}, ${form.id}, ${personId}, ${JSON.stringify(checked.values)}::jsonb, ${JSON.stringify(utm)}::jsonb, ${JSON.stringify(consent)}::jsonb, ${body.visitorId ?? null}, ${JSON.stringify({ created: captured.created, leadId: captured.leadId ?? null })}::jsonb) returning id`);
      await tx.execute(sql`update marketing_form set submit_count = submit_count + 1 where id = ${form.id}`);
      // The ledger belongs to the consent module; the evidence is also kept on the submission above. A lead with no matching
      // contact has nobody else to hold the tick, so it is recorded against the lead and its address.
      const onLead = leadId && (!personId || audience === 'lead_and_contact');
      const notice = settings.privacyNotice;
      const addressFor = (channel: string): string | undefined => (channel === 'email' ? checked.lead.email : checked.lead.phone) ?? undefined;
      for (const subject of [...(personId ? [{ personId }] : []), ...(onLead ? [{ leadId }] : [])] as { personId?: string; leadId?: string }[]) {
        for (const c of consent) {
          const entry = { channel: c.channel, purpose: c.purpose, granted: true, source: `form:${form.id}`, textVersion: notice?.version, evidence: { text: c.label, at: c.at, ipHash: c.ipHash, formId: form.id } };
          if (subject.personId) await this.consent.record(tx, t.id, { ...entry, personId: subject.personId });
          else await this.consent.recordFor?.(tx, t.id, { ...entry, leadId: subject.leadId, address: addressFor(c.channel) });
        }
        // Lawful basis to process comes from the form's notice, never from a checkbox.
        if (notice) await this.consent.recordProcessingBasis?.(tx, t.id, { ...subject, lawfulBasis: notice.lawfulBasis, noticeVersion: notice.version, noticeText: notice.text, source: `form:${form.id}`, evidence: { at: now.toISOString(), formId: form.id, ipHash } });
      }
      if (personId) {
        if (body.visitorId && /^[A-Za-z0-9_-]{8,64}$/.test(body.visitorId)) await this.visitors.identifyFromForm(tx, t.id, body.visitorId, personId);
        const touch = touchFromParams(utm, { channel: 'form', refType: 'form_submission', refId: s!.id, visitorId: body.visitorId });
        if (touch) await this.attribution.recordTouch(tx, t.id, personId, touch);
        await this.activity.record(tx, t.id, personId, 'form_submitted', { refType: 'form_submission', refId: s!.id, detail: { formId: form.id } });
        await writeTimeline(tx, ctx, { name: 'marketing.form-submitted', targetObject: 'person', targetId: personId, properties: { formId: form.id, form: form.name, submissionId: s!.id } });
        if (settings.eventId) await this.register(tx, t.id, settings.eventId, personId, checked.lead, utm.utm_campaign ?? utm.utm_source);
      }
      await emitMarketing(tx, t.id, ctx.actor, 'marketing.form.submitted', 'marketing_form', form.id, { formId: form.id, personId, submissionId: s!.id });
      return s!.id;
    });

    if (personId) {
      await this.journeys.onForm(t.id, form.id, personId);
      await this.activity.afterRecord(t.id, personId, 'form_submitted', { formId: form.id });
      if (settings.eventId) await this.activity.afterRecord(t.id, personId, 'event_registered', { eventId: settings.eventId });
    }
    void submissionId;
    return { ok: true, message: settings.successMessage, redirectUrl: settings.redirectUrl, personId };
  }

  /** Registration forms: the submission also registers the person for the event (full events reject). */
  private async register(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], tenantId: string, eventId: string, personId: string, lead: { email?: string; firstName?: string; lastName?: string }, source?: string): Promise<void> {
    let status = 'registered';
    const ev = await row<{ capacity: number | null; status: string }>(tx, sql`select capacity, status from marketing_event where id = ${eventId} and deleted_at is null for update`);
    if (!ev || !['planned', 'open'].includes(ev.status)) return;
    const email = lead.email ?? `person-${personId}@unknown.invalid`;
    if (await row(tx, sql`select 1 from event_registration where event_id = ${eventId} and email = ${email} and deleted_at is null`)) return; // already registered: no extra seat
    if (ev.capacity !== null) {
      const n = await row<{ n: number }>(tx, sql`select count(*)::int n from event_registration where event_id = ${eventId} and deleted_at is null and status not in ('cancelled', 'declined', 'waitlist')`);
      // A full event keeps taking names: they wait on the list until a seat frees up.
      status = n!.n >= ev.capacity ? 'waitlist' : 'registered';
    }
    await tx.execute(sql`insert into event_registration (tenant_id, event_id, person_id, email, full_name, status, channel, source) values (${tenantId}, ${eventId}, ${personId}, ${email}, ${`${lead.firstName ?? ''} ${lead.lastName ?? ''}`.trim()}, ${status}, 'web', ${source ?? null}) on conflict (event_id, email) where deleted_at is null do nothing`);
  }

  // ---- landing pages ---------------------------------------------------------------------------------------
  async landingPage(tenantSlug: string, slug: string): Promise<{ tenantId: string; page: { title: string; blocks: Block[] }; form: PublicForm | null; formSlug: string | null }> {
    const t = await tenantBySlug(this.db, tenantSlug);
    const ctx = systemContext(t.id);
    const p = await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string; title: string; blocks: Block[]; form_id: string | null }>(tx, sql`select id, title, blocks, form_id from landing_page where slug = ${slug} and status = 'published' and deleted_at is null`);
      if (r) await tx.execute(sql`update landing_page set view_count = view_count + 1 where id = ${r.id}`);
      return r;
    });
    if (!p) throw notFound('Page not found');
    let form: PublicForm | null = null;
    let formSlug: string | null = null;
    if (p.form_id) {
      const f = await this.db.withTenantTx(ctx, (tx) => row<FormRow>(tx, sql`select id, name, slug, status, target, fields, settings from marketing_form where id = ${p.form_id} and status = 'published' and deleted_at is null`));
      if (f) {
        const s = FormSettings.parse(f.settings ?? {});
        form = { name: f.name, slug: f.slug, fields: publicFields(parseFields(f.fields)), successMessage: s.successMessage, redirectUrl: s.redirectUrl };
        formSlug = f.slug;
      }
    }
    return { tenantId: t.id, page: { title: p.title, blocks: Array.isArray(p.blocks) ? p.blocks : [] }, form, formSlug };
  }
}

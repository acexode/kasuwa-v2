import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toDate, toIso } from '../../core/db/db.service';
import { tenantBranding } from '../workspace/tenant-branding';
import { badRequest, notFound } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { CHANNEL_SEND_PORT, type ChannelSendPort } from '../service/ports';
import { aiConfigured } from '../ai/gateway/configured';
import { csatBands, csatSummary, npsSummary, scoreRange } from '../service/rules';
import { signSurveyToken, verifySurveyToken } from './survey-token';

export const SURVEY_SECRET = Symbol('W43_SURVEY_SECRET');

type SurveyRow = { id: string; programme_id: string | null; name: string; kind: 'csat' | 'nps'; channel: 'email' | 'whatsapp' | 'sms'; question: string; thank_you: string; send_on_solve: boolean; expires_days: number; is_active: boolean; created_at: string };
const view = (s: SurveyRow) => ({ id: s.id, programmeId: s.programme_id, name: s.name, kind: s.kind, channel: s.channel, question: s.question, thankYou: s.thank_you, sendOnSolve: s.send_on_solve, expiresDays: s.expires_days, isActive: s.is_active, createdAt: toIso(s.created_at) });

export type SurveyInput = { name: string; kind: 'csat' | 'nps'; channel?: 'email' | 'whatsapp' | 'sms'; question?: string; thankYou?: string; sendOnSolve?: boolean; expiresDays?: number; isActive?: boolean; programmeId?: string | null };

const DEFAULT_QUESTION = { csat: 'How satisfied are you with the support you received?', nps: 'How likely are you to recommend us to a friend or colleague?' } as const;
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

@Injectable()
export class SurveysService {
  private readonly log = new Logger('SurveysService');

  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(SURVEY_SECRET) private readonly secret: string,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channels?: ChannelSendPort,
  ) {}

  // ---- configuration ------------------------------------------------------------------------------------------

  async list(ctx: RequestContext) { return this.db.withTenantTx(ctx, async (tx) => (await rows<SurveyRow>(tx, sql`select * from survey order by created_at`)).map(view)); }

  async get(ctx: RequestContext, id: string) {
    const s = await this.db.withTenantTx(ctx, (tx) => row<SurveyRow>(tx, sql`select * from survey where id = ${id}`));
    if (!s) throw notFound('Survey not found');
    return view(s);
  }

  async create(ctx: RequestContext, i: SurveyInput) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<SurveyRow>(tx, sql`insert into survey (tenant_id, programme_id, name, kind, channel, question, thank_you, send_on_solve, expires_days, is_active)
        values (${ctx.tenantId}, ${i.programmeId ?? null}, ${i.name}, ${i.kind}, ${i.channel ?? 'email'}, ${i.question ?? DEFAULT_QUESTION[i.kind]}, ${i.thankYou ?? 'Thank you for your feedback.'},
          ${i.sendOnSolve ?? true}, ${i.expiresDays ?? 14}, ${i.isActive ?? true}) returning *`);
      return view(s!);
    });
  }

  async update(ctx: RequestContext, id: string, i: Partial<SurveyInput>) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<SurveyRow>(tx, sql`select * from survey where id = ${id}`);
      if (!c) throw notFound('Survey not found');
      if (i.kind && i.kind !== c.kind) throw badRequest('A survey cannot change kind once created', [{ field: 'kind', message: 'Create a new survey instead' }]);
      const s = await row<SurveyRow>(tx, sql`update survey set name = ${i.name ?? c.name}, channel = ${i.channel ?? c.channel}, question = ${i.question ?? c.question}, thank_you = ${i.thankYou ?? c.thank_you},
        send_on_solve = ${i.sendOnSolve ?? c.send_on_solve}, expires_days = ${i.expiresDays ?? c.expires_days}, is_active = ${i.isActive ?? c.is_active}, updated_at = now() where id = ${id} returning *`);
      return view(s!);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from survey where id = ${id}`);
      if (!r.rowCount) throw notFound('Survey not found');
    });
  }

  // ---- sending ------------------------------------------------------------------------------------------------

  private link(token: string, score?: number): string {
    const base = (process.env.PUBLIC_WEB_URL ?? process.env.PUBLIC_BASE_URL ?? 'http://localhost:3100').replace(/\/$/, '');
    return `${base}/survey/${token}${score === undefined ? '' : `?score=${score}`}`;
  }

  /** Email body: the question plus one link per score. Links only open the page; the response is saved when the person confirms there. */
  buildEmail(s: Pick<SurveyRow, 'kind' | 'question'>, token: string, ticketNumber: number): { subject: string; html: string; text: string } {
    const [lo, hi] = scoreRange(s.kind);
    const cells = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).map((n) =>
      `<a href="${esc(this.link(token, n))}" style="display:inline-block;margin:2px;padding:8px 12px;border:1px solid #cbd5e1;border-radius:6px;text-decoration:none;color:#0f172a">${n}</a>`).join('');
    return {
      subject: `How did we do? Ticket #${ticketNumber}`,
      html: `<p>${esc(s.question)}</p><p>${cells}</p><p style="color:#64748b;font-size:12px">${s.kind === 'nps' ? '0 = not at all likely, 10 = extremely likely' : '1 = very unhappy, 5 = very happy'}</p>`,
      text: `${s.question}\nReply here: ${this.link(token)}`,
    };
  }

  /** Called when a ticket is solved. One invite per (survey, ticket); failures are recorded on the invite, never thrown to the caller's flow. */
  async onTicketSolved(tenantId: string, ticketId: string): Promise<number> {
    const sys = systemContext(tenantId);
    const sent = await this.db.withTenantTx(sys, async (tx) => {
      const t = await row<{ id: string; number: number; programme_id: string | null; contact_id: string | null; requester_email: string | null; merged_into_id: string | null }>(tx, sql`select id, number, programme_id, contact_id, requester_email, merged_into_id from ticket where id = ${ticketId}`);
      if (!t || t.merged_into_id) return [];
      const surveys = await rows<SurveyRow>(tx, sql`select * from survey where is_active and send_on_solve and (programme_id is null or programme_id is not distinct from ${t.programme_id}) order by created_at`);
      const person = t.contact_id ? await row<{ email: string | null; phone: string | null }>(tx, sql`select emails->>'primaryEmail' as email, phones->>'primaryPhoneNumber' as phone from person where id = ${t.contact_id}`) : undefined;
      const out: { inviteId: string; survey: SurveyRow; to: string | null; number: number }[] = [];
      for (const s of surveys) {
        const exp = new Date(Date.now() + s.expires_days * 86_400_000).toISOString();
        const inv = await row<{ id: string }>(tx, sql`insert into survey_invite (tenant_id, programme_id, survey_id, ticket_id, person_id, channel, expires_at)
          values (${tenantId}, ${t.programme_id}, ${s.id}, ${t.id}, ${t.contact_id}, ${s.channel}, ${exp}) on conflict (survey_id, ticket_id) do nothing returning id`);
        if (!inv) continue;
        const to = s.channel === 'email' ? (person?.email ?? t.requester_email) : person?.phone ?? null;
        out.push({ inviteId: inv.id, survey: s, to: to ?? null, number: t.number });
      }
      return out;
    });
    for (const i of sent) await this.deliver(tenantId, i.inviteId, i.survey, i.to, i.number);
    return sent.length;
  }

  private async deliver(tenantId: string, inviteId: string, s: SurveyRow, to: string | null, ticketNumber: number): Promise<void> {
    const token = signSurveyToken(this.secret, { t: tenantId, i: inviteId });
    let status: 'sent' | 'failed' = 'sent', error: string | null = null;
    try {
      if (!to) throw new Error(`The contact has no ${s.channel === 'email' ? 'email address' : 'phone number'}`);
      if (s.channel === 'email') {
        const m = this.buildEmail(s, token, ticketNumber);
        const r = await this.mailer.send({ to, ...m });
        if (!r.accepted.length) throw new Error('The mailer rejected the message');
      } else if (!this.channels) {
        throw new Error('Channel not configured: WhatsApp/SMS delivery needs the channel layer');
      } else {
        const r = await this.channels.sendText(tenantId, { channel: s.channel, to, text: `${s.question} ${this.link(token)}` });
        if (!r.ok) throw new Error(r.error ?? 'Channel send failed');
      }
    } catch (e) {
      status = 'failed';
      error = (e as Error).message.slice(0, 500);
      this.log.warn(`survey invite ${inviteId} failed: ${error}`);
    }
    await this.db.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`update survey_invite set status = ${status}, error = ${error}, sent_at = ${status === 'sent' ? new Date().toISOString() : null} where id = ${inviteId}`));
  }

  /** Manual (re)send, e.g. for tickets solved before the survey existed. */
  async sendForTicket(ctx: RequestContext, surveyId: string, ticketId: string): Promise<{ inviteId: string }> {
    const prev = await this.db.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`select id from survey_invite where survey_id = ${surveyId} and ticket_id = ${ticketId} and status in ('failed', 'sent', 'pending')`));
    const s = await this.db.withTenantTx(ctx, (tx) => row<SurveyRow>(tx, sql`select * from survey where id = ${surveyId}`));
    if (!s) throw notFound('Survey not found');
    const t = await this.db.withTenantTx(ctx, (tx) => row<{ number: number; contact_id: string | null; requester_email: string | null; programme_id: string | null }>(tx, sql`select number, contact_id, requester_email, programme_id from ticket where id = ${ticketId} and deleted_at is null`));
    if (!t) throw notFound('Ticket not found');
    const exp = new Date(Date.now() + s.expires_days * 86_400_000).toISOString();
    const id = await this.db.withTenantTx(ctx, async (tx) => {
      if (prev) { await tx.execute(sql`update survey_invite set status = 'pending', error = null, expires_at = ${exp} where id = ${prev.id}`); return prev.id; }
      return (await row<{ id: string }>(tx, sql`insert into survey_invite (tenant_id, programme_id, survey_id, ticket_id, person_id, channel, expires_at) values (${ctx.tenantId}, ${t.programme_id}, ${surveyId}, ${ticketId}, ${t.contact_id}, ${s.channel}, ${exp}) returning id`))!.id;
    });
    const person = t.contact_id ? await this.db.withTenantTx(ctx, (tx) => row<{ email: string | null; phone: string | null }>(tx, sql`select emails->>'primaryEmail' as email, phones->>'primaryPhoneNumber' as phone from person where id = ${t.contact_id!}`)) : undefined;
    await this.deliver(ctx.tenantId, id, s, s.channel === 'email' ? (person?.email ?? t.requester_email) : (person?.phone ?? null), t.number);
    return { inviteId: id };
  }

  /**
   * Origins from Settings > Workspace that may frame this workspace's web pages. The web app's middleware reads this for the booking, survey and
   * portal pages and sets `frame-ancestors`. `tenant` is a workspace slug; `survey` is a signed survey link. Unknown keys get no origins.
   */
  async frameOrigins(kind: 'tenant' | 'survey', key: string): Promise<string[]> {
    let tenantId: string | null = null;
    if (kind === 'survey') tenantId = verifySurveyToken(this.secret, key)?.t ?? null;
    else tenantId = (await row<{ id: string }>(this.db.ownerDb, sql`select id from tenant where slug = ${key} and status = 'active'`))?.id ?? null;
    if (!tenantId) return [];
    const t = await this.db.withGlobalTx((tx) => row<{ settings: Record<string, unknown> | null }>(tx, sql`select settings from tenant where id = ${tenantId}`));
    const list = t?.settings?.embedAllowlist;
    return Array.isArray(list) ? list.filter((o): o is string => typeof o === 'string' && /^https?:\/\/[^/\s;,']+$/.test(o)) : [];
  }

  // ---- public response page -----------------------------------------------------------------------------------

  private async loadInvite(token: string) {
    const p = verifySurveyToken(this.secret, token);
    if (!p) throw notFound('This survey link is not valid');
    const sys = systemContext(p.t);
    const inv = await this.db.withTenantTx(sys, (tx) => row<{ id: string; survey_id: string; ticket_id: string; person_id: string | null; status: string; expires_at: string; programme_id: string | null }>(tx, sql`select id, survey_id, ticket_id, person_id, status, expires_at, programme_id from survey_invite where id = ${p.i}`));
    if (!inv) throw notFound('This survey link is not valid');
    const s = await this.db.withTenantTx(sys, (tx) => row<SurveyRow>(tx, sql`select * from survey where id = ${inv.survey_id}`));
    if (!s) throw notFound('This survey link is not valid');
    return { tenantId: p.t, sys, inv, s };
  }

  async publicView(token: string) {
    const { inv, s, sys } = await this.loadInvite(token);
    const { t, workspace } = await this.db.withTenantTx(sys, async (tx) => ({ t: await row<{ number: number }>(tx, sql`select number from ticket where id = ${inv.ticket_id}`), workspace: await tenantBranding(tx, sys.tenantId) }));
    const [min, max] = scoreRange(s.kind);
    return {
      workspace,
      question: s.question, kind: s.kind, min, max, thankYou: s.thank_you, ticketNumber: t?.number ?? null,
      state: inv.status === 'responded' ? 'responded' : toDate(inv.expires_at) < new Date() ? 'expired' : 'open',
    };
  }

  async respond(token: string, input: { score: number; comment?: string }) {
    const { sys, inv, s } = await this.loadInvite(token);
    return this.record(sys, inv, s, input);
  }

  /** Portal rating: answers the open survey invite on a ticket without the emailed token. False when the ticket has none. */
  async respondForTicket(tenantId: string, ticketId: string, personId: string, input: { score: number; comment?: string }): Promise<boolean> {
    const sys = systemContext(tenantId);
    const found = await this.db.withTenantTx(sys, async (tx) => {
      const inv = await row<{ id: string; survey_id: string; ticket_id: string; person_id: string | null; status: string; expires_at: string; programme_id: string | null }>(tx, sql`
        select i.id, i.survey_id, i.ticket_id, i.person_id, i.status, i.expires_at, i.programme_id from survey_invite i join survey sv on sv.id = i.survey_id
        where i.ticket_id = ${ticketId} and i.person_id = ${personId} and i.status <> 'responded' and sv.kind = 'csat' order by i.created_at desc limit 1`);
      const s = inv ? await row<SurveyRow>(tx, sql`select * from survey where id = ${inv.survey_id}`) : undefined;
      return inv && s ? { inv, s } : null;
    });
    if (!found) return false;
    await this.record(sys, found.inv, found.s, input);
    return true;
  }

  private async record(sys: RequestContext, inv: { id: string; ticket_id: string; person_id: string | null; status: string; expires_at: string; programme_id: string | null }, s: SurveyRow, input: { score: number; comment?: string }) {
    const [min, max] = scoreRange(s.kind);
    if (!Number.isInteger(input.score) || input.score < min || input.score > max) throw badRequest(`Score must be between ${min} and ${max}`, [{ field: 'score', message: `${min}-${max}` }]);
    if (inv.status === 'responded') throw badRequest('This survey was already answered');
    if (toDate(inv.expires_at) < new Date()) throw badRequest('This survey link has expired');
    await this.db.withTenantTx(sys, async (tx) => {
      // Claim the invite first so a double submit cannot record two answers.
      const claimed = await row<{ id: string }>(tx, sql`update survey_invite set status = 'responded' where id = ${inv.id} and status <> 'responded' returning id`);
      if (!claimed) throw badRequest('This survey was already answered');
      await this.records.create(tx, sys, 'surveyResponse', {
        surveyId: s.id, inviteId: inv.id, ticketId: inv.ticket_id, personId: inv.person_id, kind: s.kind, channel: s.channel, score: input.score, comment: input.comment?.slice(0, 2000) ?? null,
        ...(inv.programme_id ? { programmeId: inv.programme_id } : {}),
      });
      if (s.kind === 'csat') await tx.execute(sql`update ticket set csat_score = ${input.score} where id = ${inv.ticket_id}`);
    });
    return { thankYou: s.thank_you };
  }

  // ---- results ------------------------------------------------------------------------------------------------

  async results(ctx: RequestContext, surveyId: string, opts: { days?: number } = {}) {
    const s = await this.get(ctx, surveyId);
    const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
    return this.db.withTenantTx(ctx, async (tx) => {
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const before = new Date(Date.now() - 2 * days * 86_400_000).toISOString();
      const rs = await rows<{ id: string; score: number; created_at: string; comment: string | null; ticket_id: string | null; ticket_number: number | null; channel: string | null; queue_id: string | null; queue_name: string | null; person_name: unknown }>(tx, sql`
        select r.id, r.score, r.created_at, r.comment, r.ticket_id, t.number as ticket_number, t.channel, t.queue_id, q.name as queue_name, p.name as person_name
        from survey_response r left join ticket t on t.id = r.ticket_id left join ticket_queue q on q.id = t.queue_id left join person p on p.id = coalesce(r.person_id, t.contact_id)
        where r.survey_id = ${surveyId} and r.deleted_at is null and r.created_at >= ${since} order by r.created_at desc`);
      const prev = await rows<{ score: number }>(tx, sql`select score from survey_response where survey_id = ${surveyId} and deleted_at is null and created_at >= ${before} and created_at < ${since}`);
      const scores = rs.map((r) => r.score);
      const invites = await row<{ sent: number; failed: number; responded: number }>(tx, sql`select count(*) filter (where status in ('sent', 'responded'))::int as sent, count(*) filter (where status = 'failed')::int as failed, count(*) filter (where status = 'responded')::int as responded from survey_invite where survey_id = ${surveyId}`);
      const windowSent = await row<{ sent: number }>(tx, sql`select count(*)::int as sent from survey_invite where survey_id = ${surveyId} and status in ('sent', 'responded') and coalesce(sent_at, created_at) >= ${since}`);
      const byDay = new Map<string, number[]>();
      for (const r of rs) {
        const d = toIso(r.created_at).slice(0, 10);
        byDay.set(d, [...(byDay.get(d) ?? []), r.score]);
      }
      const distribution: Record<number, number> = {};
      for (const sc of scores) distribution[sc] = (distribution[sc] ?? 0) + 1;

      const byQueue = new Map<string, { queueId: string; name: string; scores: number[] }>();
      for (const r of rs) {
        if (!r.queue_id) continue;
        const e = byQueue.get(r.queue_id) ?? { queueId: r.queue_id, name: r.queue_name ?? '', scores: [] };
        e.scores.push(r.score);
        byQueue.set(r.queue_id, e);
      }
      const csat = csatBands(scores, prev.map((p) => p.score));
      const run = await row<{ themes: { name: string; summary: string; responseIds: string[] }[]; comment_count: number; generated_at: string; provider: string | null }>(tx, sql`
        select themes, comment_count, generated_at, provider from survey_theme_run where survey_id = ${surveyId} and days = ${days} order by generated_at desc limit 1`);
      const themeOf = new Map<string, string>();
      for (const th of run?.themes ?? []) for (const id of th.responseIds) themeOf.set(id, th.name);
      const withComment = rs.filter((r) => r.comment);
      const nameOf = (n: unknown): string => { const o = (n ?? {}) as { firstName?: string; lastName?: string }; return [o.firstName, o.lastName].filter(Boolean).join(' ').trim(); };
      return {
        survey: s, days, summary: s.kind === 'nps' ? npsSummary(scores) : csatSummary(scores), distribution, csat,
        responseRate: invites && invites.sent ? Math.round((invites.responded / invites.sent) * 100) : null, invites,
        window: { sent: windowSent?.sent ?? 0, responded: rs.length },
        trend: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, responses: v.length, average: Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 })),
        byQueue: [...byQueue.values()].map((q) => ({ queueId: q.queueId, name: q.name, responses: q.scores.length, satisfiedPct: Math.round((q.scores.filter((x) => x >= 4).length / q.scores.length) * 100) })).sort((a, b) => b.responses - a.responses),
        comments: withComment.slice(0, 200).map((r) => ({
          id: r.id, score: r.score, comment: r.comment, ticketId: r.ticket_id, ticketNumber: r.ticket_number, channel: r.channel, person: nameOf(r.person_name) || null,
          createdAt: toIso(r.created_at), theme: themeOf.get(r.id) ?? null,
        })),
        commentCount: withComment.length,
        aiAvailable: aiConfigured(),
        themes: run ? {
          generatedAt: toIso(run.generated_at), commentCount: run.comment_count, provider: run.provider, stale: run.comment_count !== withComment.length,
          items: run.themes.map((t) => ({ name: t.name, summary: t.summary, count: t.responseIds.length })),
        } : null,
      };
    });
  }

  async forTicket(ctx: RequestContext, ticketId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from ticket where id = ${ticketId} and deleted_at is null`))) throw notFound('Ticket not found');
      const invites = await rows<{ id: string; survey_id: string; name: string; kind: string; status: string; error: string | null; sent_at: string | null; score: number | null; comment: string | null }>(tx, sql`
        select i.id, i.survey_id, s.name, s.kind, i.status, i.error, i.sent_at, r.score, r.comment from survey_invite i join survey s on s.id = i.survey_id
        left join survey_response r on r.invite_id = i.id and r.deleted_at is null where i.ticket_id = ${ticketId} order by i.created_at`);
      return invites.map((i) => ({ inviteId: i.id, surveyId: i.survey_id, surveyName: i.name, kind: i.kind, status: i.status, error: i.error, sentAt: i.sent_at ? toIso(i.sent_at) : null, score: i.score, comment: i.comment }));
    });
  }
}

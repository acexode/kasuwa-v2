import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { tenantBranding } from '../workspace/tenant-branding';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, forbidden, notFound, ProblemException, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { PermissionFlag } from '@kasuwa/shared';
import { DocumentsService, GenerateSchema } from '../documents/documents.service';
import { LibraryService } from '../documents/library.service';
import { FilesService } from '../files/files.service';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { TimelineActivityService } from '../timeline/timeline.service';
import { certificatePdf, stampPdf, validateValue, type FieldType, type FieldValue } from './stamp';
import { chainHash, hashOtp, hashToken, newOtp, otpMatches, sha256Hex, signerToken, verifySignerToken } from './tokens';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_VERIFIED_TTL_MS = 60 * 60_000;
export const OTP_MAX_SENDS_PER_HOUR = 5;
/** One tracking beacon may add at most this many seconds, so a forged call cannot inflate time-on-page. */
export const TRACK_MAX_STEP_SECONDS = 120;

const FieldSchema = z.object({
  signer: z.number().int().min(0).max(19),
  type: z.enum(['SIGNATURE', 'INITIALS', 'DATE', 'TEXT']),
  page: z.number().int().min(0).max(500),
  x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.01).max(1), h: z.number().min(0.01).max(1),
  required: z.boolean().default(true),
  label: z.string().max(100).optional(),
});
export const CreateEnvelopeSchema = z.object({
  name: z.string().min(1).max(200),
  subject: z.string().max(200).optional(),
  message: z.string().max(2000).optional(),
  source: z.union([z.object({ fileId: z.string().uuid() }), GenerateSchema.omit({ format: true })]),
  target: z.object({ object: z.string().min(1), id: z.string().uuid() }).optional(),
  signers: z.array(z.object({ name: z.string().min(1).max(120), email: z.string().email().max(200), role: z.string().max(60).default('signer'), order: z.number().int().min(0).max(19).optional() })).min(1).max(20),
  fields: z.array(FieldSchema).max(200).optional(),
  signingOrder: z.boolean().default(true),
  requireOtp: z.boolean().default(false),
  isProposal: z.boolean().default(false),
  expiresInDays: z.number().int().min(1).max(365).default(30),
  send: z.boolean().default(false),
});
export type CreateEnvelopeInput = z.infer<typeof CreateEnvelopeSchema>;

export type EnvelopeStatus = 'DRAFT' | 'SENT' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED' | 'VOIDED' | 'EXPIRED';
type EnvRow = {
  id: string; name: string; status: EnvelopeStatus; subject: string | null; message: string | null; target_object: string | null; target_id: string | null;
  source_file_id: string | null; signed_file_id: string | null; certificate_file_id: string | null; document_hash: string | null; signed_hash: string | null;
  signing_order: boolean; require_otp: boolean; is_proposal: boolean; sent_at: string | null; completed_at: string | null; expires_at: string | null; created_at: string; programme_id: string | null;
};
type SignerRow = {
  id: string; envelope_id: string; name: string; email: string; role: string; order_index: number; status: string; otp_hash: string | null; otp_expires_at: string | null;
  otp_attempts: number; otp_verified_at: string | null; first_viewed_at: string | null; last_viewed_at: string | null; view_seconds: number; view_count: number;
  signed_at: string | null; signed_ip: string | null; signed_user_agent: string | null; declined_at: string | null; decline_reason: string | null;
};
type FieldRow = { id: string; signer_id: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; value: FieldValue | null; filled_at: string | null };

const envDto = (e: EnvRow) => ({
  id: e.id, name: e.name, status: e.status, subject: e.subject, message: e.message, target: e.target_object && e.target_id ? { object: e.target_object, id: e.target_id } : null,
  sourceFileId: e.source_file_id, signedFileId: e.signed_file_id, certificateFileId: e.certificate_file_id, documentHash: e.document_hash, signedHash: e.signed_hash,
  signingOrder: e.signing_order, requireOtp: e.require_otp, isProposal: e.is_proposal, sentAt: e.sent_at && toIso(e.sent_at), completedAt: e.completed_at && toIso(e.completed_at),
  expiresAt: e.expires_at && toIso(e.expires_at), createdAt: toIso(e.created_at),
});
const signerDto = (s: SignerRow) => ({
  id: s.id, name: s.name, email: s.email, role: s.role, order: s.order_index, status: s.status, signedAt: s.signed_at && toIso(s.signed_at),
  firstViewedAt: s.first_viewed_at && toIso(s.first_viewed_at), lastViewedAt: s.last_viewed_at && toIso(s.last_viewed_at), viewCount: s.view_count, viewSeconds: s.view_seconds,
  declinedAt: s.declined_at && toIso(s.declined_at), declineReason: s.decline_reason,
});
const fieldDto = (f: FieldRow, withValue = false) => ({
  id: f.id, signerId: f.signer_id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label, filled: !!f.filled_at, ...(withValue ? { value: f.value } : {}),
});

export type SignerContext = { ip?: string | null; userAgent?: string | null };
type Anchor = { role: string; page: number; x: number; y: number; w: number; h: number };

@Injectable()
export class EsignService {
  private readonly secret = process.env.ESIGN_SECRET ?? process.env.ENCRYPTION_KEY ?? '';

  constructor(
    private readonly dbs: DbService,
    private readonly files: FilesService,
    private readonly documents: DocumentsService,
    private readonly library: LibraryService,
    private readonly outbox: OutboxService,
    private readonly timeline: TimelineActivityService,
    @Optional() private readonly permissions?: PermissionService,
    @Optional() @Inject(MAILER) private readonly mailer?: Mailer,
  ) {}

  private requireSecret(): string {
    if (!this.secret) throw new ProblemException(503, 'Service Unavailable', 'E-signature is not configured (ESIGN_SECRET)');
    return this.secret;
  }
  private assertSend(ctx: RequestContext): void {
    if (!ctx.permissionFlags.has(PermissionFlag.ESIGN_SEND)) throw forbidden('Missing permission ESIGN_SEND');
  }
  private link(tenantId: string, signerId: string): string {
    return `${(process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '')}/sign/${signerToken(this.requireSecret(), tenantId, signerId)}`;
  }

  /* ---------------- audit chain ---------------- */

  /** Caller must hold the envelope row lock (`lock()`), so the chain head cannot fork. */
  private async event(tx: Tx, tenantId: string, env: { id: string; programme_id: string | null }, type: string, o: { signerId?: string | null; ip?: string | null; ua?: string | null; detail?: Record<string, unknown> } = {}): Promise<void> {
    const prev = await row<{ hash: string }>(tx, sql`select hash from esign_event where envelope_id = ${env.id} order by created_at desc, id desc limit 1`);
    const at = new Date().toISOString();
    const hash = chainHash({ prevHash: prev?.hash ?? null, type, signerId: o.signerId ?? null, ip: o.ip ?? null, at, detail: o.detail ?? {} });
    await tx.execute(sql`insert into esign_event (tenant_id, programme_id, envelope_id, signer_id, type, ip, user_agent, detail, prev_hash, hash, created_at)
      values (${tenantId}, ${env.programme_id}, ${env.id}, ${o.signerId ?? null}, ${type}, ${o.ip ?? null}, ${o.ua ?? null}, ${JSON.stringify(o.detail ?? {})}::jsonb, ${prev?.hash ?? null}, ${hash}, ${at})`);
  }

  private async lock(tx: Tx, id: string): Promise<EnvRow> {
    const e = await row<EnvRow>(tx, sql`select * from esign_envelope where id = ${id} and deleted_at is null for update`);
    if (!e) throw notFound('Envelope not found');
    return e;
  }

  private async emit(tx: Tx, ctx: RequestContext, env: EnvRow, type: string, extra: Record<string, unknown> = {}): Promise<void> {
    await this.outbox.emit(tx, ctx, { type, object: 'esignEnvelope', recordId: env.id, payload: { envelopeId: env.id, name: env.name, status: env.status, target: env.target_object ? { object: env.target_object, id: env.target_id } : null, ...extra } });
  }

  /* ---------------- creation ---------------- */

  private defaultFields(signers: number, pages: number, anchors: Anchor[], roles: string[]): z.infer<typeof FieldSchema>[] {
    const out: z.infer<typeof FieldSchema>[] = [];
    for (let i = 0; i < signers; i += 1) {
      const a = anchors.find((x) => x.role === roles[i]);
      const base = a ? { page: a.page, x: a.x, y: a.y, w: a.w, h: a.h } : { page: Math.max(pages - 1, 0), x: 0.08 + (i % 2) * 0.46, y: 0.72 + Math.floor(i / 2) * 0.1, w: 0.36, h: 0.06 };
      out.push({ signer: i, type: 'SIGNATURE', required: true, label: 'Signature', ...base });
      out.push({ signer: i, type: 'DATE', required: true, label: 'Date', page: base.page, x: base.x, y: Math.min(base.y + base.h + 0.012, 0.97), w: 0.2, h: 0.03 });
    }
    return out;
  }

  async create(ctx: RequestContext, raw: unknown) {
    this.assertSend(ctx);
    const input = CreateEnvelopeSchema.parse(raw);
    await this.permissions?.assertObject(ctx, 'esignEnvelope', 'create');
    this.requireSecret();
    let fileId: string;
    let anchors: Anchor[] = [];
    let target = input.target;
    if ('fileId' in input.source) {
      fileId = input.source.fileId;
    } else {
      const gen = await this.documents.generate(ctx, { ...input.source, format: 'pdf' });
      fileId = gen.file.id;
      anchors = gen.anchors;
      if (!target && input.source.object && input.source.recordId) target = { object: input.source.object, id: input.source.recordId };
    }
    const src = await this.files.read(ctx, fileId);
    let pages: number;
    try {
      pages = (await PDFDocument.load(src.content)).getPageCount();
    } catch {
      throw unprocessable('Only PDF documents can be sent for signature');
    }
    const documentHash = sha256Hex(src.content);
    const fields = input.fields ?? this.defaultFields(input.signers.length, pages, anchors, input.signers.map((s) => s.role));
    for (const f of fields) {
      if (f.signer >= input.signers.length) throw badRequest(`Field refers to signer ${f.signer}, but there are ${input.signers.length}`);
      if (f.page >= pages) throw badRequest(`Field is on page ${f.page + 1}, but the document has ${pages} pages`);
      if (f.x + f.w > 1.0001 || f.y + f.h > 1.0001) throw badRequest('Field extends past the page edge');
    }
    for (const [i] of input.signers.entries()) {
      if (!fields.some((f) => f.signer === i && f.type === 'SIGNATURE')) throw badRequest(`Signer ${i + 1} has no signature field`);
    }
    if (target) await this.assertTargetReadable(ctx, target);

    const id = await this.dbs.withTenantTx(ctx, async (tx) => {
      const programmeId = ctx.programmeIds !== '*' && ctx.programmeIds.length === 1 ? ctx.programmeIds[0]! : await this.targetProgramme(tx, target);
      const actor = JSON.stringify({ source: ctx.actor.type.toUpperCase(), name: ctx.userName ?? ctx.actor.id, workspaceMemberId: ctx.memberId });
      const e = await row<EnvRow>(tx, sql`insert into esign_envelope
        (tenant_id, programme_id, created_by, updated_by, name, status, subject, message, target_object, target_id, source_file_id, document_hash, signing_order, require_otp, is_proposal, expires_at)
        values (${ctx.tenantId}, ${programmeId}, ${actor}::jsonb, ${actor}::jsonb, ${input.name}, 'DRAFT', ${input.subject ?? null}, ${input.message ?? null}, ${target?.object ?? null}, ${target?.id ?? null},
                ${fileId}, ${documentHash}, ${input.signingOrder}, ${input.requireOtp}, ${input.isProposal}, now() + ${`${input.expiresInDays} days`}::interval) returning *`);
      const signerIds: string[] = [];
      for (const [i, s] of input.signers.entries()) {
        const sid = (await row<{ id: string }>(tx, sql`select gen_random_uuid() as id`))!.id;
        signerIds.push(sid);
        await tx.execute(sql`insert into esign_signer (id, tenant_id, programme_id, envelope_id, name, email, role, order_index, token_hash)
          values (${sid}, ${ctx.tenantId}, ${programmeId}, ${e!.id}, ${s.name}, ${s.email.toLowerCase()}, ${s.role}, ${input.signingOrder ? (s.order ?? i) : 0}, ${hashToken(signerToken(this.requireSecret(), ctx.tenantId, sid))})`);
      }
      for (const f of fields) {
        await tx.execute(sql`insert into esign_field (tenant_id, programme_id, envelope_id, signer_id, type, page, x, y, w, h, required, label)
          values (${ctx.tenantId}, ${programmeId}, ${e!.id}, ${signerIds[f.signer]}, ${f.type}, ${f.page}, ${f.x}, ${f.y}, ${f.w}, ${f.h}, ${f.required}, ${f.label ?? null})`);
      }
      await this.event(tx, ctx.tenantId, e!, 'created', { detail: { by: ctx.userName ?? ctx.actor.id, documentHash } });
      await this.emit(tx, ctx, e!, 'document.created');
      return e!.id;
    });
    if (input.send) return this.send(ctx, id);
    return this.detail(ctx, id);
  }

  private async targetProgramme(tx: Tx, target?: { object: string; id: string }): Promise<string | null> {
    if (!target) return null;
    // the target record is already proven readable; its programme (if any) scopes the envelope
    const r = await row<{ programme_id: string | null }>(tx, sql`select programme_id from custom_record where id = ${target.id}`).catch(() => undefined);
    return r?.programme_id ?? null;
  }

  private async assertTargetReadable(ctx: RequestContext, target: { object: string; id: string }): Promise<void> {
    await this.documents.assertReadable(ctx, target.object, target.id);
  }

  /* ---------------- sender API ---------------- */

  async list(ctx: RequestContext, q: { target?: { object: string; id: string }; status?: string; limit?: number } = {}) {
    const limit = Math.min(q.limit ?? 50, 200);
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<EnvRow>(tx, sql`
      select * from esign_envelope where deleted_at is null
        and (${q.target?.object ?? null}::text is null or (target_object = ${q.target?.object ?? null} and target_id = ${q.target?.id ?? null}::uuid))
        and (${q.status ?? null}::text is null or status = ${q.status ?? null})
      order by created_at desc limit ${limit}`));
    return r.map(envDto);
  }

  async detail(ctx: RequestContext, id: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const e = await row<EnvRow>(tx, sql`select * from esign_envelope where id = ${id} and deleted_at is null`);
      if (!e) throw notFound('Envelope not found');
      const signers = await rows<SignerRow>(tx, sql`select * from esign_signer where envelope_id = ${id} order by order_index, created_at`);
      const fields = await rows<FieldRow>(tx, sql`select * from esign_field where envelope_id = ${id} order by page, y, x`);
      return { ...envDto(e), signers: signers.map(signerDto), fields: fields.map((f) => fieldDto(f)) };
    });
  }

  async audit(ctx: RequestContext, id: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from esign_envelope where id = ${id}`))) throw notFound('Envelope not found');
      const ev = await rows<{ type: string; signer_id: string | null; ip: string | null; detail: unknown; prev_hash: string | null; hash: string; created_at: string }>(tx,
        sql`select type, signer_id, ip, detail, prev_hash, hash, created_at from esign_event where envelope_id = ${id} order by created_at, id`);
      return ev.map((x) => ({ type: x.type, signerId: x.signer_id, ip: x.ip, detail: x.detail, prevHash: x.prev_hash, hash: x.hash, at: toIso(x.created_at) }));
    });
  }

  /** Proposal tracking: who opened it, how often, for how long. */
  async tracking(ctx: RequestContext, id: string) {
    const d = await this.detail(ctx, id);
    return {
      envelopeId: id, status: d.status, isProposal: d.isProposal,
      totalViews: d.signers.reduce((n, s) => n + s.viewCount, 0), totalSeconds: d.signers.reduce((n, s) => n + s.viewSeconds, 0),
      signers: d.signers.map((s) => ({ id: s.id, name: s.name, email: s.email, status: s.status, firstViewedAt: s.firstViewedAt, lastViewedAt: s.lastViewedAt, viewCount: s.viewCount, viewSeconds: s.viewSeconds })),
    };
  }

  async send(ctx: RequestContext, id: string) {
    this.assertSend(ctx);
    const out = await this.dbs.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from esign_envelope where id = ${id}`))) throw notFound('Envelope not found');
      const e = await this.lock(tx, id);
      if (e.status !== 'DRAFT') throw conflict(`Envelope is ${e.status}, only drafts can be sent`);
      await tx.execute(sql`update esign_envelope set status = 'SENT', sent_at = now(), updated_at = now() where id = ${id}`);
      const first = await row<{ n: number }>(tx, sql`select min(order_index)::int as n from esign_signer where envelope_id = ${id}`);
      const due = await rows<SignerRow>(tx, sql`update esign_signer set status = 'SENT' where envelope_id = ${id} and order_index = ${first!.n} returning *`);
      await this.event(tx, ctx.tenantId, e, 'sent', { detail: { signers: due.map((s) => s.email) } });
      const sent = { ...e, status: 'SENT' as const };
      await this.emit(tx, ctx, sent, 'document.sent');
      if (e.target_object && e.target_id) await this.timeline.recordInTx(tx, ctx, { name: 'esign.sent', target: { object: e.target_object, id: e.target_id }, programmeId: e.programme_id, linked: { object: 'esignEnvelope', id, name: e.name } });
      return { e, due };
    });
    await Promise.all(out.due.map((s) => this.mailInvite(ctx.tenantId, out.e, s, ctx.userName)));
    return this.detail(ctx, id);
  }

  async remind(ctx: RequestContext, id: string) {
    this.assertSend(ctx);
    const out = await this.dbs.withTenantTx(ctx, async (tx) => {
      const e = await this.lock(tx, id); // locked: the audit chain below must not interleave with a signer's events
      if (e.status !== 'SENT' && e.status !== 'IN_PROGRESS') throw conflict(`Envelope is ${e.status}`);
      const due = await rows<SignerRow>(tx, sql`select * from esign_signer where envelope_id = ${id} and status in ('SENT','VIEWED')`);
      await this.event(tx, ctx.tenantId, e, 'reminded', { detail: { by: ctx.userName ?? ctx.actor.id, signers: due.map((s) => s.email) } });
      return { e, due };
    });
    await Promise.all(out.due.map((s) => this.mailInvite(ctx.tenantId, out.e, s, ctx.userName, true)));
    return { reminded: out.due.map((s) => s.email) };
  }

  async voidEnvelope(ctx: RequestContext, id: string, reason?: string) {
    this.assertSend(ctx);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from esign_envelope where id = ${id}`))) throw notFound('Envelope not found');
      const e = await this.lock(tx, id);
      if (!['DRAFT', 'SENT', 'IN_PROGRESS'].includes(e.status)) throw conflict(`Envelope is ${e.status} and cannot be voided`);
      await tx.execute(sql`update esign_envelope set status = 'VOIDED', updated_at = now() where id = ${id}`);
      await this.event(tx, ctx.tenantId, e, 'voided', { detail: { reason: reason ?? null, by: ctx.userName ?? ctx.actor.id } });
      await this.emit(tx, ctx, { ...e, status: 'VOIDED' }, 'document.voided', { reason: reason ?? null });
    });
    return this.detail(ctx, id);
  }

  /** Short-lived download URLs for the original, signed and certificate files. */
  async downloads(ctx: RequestContext, id: string) {
    const d = await this.detail(ctx, id);
    const url = async (fid: string | null) => (fid ? (await this.files.downloadUrl(ctx, fid)).url : null);
    return { original: await url(d.sourceFileId), signed: await url(d.signedFileId), certificate: await url(d.certificateFileId) };
  }

  /* ---------------- email ---------------- */

  private async mailInvite(tenantId: string, e: EnvRow, s: SignerRow, senderName?: string, reminder = false): Promise<void> {
    if (!this.mailer) return;
    const url = this.link(tenantId, s.id);
    const subject = `${reminder ? 'Reminder: ' : ''}${e.subject ?? `Please sign: ${e.name}`}`;
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    await this.mailer.send({
      to: { email: s.email, name: s.name }, subject,
      text: `${senderName ? `${senderName} sent you` : 'You have'} a document to ${e.is_proposal ? 'review and sign' : 'sign'}: ${e.name}\n\n${e.message ?? ''}\n\nOpen: ${url}\n`,
      html: `<p>${esc(senderName ?? 'Someone')} sent you <b>${esc(e.name)}</b>.</p><p>${esc(e.message ?? '')}</p><p><a href="${url}">Review and sign</a></p>`,
    }).catch(() => undefined);
  }

  /* ---------------- signer side (public; the token is the authorisation) ---------------- */

  private async resolve(token: string): Promise<{ tenantId: string; signerId: string }> {
    const t = verifySignerToken(this.requireSecret(), token);
    if (!t) throw notFound('Signing link not found');
    return t;
  }

  /** Loads and locks the envelope of a signer inside `fn`, expiring it lazily. */
  private async asSigner<T>(token: string, fn: (c: { tx: Tx; ctx: RequestContext; env: EnvRow; signer: SignerRow }) => Promise<T>): Promise<T> {
    const { tenantId, signerId } = await this.resolve(token);
    const ctx = systemContext(tenantId, { type: 'system', id: signerId });
    const res = await this.dbs.withTenantTx(ctx, async (tx) => {
      const s0 = await row<SignerRow>(tx, sql`select * from esign_signer where id = ${signerId}`);
      if (!s0) throw notFound('Signing link not found');
      const env = await this.lock(tx, s0.envelope_id);
      const signer = (await row<SignerRow>(tx, sql`select * from esign_signer where id = ${signerId}`))!;
      if (signer.id !== signerId || hashToken(token) !== (await row<{ token_hash: string }>(tx, sql`select token_hash from esign_signer where id = ${signerId}`))!.token_hash) throw notFound('Signing link not found');
      if (['SENT', 'IN_PROGRESS'].includes(env.status) && env.expires_at && new Date(toIso(env.expires_at)) < new Date()) {
        await tx.execute(sql`update esign_envelope set status = 'EXPIRED', updated_at = now() where id = ${env.id}`);
        await this.event(tx, tenantId, env, 'expired');
        env.status = 'EXPIRED';
      }
      return fn({ tx, ctx, env, signer });
    });
    return res;
  }

  private canSignNow(env: EnvRow, signer: SignerRow, all: SignerRow[]): { ok: boolean; reason?: string } {
    if (!['SENT', 'IN_PROGRESS'].includes(env.status)) return { ok: false, reason: env.status.toLowerCase() };
    if (signer.status === 'SIGNED') return { ok: false, reason: 'already_signed' };
    if (signer.status === 'DECLINED') return { ok: false, reason: 'declined' };
    if (env.signing_order && all.some((o) => o.order_index < signer.order_index && o.status !== 'SIGNED')) return { ok: false, reason: 'waiting_for_others' };
    return { ok: true };
  }

  async publicView(token: string, sc: SignerContext) {
    return this.asSigner(token, async ({ tx, ctx, env, signer }) => {
      const all = await rows<SignerRow>(tx, sql`select * from esign_signer where envelope_id = ${env.id} order by order_index`);
      const first = !signer.first_viewed_at;
      if (['SENT', 'IN_PROGRESS'].includes(env.status)) {
        await tx.execute(sql`update esign_signer set view_count = view_count + 1, last_viewed_at = now(), first_viewed_at = coalesce(first_viewed_at, now()),
          status = case when status = 'SENT' then 'VIEWED' else status end where id = ${signer.id}`);
        if (first) {
          await this.event(tx, ctx.tenantId, env, 'viewed', { signerId: signer.id, ip: sc.ip, ua: sc.userAgent });
          await this.emit(tx, ctx, env, 'document.viewed', { signer: { id: signer.id, email: signer.email, name: signer.name } });
          if (env.target_object && env.target_id) await this.timeline.recordInTx(tx, ctx, { name: 'esign.viewed', target: { object: env.target_object, id: env.target_id }, programmeId: env.programme_id, properties: { signer: signer.name }, linked: { object: 'esignEnvelope', id: env.id, name: env.name } });
        }
      }
      const fields = await rows<FieldRow>(tx, sql`select * from esign_field where envelope_id = ${env.id} and signer_id = ${signer.id} order by page, y, x`);
      const gate = this.canSignNow(env, signer, all);
      const verified = !!signer.otp_verified_at && Date.now() - new Date(toIso(signer.otp_verified_at)).getTime() < OTP_VERIFIED_TTL_MS;
      return {
        workspace: await tenantBranding(tx, ctx.tenantId),
        envelope: { name: env.name, subject: env.subject, message: env.message, status: env.status, requireOtp: env.require_otp, isProposal: env.is_proposal },
        signer: { name: signer.name, email: signer.email, role: signer.role, status: signer.status === 'SENT' ? 'VIEWED' : signer.status },
        canSign: gate.ok, blockedReason: gate.reason ?? null, otpVerified: !env.require_otp || verified, fields: fields.map((f) => fieldDto(f)),
        progress: { signed: all.filter((x) => x.status === 'SIGNED').length, total: all.length },
      };
    });
  }

  async publicDocument(token: string): Promise<{ content: Buffer; filename: string }> {
    const { env, ctx } = await this.asSigner(token, async (c) => ({ env: c.env, ctx: c.ctx }));
    const fileId = env.status === 'COMPLETED' && env.signed_file_id ? env.signed_file_id : env.source_file_id;
    if (!fileId) throw notFound('Document not found');
    const f = await this.files.read(ctx, fileId);
    return { content: f.content, filename: f.filename };
  }

  async requestOtp(token: string, sc: SignerContext) {
    const secret = this.requireSecret();
    const out = await this.asSigner(token, async ({ tx, ctx, env, signer }) => {
      if (!env.require_otp) throw conflict('This envelope does not require a one-time code');
      if (!['SENT', 'IN_PROGRESS'].includes(env.status)) throw conflict(`Envelope is ${env.status}`);
      const recent = await row<{ n: number }>(tx, sql`select count(*)::int as n from esign_event where envelope_id = ${env.id} and signer_id = ${signer.id} and type = 'otp_sent' and created_at > now() - interval '1 hour'`);
      if (recent!.n >= OTP_MAX_SENDS_PER_HOUR) throw new ProblemException(429, 'Too Many Requests', 'Too many codes requested. Try again later.');
      const code = newOtp();
      await tx.execute(sql`update esign_signer set otp_hash = ${hashOtp(secret, signer.id, code)}, otp_expires_at = now() + ${`${OTP_TTL_MS / 1000} seconds`}::interval, otp_attempts = 0, otp_verified_at = null where id = ${signer.id}`);
      await this.event(tx, ctx.tenantId, env, 'otp_sent', { signerId: signer.id, ip: sc.ip, ua: sc.userAgent });
      return { code, signer, env };
    });
    await this.mailer?.send({
      to: { email: out.signer.email, name: out.signer.name }, subject: `Your verification code: ${out.code}`,
      text: `Your code to sign "${out.env.name}" is ${out.code}. It expires in 10 minutes. If you did not expect this, ignore this email.`,
    }).catch(() => undefined);
    return { sent: true, expiresInSeconds: OTP_TTL_MS / 1000 };
  }

  async verifyOtp(token: string, code: string, sc: SignerContext) {
    const secret = this.requireSecret();
    // The attempt counter is committed even when the code is wrong, so asSigner must not roll back: return the verdict instead of throwing.
    const verdict = await this.asSigner(token, async ({ tx, ctx, env, signer }) => {
      if (!env.require_otp) return 'not_required' as const;
      if (!signer.otp_hash || !signer.otp_expires_at) return 'no_code' as const;
      if (signer.otp_attempts >= OTP_MAX_ATTEMPTS) return 'locked' as const;
      if (new Date(toIso(signer.otp_expires_at)) < new Date()) return 'expired' as const;
      if (!otpMatches(secret, signer.id, code, signer.otp_hash)) {
        await tx.execute(sql`update esign_signer set otp_attempts = otp_attempts + 1 where id = ${signer.id}`);
        await this.event(tx, ctx.tenantId, env, 'otp_failed', { signerId: signer.id, ip: sc.ip, ua: sc.userAgent });
        return 'wrong' as const;
      }
      await tx.execute(sql`update esign_signer set otp_verified_at = now(), otp_hash = null where id = ${signer.id}`);
      await this.event(tx, ctx.tenantId, env, 'otp_verified', { signerId: signer.id, ip: sc.ip, ua: sc.userAgent });
      return 'ok' as const;
    });
    if (verdict === 'ok' || verdict === 'not_required') return { verified: true };
    if (verdict === 'locked') throw new ProblemException(429, 'Too Many Requests', 'Too many wrong codes. Request a new code.');
    if (verdict === 'expired' || verdict === 'no_code') throw badRequest('The code has expired. Request a new one.');
    throw badRequest('That code is not correct.');
  }

  /** Time-on-document beacon. Stored on the signer row (not the audit chain) so a long read does not flood the trail. */
  async track(token: string, seconds: number) {
    const add = Math.max(0, Math.min(Math.floor(seconds), TRACK_MAX_STEP_SECONDS));
    return this.asSigner(token, async ({ tx, env, signer }) => {
      if (!['SENT', 'IN_PROGRESS'].includes(env.status)) return { viewSeconds: signer.view_seconds };
      const r = await row<{ view_seconds: number }>(tx, sql`update esign_signer set view_seconds = view_seconds + ${add}, last_viewed_at = now() where id = ${signer.id} returning view_seconds`);
      return { viewSeconds: r!.view_seconds };
    });
  }

  async decline(token: string, reason: string | undefined, sc: SignerContext) {
    await this.asSigner(token, async ({ tx, ctx, env, signer }) => {
      const gate = this.canSignNow(env, signer, await rows<SignerRow>(tx, sql`select * from esign_signer where envelope_id = ${env.id}`));
      if (!gate.ok && gate.reason !== 'waiting_for_others') throw conflict(`Cannot decline: ${gate.reason}`);
      await tx.execute(sql`update esign_signer set status = 'DECLINED', declined_at = now(), decline_reason = ${reason ?? null} where id = ${signer.id}`);
      await tx.execute(sql`update esign_envelope set status = 'DECLINED', updated_at = now() where id = ${env.id}`);
      await this.event(tx, ctx.tenantId, env, 'declined', { signerId: signer.id, ip: sc.ip, ua: sc.userAgent, detail: { reason: reason ?? null } });
      await this.emit(tx, ctx, { ...env, status: 'DECLINED' }, 'document.declined', { signer: { id: signer.id, email: signer.email }, reason: reason ?? null });
      if (env.target_object && env.target_id) await this.timeline.recordInTx(tx, ctx, { name: 'esign.declined', target: { object: env.target_object, id: env.target_id }, programmeId: env.programme_id, properties: { signer: signer.name, reason: reason ?? null }, linked: { object: 'esignEnvelope', id: env.id, name: env.name } });
    });
    return { declined: true };
  }

  async sign(token: string, input: { values: Record<string, unknown>; consent: boolean }, sc: SignerContext) {
    if (input.consent !== true) throw badRequest('You must agree to sign electronically');
    this.requireSecret();
    const result = await this.asSigner(token, async ({ tx, ctx, env, signer }) => {
      const all = await rows<SignerRow>(tx, sql`select * from esign_signer where envelope_id = ${env.id} order by order_index`);
      const gate = this.canSignNow(env, signer, all);
      if (!gate.ok) throw conflict(gate.reason === 'waiting_for_others' ? 'Other signers must sign first' : `Cannot sign: ${gate.reason}`);
      if (env.require_otp && !(signer.otp_verified_at && Date.now() - new Date(toIso(signer.otp_verified_at)).getTime() < OTP_VERIFIED_TTL_MS)) throw forbidden('Verify the one-time code first');
      const fields = await rows<FieldRow>(tx, sql`select * from esign_field where envelope_id = ${env.id} and signer_id = ${signer.id}`);
      const errors: { field: string; message: string }[] = [];
      for (const f of fields) {
        const v = input.values[f.id];
        if (v === undefined || v === null) {
          if (f.required) errors.push({ field: f.id, message: `${f.label ?? f.type} is required` });
          continue;
        }
        const err = validateValue(f.type, v);
        if (err) errors.push({ field: f.id, message: err });
      }
      for (const k of Object.keys(input.values)) if (!fields.some((f) => f.id === k)) errors.push({ field: k, message: 'Unknown field' });
      if (errors.length) throw unprocessable('Some fields are missing or invalid', errors);
      for (const f of fields) {
        const v = input.values[f.id];
        if (v === undefined || v === null) continue;
        await tx.execute(sql`update esign_field set value = ${JSON.stringify(v)}::jsonb, filled_at = now() where id = ${f.id}`);
      }
      await tx.execute(sql`update esign_signer set status = 'SIGNED', signed_at = now(), signed_ip = ${sc.ip ?? null}, signed_user_agent = ${sc.userAgent ?? null} where id = ${signer.id}`);
      await this.event(tx, ctx.tenantId, env, 'signed', { signerId: signer.id, ip: sc.ip, ua: sc.userAgent, detail: { fields: fields.length } });
      await this.emit(tx, ctx, env, 'document.signer_signed', { signer: { id: signer.id, email: signer.email, name: signer.name } });
      const remaining = all.filter((s) => s.id !== signer.id && s.status !== 'SIGNED');
      if (remaining.length === 0) return { done: true as const, env, notify: [] as SignerRow[] };
      await tx.execute(sql`update esign_envelope set status = 'IN_PROGRESS', updated_at = now() where id = ${env.id}`);
      // sequential signing: the next group is invited once everyone ahead of it has signed
      let notify: SignerRow[] = [];
      if (env.signing_order) {
        const next = Math.min(...remaining.map((s) => s.order_index));
        if (!all.some((s) => s.order_index < next && s.status !== 'SIGNED' && s.id !== signer.id)) {
          notify = await rows<SignerRow>(tx, sql`update esign_signer set status = 'SENT' where envelope_id = ${env.id} and order_index = ${next} and status = 'PENDING' returning *`);
        }
      }
      return { done: false as const, env, notify };
    });
    if (result.done) await this.finalize(result.env.id, ctx0(token, this.secret));
    else await Promise.all(result.notify.map((s) => this.mailInvite(ctx0(token, this.secret).tenantId, result.env, s)));
    return { signed: true, completed: result.done };
  }

  /* ---------------- completion ---------------- */

  /** Stamps the fields, writes the certificate, stores both, completes the envelope and emits `document.signed`. */
  private async finalize(envelopeId: string, who: { tenantId: string }): Promise<void> {
    const ctx = systemContext(who.tenantId);
    const prep = await this.dbs.withTenantTx(ctx, async (tx) => {
      const e = await this.lock(tx, envelopeId);
      if (e.status === 'COMPLETED') return null;
      const fields = await rows<FieldRow>(tx, sql`select * from esign_field where envelope_id = ${envelopeId}`);
      return { e, fields };
    });
    if (!prep || !prep.e.source_file_id) return;
    const src = await this.files.read(ctx, prep.e.source_file_id);
    if (sha256Hex(src.content) !== prep.e.document_hash) throw conflict('The source document changed after the envelope was created');
    const stamped = Buffer.from(await stampPdf(src.content, prep.fields.map((f) => ({ type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: f.value }))));
    const signedHash = sha256Hex(stamped);
    const target = prep.e.target_object && prep.e.target_id ? { object: prep.e.target_object, id: prep.e.target_id } : undefined;
    const signedFile = await this.files.upload(ctx, { name: `${prep.e.name.replace(/\.pdf$/i, '')} (signed).pdf`, mimeType: 'application/pdf', data: stamped, target });

    // The certificate is built from the audit trail as it stands once the signed file exists.
    const data = await this.dbs.withTenantTx(ctx, async (tx) => {
      const signers = await rows<SignerRow>(tx, sql`select * from esign_signer where envelope_id = ${envelopeId} order by order_index`);
      const events = await rows<{ type: string; signer_id: string | null; ip: string | null; hash: string; created_at: string }>(tx, sql`select type, signer_id, ip, hash, created_at from esign_event where envelope_id = ${envelopeId} order by created_at, id`);
      return { signers, events };
    });
    const names = new Map(data.signers.map((s) => [s.id, s.name]));
    const completedAt = new Date().toISOString();
    const cert = Buffer.from(await certificatePdf({
      envelope: { id: envelopeId, name: prep.e.name, createdAt: toIso(prep.e.created_at), completedAt, documentHash: prep.e.document_hash!, signedHash },
      signers: data.signers.map((s) => ({ name: s.name, email: s.email, role: s.role, status: s.status, signedAt: s.signed_at && toIso(s.signed_at), ip: s.signed_ip, userAgent: s.signed_user_agent, viewSeconds: s.view_seconds })),
      events: data.events.map((x) => ({ at: toIso(x.created_at), type: x.type, who: x.signer_id ? names.get(x.signer_id) ?? 'signer' : 'sender', ip: x.ip })),
      chainHead: data.events.at(-1)?.hash ?? '',
    }));
    const certFile = await this.files.upload(ctx, { name: `${prep.e.name.replace(/\.pdf$/i, '')} (certificate).pdf`, mimeType: 'application/pdf', data: cert, target });

    await this.dbs.withTenantTx(ctx, async (tx) => {
      const e = await this.lock(tx, envelopeId);
      if (e.status === 'COMPLETED') return;
      await tx.execute(sql`update esign_envelope set status = 'COMPLETED', completed_at = ${completedAt}, signed_file_id = ${signedFile.id}, certificate_file_id = ${certFile.id}, signed_hash = ${signedHash}, updated_at = now() where id = ${envelopeId}`);
      await this.event(tx, who.tenantId, e, 'completed', { detail: { signedHash } });
      const done = { ...e, status: 'COMPLETED' as const };
      await this.emit(tx, ctx, done, 'document.signed', { signedFileId: signedFile.id, certificateFileId: certFile.id, signedHash, documentHash: e.document_hash });
      if (target) await this.timeline.recordInTx(tx, ctx, { name: 'esign.completed', target, programmeId: e.programme_id, linked: { object: 'esignEnvelope', id: envelopeId, name: e.name } });
      for (const [fid, name, size, kind] of [[signedFile.id, `${e.name} (signed).pdf`, stamped.length, 'SIGNED'], [certFile.id, `${e.name} (certificate).pdf`, cert.length, 'SIGNED']] as const) {
        await tx.execute(sql`insert into library_item (tenant_id, programme_id, file_id, name, kind, mime_type, size, sha256)
          values (${who.tenantId}, ${e.programme_id}, ${fid}, ${name}, ${kind}, 'application/pdf', ${size}, ${fid === signedFile.id ? signedHash : sha256Hex(cert)})`);
      }
    });
    // final notification to every signer is a copy of the signed document
    if (this.mailer) {
      await Promise.all(data.signers.map((s) => this.mailer!.send({
        to: { email: s.email, name: s.name }, subject: `Completed: ${prep.e.name}`, text: `Everyone has signed "${prep.e.name}". The signed copy is attached.`,
        attachments: [{ filename: `${prep.e.name}.pdf`, content: stamped, contentType: 'application/pdf' }],
      }).catch(() => undefined)));
    }
  }
}

/** The token was verified by `asSigner`; re-read the tenant from it for post-transaction steps. */
function ctx0(token: string, secret: string): { tenantId: string } {
  const t = verifySignerToken(secret, token);
  if (!t) throw notFound('Signing link not found');
  return { tenantId: t.tenantId };
}

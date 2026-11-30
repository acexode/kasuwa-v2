import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import JSZip from 'jszip';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { RecordsService, type RecordData } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { buildAnonymisePatch } from '../compliance/anonymise';
import { CertificateService } from '../compliance/certificate.service';
import { LegalHoldService } from '../compliance/legal-hold.service';
import { ConsentService } from '../consent/consent.service';
import { hashContactPoint, sqlTexts, sqlUuids } from '../consent/subjects';
import { FilesService } from '../files/files.service';
import { clockState, dsarDueAt } from './dsar-clock';

export type DsarType = 'ACCESS' | 'ERASURE';
export type CreateDsarInput = {
  type: DsarType; personId?: string; regime?: string; requesterName?: string; requesterEmail?: string; notes?: string; receivedAt?: string;
};

type DsarRow = {
  id: string; person_id: string | null; type: DsarType; regime: string; status: string; identity_status: string; requester_name: string | null;
  requester_email: string | null; received_at: string; due_at: string | null; completed_at: string | null; notes: string | null;
  result: Record<string, unknown> | null; certificate_id: string | null;
};
const SELECT = sql`select id, person_id, type, regime, status, identity_status, requester_name, requester_email, received_at, due_at, completed_at, notes, result, certificate_id from dsar_request`;

const toDsar = (r: DsarRow) => ({
  id: r.id, personId: r.person_id, type: r.type, regime: r.regime, status: r.status, identityStatus: r.identity_status,
  requesterName: r.requester_name, requesterEmail: r.requester_email, receivedAt: toIso(r.received_at),
  dueAt: r.due_at ? toIso(r.due_at) : null, completedAt: r.completed_at ? toIso(r.completed_at) : null, notes: r.notes,
  result: r.result, certificateId: r.certificate_id,
  clock: clockState(r.due_at ? new Date(r.due_at) : null, r.status),
});
export type Dsar = ReturnType<typeof toDsar>;

export type ErasureReport = {
  erased: Record<string, number>;
  retained: { object: string; id: string; holds: string[] }[];
  mode: 'anonymise' | 'delete';
};

@Injectable()
export class DsarService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
    private readonly holds: LegalHoldService,
    private readonly certs: CertificateService,
    private readonly consent: ConsentService,
    private readonly files: FilesService,
    private readonly outbox: OutboxService,
  ) {}

  // ---- request lifecycle -------------------------------------------------------

  async list(ctx: RequestContext, q: { status?: string; overdue?: boolean } = {}) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const where = [sql`deleted_at is null`];
      if (q.status) where.push(sql`status = ${q.status}`);
      const r = await rows<DsarRow>(tx, sql`${SELECT} where ${sql.join(where, sql` and `)} order by due_at nulls last, received_at desc limit 200`);
      const data = r.map(toDsar);
      return { data: q.overdue ? data.filter((d) => d.clock === 'overdue') : data };
    });
  }

  async get(ctx: RequestContext, id: string): Promise<Dsar> {
    return this.dbs.withTenantTx(ctx, async (tx) => toDsar(await this.load(tx, id)));
  }

  private async load(tx: Tx, id: string): Promise<DsarRow> {
    const r = await row<DsarRow>(tx, sql`${SELECT} where id = ${id} and deleted_at is null`);
    if (!r) throw notFound('DSAR not found');
    return r;
  }

  async create(ctx: RequestContext, input: CreateDsarInput): Promise<Dsar> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (input.personId && !(await row(tx, sql`select 1 from person where id = ${input.personId} and deleted_at is null`))) throw notFound('Person not found');
      const settings = await this.consent.settings(tx);
      const regime = input.regime ?? settings.regime;
      const received = input.receivedAt ? new Date(input.receivedAt) : new Date();
      const rec = await this.records.create(tx, ctx, 'dsarRequest', {
        personId: input.personId ?? null, type: input.type, regime, status: 'RECEIVED', identityStatus: 'PENDING',
        requesterName: input.requesterName ?? null, requesterEmail: input.requesterEmail ?? null, notes: input.notes ?? null,
        receivedAt: received.toISOString(), dueAt: dsarDueAt(received, regime, input.type, settings.dsarDays).toISOString(),
      });
      await this.outbox.emit(tx, ctx, { type: 'dsar.received', object: 'dsarRequest', recordId: rec.id, payload: { type: input.type, regime } });
      return toDsar(await this.load(tx, rec.id));
    });
  }

  async setIdentity(ctx: RequestContext, id: string, status: 'VERIFIED' | 'FAILED' | 'PENDING', note?: string): Promise<Dsar> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      if (cur.status === 'COMPLETED' || cur.status === 'REJECTED') throw conflict('The request is closed');
      const next = status === 'VERIFIED' ? 'IN_PROGRESS' : 'VERIFYING';
      await this.records.update(tx, ctx, 'dsarRequest', id, { identityStatus: status, status: next, ...(note ? { notes: note } : {}) });
      await this.outbox.emit(tx, ctx, { type: 'dsar.identity_checked', object: 'dsarRequest', recordId: id, payload: { status } });
      return toDsar(await this.load(tx, id));
    });
  }

  async reject(ctx: RequestContext, id: string, reason: string): Promise<Dsar> {
    if (!reason.trim()) throw badRequest('A reason is required');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      if (cur.status === 'COMPLETED') throw conflict('The request is already completed');
      await this.records.update(tx, ctx, 'dsarRequest', id, { status: 'REJECTED', completedAt: new Date().toISOString(), notes: reason });
      await this.outbox.emit(tx, ctx, { type: 'dsar.rejected', object: 'dsarRequest', recordId: id, payload: { reason } });
      return toDsar(await this.load(tx, id));
    });
  }

  private assertReady(cur: DsarRow, type: DsarType): asserts cur is DsarRow & { person_id: string } {
    if (cur.type !== type) throw badRequest(`This is not an ${type.toLowerCase()} request`);
    if (!cur.person_id) throw badRequest('Link the request to a person first');
    if (cur.identity_status !== 'VERIFIED') throw conflict('Verify the requester identity before fulfilling the request');
    if (cur.status === 'COMPLETED' || cur.status === 'REJECTED') throw conflict('The request is closed');
  }

  // ---- access ------------------------------------------------------------------

  /** Everything held about a person, as JSON-able sections plus the files to put in the archive. */
  async collect(tx: Tx, personId: string): Promise<{ sections: Record<string, unknown>; counts: Record<string, number>; fileIds: { id: string; name: string }[] }> {
    const ctx = await this.systemCtx(tx);
    const person = await this.records.get(tx, ctx, 'person', personId).catch(() => null);
    if (!person) throw notFound('Person not found');
    const idx = await this.metadata.index(ctx.tenantId, tx);
    const sections: Record<string, unknown> = { person };

    // Permission to communicate (own rows, the rows of their leads, rows on their email and phone) and the lawful basis to process.
    sections.consent = { ledger: await this.consent.ledger(tx, personId), preferences: await this.consent.preferences(tx, personId), processingBasis: await this.consent.processing(tx, personId) };

    const byIds = async (object: string, ids: string[]): Promise<RecordData[]> => {
      const out: RecordData[] = [];
      for (const id of ids) {
        const r = await this.records.get(tx, ctx, object, id).catch(() => null);
        if (r) out.push(r);
      }
      return out;
    };
    const noteIds = (await rows<{ id: string }>(tx, sql`select distinct note_id as id from note_target where target_object = 'person' and target_id = ${personId}`)).map((r) => r.id);
    const taskIds = (await rows<{ id: string }>(tx, sql`select distinct task_id as id from task_target where target_object = 'person' and target_id = ${personId}`)).map((r) => r.id);
    sections.notes = await byIds('note', noteIds);
    sections.tasks = await byIds('task', taskIds);
    sections.opportunities = (await this.records.list(tx, ctx, 'opportunity', { filter: { pointOfContactId: { eq: personId } }, limit: 200, skipCount: true })).data;

    sections.timeline = (await rows<Record<string, unknown>>(tx, sql`select id, name, properties, happened_at from timeline_activity where target_object = 'person' and target_id = ${personId} and deleted_at is null order by happened_at desc limit 5000`))
      .map((t) => ({ id: t.id, name: t.name, properties: t.properties, happenedAt: toIso(t.happened_at) }));

    sections.messages = (await rows<Record<string, unknown>>(
      tx,
      sql`select distinct m.id, m.subject, m.body_text, m.from_email, m.sent_at,
            (select coalesce(jsonb_agg(jsonb_build_object('role', p.role, 'email', p.email, 'name', p.display_name)), '[]'::jsonb) from message_participant p where p.message_id = m.id) as participants
          from message m
          where m.deleted_at is null and (
            exists (select 1 from message_participant p where p.message_id = m.id and p.person_id = ${personId})
            or exists (select 1 from message_record_link l where l.message_id = m.id and l.object = 'person' and l.record_id = ${personId}))
          order by m.sent_at desc limit 5000`,
    )).map((m) => ({ id: m.id, subject: m.subject, body: m.body_text, from: m.from_email, sentAt: toIso(m.sent_at), participants: m.participants }));

    const atts = await rows<{ id: string; name: string; file_id: string | null }>(
      tx,
      sql`select a.id, a.name, f.id as file_id from attachment a left join stored_file f on f.attachment_id = a.id and f.deleted_at is null
          where a.target_object = 'person' and a.target_id = ${personId} and a.deleted_at is null`,
    );
    sections.attachments = atts.map((a) => ({ id: a.id, name: a.name, fileId: a.file_id }));

    // Any other object with a relation to person (custom objects, W4 modules).
    const handled = new Set(['person', 'note', 'task', 'opportunity', 'consentRecord', 'dsarRequest', 'noteTarget', 'taskTarget', 'attachment', 'timelineActivity']);
    const other: Record<string, RecordData[]> = {};
    for (const o of idx.objects) {
      if (!o.isActive || handled.has(o.apiName)) continue;
      for (const f of o.fields) {
        if (f.type !== 'RELATION' || f.relation?.targetObject !== 'person' || !f.isActive) continue;
        const res = await this.records.list(tx, ctx, o.apiName, { filter: { [f.apiName]: { eq: personId } }, limit: 200, skipCount: true }).catch(() => null);
        if (res?.data.length) other[`${o.apiName}.${f.apiName}`] = res.data;
      }
    }
    sections.otherRecords = other;

    const counts: Record<string, number> = {};
    for (const [k, v] of Object.entries(sections)) counts[k] = Array.isArray(v) ? v.length : k === 'otherRecords' ? Object.values(other).reduce((n, a) => n + a.length, 0) : 1;
    return { sections, counts, fileIds: atts.flatMap((a) => (a.file_id ? [{ id: a.file_id, name: a.name }] : [])) };
  }

  private async systemCtx(tx: Tx): Promise<RequestContext> {
    const t = await row<{ t: string }>(tx, sql`select current_setting('app.tenant_id') as t`);
    return systemContext(t!.t);
  }

  async fulfilAccess(ctx: RequestContext, id: string) {
    // Build outside the final write so file reads (separate connections) never wait on our locks.
    const { cur, bundle } = await this.dbs.withTenantTx(ctx, async (tx) => {
      const c = await this.load(tx, id);
      this.assertReady(c, 'ACCESS');
      return { cur: c, bundle: await this.collect(tx, c.person_id) };
    });
    const sys = systemContext(ctx.tenantId);
    const zip = new JSZip();
    for (const [name, data] of Object.entries(bundle.sections)) zip.file(`${name}.json`, JSON.stringify(data, null, 2));
    const fileErrors: string[] = [];
    for (const f of bundle.fileIds) {
      try {
        const file = await this.files.read(sys, f.id);
        zip.file(`files/${f.id}-${f.name.replace(/[^\w.\- ]/g, '_')}`, file.content);
      } catch (e) {
        fileErrors.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    const manifest = { requestId: id, personId: cur.person_id, generatedAt: new Date().toISOString(), counts: bundle.counts, files: bundle.fileIds.length, fileErrors };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file('README.txt', 'Personal data export. Each JSON file lists one category of data held about the data subject; files/ holds uploaded documents.\n');
    const data = Buffer.from(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    const stored = await this.files.upload(sys, { name: `dsar-${id}.zip`, mimeType: 'application/zip', data, target: { object: 'dsarRequest', id } });
    const sha256 = createHash('sha256').update(data).digest('hex');

    return this.dbs.withTenantTx(ctx, async (tx) => {
      const result = { fileId: stored.id, bytes: data.length, sha256, counts: bundle.counts, fileErrors };
      await this.records.update(tx, ctx, 'dsarRequest', id, { status: 'COMPLETED', completedAt: new Date().toISOString(), result });
      await this.outbox.emit(tx, ctx, { type: 'dsar.access_fulfilled', object: 'dsarRequest', recordId: id, payload: { fileId: stored.id, counts: bundle.counts } });
      return toDsar(await this.load(tx, id));
    });
  }

  async exportBytes(ctx: RequestContext, id: string): Promise<{ filename: string; content: Buffer }> {
    const d = await this.get(ctx, id);
    const fileId = (d.result as { fileId?: string } | null)?.fileId;
    if (!fileId) throw notFound('This request has no export');
    const f = await this.files.read(systemContext(ctx.tenantId), fileId);
    await this.dbs.withTenantTx(ctx, (tx) => this.outbox.emit(tx, ctx, { type: 'export.created', object: 'dsarRequest', recordId: id, payload: { kind: 'dsar_access' } }));
    return { filename: f.filename, content: f.content };
  }

  // ---- erasure -----------------------------------------------------------------

  async fulfilErasure(ctx: RequestContext, id: string, opts: { mode?: 'anonymise' | 'delete' } = {}) {
    const mode = opts.mode ?? 'anonymise';
    const filesToRemove: string[] = [];
    let blocked: { id: string; name: string }[] = [];
    const out = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.load(tx, id);
      this.assertReady(cur, 'ERASURE');
      const personId = cur.person_id;
      const sys = systemContext(ctx.tenantId);

      const prog = await row<{ programme_id: string | null }>(tx, sql`select programme_id from person where id = ${personId}`);
      const personHolds = await this.holds.heldBy(tx, 'person', personId, prog?.programme_id ?? null);
      if (personHolds.length) {
        blocked = personHolds.map((h) => ({ id: h.id, name: h.name }));
        return null;
      }
      const idx = await this.metadata.index(ctx.tenantId, tx);
      const report: ErasureReport = { erased: {}, retained: [], mode };
      const bump = (k: string): void => void (report.erased[k] = (report.erased[k] ?? 0) + 1);
      const guard = async (object: string, rid: string): Promise<boolean> => {
        const hs = await this.holds.heldBy(tx, object, rid, null);
        if (hs.length) report.retained.push({ object, id: rid, holds: hs.map((h) => h.id) });
        return hs.length === 0;
      };

      // Notes and tasks: delete when this person is the only target, otherwise just drop the link.
      for (const [object, linkTable, fk] of [['note', 'note_target', 'note_id'], ['task', 'task_target', 'task_id']] as const) {
        const ids = (await rows<{ id: string }>(tx, sql`select distinct ${sql.identifier(fk)} as id from ${sql.identifier(linkTable)} where target_object = 'person' and target_id = ${personId}`)).map((r) => r.id);
        for (const rid of ids) {
          if (!(await guard(object, rid))) continue;
          const others = await row(tx, sql`select 1 from ${sql.identifier(linkTable)} where ${sql.identifier(fk)} = ${rid} and not (target_object = 'person' and target_id = ${personId}) limit 1`);
          if (others) await tx.execute(sql`delete from ${sql.identifier(linkTable)} where ${sql.identifier(fk)} = ${rid} and target_object = 'person' and target_id = ${personId}`);
          else await this.records.destroy(tx, sys, object, rid);
          bump(object);
        }
      }

      // Deals keep existing; the link to the erased person goes.
      const opps = await rows<{ id: string }>(tx, sql`select id from opportunity where point_of_contact_id = ${personId} and deleted_at is null`);
      for (const o of opps) {
        if (!(await guard('opportunity', o.id))) continue;
        await this.records.update(tx, sys, 'opportunity', o.id, { pointOfContactId: null });
        bump('opportunityLink');
      }

      for (const t of await rows<{ id: string }>(tx, sql`select id from timeline_activity where target_object = 'person' and target_id = ${personId}`)) {
        if (!(await guard('timelineActivity', t.id))) continue;
        await tx.execute(sql`delete from timeline_activity where id = ${t.id}`);
        bump('timelineActivity');
      }

      // Messages: keep the thread skeleton, remove content and identity.
      const msgs = await rows<{ id: string }>(
        tx,
        sql`select distinct m.id from message m join message_participant p on p.message_id = m.id where p.person_id = ${personId}`,
      );
      for (const m of msgs) {
        await tx.execute(sql`update message set body_text = null, body_html = null, snippet = null, subject = '[erased]', attachments = '[]'::jsonb, has_attachments = false,
          from_email = case when from_email in (select email from message_participant where message_id = ${m.id} and person_id = ${personId}) then null else from_email end where id = ${m.id}`);
        await tx.execute(sql`update message_participant set email = 'erased@invalid', display_name = null, person_id = null where message_id = ${m.id} and person_id = ${personId}`);
        bump('message');
      }
      await tx.execute(sql`delete from message_record_link where object = 'person' and record_id = ${personId}`);

      const atts = await rows<{ id: string; file_id: string | null }>(
        tx, sql`select a.id, f.id as file_id from attachment a left join stored_file f on f.attachment_id = a.id and f.deleted_at is null where a.target_object = 'person' and a.target_id = ${personId}`);
      for (const a of atts) {
        if (!(await guard('attachment', a.id))) continue;
        if (a.file_id) filesToRemove.push(a.file_id);
        await tx.execute(sql`delete from attachment where id = ${a.id}`);
        bump('attachment');
      }

      // Consent ledger: keep the facts (purpose, status, timestamps), drop the evidence that identifies the person.
      // The contact's leads and contact points are covered too. A contact point keeps only its salted hash, so an opt-out on it still holds.
      const scope = await this.consent.scopeOf(tx, personId);
      const rawPoints = scope.points.filter((p) => !p.startsWith('h:'));
      const subjectConds = [sql`person_id = ${personId}`];
      if (scope.leadIds.length) subjectConds.push(sql`(subject_type = 'lead' and subject_id in (${sqlUuids(scope.leadIds)}))`);
      if (rawPoints.length) subjectConds.push(sql`contact_point in (${sqlTexts(rawPoints)})`);
      const cr = await rows<{ id: string; contact_point: string | null }>(tx, sql`select id, contact_point from consent_record where ${sql.join(subjectConds, sql` or `)}`);
      for (const c of cr) {
        if (!(await guard('consentRecord', c.id))) continue;
        const keep = c.contact_point && !c.contact_point.startsWith('h:') ? hashContactPoint(ctx.tenantId, c.contact_point) : c.contact_point;
        await tx.execute(sql`update consent_record set ip_address = null, evidence = null, source = null, contact_point = ${keep} where id = ${c.id}`);
        bump('consentRecord');
      }
      const pb = await rows<{ id: string; person_id: string | null }>(tx, sql`select id, person_id from processing_basis where person_id = ${personId}${scope.leadIds.length ? sql` or lead_id in (${sqlUuids(scope.leadIds)})` : sql``}`);
      for (const b of pb) {
        if (b.person_id) await tx.execute(sql`delete from processing_basis where id = ${b.id}`);
        else await tx.execute(sql`update processing_basis set evidence = null, source = null where id = ${b.id}`);
        bump('processingBasis');
      }
      await tx.execute(sql`delete from communication_preference where person_id = ${personId}`);

      // The person last, so every lookup above could still resolve it.
      const personObj = idx.object('person')!;
      if (mode === 'delete') {
        await this.records.destroy(tx, sys, 'person', personId);
      } else {
        await this.records.update(tx, sys, 'person', personId, buildAnonymisePatch(personObj));
      }
      bump('person');

      const cert = await this.certs.issue(tx, ctx, 'dsar_erasure', `DSAR ${id}`, {
        requestId: id, personIdHash: createHash('sha256').update(personId).digest('hex'), mode, erased: report.erased,
        retained: report.retained, regime: cur.regime, receivedAt: toIso(cur.received_at),
      });
      await this.records.update(tx, ctx, 'dsarRequest', id, {
        status: 'COMPLETED', completedAt: new Date().toISOString(), certificateId: cert.id,
        result: { erased: report.erased, retained: report.retained, mode },
      });
      await this.outbox.emit(tx, ctx, { type: 'dsar.erasure_fulfilled', object: 'dsarRequest', recordId: id, payload: { erased: report.erased, retained: report.retained.length, certificateId: cert.id } });
      return { dsar: toDsar(await this.load(tx, id)), report, certificateId: cert.id };
    });

    if (!out) {
      // Persist the refusal (the transaction above rolled back nothing of value).
      await this.dbs.withTenantTx(ctx, async (tx) => {
        await this.records.update(tx, ctx, 'dsarRequest', id, { result: { blockedByLegalHold: blocked.map((b) => b.id) } });
        await this.outbox.emit(tx, ctx, { type: 'dsar.erasure_blocked', object: 'dsarRequest', recordId: id, payload: { holds: blocked.map((b) => b.id) } });
      });
      throw conflict(`Erasure is blocked by legal hold: ${blocked.map((b) => b.name).join(', ')}`);
    }
    const sys = systemContext(ctx.tenantId);
    for (const fid of filesToRemove) await this.files.remove(sys, fid).catch(() => undefined);
    return out;
  }
}

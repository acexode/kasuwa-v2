import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import type { Readable } from 'node:stream';
import { DbService, row, rows } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { TimelineActivityService } from '../timeline/timeline.service';
import {
  checkUpload, compressImage, DOWNLOAD_FILE_FLAG, sanitiseFileName, UPLOAD_FILE_FLAG, type PolicyOptions,
} from './file-policy';
import { signDownloadToken, STORAGE_DRIVER, verifyDownloadToken, type StorageDriver } from './storage';
import { StorageSweepService } from './storage-sweep.service';

export const FILES_OPTIONS = Symbol('FILES_OPTIONS');
export type FilesOptions = { spoolDir: string; signingSecret: string; downloadTtlSeconds?: number; policy?: PolicyOptions; compress?: boolean };

export type UploadSession = {
  id: string; name: string; mimeType: string; totalSize: number; received: number; status: 'open' | 'complete' | 'aborted';
  fileId: string | null; target: { object: string; id: string } | null;
};
export type StoredFile = { id: string; name: string; mimeType: string; size: number; createdAt: string; attachmentId: string | null };

type SessionRow = {
  id: string; name: string; mime_type: string; total_size: string; received: string; status: UploadSession['status'];
  file_id: string | null; target_object: string | null; target_id: string | null; expires_at: string;
};
const toSession = (r: SessionRow): UploadSession => ({
  id: r.id, name: r.name, mimeType: r.mime_type, totalSize: Number(r.total_size), received: Number(r.received), status: r.status,
  fileId: r.file_id, target: r.target_object && r.target_id ? { object: r.target_object, id: r.target_id } : null,
});
type FileRow = { id: string; name: string; mime_type: string; size: string; created_at: string; attachment_id: string | null; storage_key: string };
const toFile = (r: FileRow): StoredFile => ({ id: r.id, name: r.name, mimeType: r.mime_type, size: Number(r.size), createdAt: r.created_at, attachmentId: r.attachment_id });

/**
 * UPLOAD_FILE / DOWNLOAD_FILE are not in the shared flag list yet (packages/shared is not ours to edit). Until the
 * orchestrator adds them, the check is open; once they exist in `ALL_PERMISSION_FLAGS` it is enforced automatically.
 */
const requireFlag = (ctx: RequestContext, flag: string): void => {
  const known = (ALL_PERMISSION_FLAGS as string[]).includes(flag);
  if (known && !ctx.permissionFlags.has(flag)) throw new ForbiddenException(`Missing permission ${flag}`);
};

@Injectable()
export class FilesService {
  constructor(
    private readonly dbs: DbService,
    private readonly timeline: TimelineActivityService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    @Inject(FILES_OPTIONS) private readonly opts: FilesOptions,
    @Optional() private readonly permissions?: PermissionService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly sweeper?: StorageSweepService,
  ) {}

  private spoolPath(ctx: RequestContext, sessionId: string): string {
    return join(this.opts.spoolDir, ctx.tenantId, `${sessionId}.part`);
  }

  async startUpload(ctx: RequestContext, input: { name: string; mimeType: string; size: number; target?: { object: string; id: string } }): Promise<UploadSession> {
    requireFlag(ctx, UPLOAD_FILE_FLAG);
    // An upload that attaches to a record creates an `attachment` record: object permissions apply.
    if (input.target) await this.permissions?.assertObject(ctx, 'attachment', 'create');
    const name = sanitiseFileName(input.name);
    const problem = checkUpload(name, input.mimeType, input.size, this.opts.policy);
    if (problem) throw new BadRequestException(problem);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<SessionRow>(tx, sql`
      insert into upload_session (tenant_id, member_id, name, mime_type, total_size, target_object, target_id, expires_at)
      values (${ctx.tenantId}, ${ctx.memberId}, ${name}, ${input.mimeType.toLowerCase()}, ${input.size}, ${input.target?.object ?? null}, ${input.target?.id ?? null},
              now() + interval '24 hours') returning *`));
    return toSession(r!);
  }

  async getSession(ctx: RequestContext, id: string): Promise<UploadSession> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<SessionRow>(tx, sql`select * from upload_session where id = ${id} and (member_id = ${ctx.memberId} or member_id is null)`));
    if (!r) throw new NotFoundException('Upload not found');
    return toSession(r);
  }

  /**
   * Appends one chunk at `offset`. A wrong offset is a 409 carrying the true offset, so a client that lost track
   * (page reload, dropped response) resumes from `GET session.received` instead of restarting.
   */
  async appendChunk(ctx: RequestContext, id: string, offset: number, chunk: Buffer): Promise<UploadSession> {
    requireFlag(ctx, UPLOAD_FILE_FLAG);
    const s = await this.getSession(ctx, id);
    if (s.status !== 'open') throw new ConflictException(`Upload is ${s.status}`);
    if (offset !== s.received) throw new ConflictException({ message: 'Offset mismatch', received: s.received });
    if (!chunk.length) throw new BadRequestException('Empty chunk');
    if (s.received + chunk.length > s.totalSize) throw new BadRequestException('Chunk exceeds declared size');
    const path = this.spoolPath(ctx, id);
    await mkdir(dirname(path), { recursive: true });
    // The spool is the source of truth for bytes; the row only moves after the write succeeds.
    const have = await stat(path).then((x) => x.size, () => 0);
    if (have !== s.received) await rm(path, { force: true });
    if (have !== s.received) throw new ConflictException({ message: 'Spool out of sync, restart upload', received: 0 });
    await appendFile(path, chunk);
    const received = s.received + chunk.length;
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update upload_session set received = ${received} where id = ${id}`));
    if (received === s.totalSize) return this.finalize(ctx, { ...s, received });
    return { ...s, received };
  }

  /** Single-request upload for small files. */
  async upload(ctx: RequestContext, input: { name: string; mimeType: string; data: Buffer; target?: { object: string; id: string } }): Promise<StoredFile> {
    const s = await this.startUpload(ctx, { name: input.name, mimeType: input.mimeType, size: input.data.length, target: input.target });
    const done = await this.appendChunk(ctx, s.id, 0, input.data);
    return this.getFile(ctx, done.fileId!);
  }

  private async finalize(ctx: RequestContext, s: UploadSession): Promise<UploadSession> {
    const path = this.spoolPath(ctx, s.id);
    const raw = await readFile(path);
    const out = this.opts.compress === false ? { data: raw, mimeType: s.mimeType } : await compressImage(raw, s.mimeType);
    const fileId = randomUUID();
    const key = `${ctx.tenantId}/${new Date().toISOString().slice(0, 7)}/${fileId}/${s.name}`;
    await this.storage.put(key, out.data, out.mimeType);
    try {
      await this.dbs.withTenantTx(ctx, async (tx) => {
        let attachmentId: string | null = null;
        if (s.target) {
          const a = await row<{ id: string }>(tx, sql`
            insert into attachment (tenant_id, name, full_path, file_category, file_type, file_size, target_object, target_id, created_by)
            values (${ctx.tenantId}, ${s.name}, ${key}, ${out.mimeType.split('/')[0]}, ${out.mimeType}, ${out.data.length}, ${s.target.object}, ${s.target.id},
                    ${JSON.stringify({ source: ctx.actor.type.toUpperCase(), name: ctx.actor.id, workspaceMemberId: ctx.memberId })}::jsonb) returning id`);
          attachmentId = a!.id;
          await this.timeline.recordInTx(tx, ctx, { name: 'linked-attachment.created', target: s.target, linked: { object: 'attachment', id: attachmentId, name: s.name } });
        }
        await tx.execute(sql`insert into stored_file (id, tenant_id, storage_key, name, mime_type, size, attachment_id, uploaded_by)
          values (${fileId}, ${ctx.tenantId}, ${key}, ${s.name}, ${out.mimeType}, ${out.data.length}, ${attachmentId}, ${ctx.memberId})`);
        await tx.execute(sql`update upload_session set status = 'complete', file_id = ${fileId} where id = ${s.id}`);
      });
    } catch (e) {
      await this.storage.delete(key).catch(() => undefined);
      throw e;
    }
    await rm(path, { force: true });
    return { ...s, status: 'complete', fileId };
  }

  async abort(ctx: RequestContext, id: string): Promise<void> {
    await this.getSession(ctx, id);
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update upload_session set status = 'aborted' where id = ${id} and status = 'open'`));
    await rm(this.spoolPath(ctx, id), { force: true });
  }

  async getFile(ctx: RequestContext, id: string): Promise<StoredFile> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<FileRow>(tx, sql`select * from stored_file where id = ${id} and deleted_at is null`));
    if (!r) throw new NotFoundException('File not found');
    return toFile(r);
  }

  async listForTarget(ctx: RequestContext, target: { object: string; id: string }): Promise<StoredFile[]> {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<FileRow>(tx, sql`
      select f.* from stored_file f join attachment a on a.id = f.attachment_id
      where a.target_object = ${target.object} and a.target_id = ${target.id} and a.deleted_at is null and f.deleted_at is null
      order by f.created_at desc`))).map(toFile);
  }

  /** Short-lived URL: a presigned object-store URL when available, else a signed API route. */
  async downloadUrl(ctx: RequestContext, id: string): Promise<{ url: string; expiresAt: string }> {
    requireFlag(ctx, DOWNLOAD_FILE_FLAG);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<FileRow>(tx, sql`select * from stored_file where id = ${id} and deleted_at is null`));
    if (!r) throw new NotFoundException('File not found');
    // Audit: the signed URL is the last point we can observe (presigned object-store URLs bypass the API).
    await this.dbs.withTenantTx(ctx, async (tx) => { await this.outbox?.emit(tx, ctx, { type: 'file.downloaded', recordId: r.id, payload: { fileId: r.id, name: r.name, mimeType: r.mime_type, size: Number(r.size) } }); });
    const ttl = this.opts.downloadTtlSeconds ?? 300;
    const expiresAtMs = Date.now() + ttl * 1000;
    const presigned = await this.storage.presignedUrl(r.storage_key, { expiresInSeconds: ttl, fileName: r.name });
    const url = presigned ?? `/api/v1/files/download/${signDownloadToken(this.opts.signingSecret, `${ctx.tenantId}_${r.id}`, expiresAtMs)}`;
    return { url, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  /** Bytes of a stored file for in-process consumers (e.g. email attachments). Needs DOWNLOAD_FILE like a download. */
  async read(ctx: RequestContext, id: string): Promise<{ filename: string; contentType: string; content: Buffer }> {
    requireFlag(ctx, DOWNLOAD_FILE_FLAG);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<FileRow>(tx, sql`select * from stored_file where id = ${id} and deleted_at is null`));
    if (!r) throw new NotFoundException('File not found');
    const chunks: Buffer[] = [];
    for await (const c of await this.storage.get(r.storage_key)) chunks.push(Buffer.from(c as Buffer));
    return { filename: r.name, contentType: r.mime_type, content: Buffer.concat(chunks) };
  }

  /** Serves a token from `downloadUrl`. No session needed: the signature is the authorisation. */
  async openDownload(token: string): Promise<{ stream: Readable; name: string; mimeType: string; size: number }> {
    const v = verifyDownloadToken(this.opts.signingSecret, token);
    if (!v) throw new ForbiddenException('Download link is invalid or expired');
    const [tenantId, fileId] = v.fileId.split('_');
    if (!tenantId || !fileId) throw new ForbiddenException('Download link is invalid or expired');
    const ctx = systemContext(tenantId);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<FileRow>(tx, sql`select * from stored_file where id = ${fileId} and deleted_at is null`));
    if (!r) throw new NotFoundException('File not found');
    return { stream: await this.storage.get(r.storage_key), name: r.name, mimeType: r.mime_type, size: Number(r.size) };
  }

  /**
   * Bytes of an image that was uploaded onto a knowledge article, for article bodies. The URL has to stay valid for as long
   * as the article does, so it is not a signed link. Only images of published, Everyone-visible articles in the path's own
   * workspace are served this way; drafts and "Agents only" articles go through the signed download route.
   */
  async openArticleImage(tenantId: string, fileId: string): Promise<{ stream: Readable; name: string; mimeType: string; size: number }> {
    const ctx = systemContext(tenantId);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<FileRow>(tx, sql`
      select f.* from stored_file f
        join attachment a on a.id = f.attachment_id and a.tenant_id = f.tenant_id
        join knowledge_article k on k.id = a.target_id and k.tenant_id = f.tenant_id
      where f.id = ${fileId} and f.tenant_id = ${tenantId} and f.deleted_at is null and a.deleted_at is null and a.target_object = 'knowledgeArticle'
        and f.mime_type like 'image/%' and k.deleted_at is null and k.status = 'published' and k.visibility = 'public'`));
    if (!r) throw new NotFoundException('Image not found');
    return { stream: await this.storage.get(r.storage_key), name: r.name, mimeType: r.mime_type, size: Number(r.size) };
  }

  /**
   * Removes a file now. The blob goes through the sweeper (legal hold and shared keys are honoured, failures are
   * retried), and the row is flagged `purge_now` so a retry never waits for the grace period.
   */
  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireFlag(ctx, UPLOAD_FILE_FLAG);
    const r = await this.dbs.withTenantTx(ctx, async (tx) => {
      const f = await row<FileRow>(tx, sql`update stored_file set deleted_at = now(), purge_now = true,
          origin_object = coalesce(origin_object, (select target_object from attachment where id = stored_file.attachment_id)),
          origin_id = coalesce(origin_id, (select target_id from attachment where id = stored_file.attachment_id))
        where id = ${id} and deleted_at is null returning *`);
      if (f?.attachment_id) await tx.execute(sql`update attachment set deleted_at = now() where id = ${f.attachment_id}`);
      return f;
    });
    if (!r) throw new NotFoundException('File not found');
    if (this.sweeper) await this.sweeper.purgeNow(ctx.tenantId, id);
    else await this.storage.delete(r.storage_key).catch(() => undefined);
  }
}

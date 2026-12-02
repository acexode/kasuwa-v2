import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { conflict, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';

export type LibraryFolder = { id: string; parentId: string | null; name: string; createdAt: string };
export type LibraryItem = {
  id: string; folderId: string | null; fileId: string; name: string; kind: 'UPLOAD' | 'GENERATED' | 'SIGNED'; mimeType: string; size: number;
  templateId: string | null; sha256: string | null; createdAt: string; links?: { object: string; id: string }[];
};
type Link = { object: string; id: string };

type FolderRow = { id: string; parent_id: string | null; name: string; created_at: string };
type ItemRow = { id: string; folder_id: string | null; file_id: string; name: string; kind: LibraryItem['kind']; mime_type: string; size: string; template_id: string | null; sha256: string | null; created_at: string };
const toFolder = (r: FolderRow): LibraryFolder => ({ id: r.id, parentId: r.parent_id, name: r.name, createdAt: r.created_at });
const toItem = (r: ItemRow): LibraryItem => ({
  id: r.id, folderId: r.folder_id, fileId: r.file_id, name: r.name, kind: r.kind, mimeType: r.mime_type, size: Number(r.size),
  templateId: r.template_id, sha256: r.sha256, createdAt: r.created_at,
});

/** Programme a new library row belongs to: the caller's only programme, otherwise tenant-wide (null). */
const programmeOf = (ctx: RequestContext, explicit?: string | null): string | null =>
  explicit !== undefined ? explicit : ctx.programmeIds !== '*' && ctx.programmeIds.length === 1 ? ctx.programmeIds[0]! : null;

/** File library: folders, items (uploads, generated and signed documents) and links to records. */
@Injectable()
export class LibraryService {
  constructor(private readonly dbs: DbService) {}

  async listFolders(ctx: RequestContext): Promise<LibraryFolder[]> {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<FolderRow>(tx, sql`select id, parent_id, name, created_at from library_folder order by lower(name)`))).map(toFolder);
  }

  async createFolder(ctx: RequestContext, input: { name: string; parentId?: string | null }): Promise<LibraryFolder> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (input.parentId && !(await row(tx, sql`select 1 from library_folder where id = ${input.parentId}`))) throw notFound('Parent folder not found');
      const dup = await row(tx, sql`select 1 from library_folder where parent_id is not distinct from ${input.parentId ?? null} and lower(name) = lower(${input.name})`);
      if (dup) throw conflict('A folder with that name already exists here');
      const r = await row<FolderRow>(tx, sql`insert into library_folder (tenant_id, programme_id, parent_id, name, created_by)
        values (${ctx.tenantId}, ${programmeOf(ctx)}, ${input.parentId ?? null}, ${input.name}, ${ctx.memberId}) returning id, parent_id, name, created_at`);
      return toFolder(r!);
    });
  }

  async renameFolder(ctx: RequestContext, id: string, name: string): Promise<LibraryFolder> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<FolderRow>(tx, sql`update library_folder set name = ${name} where id = ${id} returning id, parent_id, name, created_at`);
      if (!r) throw notFound('Folder not found');
      return toFolder(r);
    });
  }

  /** Deleting a folder deletes its sub-folders; its items move to the library root (never lost). */
  async deleteFolder(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from library_folder where id = ${id} returning id`);
      if (!r) throw notFound('Folder not found');
    });
  }

  async addItem(ctx: RequestContext, input: {
    fileId: string; name: string; kind: LibraryItem['kind']; mimeType: string; size: number; templateId?: string | null; sha256?: string | null;
    folderId?: string | null; links?: Link[]; programmeId?: string | null;
    /** Hash of what a generated document was rendered from, and the render facts a reuse needs (pages, signature anchors). */
    contentHash?: string | null; renderMeta?: Record<string, unknown> | null;
  }): Promise<LibraryItem> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (input.folderId && !(await row(tx, sql`select 1 from library_folder where id = ${input.folderId}`))) throw notFound('Folder not found');
      const r = await row<ItemRow>(tx, sql`insert into library_item (tenant_id, programme_id, folder_id, file_id, name, kind, mime_type, size, template_id, sha256, created_by, content_hash, render_meta)
        values (${ctx.tenantId}, ${programmeOf(ctx, input.programmeId)}, ${input.folderId ?? null}, ${input.fileId}, ${input.name}, ${input.kind}, ${input.mimeType}, ${input.size},
                ${input.templateId ?? null}, ${input.sha256 ?? null}, ${ctx.memberId}, ${input.contentHash ?? null}, ${input.renderMeta ? JSON.stringify(input.renderMeta) : null}::jsonb) returning *`);
      for (const l of input.links ?? []) {
        await tx.execute(sql`insert into library_item_link (tenant_id, programme_id, item_id, target_object, target_id)
          values (${ctx.tenantId}, ${programmeOf(ctx, input.programmeId)}, ${r!.id}, ${l.object}, ${l.id}) on conflict do nothing`);
      }
      return { ...toItem(r!), links: input.links ?? [] };
    });
  }

  /** A live generated item rendered from the same content (for the same record, when there is one), newest first. */
  async findGenerated(ctx: RequestContext, q: { templateId: string; contentHash: string; mimeType: string; target?: Link }): Promise<(LibraryItem & { renderMeta: { pages?: number; anchors?: unknown[] } | null }) | null> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<ItemRow & { render_meta: { pages?: number; anchors?: unknown[] } | null }>(tx, sql`
        select i.* from library_item i
        where i.deleted_at is null and i.kind = 'GENERATED' and i.template_id = ${q.templateId} and i.content_hash = ${q.contentHash} and i.mime_type = ${q.mimeType}
          and (${q.target?.object ?? null}::text is null or exists (select 1 from library_item_link l where l.item_id = i.id and l.target_object = ${q.target?.object ?? null} and l.target_id = ${q.target?.id ?? null}::uuid))
        order by i.created_at desc limit 1`);
      if (!r) return null;
      const links = await rows<{ target_object: string; target_id: string }>(tx, sql`select target_object, target_id from library_item_link where item_id = ${r.id}`);
      return { ...toItem(r), links: links.map((l) => ({ object: l.target_object, id: l.target_id })), renderMeta: r.render_meta };
    });
  }

  async listItems(ctx: RequestContext, q: { folderId?: string | null; root?: boolean; target?: Link; search?: string; limit?: number }): Promise<LibraryItem[]> {
    const limit = Math.min(q.limit ?? 100, 200);
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<ItemRow>(tx, sql`
      select i.* from library_item i
      where i.deleted_at is null
        and (${q.folderId ?? null}::uuid is null or i.folder_id = ${q.folderId ?? null}::uuid)
        and (${q.root === true}::boolean = false or i.folder_id is null)
        and (${q.target?.object ?? null}::text is null or exists (select 1 from library_item_link l where l.item_id = i.id and l.target_object = ${q.target?.object ?? null} and l.target_id = ${q.target?.id ?? null}::uuid))
        and (${q.search ?? null}::text is null or i.name ilike ${`%${(q.search ?? '').replace(/[%_\\]/g, '\\$&')}%`})
      order by i.created_at desc limit ${limit}`))).map(toItem);
  }

  async getItem(ctx: RequestContext, id: string): Promise<LibraryItem> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<ItemRow>(tx, sql`select * from library_item where id = ${id} and deleted_at is null`);
      if (!r) throw notFound('Item not found');
      const links = await rows<{ target_object: string; target_id: string }>(tx, sql`select target_object, target_id from library_item_link where item_id = ${id}`);
      return { ...toItem(r), links: links.map((l) => ({ object: l.target_object, id: l.target_id })) };
    });
  }

  async moveItem(ctx: RequestContext, id: string, folderId: string | null): Promise<LibraryItem> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (folderId && !(await row(tx, sql`select 1 from library_folder where id = ${folderId}`))) throw notFound('Folder not found');
      const r = await row<ItemRow>(tx, sql`update library_item set folder_id = ${folderId} where id = ${id} and deleted_at is null returning *`);
      if (!r) throw notFound('Item not found');
      return toItem(r);
    });
  }

  async deleteItem(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update library_item set deleted_at = now() where id = ${id} and deleted_at is null returning id`);
      if (!r) throw notFound('Item not found');
    });
  }

  async link(ctx: RequestContext, id: string, target: Link): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const it = await row<{ programme_id: string | null }>(tx, sql`select programme_id from library_item where id = ${id} and deleted_at is null`);
      if (!it) throw notFound('Item not found');
      await tx.execute(sql`insert into library_item_link (tenant_id, programme_id, item_id, target_object, target_id)
        values (${ctx.tenantId}, ${it.programme_id}, ${id}, ${target.object}, ${target.id}) on conflict do nothing`);
    });
  }

  async unlink(ctx: RequestContext, id: string, target: Link): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from library_item_link where item_id = ${id} and target_object = ${target.object} and target_id = ${target.id}`);
    });
  }
}

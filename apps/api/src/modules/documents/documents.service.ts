import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DbService, type Tx } from '../../core/db/db.service';
import { badRequest, unprocessable } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { FilesService, type StoredFile } from '../files/files.service';
import { LibraryService, type LibraryItem } from './library.service';
import { renderDocx } from './docx';
import { renderPdf, type Anchor } from './pdf';
import { renderTemplate, templateFields, TemplateBodySchema, type RenderedDocument, type TemplateBody } from './template';

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const GenerateSchema = z.object({
  templateId: z.string().uuid(),
  object: z.string().min(1).optional(),
  recordId: z.string().uuid().optional(),
  format: z.enum(['pdf', 'docx']).default('pdf'),
  folderId: z.string().uuid().nullish(),
  fileName: z.string().min(1).max(200).optional(),
  /** Extra merge data, e.g. `lines` for a quote. Cannot be used to read other records. */
  data: z.record(z.string(), z.unknown()).optional(),
});
export type GenerateInput = z.infer<typeof GenerateSchema>;

export type Generated = { item: LibraryItem; file: StoredFile; pages: number; missing: string[]; sha256: string; anchors: Anchor[] };

const safeName = (s: string): string => s.replace(/[^\w.\- ]+/g, '_').trim().slice(0, 120) || 'document';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
    private readonly files: FilesService,
    private readonly library: LibraryService,
  ) {}

  async loadTemplate(tx: Tx, ctx: RequestContext, templateId: string): Promise<{ id: string; name: string; targetObject: string | null; body: TemplateBody }> {
    const t = await this.records.get(tx, ctx, 'documentTemplate', templateId);
    if (t.isActive === false) throw unprocessable('Template is inactive');
    const body = TemplateBodySchema.safeParse(t.body);
    if (!body.success) throw unprocessable('Template body is invalid');
    return { id: t.id as string, name: String(t.name ?? 'document'), targetObject: (t.targetObject as string | null) ?? null, body: body.data };
  }

  /** Record fields at the root (`{{name}}`), the record under `record`, and one hop of relations by name (`company`). */
  async mergeData(tx: Tx, ctx: RequestContext, object: string, recordId: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const rec = await this.records.get(tx, ctx, object, recordId);
    const idx = await this.metadata.index(ctx.tenantId, tx);
    const related: Record<string, unknown> = {};
    for (const f of idx.object(object)?.fields ?? []) {
      const target = (f.relation as { targetObject?: string } | null)?.targetObject;
      const v = rec[f.apiName];
      if (f.type !== 'RELATION' || !target || typeof v !== 'string') continue;
      try {
        related[f.apiName.replace(/Id$/, '')] = await this.records.get(tx, ctx, target, v);
      } catch {
        // an unreadable or deleted relation just leaves the merge field empty
      }
    }
    return { ...related, ...rec, record: rec, user: { name: ctx.userName ?? '' }, ...extra };
  }

  /** Throws 403/404 unless the caller can read the record (object and programme permissions apply). */
  async assertReadable(ctx: RequestContext, object: string, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, object, id));
  }

  fields(body: TemplateBody): string[] {
    return templateFields(body);
  }

  async preview(ctx: RequestContext, input: { templateId: string; object?: string; recordId?: string; data?: Record<string, unknown> }): Promise<RenderedDocument> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const t = await this.loadTemplate(tx, ctx, input.templateId);
      return renderTemplate(t.body, await this.dataFor(tx, ctx, t.targetObject, input));
    });
  }

  private async dataFor(tx: Tx, ctx: RequestContext, templateObject: string | null, input: { object?: string; recordId?: string; data?: Record<string, unknown> }) {
    const object = input.object ?? templateObject;
    if (input.recordId && !object) throw badRequest('object is required with recordId');
    if (templateObject && input.object && input.object !== templateObject) throw unprocessable(`Template is for ${templateObject}, not ${input.object}`);
    return input.recordId && object ? this.mergeData(tx, ctx, object, input.recordId, input.data) : { user: { name: ctx.userName ?? '' }, ...input.data };
  }

  /** Pure render of a template body (used by the port for ad-hoc bodies). */
  async renderBytes(doc: RenderedDocument, format: 'pdf' | 'docx', title: string): Promise<{ bytes: Buffer; pages: number; anchors: Anchor[]; mime: string; ext: string }> {
    if (format === 'docx') return { bytes: await renderDocx(doc, { title }), pages: 0, anchors: [], mime: DOCX_MIME, ext: 'docx' };
    const out = await renderPdf(doc, { title });
    return { bytes: Buffer.from(out.bytes), pages: out.pages, anchors: out.anchors, mime: PDF_MIME, ext: 'pdf' };
  }

  /** Renders a template for a record, stores it through the files service (attached to the record) and files it in the library. */
  async generate(ctx: RequestContext, input: GenerateInput): Promise<Generated> {
    const { template, doc, object, programmeId } = await this.dbs.withTenantTx(ctx, async (tx) => {
      const t = await this.loadTemplate(tx, ctx, input.templateId);
      const data = await this.dataFor(tx, ctx, t.targetObject, input);
      return { template: t, doc: renderTemplate(t.body, data), object: input.object ?? t.targetObject, programmeId: (((data as Record<string, unknown>).record as { programmeId?: string | null } | undefined)?.programmeId ?? null) };
    });
    const base = safeName(input.fileName ?? template.name).replace(/\.(pdf|docx)$/i, '');
    const target = object && input.recordId ? { object, id: input.recordId } : undefined;
    // Same template content, same format and title: the stored file is still right, so reuse it instead of rendering again.
    const contentHash = createHash('sha256').update(JSON.stringify({ format: input.format, title: base, doc })).digest('hex');
    const mimeType = input.format === 'docx' ? DOCX_MIME : PDF_MIME;
    const prior = await this.library.findGenerated(ctx, { templateId: template.id, contentHash, mimeType, target });
    if (prior) {
      const { renderMeta, ...item } = prior;
      const file = await this.files.getFile(ctx, prior.fileId).catch(() => null);
      if (file) return { item, file, pages: renderMeta?.pages ?? 0, missing: doc.missing, sha256: item.sha256 ?? '', anchors: (renderMeta?.anchors ?? []) as Anchor[] };
    }
    const out = await this.renderBytes(doc, input.format, base);
    const name = `${base}.${out.ext}`;
    const file = await this.files.upload(ctx, { name, mimeType: out.mime, data: out.bytes, target });
    const sha256 = createHash('sha256').update(out.bytes).digest('hex');
    const item = await this.library.addItem(ctx, {
      fileId: file.id, name, kind: 'GENERATED', mimeType: out.mime, size: file.size, templateId: template.id, sha256, folderId: input.folderId ?? null, programmeId: target ? programmeId : undefined,
      links: target ? [target] : [], contentHash, renderMeta: { pages: out.pages, anchors: out.anchors },
    });
    return { item, file, pages: out.pages, missing: doc.missing, sha256, anchors: out.anchors };
  }
}

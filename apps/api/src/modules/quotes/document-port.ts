import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { FilesService } from '../files/files.service';
import { renderPdf, type PdfDoc } from './pdf';

/**
 * DOCUMENT_PORT is owned by W4-10 (templates, merge fields, e-signature). This module consumes it and ships a minimal built-in
 * renderer as the fallback, so quotes and invoices always have a PDF. Wave 5 binds the real implementation to this token.
 */
export const DOCUMENT_PORT = Symbol('DOCUMENT_PORT');

export type RenderRequest = {
  /** e.g. 'quote' or 'invoice'. The real service picks the tenant's template for this key. */
  templateKey: string;
  record: { object: string; id: string };
  /** Pre-built content for renderers without templates (the built-in one). Real templates may ignore it. */
  fallback: PdfDoc;
  filename: string;
};
export type RenderedDocument = { filename: string; contentType: string; bytes: Buffer };
export type SignatureResult = { status: 'not_configured' | 'sent'; envelopeId?: string };

export type DocumentPort = {
  renderPdf(ctx: RequestContext, req: RenderRequest): Promise<RenderedDocument>;
  /** Sends a rendered document for e-signature. The fallback reports `not_configured` rather than pretending. */
  sendForSignature(ctx: RequestContext, req: { record: { object: string; id: string }; signers: { name: string; email: string }[] }): Promise<SignatureResult>;
};

@Injectable()
export class BuiltInDocumentRenderer implements DocumentPort {
  async renderPdf(_ctx: RequestContext, req: RenderRequest): Promise<RenderedDocument> {
    return { filename: req.filename, contentType: 'application/pdf', bytes: renderPdf(req.fallback) };
  }

  async sendForSignature(): Promise<SignatureResult> {
    return { status: 'not_configured' };
  }
}

/** Token of the W4-10 document service (a registry symbol, so no import of that module is needed). */
export const DOCUMENTS_SERVICE_PORT = Symbol.for('kasuwa.DOCUMENT_PORT');

type DocumentsService = {
  renderPdf(ctx: RequestContext, input: { templateId?: string; template?: { blocks: unknown[] }; object?: string; recordId?: string; data?: Record<string, unknown>; fileName?: string }): Promise<{ fileId: string; libraryItemId?: string }>;
  sendForSignature(ctx: RequestContext, input: { fileId: string; name: string; signers: { name: string; email: string }[]; target?: { object: string; id: string } }): Promise<{ envelopeId: string; status: string }>;
};

const mf = (key: string): string => `{{${key}}}`;

/** A built-in layout as a document-service template: the content travels as merge data, never as template text. */
function templateFromFallback(doc: PdfDoc): { template: { blocks: unknown[] }; data: Record<string, unknown> } {
  const data: Record<string, unknown> = { title: doc.title, subtitle: doc.subtitle ?? '', footer: doc.footer ?? '' };
  const blocks: unknown[] = [{ type: 'heading', level: 1, text: mf('title') }];
  if (doc.subtitle) blocks.push({ type: 'paragraph', text: mf('subtitle') });
  (doc.meta ?? []).forEach(([k, v], i) => {
    data[`meta${i}`] = `${k}: ${v}`;
    blocks.push({ type: 'paragraph', text: mf(`meta${i}`) });
  });
  if (doc.table) {
    const headers = doc.table.headers;
    data.rows = doc.table.rows.map((r) => Object.fromEntries(r.map((c, i) => [`c${i}`, c])));
    const footer = (doc.totals ?? []).map(([label, v], i) => { data[`total${i}`] = v; return { label, value: mf(`total${i}`) }; });
    blocks.push({ type: 'table', each: 'rows', columns: headers.map((header, i) => ({ header, value: mf(`c${i}`), align: i === 0 ? 'left' : 'right' })), footer });
  }
  if (doc.footer) blocks.push({ type: 'paragraph', text: mf('footer') });
  return { template: { blocks }, data };
}

/**
 * DOCUMENT_PORT bound to the W4-10 document service: the tenant's active template for the record's object when one exists,
 * otherwise the built-in layout rendered by the same engine, so every PDF is stored in the library and linked to its record.
 * Falls back to the built-in renderer when the service is missing or fails; a quote must always have a PDF.
 */
@Injectable()
export class DocumentsBackedRenderer implements DocumentPort {
  private readonly log = new Logger('DocumentsBackedRenderer');
  /** Identical renders that overlap in time share one render, and so one file. */
  private readonly inflight = new Map<string, Promise<RenderedDocument>>();
  constructor(
    private readonly db: DbService,
    private readonly builtIn: BuiltInDocumentRenderer,
    @Optional() @Inject(DOCUMENTS_SERVICE_PORT) private readonly real?: DocumentsService,
    @Optional() private readonly files?: FilesService,
  ) {}

  async renderPdf(ctx: RequestContext, req: RenderRequest): Promise<RenderedDocument> {
    if (!this.real || !this.files) return this.builtIn.renderPdf(ctx, req);
    try {
      const tpl = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; updated_at: string }>(tx, sql`select id, updated_at from document_template where target_object = ${req.record.object} and is_active and deleted_at is null order by created_at desc limit 1`));
      // Same template version and same content reuse the stored file; an edited quote or template hashes differently and renders a new version.
      const key = createHash('sha256').update(JSON.stringify({ k: req.templateKey, r: req.record, f: req.filename, t: tpl ? [tpl.id, String(tpl.updated_at)] : null, c: req.fallback })).digest('hex');
      const pending = this.inflight.get(key);
      if (pending) return await pending;
      const run = this.renderOnce(ctx, req, tpl, key);
      this.inflight.set(key, run);
      try { return await run; } finally { this.inflight.delete(key); }
    } catch (e) {
      this.log.warn(`document service could not render ${req.record.object} ${req.record.id}, using the built-in layout: ${(e as Error).message}`);
      return this.builtIn.renderPdf(ctx, req);
    }
  }

  private async renderOnce(ctx: RequestContext, req: RenderRequest, tpl: { id: string } | undefined, key: string): Promise<RenderedDocument> {
    const real = this.real!;
    const files = this.files!;
    const hit = await this.db.withTenantTx(ctx, (tx) => row<{ file_id: string }>(tx, sql`select li.file_id from library_item li join stored_file f on f.id = li.file_id and f.deleted_at is null
      where li.render_key = ${key} and li.deleted_at is null order by li.created_at desc limit 1`));
    if (hit) {
      try {
        return { filename: req.filename, contentType: 'application/pdf', bytes: (await files.read(ctx, hit.file_id)).content };
      } catch { /* the stored bytes are gone: render again */ }
    }
    const base = { object: req.record.object, recordId: req.record.id, fileName: req.filename };
    const out = tpl
      ? await real.renderPdf(ctx, { ...base, templateId: tpl.id })
      : await real.renderPdf(ctx, { ...base, ...(({ template, data }) => ({ template, data }))(templateFromFallback(req.fallback)) });
    if (out.libraryItemId) await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update library_item set render_key = ${key} where id = ${out.libraryItemId}`));
    const file = await files.read(ctx, out.fileId);
    return { filename: req.filename, contentType: 'application/pdf', bytes: file.content };
  }

  async sendForSignature(ctx: RequestContext, req: { record: { object: string; id: string }; signers: { name: string; email: string }[] }): Promise<SignatureResult> {
    if (!this.real || !this.files) return this.builtIn.sendForSignature();
    const pdf = (await this.files.listForTarget(ctx, req.record)).find((f) => f.mimeType === 'application/pdf');
    if (!pdf) throw new Error('Render the document first: there is no PDF on the record to sign');
    const env = await this.real.sendForSignature(ctx, { fileId: pdf.id, name: pdf.name, signers: req.signers, target: req.record });
    return { status: 'sent', envelopeId: env.envelopeId };
  }
}

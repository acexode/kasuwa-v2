import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../../core/request-context/request-context';
import { EsignService } from '../esign/esign.service';
import { FilesService } from '../files/files.service';
import { DocumentsService } from './documents.service';
import { LibraryService } from './library.service';
import { renderTemplate, TemplateBodySchema, type TemplateBody } from './template';

/**
 * DOCUMENT_PORT (owner W4-10, consumer W4-2 quotes and invoices).
 *
 * The token is `Symbol.for('kasuwa.DOCUMENT_PORT')`, so a consumer that declares the same registry symbol resolves
 * to this provider with no import of this module. The types below are structural: a consumer may copy them.
 */
export const DOCUMENT_PORT = Symbol.for('kasuwa.DOCUMENT_PORT');

export type RenderPdfInput = {
  /** A stored template (object `documentTemplate`). */
  templateId?: string;
  /** Or an inline body, for generated documents such as invoices that ship their own layout. */
  template?: TemplateBody;
  /** Record whose fields merge into the template; the PDF is attached to it. */
  object?: string;
  recordId?: string;
  /** Extra merge data, e.g. `{ lines: [...] }` for repeating tables. */
  data?: Record<string, unknown>;
  fileName?: string;
  folderId?: string | null;
};
export type RenderedPdf = { fileId: string; libraryItemId: string; name: string; pages: number; sha256: string; missingFields: string[] };

export type SendForSignatureInput = {
  /** Existing PDF in the files store (e.g. the result of `renderPdf`). */
  fileId: string;
  name: string;
  signers: { name: string; email: string; role?: string; order?: number }[];
  target?: { object: string; id: string };
  subject?: string;
  message?: string;
  requireOtp?: boolean;
  signingOrder?: boolean;
  isProposal?: boolean;
  expiresInDays?: number;
  /** Send immediately (default true). */
  send?: boolean;
};
export type SignatureRequest = { envelopeId: string; status: string };

export type DocumentPort = {
  renderPdf(ctx: RequestContext, input: RenderPdfInput): Promise<RenderedPdf>;
  sendForSignature(ctx: RequestContext, input: SendForSignatureInput): Promise<SignatureRequest>;
};

@Injectable()
export class DocumentPortService implements DocumentPort {
  constructor(
    private readonly docs: DocumentsService,
    private readonly esign: EsignService,
    private readonly files: FilesService,
    private readonly library: LibraryService,
  ) {}

  async renderPdf(ctx: RequestContext, input: RenderPdfInput): Promise<RenderedPdf> {
    if (input.templateId) {
      const g = await this.docs.generate(ctx, { templateId: input.templateId, object: input.object, recordId: input.recordId, data: input.data, format: 'pdf', fileName: input.fileName, folderId: input.folderId });
      return { fileId: g.file.id, libraryItemId: g.item.id, name: g.item.name, pages: g.pages, sha256: g.sha256, missingFields: g.missing };
    }
    const body = TemplateBodySchema.parse(input.template);
    const doc = renderTemplate(body, input.data ?? {});
    const name = `${(input.fileName ?? 'document').replace(/\.pdf$/i, '')}.pdf`;
    const out = await this.docs.renderBytes(doc, 'pdf', name);
    const target = input.object && input.recordId ? { object: input.object, id: input.recordId } : undefined;
    if (target) await this.docs.assertReadable(ctx, target.object, target.id);
    const file = await this.files.upload(ctx, { name, mimeType: out.mime, data: out.bytes, target });
    const sha256 = createHash('sha256').update(out.bytes).digest('hex');
    const item = await this.library.addItem(ctx, { fileId: file.id, name, kind: 'GENERATED', mimeType: out.mime, size: file.size, sha256, folderId: input.folderId ?? null, links: target ? [target] : [] });
    return { fileId: file.id, libraryItemId: item.id, name, pages: out.pages, sha256, missingFields: doc.missing };
  }

  async sendForSignature(ctx: RequestContext, input: SendForSignatureInput): Promise<SignatureRequest> {
    const env = await this.esign.create(ctx, {
      name: input.name, subject: input.subject, message: input.message, source: { fileId: input.fileId }, target: input.target,
      signers: input.signers.map((s) => ({ ...s, role: s.role ?? 'signer' })), signingOrder: input.signingOrder ?? true, requireOtp: input.requireOtp ?? false,
      isProposal: input.isProposal ?? false, expiresInDays: input.expiresInDays ?? 30, send: input.send ?? true,
    });
    return { envelopeId: env.id, status: env.status };
  }
}

import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../../core/request-context/request-context';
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

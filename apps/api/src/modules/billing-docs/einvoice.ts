import { createHash } from 'node:crypto';

/**
 * E-invoicing SPI for the Nigerian tax authority's merchant-buyer system (NRS MBS). Only the sandbox/log driver exists:
 * it never makes a network call. A real driver implements the same interface and is bound by configuration.
 */
export type EInvoicePayload = {
  invoiceNumber: string;
  issueDate: string;
  currency: string;
  totalMinor: string;
  taxMinor: string;
  sellerTin: string | null;
  buyerName: string | null;
  lines: { description: string; quantity: string; netMinor: string; taxMinor: string }[];
};

export type EInvoiceResult = { status: 'ACCEPTED' | 'REJECTED' | 'PENDING'; irn: string | null; qrPayload: string | null; raw: Record<string, unknown> };

export type EInvoiceProvider = {
  readonly name: string;
  submit(payload: EInvoicePayload): Promise<EInvoiceResult>;
};

/** IRN shaped like the MBS format: invoice number, a stable service id derived from the seller TIN, and the issue date. */
export function buildIrn(invoiceNumber: string, sellerTin: string | null, issueDate: string): string {
  const service = createHash('sha256').update(sellerTin ?? 'no-tin').digest('hex').slice(0, 8).toUpperCase();
  return `${invoiceNumber.replace(/[^A-Za-z0-9]/g, '')}-${service}-${issueDate.replace(/-/g, '')}`;
}

export function buildQrPayload(irn: string, p: EInvoicePayload): string {
  return Buffer.from(JSON.stringify({ irn, tin: p.sellerTin, date: p.issueDate, total: p.totalMinor, tax: p.taxMinor, cur: p.currency })).toString('base64url');
}

export class LogEInvoiceProvider implements EInvoiceProvider {
  readonly name = 'log';
  readonly submitted: EInvoicePayload[] = [];
  async submit(payload: EInvoicePayload): Promise<EInvoiceResult> {
    this.submitted.push(payload);
    if (!payload.invoiceNumber) return { status: 'REJECTED', irn: null, qrPayload: null, raw: { error: 'Invoice has no number' } };
    const irn = buildIrn(payload.invoiceNumber, payload.sellerTin, payload.issueDate);
    return { status: 'ACCEPTED', irn, qrPayload: buildQrPayload(irn, payload), raw: { sandbox: true } };
  }
}

/** Placeholder for the live integration; fails loudly instead of faking an acceptance. */
export class NrsMbsProvider implements EInvoiceProvider {
  readonly name = 'nrs-mbs';
  async submit(): Promise<EInvoiceResult> {
    throw new Error('The NRS MBS live driver is not configured. Use the sandbox (log) driver or bind a real EInvoiceProvider.');
  }
}

export const EINVOICE_PROVIDERS = Symbol('EINVOICE_PROVIDERS');

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { toWinAnsi } from '../documents/pdf';

export type FieldType = 'SIGNATURE' | 'INITIALS' | 'DATE' | 'TEXT';
export type StampField = { type: FieldType; page: number; x: number; y: number; w: number; h: number; value: FieldValue | null };
/** What a signer submitted for a field. `drawn` carries a PNG data URL, `typed` the text rendered in an italic face. */
export type FieldValue = { kind: 'typed'; text: string } | { kind: 'drawn'; imageDataUrl: string } | { kind: 'text'; text: string } | { kind: 'date'; text: string };

export const MAX_SIGNATURE_PNG_BYTES = 60_000;
const PNG_URL = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;

/** Validates a submitted value against the field type. Returns an error message or null. */
export function validateValue(type: FieldType, v: unknown): string | null {
  if (!v || typeof v !== 'object') return 'A value is required';
  const o = v as Record<string, unknown>;
  if (type === 'SIGNATURE' || type === 'INITIALS') {
    if (o.kind === 'typed') return typeof o.text === 'string' && o.text.trim().length >= 1 && o.text.length <= 80 ? null : 'Type your name (up to 80 characters)';
    if (o.kind === 'drawn') {
      const m = typeof o.imageDataUrl === 'string' ? PNG_URL.exec(o.imageDataUrl) : null;
      if (!m) return 'The drawn signature must be a PNG image';
      if (Buffer.from(m[1]!, 'base64').length > MAX_SIGNATURE_PNG_BYTES) return 'The drawn signature is too large';
      return Buffer.from(m[1]!, 'base64').subarray(1, 4).toString() === 'PNG' ? null : 'The drawn signature must be a PNG image';
    }
    return 'Choose typed or drawn';
  }
  if (type === 'DATE') return o.kind === 'date' && typeof o.text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.text) ? null : 'A date is required';
  return o.kind === 'text' && typeof o.text === 'string' && o.text.trim().length > 0 && o.text.length <= 500 ? null : 'Text is required';
}

/** Draws every filled field onto the PDF. Coordinates are fractions of the page, origin top-left. */
export async function stampPdf(source: Uint8Array, fields: StampField[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(source);
  const italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const plain = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  for (const f of fields) {
    const page = pages[f.page];
    if (!page || !f.value) continue;
    const { width: W, height: H } = page.getSize();
    const box = { x: f.x * W, w: f.w * W, h: f.h * H, y: H - (f.y + f.h) * H };
    const v = f.value;
    if (v.kind === 'drawn') {
      const png = await pdf.embedPng(Buffer.from(PNG_URL.exec(v.imageDataUrl)![1]!, 'base64'));
      const scale = Math.min(box.w / png.width, box.h / png.height);
      page.drawImage(png, { x: box.x, y: box.y, width: png.width * scale, height: png.height * scale });
      continue;
    }
    const text = toWinAnsi(v.text);
    const font = v.kind === 'typed' ? italic : plain;
    let size = v.kind === 'typed' ? Math.min(box.h * 0.7, 26) : Math.min(box.h * 0.6, 11);
    while (size > 6 && font.widthOfTextAtSize(text, size) > box.w) size -= 0.5;
    page.drawText(text, { x: box.x + 2, y: box.y + (box.h - size) / 2, size, font, color: rgb(0.05, 0.1, 0.45) });
  }
  return pdf.save();
}

export type CertificateInput = {
  envelope: { id: string; name: string; createdAt: string; completedAt: string; documentHash: string; signedHash: string };
  signers: { name: string; email: string; role: string; signedAt: string | null; ip: string | null; userAgent: string | null; status: string; viewSeconds: number }[];
  events: { at: string; type: string; who: string; ip: string | null }[];
  chainHead: string;
};

/** Certificate of completion: who signed, when, from where, and the hashes that tie it to the signed file. */
export async function certificatePdf(c: CertificateInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  pdf.setTitle(`Certificate of completion: ${toWinAnsi(c.envelope.name)}`);
  const W = 595.28;
  const H = 841.89;
  const M = 48;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const line = (text: string, o: { font?: typeof reg; size?: number; gap?: number } = {}) => {
    const size = o.size ?? 9;
    if (y - size < M) { page = pdf.addPage([W, H]); y = H - M; }
    page.drawText(toWinAnsi(text).slice(0, 130), { x: M, y: y - size, size, font: o.font ?? reg, color: rgb(0.1, 0.1, 0.1) });
    y -= size + (o.gap ?? 4);
  };
  line('Certificate of completion', { font: bold, size: 20, gap: 14 });
  line(`Document: ${c.envelope.name}`, { font: bold, size: 11 });
  line(`Envelope id: ${c.envelope.id}`);
  line(`Created: ${c.envelope.createdAt}    Completed: ${c.envelope.completedAt}`, { gap: 10 });
  line('Document fingerprint (SHA-256)', { font: bold });
  line(`Original: ${c.envelope.documentHash}`, { font: mono, size: 7.5 });
  line(`Signed:   ${c.envelope.signedHash}`, { font: mono, size: 7.5 });
  line(`Audit chain head: ${c.chainHead}`, { font: mono, size: 7.5, gap: 12 });
  line('Signers', { font: bold, size: 12, gap: 6 });
  for (const s of c.signers) {
    line(`${s.name} <${s.email}> (${s.role}) - ${s.status}`, { font: bold });
    line(`Signed: ${s.signedAt ?? 'not signed'}    IP: ${s.ip ?? 'n/a'}    Time on document: ${s.viewSeconds}s`);
    if (s.userAgent) line(`Device: ${s.userAgent.slice(0, 110)}`, { size: 7.5, gap: 8 });
  }
  y -= 6;
  line('Audit trail', { font: bold, size: 12, gap: 6 });
  for (const e of c.events) line(`${e.at}  ${e.type.padEnd(16)} ${e.who}  ${e.ip ?? ''}`, { font: mono, size: 7.5, gap: 3 });
  return pdf.save();
}

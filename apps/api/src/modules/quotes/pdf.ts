/**
 * Minimal PDF writer: A4 pages of Helvetica text, no images or fonts to embed. Good enough for quotes and invoices until the
 * document service (W4-10) binds DOCUMENT_PORT with real templates. Text is WinAnsi: anything outside Latin-1 becomes "?".
 */
export type PdfDoc = {
  title: string;
  subtitle?: string;
  /** Key/value block under the title. */
  meta?: [string, string][];
  table?: { headers: string[]; rows: string[][]; widths?: number[] };
  totals?: [string, string][];
  footer?: string;
};

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 48;

const esc = (s: string): string =>
  [...s].map((c) => (c.charCodeAt(0) > 255 ? '?' : c)).join('').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/[\r\n]+/g, ' ');

type Op = { page: number; x: number; y: number; size: number; bold: boolean; text: string };

const textWidth = (s: string, size: number): number => s.length * size * 0.5;

function layout(doc: PdfDoc): { ops: Op[]; pages: number; lines: { page: number; y: number }[] } {
  const ops: Op[] = [];
  const rules: { page: number; y: number }[] = [];
  let page = 0;
  let y = PAGE_H - MARGIN;
  const put = (x: number, size: number, bold: boolean, text: string) => ops.push({ page, x, y, size, bold, text });
  const need = (h: number) => {
    if (y - h < MARGIN + 24) {
      page += 1;
      y = PAGE_H - MARGIN;
    }
  };

  put(MARGIN, 20, true, doc.title);
  y -= 24;
  if (doc.subtitle) {
    put(MARGIN, 11, false, doc.subtitle);
    y -= 20;
  }
  for (const [k, v] of doc.meta ?? []) {
    need(14);
    put(MARGIN, 10, true, k);
    put(MARGIN + 130, 10, false, v);
    y -= 14;
  }
  y -= 10;
  if (doc.table) {
    const usable = PAGE_W - MARGIN * 2;
    const widths = doc.table.widths ?? doc.table.headers.map(() => usable / doc.table!.headers.length);
    const row = (cells: string[], bold: boolean) => {
      need(16);
      let x = MARGIN;
      cells.forEach((c, i) => {
        const w = widths[i]!;
        const max = Math.max(1, Math.floor(w / 5.2));
        const t = c.length > max ? `${c.slice(0, max - 1)}~` : c;
        // Numeric-looking columns (not the first) are right aligned.
        const right = i > 0 && /^[-+\d.,\sA-Z%]*$/.test(c) && /\d/.test(c);
        put(right ? x + w - textWidth(t, 9) - 4 : x, 9, bold, t);
        x += w;
      });
      y -= 14;
    };
    row(doc.table.headers, true);
    rules.push({ page, y: y + 10 });
    for (const r of doc.table.rows) row(r, false);
    y -= 6;
  }
  for (const [k, v] of doc.totals ?? []) {
    need(16);
    put(PAGE_W - MARGIN - 220, 10, k === 'Total' || k === 'Amount due', k);
    put(PAGE_W - MARGIN - textWidth(v, 10), 10, k === 'Total' || k === 'Amount due', v);
    y -= 15;
  }
  if (doc.footer) {
    y -= 12;
    need(14);
    put(MARGIN, 9, false, doc.footer);
  }
  return { ops, pages: page + 1, lines: rules };
}

/** Returns a complete PDF file. */
export function renderPdf(doc: PdfDoc): Buffer {
  const { ops, pages, lines } = layout(doc);
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>'); // 1
  add(''); // 2: patched below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); // 3
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'); // 4
  const pageIds: number[] = [];
  for (let p = 0; p < pages; p++) {
    const parts: string[] = [];
    for (const o of ops.filter((x) => x.page === p)) parts.push(`BT /${o.bold ? 'F2' : 'F1'} ${o.size} Tf ${o.x.toFixed(1)} ${o.y.toFixed(1)} Td (${esc(o.text)}) Tj ET`);
    for (const l of lines.filter((x) => x.page === p)) parts.push(`${MARGIN} ${l.y.toFixed(1)} m ${PAGE_W - MARGIN} ${l.y.toFixed(1)} l S`);
    const stream = parts.join('\n');
    const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pages} >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

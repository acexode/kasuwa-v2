/**
 * Minimal single-font PDF table writer for scheduled report delivery (no layout engine, no dependency).
 * Text is WinAnsi-encoded; characters outside Latin-1 are replaced with "?".
 */
const PAGE_W = 842; // A4 landscape
const PAGE_H = 595;
const MARGIN = 36;
const LINE = 14;

const esc = (s: string) =>
  s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, Math.max(0, max - 1)) + '~' : s;
}

export function simplePdf(title: string, header: string[], rows: unknown[][]): Buffer {
  const cols = Math.max(1, header.length);
  const colW = (PAGE_W - 2 * MARGIN) / cols;
  const maxChars = Math.max(4, Math.floor(colW / 5));
  const perPage = Math.floor((PAGE_H - 2 * MARGIN - 2 * LINE) / LINE);
  const text = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

  const pages: string[] = [];
  for (let start = 0; start === 0 || start < rows.length; start += perPage) {
    let y = PAGE_H - MARGIN;
    const out: string[] = ['BT /F1 12 Tf', `${MARGIN} ${y} Td (${esc(clip(title, 120))}) Tj`, 'ET'];
    y -= LINE * 2;
    const line = (cells: unknown[], bold: boolean) => {
      cells.forEach((c, i) => out.push(`BT /${bold ? 'F2' : 'F1'} 8 Tf ${MARGIN + i * colW} ${y} Td (${esc(clip(text(c), maxChars))}) Tj ET`));
      y -= LINE;
    };
    line(header, true);
    for (const r of rows.slice(start, start + perPage - 1)) line(r, false);
    pages.push(out.join('\n'));
  }

  const objs: string[] = [];
  const add = (body: string) => objs.push(body) && objs.length;
  const catalog = add('');
  const pagesObj = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const content of pages) {
    const c = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${c} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { RenderedBlock, RenderedDocument } from './template';

export type Anchor = { role: string; label: string; page: number; /** fractions of the page, origin top-left */ x: number; y: number; w: number; h: number };
export type PdfResult = { bytes: Uint8Array; pages: number; anchors: Anchor[] };

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 54;

/**
 * Standard PDF fonts only cover WinAnsi. Currency and punctuation outside it would throw while encoding, so map the
 * common ones (the naira sign above all) and drop the rest. Embedding a Unicode font is a follow-up.
 */
export function toWinAnsi(s: string): string {
  return s
    .replace(/\u20A6/g, 'NGN ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u202F]/g, ' ')
    // keep tab, newline, printable ASCII and Latin-1; everything else cannot be encoded by the standard fonts
    .replace(/[^\t\n\u0020-\u007E\u00A0-\u00FF]/g, '?');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of toWinAnsi(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
      if (line) out.push(line);
      // a single word wider than the column is hard-split
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let n = w.length;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n -= 1;
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

export async function renderPdf(doc: RenderedDocument, opts: { title?: string } = {}): Promise<PdfResult> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  if (opts.title) pdf.setTitle(toWinAnsi(opts.title));
  pdf.setProducer('Kasuwa');
  const [W, H] = A4;
  const anchors: Anchor[] = [];
  let page: PDFPage = pdf.addPage(A4);
  let y = H - MARGIN;
  const usable = W - MARGIN * 2;
  const newPage = () => { page = pdf.addPage(A4); y = H - MARGIN; };
  const ensure = (h: number) => { if (y - h < MARGIN) newPage(); };

  const drawLines = (lines: string[], font: PDFFont, size: number, align: 'left' | 'center' | 'right', x0 = MARGIN, width = usable) => {
    const lead = size * 1.35;
    for (const l of lines) {
      ensure(lead);
      const w = font.widthOfTextAtSize(l, size);
      const x = align === 'center' ? x0 + (width - w) / 2 : align === 'right' ? x0 + width - w : x0;
      page.drawText(l, { x, y: y - size, size, font, color: rgb(0.1, 0.1, 0.1) });
      y -= lead;
    }
  };

  const drawTable = (b: Extract<RenderedBlock, { type: 'table' }>) => {
    const size = 9;
    const totalW = b.columns.reduce((s, c) => s + (c.width ?? 1), 0);
    const widths = b.columns.map((c) => ((c.width ?? 1) / totalW) * usable);
    const pad = 4;
    const rowHeight = (cells: string[], font: PDFFont) =>
      Math.max(...cells.map((c, i) => wrap(c, font, size, widths[i]! - pad * 2).length)) * size * 1.3 + pad * 2;
    const drawRow = (cells: string[], font: PDFFont, shade: boolean) => {
      const h = rowHeight(cells, font);
      ensure(h);
      if (shade) page.drawRectangle({ x: MARGIN, y: y - h, width: usable, height: h, color: rgb(0.93, 0.94, 0.96) });
      let x = MARGIN;
      cells.forEach((c, i) => {
        const lines = wrap(c, font, size, widths[i]! - pad * 2);
        let ly = y - pad - size;
        for (const l of lines) {
          const w = font.widthOfTextAtSize(l, size);
          page.drawText(l, { x: b.columns[i]!.align === 'right' ? x + widths[i]! - pad - w : x + pad, y: ly, size, font, color: rgb(0.1, 0.1, 0.1) });
          ly -= size * 1.3;
        }
        x += widths[i]!;
      });
      page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + usable, y: y - h }, thickness: 0.5, color: rgb(0.75, 0.75, 0.78) });
      y -= h;
    };
    drawRow(b.columns.map((c) => c.header), bold, true);
    for (const r of b.rows) drawRow(r, regular, false);
    for (const f of b.footer) {
      ensure(size * 2);
      const label = toWinAnsi(f.label);
      const value = toWinAnsi(f.value);
      page.drawText(label, { x: MARGIN + usable - 220, y: y - size - 3, size, font: bold });
      page.drawText(value, { x: MARGIN + usable - 4 - bold.widthOfTextAtSize(value, size), y: y - size - 3, size, font: bold });
      y -= size * 1.6;
    }
    y -= 8;
  };

  for (const b of doc.blocks) {
    switch (b.type) {
      case 'heading': {
        const size = b.level === 1 ? 20 : b.level === 2 ? 15 : 12;
        ensure(size * 2);
        y -= size * 0.4;
        drawLines(wrap(b.text, bold, size, usable), bold, size, 'left');
        y -= 4;
        break;
      }
      case 'paragraph':
        drawLines(wrap(b.text, b.bold ? bold : regular, 10.5, usable), b.bold ? bold : regular, 10.5, b.align);
        y -= 6;
        break;
      case 'table': drawTable(b); break;
      case 'pagebreak': newPage(); break;
      case 'signature': {
        ensure(70);
        const w = 200;
        const h = 44;
        page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + w, y: y - h }, thickness: 0.7, color: rgb(0.3, 0.3, 0.3) });
        page.drawText(toWinAnsi(b.label), { x: MARGIN, y: y - h - 11, size: 8, font: regular, color: rgb(0.4, 0.4, 0.4) });
        anchors.push({ role: b.role, label: b.label, page: pdf.getPageCount() - 1, x: MARGIN / W, y: (H - y) / H, w: w / W, h: h / H });
        y -= h + 28;
        break;
      }
    }
  }
  const pages = pdf.getPageCount();
  return { bytes: await pdf.save(), pages, anchors };
}

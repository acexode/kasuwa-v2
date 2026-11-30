import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, PageBreak } from 'docx';
import type { RenderedBlock, RenderedDocument } from './template';

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
const ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT } as const;

const cell = (text: string, right: boolean, bold = false): TableCell =>
  new TableCell({ children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text, bold })] })] });

function table(b: Extract<RenderedBlock, { type: 'table' }>): (Table | Paragraph)[] {
  const rows = [
    new TableRow({ tableHeader: true, children: b.columns.map((c) => cell(c.header, c.align === 'right', true)) }),
    ...b.rows.map((r) => new TableRow({ children: r.map((v, i) => cell(v, b.columns[i]!.align === 'right')) })),
  ];
  const out: (Table | Paragraph)[] = [new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows })];
  for (const f of b.footer) out.push(new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `${f.label}  ${f.value}`, bold: true })] }));
  return out;
}

/** DOCX keeps full Unicode (unlike the standard-font PDF), so merge values are written as-is. */
export async function renderDocx(doc: RenderedDocument, opts: { title?: string } = {}): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];
  for (const b of doc.blocks) {
    switch (b.type) {
      case 'heading': children.push(new Paragraph({ heading: HEADINGS[b.level - 1], children: [new TextRun(b.text)] })); break;
      case 'paragraph':
        children.push(...b.text.split('\n').map((line) => new Paragraph({ alignment: ALIGN[b.align], spacing: { after: 120 }, children: [new TextRun({ text: line, bold: b.bold })] })));
        break;
      case 'table': children.push(...table(b), new Paragraph({})); break;
      case 'pagebreak': children.push(new Paragraph({ children: [new PageBreak()] })); break;
      case 'signature':
        children.push(new Paragraph({ spacing: { before: 480 }, children: [new TextRun('______________________________')] }), new Paragraph({ children: [new TextRun({ text: b.label, size: 16 })] }));
        break;
    }
  }
  return Packer.toBuffer(new Document({ title: opts.title, creator: 'Kasuwa', sections: [{ children }] }));
}

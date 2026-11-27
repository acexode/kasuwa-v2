import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { renderDocx } from './docx';
import { renderPdf, toWinAnsi } from './pdf';
import { formatMoney, renderTemplate, templateFields, TemplateBodySchema } from './template';

const body = TemplateBodySchema.parse({
  blocks: [
    { type: 'heading', level: 1, text: 'Quote for {{account.name}}' },
    { type: 'paragraph', text: 'Valid until {{validUntil|date}}. Prepared for {{contact.name}}.' },
    {
      type: 'table', each: 'lines',
      columns: [
        { header: '#', value: '{{row.index}}' },
        { header: 'Item', value: '{{name}}', width: 3 },
        { header: 'Qty', value: '{{qty|number}}', align: 'right' },
        { header: 'Total', value: '{{total}}', align: 'right' },
      ],
      footer: [{ label: 'Grand total', value: '{{grand}}' }],
    },
    { type: 'signature', role: 'client', label: 'Client signature' },
  ],
});
const data = {
  account: { name: 'Dangote & Sons' },
  contact: { name: { firstName: 'Amina', lastName: 'Bello' } },
  validUntil: '2026-12-31T00:00:00Z',
  grand: { amountMinor: '123456789', currencyCode: 'NGN' },
  lines: [
    { name: 'Licence', qty: 1200, total: { amountMinor: '100000', currencyCode: 'NGN' } },
    { name: 'Support ₦ plan', qty: 3, total: { amountMinor: '5', currencyCode: 'NGN' } },
  ],
};

describe('template merge', () => {
  it('resolves fields, composites, money, dates and repeating rows', () => {
    const r = renderTemplate(body, data);
    expect(r.missing).toEqual([]);
    expect(r.blocks[0]).toMatchObject({ text: 'Quote for Dangote & Sons' });
    expect(r.blocks[1]).toMatchObject({ text: 'Valid until 2026-12-31. Prepared for Amina Bello.' });
    const t = r.blocks[2] as { rows: string[][]; footer: { value: string }[] };
    expect(t.rows).toEqual([['1', 'Licence', '1,200', 'NGN 1,000.00'], ['2', 'Support ₦ plan', '3', 'NGN 0.05']]);
    expect(t.footer[0]!.value).toBe('NGN 1,234,567.89');
  });
  it('reports missing fields instead of throwing', () => {
    const r = renderTemplate(body, {});
    expect(r.missing).toContain('account.name');
    expect(r.missing).toContain('lines');
    expect((r.blocks[2] as { rows: unknown[] }).rows).toEqual([]);
  });
  it('lists the merge fields a template uses', () => {
    expect(templateFields(body)).toEqual(expect.arrayContaining(['account.name', 'lines', 'grand', 'validUntil']));
  });
  it('formats money without floats', () => {
    expect(formatMoney({ amountMinor: '-1050', currencyCode: 'USD' })).toBe('USD -10.50');
  });
});

describe('PDF and DOCX output', () => {
  it('renders a valid PDF with signature anchors', async () => {
    const out = await renderPdf(renderTemplate(body, data), { title: 'Quote' });
    const loaded = await PDFDocument.load(out.bytes);
    expect(loaded.getPageCount()).toBe(out.pages);
    expect(out.anchors).toHaveLength(1);
    expect(out.anchors[0]).toMatchObject({ role: 'client', page: 0 });
    expect(out.anchors[0]!.x).toBeGreaterThan(0);
    expect(Buffer.from(out.bytes).subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('paginates long tables', async () => {
    const lines = Array.from({ length: 120 }, (_, i) => ({ name: `Item ${i}`, qty: i, total: { amountMinor: '100', currencyCode: 'NGN' } }));
    const out = await renderPdf(renderTemplate(body, { ...data, lines }));
    expect(out.pages).toBeGreaterThan(2);
  });
  it('survives characters outside WinAnsi', async () => {
    expect(toWinAnsi('₦50 — ok 中')).toBe('NGN 50 - ok ?');
    await expect(renderPdf({ blocks: [{ type: 'paragraph', text: 'Total ₦500 \u{1F600}', align: 'left', bold: false }], missing: [] })).resolves.toBeTruthy();
  });
  it('renders DOCX (a zip)', async () => {
    const buf = await renderDocx(renderTemplate(body, data), { title: 'Quote' });
    expect(buf.subarray(0, 2).toString()).toBe('PK');
    expect(buf.length).toBeGreaterThan(2000);
  });
});

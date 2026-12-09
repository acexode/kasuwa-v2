// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { RenderedDocument, TemplateFields } from './use-document-preview';

export const SAMPLE_TEMPLATE_FIELDS: TemplateFields = {
  targetObject: 'opportunity',
  fields: ['company.name', 'name', 'amount | money', 'closeDate | date', 'owner.name', 'lines[0].description', 'lines[0].total', 'terms.paymentDays'],
};

export const SAMPLE_PREVIEW: RenderedDocument = {
  missing: ['terms.paymentDays'],
  blocks: [
    { type: 'heading', level: 1, text: 'Supply proposal' },
    { type: 'paragraph', text: 'Prepared for Okafor and Sons Trading, Ikeja, Lagos', align: 'left', bold: true },
    { type: 'paragraph', text: 'Thank you for the opportunity to supply your Q1 stock. This proposal covers the items below, delivered to your Ikeja warehouse within 10 working days of confirmation.', align: 'left', bold: false },
    {
      type: 'table',
      columns: [{ header: 'Item', align: 'left' }, { header: 'Qty', align: 'right' }, { header: 'Total', align: 'right' }],
      rows: [['Indomie carton (40 packs)', '120', '₦ 1,260,000'], ['Peak milk tin (400g), carton of 24', '60', '₦ 1,386,000'], ['Dangote sugar 50kg bag', '40', '₦ 2,320,000']],
      footer: [{ label: 'Total', value: '₦ 4,966,000' }],
    },
    { type: 'paragraph', text: 'Payment is due within  days of invoice.', align: 'left', bold: false },
    { type: 'signature', role: 'signer', label: 'Customer signature' },
  ],
};

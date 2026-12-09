import type { EmailDraft } from './use-email-drafts';
import type { EmailSnippet } from './use-email-snippets';

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

export const EMAIL_DRAFTS_FIXTURE: EmailDraft[] = [
  { id: 'dr-1', status: 'draft', scheduled_at: null, payload: { accountId: 'acc-sales', to: ['procurement@arewafoods.com.ng'], subject: 'Quote for weekly Kano to Abuja pallets', html: '<p>Dear Hauwa,</p><p>Thank you for your enquiry. For 40 pallets a week on the Kano to Abuja lane our rate is ₦185,000 per pallet-run, with next-day delivery.</p>' } },
  { id: 'dr-2', status: 'scheduled', scheduled_at: inHours(18), payload: { accountId: 'acc-sales', to: ['ope.balogun@lekkiretail.ng'], subject: 'Cold chain delivery, Lekki to Ibadan', html: '<p>Hello Ope,</p><p>Yes, we run refrigerated trucks on this route. The earliest start date is Monday.</p>' } },
  { id: 'dr-3', status: 'draft', scheduled_at: null, payload: { accountId: 'acc-sales', to: [], subject: '', html: '<p>Following up on our call about the Port Harcourt contract…</p>' } },
];

export const EMAIL_SNIPPETS_FIXTURE: EmailSnippet[] = [
  { id: 'sn-1', shortcut: 'thanks', body_html: '<p>Thank you for contacting Adebayo Logistics. We will get back to you within one working day.</p>', owner_member_id: null },
  { id: 'sn-2', shortcut: 'rates', body_html: '<p>Our rate card is attached. Prices are in naira and exclude VAT.</p>', owner_member_id: null },
  { id: 'sn-3', shortcut: 'pod', body_html: '<p>Your proof of delivery is attached. Please confirm that the goods arrived complete.</p>', owner_member_id: 'm-me' },
  { id: 'sn-4', shortcut: 'bank', body_html: '<p>Please pay into account 0123456789, Adebayo Logistics Ltd, GTBank, and send the remittance advice to accounts@adebayo-logistics.ng.</p>', owner_member_id: null },
];

export const TRACKING_FIXTURE: Record<string, { opens: number; clicks: number; botEvents: number }> = {
  default: { opens: 3, clicks: 1, botEvents: 2 },
  quiet: { opens: 0, clicks: 0, botEvents: 0 },
};

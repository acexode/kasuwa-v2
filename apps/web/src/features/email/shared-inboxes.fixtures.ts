import type { MessageView } from './email-widget';
import type { SharedInbox } from './use-shared-inboxes';

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

export const SHARED_INBOXES_FIXTURE: SharedInbox[] = [
  { channelId: 'ch-sales', accountId: 'acc-sales', name: 'Sales enquiries', teamAddress: 'sales@adebayo-logistics.ng', inboundAddress: 'inbox-4f1c9a2e07@mail.kasuwa.app', unread: 3, lastMessageAt: ago(0.5) },
  { channelId: 'ch-billing', accountId: 'acc-billing', name: 'Billing', teamAddress: 'accounts@adebayo-logistics.ng', inboundAddress: 'inbox-b83d51c6aa@mail.kasuwa.app', unread: 0, lastMessageAt: ago(26) },
  { channelId: 'ch-careers', accountId: 'acc-careers', name: 'Careers', teamAddress: 'careers@adebayo-logistics.ng', inboundAddress: 'inbox-92e07d14c3@mail.kasuwa.app', unread: 1, lastMessageAt: ago(70) },
];

const m = (id: string, from: string, name: string, subject: string, body: string, hours: number, isRead: boolean): MessageView => ({
  id, threadId: `th-${id}`, sentAt: ago(hours), from, direction: 'incoming', isRead, hasAttachments: false, visibility: 'share_everything', subject, bodyText: body,
  participants: [{ role: 'from', email: from, displayName: name }, { role: 'to', email: 'sales@adebayo-logistics.ng', displayName: null }],
});

export const SHARED_INBOX_MESSAGES_FIXTURE: Record<string, MessageView[]> = {
  'ch-sales': [
    m('s1', 'procurement@arewafoods.com.ng', 'Hauwa Garba', 'Quote for weekly Kano to Abuja pallets', 'Good afternoon, we move about 40 pallets a week from Kano to Abuja. Please send your best rate and transit time.', 0.5, false),
    m('s2', 'ope.balogun@lekkiretail.ng', 'Ope Balogun', 'Cold chain delivery, Lekki to Ibadan', 'Do you run refrigerated trucks on this route? We need a start date within two weeks.', 3, false),
    m('s3', 'finance@portharcourtmarine.ng', 'Chidi Eze', 'Re: Contract renewal', 'Attached is the signed renewal. Kindly confirm receipt.', 9, false),
    m('s4', 'info@oyoagrobiz.ng', 'Kunle Adeyemi', 'Pricing for farm produce pickup', 'Thanks for the call yesterday. Can you send the rate card?', 30, true),
  ],
  'ch-billing': [m('b1', 'ap@kadunamills.ng', 'Zainab Lawal', 'Invoice INV-2041 remittance advice', 'Payment of ₦1,250,000 was sent this morning. Reference NIBSS-882310.', 26, true)],
  'ch-careers': [m('c1', 'tola.adesanya@gmail.com', 'Tola Adesanya', 'Application: dispatch coordinator', 'Please find my CV attached. I am available to start from January.', 70, false)],
};

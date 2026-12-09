import type { AnswerResult, KbSearchHit } from './use-knowledge-assist';

export const KB_HITS_FIXTURE: KbSearchHit[] = [
  { articleId: 'ka-1', title: 'Refunds for failed card payments', slug: 'refunds-failed-card-payments', summary: 'How long a failed Paystack or Flutterwave charge takes to return to the customer, and what to tell them.', locale: 'en', score: 0.92, categoryId: 'cat-pay' },
  { articleId: 'ka-2', title: 'Internal: escalating chargebacks to finance', slug: null, summary: 'Who to tag, which fields to fill, and the 48-hour response window with the acquiring bank.', locale: 'en', score: 0.81, categoryId: 'cat-pay' },
  { articleId: 'ka-3', title: 'Changing a delivery address after dispatch', slug: 'change-delivery-address', summary: 'What can still be changed once a parcel has left the Ikeja hub.', locale: 'en', score: 0.66, categoryId: 'cat-delivery' },
  { articleId: 'ka-4', title: 'Remisi kudi bayan biyan da bai yi nasara ba', slug: 'remisi-kudi', summary: 'Hausa version of the failed payment refund article.', locale: 'ha', score: 0.58, categoryId: 'cat-pay' },
];

export const KB_ANSWER_FIXTURE: AnswerResult = {
  answer: 'A failed card payment is reversed to the customer within 5 working days. If the bank has debited the card twice, ask for the transaction reference and tag finance; they can trigger the reversal early.',
  citations: [
    { articleId: 'ka-1', title: 'Refunds for failed card payments', slug: 'refunds-failed-card-payments' },
    { articleId: 'ka-2', title: 'Internal: escalating chargebacks to finance', slug: null },
  ],
  confidence: 'high',
  handoff: false,
};

export const KB_NO_ANSWER_FIXTURE: AnswerResult = {
  answer: "I couldn't find an answer to that in our help articles. I'll connect you with a person.",
  citations: [],
  confidence: 'none',
  handoff: true,
};

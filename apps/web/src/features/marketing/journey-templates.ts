import type { JourneyDefinition, JourneyStep } from '@kasuwa/shared';

export type JourneyTemplate = { key: 'abandonedPayment' | 'eventReminders' | 'winBack'; steps: JourneyStep[] };

const s = (id: string, type: JourneyStep['type'], settings: Record<string, unknown>, next: string | null, extra: Partial<JourneyStep> = {}): JourneyStep => ({ id, type, settings, next, ...extra });

/** Starting points offered on the journeys screen. The message text is a placeholder the owner edits before activating. */
export const JOURNEY_TEMPLATES: JourneyTemplate[] = [
  {
    key: 'abandonedPayment',
    steps: [
      s('s1', 'send_whatsapp', { name: 'Payment link', text: 'Hi {{person.name.firstName|there}}, your payment link is still open. You can finish whenever you are ready.' }, 's2'),
      s('s2', 'wait', { name: 'Wait a day', days: 1 }, 's3'),
      s('s3', 'send_sms', { name: 'SMS reminder', text: 'Your payment link is still open. Reply HELP if you need a hand.' }, 's4'),
      s('s4', 'notify_owner', { name: 'Call the contact', title: 'Abandoned payment', body: 'This contact did not finish paying.' }, null),
    ],
  },
  {
    key: 'eventReminders',
    steps: [
      s('s1', 'send_whatsapp', { name: 'Confirmation', text: 'You are registered. We will remind you before it starts.' }, 's2'),
      s('s2', 'wait', { name: 'Wait until two days before', days: 2 }, 's3'),
      s('s3', 'send_whatsapp', { name: 'Two day reminder', text: 'Your event starts in two days.' }, 's4'),
      s('s4', 'send_email', { name: 'Thank you', subject: 'Thank you for joining us', html: '<p>Thank you for joining us.</p>' }, null),
    ],
  },
  {
    key: 'winBack',
    steps: [
      s('s1', 'send_sms', { name: 'Offer', text: 'We miss you. Here is an offer to come back.' }, 's2'),
      s('s2', 'wait_until_event', { name: 'Wait for a reply', event: 'email_clicked', timeoutMinutes: 4320 }, 's3', { timeoutNext: 's3' }),
      s('s3', 'branch', {}, null, { condition: { kind: 'engagement', event: 'email_clicked' }, yes: 's4', no: null }),
      s('s4', 'notify_owner', { name: 'Hand over to sales', title: 'Win-back reply', body: 'This lapsed customer responded.' }, null),
    ],
  },
];

export const templateDefinition = (t: JourneyTemplate): JourneyDefinition => ({ start: t.steps[0]!.id, steps: t.steps });

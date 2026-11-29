'use client';

import { useTranslations } from 'next-intl';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useCommerceAction } from '@/features/catalog/commerce';

export type ReminderInput = { id: string; number: string | null; contact: string | null; amount: string; dueDate: string | null };

/** Logs a reminder on the invoice and opens the chosen channel with the message ready: the message itself goes out from WhatsApp or the mail client. */
export function useSendReminder() {
  const t = useTranslations('invoiceDoc');
  const f = useFormat();
  const log = useCommerceAction((v: { id: string; channel: 'whatsapp' | 'email' }) => api.post(`/invoices/${v.id}/reminders`, { channel: v.channel }), { success: t('reminder.logged') });
  return {
    pending: log.isPending,
    send: (inv: ReminderInput, channel: 'whatsapp' | 'email') => {
      const message = t('reminder.message', { name: (inv.contact ?? '').split(' ')[0] ?? '', number: inv.number ?? '', amount: inv.amount, date: inv.dueDate ? f.date(inv.dueDate) : '' });
      log.mutate({ id: inv.id, channel });
      if (channel === 'whatsapp') window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
      else window.location.href = `mailto:?subject=${encodeURIComponent(t('reminder.subject', { number: inv.number ?? '' }))}&body=${encodeURIComponent(message)}`;
    },
  };
}

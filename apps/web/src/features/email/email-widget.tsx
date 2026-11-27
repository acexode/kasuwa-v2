'use client';

import { Mail, Paperclip } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, EmptyState, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { openSidePanel } from '@/shell/registry/side-panels';
import { useAction, useList } from './hooks';

export type MessageView = {
  id: string; threadId: string; sentAt: string; from: string | null; direction: 'incoming' | 'outgoing'; isRead: boolean; hasAttachments: boolean;
  visibility: 'metadata' | 'subject' | 'share_everything'; subject?: string | null; bodyText?: string | null; participants: { role: string; email: string; displayName: string | null }[];
};

/** Email timeline for a record page (register with the S4 widget slot as `email`). */
export function EmailWidget({ object, recordId }: { object: string; recordId: string }) {
  const t = useTranslations('email');
  const f = useFormat();
  const { data, isLoading } = useList<MessageView>(`/records/${object}/${recordId}/messages`);
  const [open, setOpen] = useState<string | null>(null);
  const read = useAction((v: { id: string; isRead: boolean }) => api.patch(`/messages/${v.id}/state`, { isRead: v.isRead }));
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  return (
    <section aria-label={t('widget.title')} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-md font-semibold">{t('widget.title')}</h3>
        <Button size="sm" leftIcon={<Mail size={14} />} onClick={() => openSidePanel('email.composer', { links: [{ object, recordId }] })}>{t('compose')}</Button>
      </div>
      {!data?.length ? (
        <EmptyState title={t('widget.empty')} />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded border border-border">
          {data.map((m) => (
            <li key={m.id} className="flex flex-col gap-1 p-3">
              <button
                type="button"
                className="flex items-center gap-2 text-left"
                aria-expanded={open === m.id}
                onClick={() => {
                  setOpen(open === m.id ? null : m.id);
                  if (!m.isRead) read.mutate({ id: m.id, isRead: true });
                }}
              >
                <span className={m.isRead ? 'text-fg-muted' : 'font-semibold'}>{m.subject ?? t('widget.hiddenSubject')}</span>
                {m.hasAttachments && <Paperclip size={12} aria-label={t('widget.attachments')} />}
                <Tag color={m.direction === 'incoming' ? 'blue' : 'green'}>{t(`direction.${m.direction}`)}</Tag>
                <span className="ml-auto text-sm text-fg-muted">{f.relative(m.sentAt)}</span>
              </button>
              <div className="text-sm text-fg-muted">{m.from} → {m.participants.filter((p) => p.role === 'to').map((p) => p.email).join(', ')}</div>
              {open === m.id &&
                (m.bodyText !== undefined ? (
                  <pre className="whitespace-pre-wrap text-base">{m.bodyText}</pre>
                ) : (
                  <p className="text-sm text-fg-muted">{t(`visibility.${m.visibility}`)}</p>
                ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

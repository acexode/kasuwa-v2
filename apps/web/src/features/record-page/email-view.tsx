'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Avatar, Skeleton, AttachIcon, EmailIcon } from '@kasuwa/ui';
import { ActivityEmpty } from '@/features/activities/activity-empty';
import { useAction, useList } from '@/features/email/hooks';
import type { MessageView } from '@/features/email/email-widget';
import { MessageTracking } from '@/features/email/email-tools';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useParams, useRouter } from 'next/navigation';
import { LoadError } from '@/shell/load-error';

export type Thread = { id: string; subject: string | null; messages: MessageView[]; latest: MessageView; people: string[]; unread: boolean };

/** Pure: collapse messages into threads, newest thread first. */
export function groupThreads(messages: MessageView[]): Thread[] {
  const byThread = new Map<string, MessageView[]>();
  for (const m of messages) byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m]);
  return [...byThread.entries()]
    .map(([id, list]) => {
      const sorted = [...list].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
      const latest = sorted[sorted.length - 1]!;
      const people = [...new Set(sorted.map((m) => m.from).filter((x): x is string => !!x))];
      return { id, subject: sorted.find((m) => m.subject)?.subject ?? null, messages: sorted, latest, people, unread: sorted.some((m) => !m.isRead) };
    })
    .sort((a, b) => b.latest.sentAt.localeCompare(a.latest.sentAt));
}

/** The workspace's Emails view: one row per thread, expandable to its messages. */
export function EmailView({ object, recordId, readOnly }: { object: string; recordId: string; readOnly?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const te = useTranslations('email');
  const f = useFormat();
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const msgs = useList<MessageView>(`/records/${object}/${recordId}/messages`);
  const [open, setOpen] = useState<string | null>(null);
  const read = useAction((v: { id: string; isRead: boolean }) => api.patch(`/messages/${v.id}/state`, { isRead: v.isRead }));
  if (msgs.error) return <LoadError error={msgs.error} onRetry={() => void msgs.refetch()} />;
  if (!msgs.data) return <Skeleton className="h-24 w-full" />;
  if (msgs.data.length === 0) {
    return (
      <ActivityEmpty
        icon={EmailIcon}
        title={t('empty.emails.title')}
        hint={t('empty.emails.hint')}
        action={readOnly ? undefined : t('empty.emails.action')}
        onAction={() => router.push(`/${tenant}/settings/communication`)}
      />
    );
  }
  const threads = groupThreads(msgs.data);
  return (
    <div className="flex flex-col">
      <p className="px-1 pb-2 text-sm text-slate">{t('threadCount', { count: threads.length })}</p>
      <ul className="divide-y divide-divider" aria-label={t('views.emails')}>
        {threads.map((th) => (
          <li key={th.id}>
            <button
              type="button"
              aria-expanded={open === th.id}
              onClick={() => { setOpen(open === th.id ? null : th.id); for (const m of th.messages) if (!m.isRead) read.mutate({ id: m.id, isRead: true }); }}
              className="grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-3 px-1 py-3 text-left hover:bg-surface-hover"
            >
              <Avatar name={th.people[0] ?? th.subject ?? '?'} size="sm" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={th.unread ? 'truncate text-base font-semibold text-ink' : 'truncate text-base text-ink'}>{th.subject ?? te('widget.hiddenSubject')}</span>
                <span className="truncate text-sm text-slate">{th.latest.bodyText ?? te(`visibility.${th.latest.visibility}`)}</span>
              </span>
              <span className="flex flex-col items-end gap-0.5 text-xs text-slate">
                <time dateTime={th.latest.sentAt}>{f.relative(th.latest.sentAt)}</time>
                <span className="inline-flex items-center gap-1 tabular-nums">{th.latest.hasAttachments && <AttachIcon size={11} aria-hidden />}{th.messages.length}</span>
              </span>
            </button>
            {open === th.id && (
              <ul className="flex flex-col gap-2 pb-3 pl-12">
                {th.messages.map((m) => (
                  <li key={m.id} className="rounded-card bg-surface-sunken p-3 text-sm">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate">
                      <span>{m.from} · <time dateTime={m.sentAt}>{f.dateTime(m.sentAt)}</time></span>
                      {m.direction === 'outgoing' && <span className="ml-auto"><MessageTracking messageId={m.id} /></span>}
                    </p>
                    {m.bodyText !== undefined ? <pre className="mt-1 whitespace-pre-wrap font-sans text-base text-ink">{m.bodyText}</pre> : <p className="mt-1 text-slate">{te(`visibility.${m.visibility}`)}</p>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

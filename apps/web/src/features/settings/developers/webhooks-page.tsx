'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Banner, Button, Dialog, EmptyState, Field, Input, Skeleton, Switch } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi, type Delivery, type Webhook } from './../../workflows/api';

const tone = (s: Delivery['status']) => (s === 'DELIVERED' ? 'accent' : s === 'DEAD' ? 'danger' : s === 'RETRYING' ? 'primary' : 'neutral') as 'accent' | 'danger' | 'primary' | 'neutral';

function Deliveries({ webhookId }: { webhookId: string }) {
  const t = useTranslations('developers');
  const list = useWfQuery(['deliveries', webhookId], () => wfApi.deliveries(webhookId));
  const replay = useWfMutation((id: string) => wfApi.replay(id), [['deliveries', webhookId]]);
  const [open, setOpen] = useState<string | null>(null);
  if (list.isLoading) return <Skeleton className="h-16 w-full" />;
  if (!list.data?.length) return <p className="p-3 text-fg-muted">{t('webhooks.noDeliveries')}</p>;
  return (
    <ul className="divide-y divide-border">
      {list.data.map((d) => (
        <li key={d.id} className="px-3 py-2">
          <div className="flex items-center gap-2">
            <Badge tone={tone(d.status)}>{t(`deliveryStatus.${d.status}`)}</Badge>
            <button className="flex-1 text-left text-sm" onClick={() => setOpen(open === d.id ? null : d.id)}>{d.eventType} · {t('webhooks.attempts', { n: d.attempts })}</button>
            <Button size="sm" variant="secondary" onClick={() => replay.mutate(d.id, { onSuccess: () => notify.success(t('webhooks.replayed')) })}>{t('webhooks.replay')}</Button>
          </div>
          {open === d.id && (
            <ol className="mt-2 flex flex-col gap-1 text-xs text-fg-muted">
              {d.log.map((l) => <li key={l.attempt}>#{l.attempt} · {l.status ?? l.error} · {l.durationMs}ms · {new Date(l.at).toLocaleString()}</li>)}
              {d.nextAttemptAt && <li>{t('webhooks.nextAttempt', { at: new Date(d.nextAttemptAt).toLocaleString() })}</li>}
            </ol>
          )}
        </li>
      ))}
    </ul>
  );
}

export function WebhooksPage() {
  const t = useTranslations('developers');
  const list = useWfQuery(['webhooks'], wfApi.webhooks);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Partial<Webhook> | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const save = useWfMutation((w: Partial<Webhook> & { url: string; eventPatterns: string[] }) => wfApi.saveWebhook(w), [['webhooks']]);
  const del = useWfMutation((id: string) => wfApi.deleteWebhook(id), [['webhooks']]);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t('webhooks.title')}</h1>
        <Button onClick={() => setEditing({ url: '', eventPatterns: ['record.*'], isActive: true })}>{t('webhooks.new')}</Button>
      </div>
      {secret && <Banner tone="warning" title={t('webhooks.secretTitle')}>{t('webhooks.secretHint')} <code>{secret}</code></Banner>}
      {list.data?.length === 0 && <EmptyState title={t('webhooks.empty')} />}
      <ul className="flex flex-col gap-3">
        {list.data?.map((w) => (
          <li key={w.id} className="rounded-lg border border-border">
            <div className="flex items-center gap-3 px-4 py-3">
              <button className="flex-1 text-left" onClick={() => setSelected(selected === w.id ? null : w.id)}>
                <div className="font-medium">{w.url}</div>
                <div className="text-sm text-fg-muted">{w.eventPatterns.join(', ')}</div>
              </button>
              <Badge tone={w.isActive ? 'accent' : 'neutral'}>{w.isActive ? t('webhooks.active') : t('webhooks.paused')}</Badge>
              <Button size="sm" variant="ghost" onClick={() => setEditing(w)}>{t('edit')}</Button>
              <Button size="sm" variant="ghost" onClick={() => del.mutate(w.id)}>{t('delete')}</Button>
            </div>
            {selected === w.id && <div className="border-t border-border"><Deliveries webhookId={w.id} /></div>}
          </li>
        ))}
      </ul>
      <Dialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing?.id ? t('webhooks.edit') : t('webhooks.new')}
        footer={<Button disabled={!editing?.url} onClick={() => editing && save.mutate({ ...editing, url: editing.url!, eventPatterns: editing.eventPatterns ?? [] }, { onSuccess: (w) => { setEditing(null); if (w.secret) setSecret(w.secret); } })}>{t('save')}</Button>}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('webhooks.url')}>{(id) => <Input id={id} value={editing?.url ?? ''} onChange={(e) => setEditing({ ...editing, url: e.target.value })} />}</Field>
          <Field label={t('webhooks.patterns')} hint={t('webhooks.patternsHint')}>{(id) => <Input id={id} value={(editing?.eventPatterns ?? []).join(', ')} onChange={(e) => setEditing({ ...editing, eventPatterns: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />}</Field>
          <Switch label={t('webhooks.active')} checked={editing?.isActive ?? true} onCheckedChange={(v) => setEditing({ ...editing, isActive: v === true })} />
        </div>
      </Dialog>
    </div>
  );
}

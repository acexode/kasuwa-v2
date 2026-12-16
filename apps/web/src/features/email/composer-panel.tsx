'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, DateTimePicker, Field, Input, Select, Switch, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useAction, useList } from './hooks';

type Account = { id: string; handle: string; aliases: string[]; provider: string };
type Template = { id: string; name: string };
type Props = { links?: { object: string; recordId: string }[]; to?: string[]; subject?: string; replyToMessageId?: string; mergeContext?: Record<string, unknown> };

const splitEmails = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
const MERGE_FIELDS = ['person.name.firstName', 'person.name.lastName', 'person.jobTitle', 'company.name'];
const ESC: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;' };
const toHtml = (text: string) => text.split('\n').map((l) => `<p>${l.replace(/[<>&]/g, (c) => ESC[c]!)}</p>`).join('');

/** Composer side panel: account/alias, recipients, template + merge-field picker, tracking, schedule send. */
export default function ComposerPanel(props: Props) {
  const t = useTranslations('email');
  const fmt = useFormat();
  const accounts = useList<Account>('/connected-accounts');
  const templates = useList<Template>('/email-templates');
  const [accountId, setAccountId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState((props.to ?? []).join(', '));
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(props.subject ?? '');
  const [body, setBody] = useState('');
  const [trackOpens, setTrackOpens] = useState(false);
  const [trackClicks, setTrackClicks] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');
  const account = accounts.data?.find((a) => a.id === (accountId || accounts.data?.[0]?.id));
  const send = useAction(
    () =>
      api.post('/messages/send', {
        accountId: account!.id,
        from: from || undefined,
        to: splitEmails(to),
        cc: splitEmails(cc).length ? splitEmails(cc) : undefined,
        subject,
        html: toHtml(body),
        replyToMessageId: props.replyToMessageId,
        links: props.links,
        trackOpens,
        trackClicks,
        mergeContext: props.mergeContext,
        scheduleAt: scheduleAt || undefined,
      }),
    { success: scheduleAt ? t('composer.scheduled') : t('composer.sent') },
  );
  const applyTemplate = async (id: string) => {
    const r = await api.post<{ data: { subject: string; html: string } }>(`/email-templates/${id}/render`, { mergeContext: props.mergeContext ?? {} });
    setSubject(r.data.subject);
    setBody(r.data.html.replace(/<\/p>/g, '\n').replace(/<[^>]+>/g, '').trim());
  };
  if (accounts.data && !accounts.data.length) return <p className="p-4 text-base text-fg-muted">{t('composer.noAccount')}</p>;
  return (
    <form
      className="flex flex-col gap-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate(undefined);
      }}
    >
      <Field label={t('composer.from')}>
        {(id) => (
          <div className="flex gap-2">
            <Select id={id} value={account?.id ?? ''} options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.handle }))} onValueChange={(v) => { setAccountId(v); setFrom(''); }} />
            {!!account?.aliases.length && <Select value={from || account.handle} options={[account.handle, ...account.aliases].map((a) => ({ value: a, label: a }))} onValueChange={setFrom} />}
          </div>
        )}
      </Field>
      <Field label={t('composer.to')}>{(id) => <Input id={id} value={to} onChange={(e) => setTo(e.target.value)} required />}</Field>
      <Field label={t('composer.cc')}>{(id) => <Input id={id} value={cc} onChange={(e) => setCc(e.target.value)} />}</Field>
      {!!templates.data?.length && (
        <Field label={t('composer.template')}>
          {(id) => <Select id={id} placeholder={t('composer.pickTemplate')} options={templates.data!.map((x) => ({ value: x.id, label: x.name }))} onValueChange={(v) => void applyTemplate(v)} />}
        </Field>
      )}
      <Field label={t('composer.subject')}>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} required />}</Field>
      <Field label={t('composer.body')} hint={t('composer.mergeHint')}>{(id) => <Textarea id={id} rows={10} value={body} onChange={(e) => setBody(e.target.value)} required />}</Field>
      <div className="flex flex-wrap gap-1" role="group" aria-label={t('composer.mergeFields')}>
        {MERGE_FIELDS.map((m) => (
          <Button key={m} size="sm" variant="ghost" onClick={() => setBody((b) => `${b}{{${m}}}`)}>{`{{${m}}}`}</Button>
        ))}
      </div>
      <Switch checked={trackOpens} onCheckedChange={setTrackOpens} label={t('composer.trackOpens')} />
      <Switch checked={trackClicks} onCheckedChange={setTrackClicks} label={t('composer.trackClicks')} />
      <Field label={t('composer.schedule')}>{(id) => <DateTimePicker id={id} value={scheduleAt || null} onValueChange={(v) => setScheduleAt(v ?? '')} locale={fmt.locale} weekStartsOn={fmt.weekStartsOn} />}</Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={send.isPending} disabled={!account}>{scheduleAt ? t('composer.scheduleSend') : t('composer.send')}</Button>
      </div>
    </form>
  );
}

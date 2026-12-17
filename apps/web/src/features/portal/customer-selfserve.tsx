'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Card, DateTimePicker, EmptyState, Input, Skeleton, Textarea } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { errMessage, usePortal } from './portal-context';
import { PortalApiError } from './portal-client';
import { Pill } from './portal-ui';

const label = 'flex flex-col gap-1.5 text-[13px] font-semibold';

/* ------------------------------------------------------------------ invoices */

type Invoice = { id: string; number: string | null; status: string; currency: string; totalMinor: string; balanceDueMinor: string; dueDate: string | null; payable: boolean };

/** The customer's own invoices; an invoice with a balance opens the payment page. */
export function InvoicesPage() {
  const t = useTranslations('portal.invoices');
  const p = usePortal();
  const f = useFormat();
  const list = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'invoices'], queryFn: () => p.get<{ data: Invoice[]; meta?: { available?: boolean } }>('/portal/invoices') });
  const pay = useMutation({
    mutationFn: (id: string) => p.send<{ data: { url: string } }>('POST', `/portal/invoices/${id}/pay`),
    onSuccess: (r) => { window.location.href = r.data.url; },
  });
  const money = (minor: string, currency: string) => f.money({ amountMinor: minor, currencyCode: currency });
  if (list.isLoading) return <Skeleton className="h-40" />;
  if (list.data?.meta?.available === false) return <Banner tone="info">{t('unavailable')}</Banner>;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {pay.error && <Banner tone="danger">{errMessage(pay.error, t('payFailed'))}</Banner>}
      {!list.data?.data.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col overflow-hidden rounded-xl ring-1 ring-ring">
          {list.data.data.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 border-b border-ring px-5 py-3.5 last:border-b-0">
              <span className="flex min-w-0 flex-1 flex-col"><span className="text-[15px] font-semibold">{i.number ?? t('draft')}</span><span className="text-[13px] text-slate">{i.dueDate ? t('due', { date: f.date(i.dueDate) }) : ''}</span></span>
              <Pill tone={i.status === 'PAID' ? 'green' : i.payable ? 'amber' : 'gray'}>{t(`status.${i.status}`)}</Pill>
              <span className="text-right tabular-nums"><span className="block text-[15px] font-semibold">{money(i.payable ? i.balanceDueMinor : i.totalMinor, i.currency)}</span>{i.payable && i.balanceDueMinor !== i.totalMinor ? <span className="text-[12px] text-slate">{t('ofTotal', { total: money(i.totalMinor, i.currency) })}</span> : null}</span>
              {i.payable ? <Button variant="primary" loading={pay.isPending && pay.variables === i.id} onClick={() => pay.mutate(i.id)}>{t('pay')}</Button> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- contact */

type Contact = { name: string; email: string; phone: string | null; linked: boolean };

export function ContactPage() {
  const t = useTranslations('portal.contact');
  const p = usePortal();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'contact'], queryFn: async () => (await p.get<{ data: Contact }>('/portal/contact')).data });
  const [name, setName] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => p.send('PATCH', '/portal/contact', { name: (name ?? q.data?.name ?? '').trim(), phone: (phone ?? q.data?.phone ?? '').trim() || null }),
    onSuccess: () => { setName(null); setPhone(null); void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal] }); },
  });
  if (!q.data) return <Skeleton className="h-40" />;
  const dirty = (name !== null && name !== q.data.name) || (phone !== null && phone !== (q.data.phone ?? ''));
  return (
    <div className="flex max-w-md flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {save.isSuccess && !dirty && <Banner tone="success">{t('saved')}</Banner>}
      {save.error && <Banner tone="danger">{errMessage(save.error, t('failed'))}</Banner>}
      <label className={label}>{t('name')}<Input value={name ?? q.data.name} onChange={(e) => setName(e.target.value)} /></label>
      <label className={label}>{t('email')}<Input value={q.data.email} readOnly /><span className="text-xs font-normal text-slate">{t('emailHint')}</span></label>
      <label className={label}>{t('phone')}<Input type="tel" value={phone ?? q.data.phone ?? ''} placeholder="+234 801 234 5678" onChange={(e) => setPhone(e.target.value)} />{!q.data.linked && <span className="text-xs font-normal text-slate">{t('notLinked')}</span>}</label>
      <Button variant="primary" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>{t('save')}</Button>
    </div>
  );
}

/* ------------------------------------------------------------------ callback */

type Callback = { id: string; phone: string; preferredAt: string | null; topic: string | null; status: string; createdAt: string };

export function CallbackPage() {
  const t = useTranslations('portal.callback');
  const p = usePortal();
  const f = useFormat();
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'callbacks'], queryFn: async () => (await p.get<{ data: Callback[] }>('/portal/callbacks')).data });
  const [phone, setPhone] = useState('');
  const [when, setWhen] = useState('');
  const [topic, setTopic] = useState('');
  const send = useMutation({
    mutationFn: () => p.send('POST', '/portal/callbacks', { phone: phone.trim(), ...(topic.trim() ? { topic: topic.trim() } : {}), ...(when ? { preferredAt: when } : {}) }),
    onSuccess: () => { setTopic(''); setWhen(''); void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, 'callbacks'] }); },
  });
  return (
    <div className="flex max-w-md flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="m-0 text-[14px] text-slate-strong">{t('intro')}</p>
      {send.isSuccess && <Banner tone="success">{t('requested')}</Banner>}
      {send.error && <Banner tone="danger">{errMessage(send.error, t('failed'))}</Banner>}
      <label className={label}>{t('phone')}<Input type="tel" value={phone} placeholder="+234 801 234 5678" onChange={(e) => setPhone(e.target.value)} /></label>
      <label className={label}>{t('when')}<DateTimePicker value={when || null} onValueChange={(v) => setWhen(v ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} /><span className="text-xs font-normal text-slate">{t('whenHint')}</span></label>
      <label className={label}>{t('topic')}<Textarea rows={3} value={topic} onChange={(e) => setTopic(e.target.value)} /></label>
      <Button variant="primary" loading={send.isPending} disabled={phone.trim().length < 7} onClick={() => send.mutate()}>{t('send')}</Button>
      {mine.data?.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[15px] font-semibold">{t('recent')}</h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {mine.data.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-xl px-4 py-3 ring-1 ring-ring">
                <span className="flex min-w-0 flex-1 flex-col"><span className="text-[14px] font-medium">{c.phone}</span><span className="text-[12px] text-slate">{c.preferredAt ? f.dateTime(c.preferredAt) : f.dateTime(c.createdAt)}</span></span>
                <Pill tone={c.status === 'done' ? 'green' : 'amber'}>{t(`status.${c.status}`)}</Pill>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------------- chat */

type ChatMessage = { id: string; from: 'visitor' | 'agent' | 'bot'; text: string | null };

async function chatFetch<T>(session: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1/public/webchat/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-webchat-session': session, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { data?: T; detail?: string };
  if (!res.ok) throw new PortalApiError(res.status, 'Chat', json.detail ?? 'Request failed');
  return json.data as T;
}

/** Live chat with an agent: the portal opens a session on the workspace's web chat channel, then talks to it directly. */
export function ChatPage() {
  const t = useTranslations('portal.chat');
  const p = usePortal();
  const status = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'chat'], queryFn: async () => (await p.get<{ data: { available: boolean } }>('/portal/chat')).data });
  const [session, setSession] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = (await p.send<{ data: { sessionToken: string; online: boolean } }>('POST', '/portal/chat/session')).data;
      setSession(r.sessionToken);
      setOnline(r.online);
    } catch (e) {
      setError(errMessage(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!session) return;
    let live = true;
    const tick = async () => {
      try {
        const r = await chatFetch<{ messages: ChatMessage[] }>(session, 'messages');
        if (live) setMessages(r.messages);
      } catch { /* the next poll tries again */ }
    };
    void tick();
    const id = setInterval(() => void tick(), 3000);
    return () => { live = false; clearInterval(id); };
  }, [session]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages.length]);

  const post = async () => {
    if (!session || !text.trim()) return;
    const body = text.trim();
    setText('');
    try {
      await chatFetch(session, 'messages', { text: body });
      setMessages((m) => [...m, { id: `local-${m.length}`, from: 'visitor', text: body }]);
    } catch (e) {
      setError(errMessage(e, t('failed')));
      setText(body);
    }
  };

  if (!status.data) return <Skeleton className="h-40" />;
  if (!status.data.available) return <Banner tone="info">{t('unavailable')}</Banner>;
  if (!session) {
    return (
      <div className="flex max-w-md flex-col gap-4">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="m-0 text-[14px] text-slate-strong">{t('intro')}</p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Button variant="primary" loading={busy} onClick={() => void start()}>{t('start')}</Button>
      </div>
    );
  }
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {!online && <Banner tone="info">{t('offline')}</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
      <Card className="flex h-[360px] flex-col gap-2 overflow-y-auto" aria-live="polite">
        {messages.length === 0 && <p className="m-0 text-[14px] text-slate">{t('empty')}</p>}
        {messages.map((m) => (
          <p key={m.id} className={`m-0 max-w-[80%] rounded-xl px-3 py-2 text-[14px] ${m.from === 'visitor' ? 'self-end bg-[var(--t-brand)] text-[var(--t-brand-ink)]' : 'self-start bg-surface-sunken text-ink'}`}>{m.text}</p>
        ))}
        <div ref={end} />
      </Card>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void post(); }}>
        <Input aria-label={t('message')} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('message')} />
        <Button variant="primary" type="submit" disabled={!text.trim()}>{t('sendMessage')}</Button>
      </form>
    </div>
  );
}

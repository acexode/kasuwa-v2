'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Badge, Button, Card, Chip, Input, Skeleton, Tag, Textarea, type TagColor } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useShortcut } from '@/shell/shortcuts';
import {
  inboxApi, useCanned, useConversation, useConversations, useInboxAction, useInboxStream, useMessages, usePanel,
  type Conversation, type Filter, type Message, type StatusTab, type Viewer,
} from './api';
import { cannedQuery, minutesUntil, moveSelection, selectionAfterRemoval, snoozePresets } from './keyboard';

const CHANNEL_COLOR: Record<string, TagColor> = { WHATSAPP: 'green', SMS: 'blue', WEBCHAT: 'purple', MESSENGER: 'teal', INSTAGRAM: 'pink', TELEGRAM: 'blue' };

function SlaChip({ c }: { c: Conversation }) {
  const t = useTranslations('inbox');
  const due = c.status === 'OPEN' ? minutesUntil(c.firstResponseDueAt ?? c.nextResponseDueAt, new Date()) : null;
  if (c.slaBreached) return <Badge tone="danger">{t('sla.breached')}</Badge>;
  if (due === null) return null;
  return <Badge tone={due < 5 ? 'danger' : 'neutral'}>{due < 0 ? t('sla.overdue') : t('sla.minutes', { count: due })}</Badge>;
}

function ConversationRow({ c, selected, checked, onSelect, onCheck }: { c: Conversation; selected: boolean; checked: boolean; onSelect: () => void; onCheck: (v: boolean) => void }) {
  const t = useTranslations('inbox');
  const f = useFormat();
  return (
    <li>
      <div className={`flex w-full items-start gap-2 border-b border-border p-3 text-left ${selected ? 'bg-surface-hover' : ''}`}>
        <input type="checkbox" aria-label={t('select', { name: c.personName ?? c.subject })} checked={checked} onChange={(e) => onCheck(e.target.checked)} className="mt-2" />
        <button type="button" className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={onSelect} aria-current={selected ? 'true' : undefined}>
          <Avatar name={c.personName ?? c.subject} size="sm" />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-center gap-2">
              <span className={`truncate text-sm ${c.unreadCount ? 'font-semibold' : ''}`}>{c.personName ?? c.subject}</span>
              {c.unreadCount > 0 && <Badge tone="primary">{c.unreadCount}</Badge>}
              <span className="ml-auto shrink-0 text-xs text-fg-muted">{c.lastMessageAt ? f.relative(c.lastMessageAt) : ''}</span>
            </span>
            <span className="truncate text-xs text-fg-muted">{c.lastMessagePreview}</span>
            <span className="flex flex-wrap items-center gap-1">
              <Tag color={CHANNEL_COLOR[c.channel] ?? 'gray'}>{t(`channel.${c.channel}`)}</Tag>
              {c.handledBy === 'BOT' && <Tag color="purple">{t('bot')}</Tag>}
              {c.assigneeName ? <span className="text-xs text-fg-muted">{c.assigneeName}</span> : <span className="text-xs text-fg-muted">{t('unassigned')}</span>}
              <SlaChip c={c} />
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}

function MessageBubble({ m }: { m: Message }) {
  const t = useTranslations('inbox');
  const f = useFormat();
  if (m.direction === 'INTERNAL') {
    return <div className="self-center rounded border border-border bg-tag-amber px-3 py-2 text-sm"><span className="font-medium">{t('note')}: </span>{m.body}</div>;
  }
  const mine = m.direction === 'OUT';
  return (
    <div className={`flex max-w-[75%] flex-col gap-1 ${mine ? 'self-end items-end' : 'self-start'}`}>
      <div className={`whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${mine ? 'bg-primary text-fg-on-primary' : 'bg-surface-hover'}`}>
        {m.body}
        {(m.media ?? []).map((x, i) => <div key={i} className="mt-1 text-xs underline">{x.filename ?? x.name ?? t('attachment')}</div>)}
      </div>
      <span className="text-xs text-fg-muted">{f.dateTime(m.createdAt)}{mine ? ` · ${t(`msgStatus.${m.status}`)}` : ''}{m.senderType === 'BOT' ? ` · ${t('bot')}` : ''}</span>
      {m.status === 'FAILED' && m.error && <span role="alert" className="text-xs text-danger">{m.error}</span>}
    </div>
  );
}

function Composer({ conv, viewers }: { conv: Conversation; viewers: Viewer[] }) {
  const t = useTranslations('inbox');
  const [draft, setDraft] = useState('');
  const [internal, setInternal] = useState(false);
  const canned = useCanned();
  const q = cannedQuery(draft);
  const matches = useMemo(() => (q === null ? [] : (canned.data ?? []).filter((c) => (c.shortcut ?? '').toLowerCase().startsWith(q) || c.name.toLowerCase().includes(q)).slice(0, 5)), [q, canned.data]);
  const send = useInboxAction(async (text: string) => (internal ? inboxApi.note(conv.id, text) : inboxApi.reply(conv.id, { text })), { onDone: () => setDraft('') });
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const others = viewers.filter((v) => v.state === 'typing');
  const closed = conv.windowOpen === false && !internal;

  const onChange = (v: string) => {
    setDraft(v);
    if (typingTimer.current) clearTimeout(typingTimer.current);
    void inboxApi.presence(conv.id, 'typing').catch(() => undefined);
    typingTimer.current = setTimeout(() => void inboxApi.presence(conv.id, 'viewing').catch(() => undefined), 4000);
  };
  const pick = async (id: string) => setDraft((await inboxApi.render(conv.id, id)).data.text);

  return (
    <div className="flex flex-col gap-2 border-t border-border p-3">
      {others.length > 0 && <div role="status" className="text-xs text-fg-muted">{t('collision.typing', { name: others.map((o) => o.name).join(', ') })}</div>}
      {closed && <div role="alert" className="text-sm text-fg-muted">{t('windowClosed')}</div>}
      {matches.length > 0 && (
        <ul className="rounded border border-border bg-surface text-sm" aria-label={t('canned.title')}>
          {matches.map((c) => <li key={c.id}><button type="button" className="w-full p-2 text-left hover:bg-surface-hover" onClick={() => void pick(c.id)}><span className="font-medium">/{c.shortcut ?? c.name}</span> <span className="text-fg-muted">{c.body.slice(0, 60)}</span></button></li>)}
        </ul>
      )}
      <Textarea aria-label={t('composer')} placeholder={internal ? t('notePlaceholder') : t('placeholder')} value={draft} rows={3} disabled={closed}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && draft.trim()) send.mutate(draft.trim()); }} />
      <div className="flex items-center gap-2">
        <Chip selected={internal} onClick={() => setInternal((v) => !v)}>{t('internalNote')}</Chip>
        <span className="text-xs text-fg-muted">{t('sendHint')}</span>
        <Button className="ml-auto" variant="primary" disabled={!draft.trim() || closed || send.isPending} onClick={() => send.mutate(draft.trim())}>{internal ? t('addNote') : t('send')}</Button>
      </div>
    </div>
  );
}

function ContactPanel({ id }: { id: string }) {
  const t = useTranslations('inbox');
  const panel = usePanel(id);
  const p = panel.data;
  if (panel.isLoading) return <Skeleton className="m-3 h-32" />;
  return (
    <aside className="flex flex-col gap-3 p-3 text-sm" aria-label={t('panel.title')}>
      <h2 className="text-md font-semibold">{t('panel.title')}</h2>
      {p?.person ? (
        <div className="flex flex-col gap-1">
          <a className="font-medium underline" href={`/${getTenant()}/objects/person/${p.person.id}`}>{[p.person.firstName, p.person.lastName].filter(Boolean).join(' ')}</a>
          {p.person.jobTitle && <span className="text-fg-muted">{p.person.jobTitle}</span>}
          {p.person.company && <span>{p.person.company.name}</span>}
          {p.person.email && <span>{p.person.email}</span>}
          {p.person.phone && <span>{p.person.phone}</span>}
        </div>
      ) : <p className="text-fg-muted">{t('panel.unknown', { address: p?.address ?? '' })}</p>}
      {(p?.openDeals.length ?? 0) > 0 && (
        <div><h3 className="font-medium">{t('panel.deals')}</h3><ul>{p!.openDeals.map((d) => <li key={d.id}>{d.name} <Tag>{d.stage}</Tag></li>)}</ul></div>
      )}
      {(p?.otherConversations.length ?? 0) > 0 && (
        <div><h3 className="font-medium">{t('panel.other')}</h3><ul>{p!.otherConversations.map((c) => <li key={c.id}><Tag color={CHANNEL_COLOR[c.channel] ?? 'gray'}>{t(`channel.${c.channel}`)}</Tag> {c.lastMessagePreview}</li>)}</ul></div>
      )}
    </aside>
  );
}

function Thread({ id, viewers, onClosed }: { id: string; viewers: Viewer[]; onClosed: (id: string) => void }) {
  const t = useTranslations('inbox');
  const conv = useConversation(id);
  const messages = useMessages(id);
  const end = useRef<HTMLDivElement>(null);
  const done = useInboxAction((status: StatusTab) => inboxApi.status(id, status), { onDone: () => onClosed(id) });
  useEffect(() => { void inboxApi.read(id).catch(() => undefined); }, [id, messages.data?.length]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages.data?.length]);
  const c = conv.data;
  const others = viewers.filter((v) => v.state === 'viewing');
  if (!c) return <Skeleton className="m-4 h-64" />;
  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t('thread')}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <h2 className="text-md font-semibold">{c.personName ?? c.subject}</h2>
        <Tag color={CHANNEL_COLOR[c.channel] ?? 'gray'}>{t(`channel.${c.channel}`)}</Tag>
        <SlaChip c={c} />
        <span className="ml-auto flex gap-2">
          {c.status !== 'DONE' ? <Button size="sm" onClick={() => done.mutate('DONE')}>{t('done')}</Button> : <Button size="sm" onClick={() => done.mutate('OPEN')}>{t('reopen')}</Button>}
          <SnoozeMenu id={id} onSnoozed={onClosed} />
        </span>
      </header>
      {others.length > 0 && <div role="status" className="border-b border-border bg-tag-amber px-3 py-1 text-xs">{t('collision.viewing', { name: others.map((o) => o.name).join(', ') })}</div>}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
        {messages.isLoading ? <Skeleton className="h-24" /> : (messages.data ?? []).map((m) => <MessageBubble key={m.id} m={m} />)}
        <div ref={end} />
      </div>
      <Composer conv={c} viewers={viewers} />
    </section>
  );
}

function SnoozeMenu({ id, onSnoozed }: { id: string; onSnoozed: (id: string) => void }) {
  const t = useTranslations('inbox');
  const [open, setOpen] = useState(false);
  const snooze = useInboxAction((at: string) => inboxApi.status(id, 'SNOOZED', at), { onDone: () => { setOpen(false); onSnoozed(id); } });
  return (
    <span className="relative">
      <Button size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{t('snooze')}</Button>
      {open && (
        <Card className="absolute right-0 z-10 mt-1 flex w-44 flex-col p-1">
          {snoozePresets(new Date()).map((p) => <Button key={p.id} size="sm" variant="ghost" onClick={() => snooze.mutate(p.at)}>{t(`snoozeOptions.${p.id}`)}</Button>)}
        </Card>
      )}
    </span>
  );
}

export function InboxPage() {
  const t = useTranslations('inbox');
  const [filter, setFilter] = useState<Filter>('all');
  const [status, setStatus] = useState<StatusTab>('OPEN');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [presence, setPresence] = useState<Record<string, Viewer[]>>({});
  const { state } = useAuth();
  const myMemberId = state.me?.memberships.find((m) => m.slug === getTenant())?.memberId;
  const list = useConversations(filter, status, q);
  const ids = useMemo(() => (list.data ?? []).map((c) => c.id), [list.data]);
  const onPresence = useCallback((cid: string, v: Viewer[]) => setPresence((p) => ({ ...p, [cid]: v })), []);
  useInboxStream(onPresence);

  // Tell colleagues which thread we are looking at; heartbeat keeps the entry fresh and `left` clears it.
  useEffect(() => {
    if (!selected) return;
    const id = selected;
    void inboxApi.presence(id, 'viewing').catch(() => undefined);
    const beat = setInterval(() => void inboxApi.presence(id, 'viewing').catch(() => undefined), 10_000);
    return () => { clearInterval(beat); void inboxApi.presence(id, 'left').catch(() => undefined); };
  }, [selected]);

  const afterClose = useCallback((id: string) => setSelected(selectionAfterRemoval(ids, id)), [ids]);
  const done = useInboxAction((id: string) => inboxApi.status(id, 'DONE'));
  const bulk = useInboxAction((v: { action: 'status' | 'priority'; extra: Record<string, unknown> }) => inboxApi.bulk([...checked], v.action, v.extra), { success: t('bulk.done'), onDone: () => setChecked(new Set()) });

  useShortcut('j', () => setSelected((s) => moveSelection(ids, s, 1)), { description: t('keys.next'), scope: 'global' });
  useShortcut('k', () => setSelected((s) => moveSelection(ids, s, -1)), { description: t('keys.prev'), scope: 'global' });
  useShortcut('e', () => { if (selected) { const id = selected; done.mutate(id, { onSuccess: () => afterClose(id) }); } }, { description: t('keys.done'), scope: 'global' });

  const filters: [Filter, string][] = [['all', t('filters.all')], ['mine', t('filters.mine')], ['unassigned', t('filters.unassigned')], ['mentions', t('filters.mentions')]];
  const tabs: [StatusTab, string][] = [['OPEN', t('status.OPEN')], ['SNOOZED', t('status.SNOOZED')], ['DONE', t('status.DONE')]];

  return (
    <div className="flex h-[calc(100vh-3rem)] min-h-0">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <div className="flex w-80 shrink-0 flex-col border-r border-border" aria-label={t('list')}>
        <div className="flex flex-col gap-2 border-b border-border p-3">
          <Input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="flex flex-wrap gap-1">{filters.map(([v, l]) => <Chip key={v} selected={filter === v} onClick={() => setFilter(v)}>{l}</Chip>)}</div>
          <div className="flex gap-1">{tabs.map(([v, l]) => <Chip key={v} selected={status === v} onClick={() => setStatus(v)}>{l}</Chip>)}</div>
        </div>
        {checked.size > 0 && (
          <div className="flex items-center gap-2 border-b border-border bg-surface-hover p-2 text-sm" role="toolbar" aria-label={t('bulk.title')}>
            <span>{t('bulk.selected', { count: checked.size })}</span>
            <Button size="sm" onClick={() => bulk.mutate({ action: 'status', extra: { status: 'DONE' } })}>{t('done')}</Button>
            <Button size="sm" onClick={() => bulk.mutate({ action: 'priority', extra: { priority: 'HIGH' } })}>{t('bulk.high')}</Button>
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-auto">
          {list.isLoading ? <Skeleton className="m-3 h-20" /> : (list.data ?? []).length === 0 ? <li className="p-6 text-center text-sm text-fg-muted">{t('empty')}</li>
            : (list.data ?? []).map((c) => (
              <ConversationRow key={c.id} c={c} selected={selected === c.id} checked={checked.has(c.id)} onSelect={() => setSelected(c.id)}
                onCheck={(v) => setChecked((s) => { const n = new Set(s); if (v) n.add(c.id); else n.delete(c.id); return n; })} />
            ))}
        </ul>
      </div>
      {selected ? (
        <>
          <Thread id={selected} viewers={(presence[selected] ?? []).filter((v) => v.memberId !== myMemberId)} onClosed={afterClose} />
          <div className="hidden w-72 shrink-0 overflow-auto border-l border-border lg:block"><ContactPanel id={selected} /></div>
        </>
      ) : <div className="flex flex-1 items-center justify-center text-fg-muted">{t('pick')}</div>}
    </div>
  );
}

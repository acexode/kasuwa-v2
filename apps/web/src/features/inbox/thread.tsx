'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KbdChip,
  AssignIcon, AttachIcon, ChatbotsIcon, CheckIcon, ChevronDownIcon, ClockIcon, EmojiIcon, FileIcon, ImageIcon, LockIcon, ReadIcon,
  ResolveIcon, WarningIcon, SearchIcon, SentIcon, Skeleton, TemplatesIcon, UssdIcon, cn,
} from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import { usePreferences } from '@/lib/preferences';
import { useConfirm } from '@/shell/confirm';
import { useOnline } from '@/features/offline/offline-api';
import {
  inboxApi, useCanned, useConversation, useInboxAction, useMessages, useTemplates,
  type Conversation, type Message, type StatusTab, type Template, type Viewer,
} from './api';
import { CHANNEL_ICON, Eyebrow, Kbd, WINDOW_MS, dayLabel, initials, remaining, useNow } from './parts';
import { cannedQuery, snoozePresets } from './keyboard';

const ghostBtn = 'inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-ring-control bg-surface px-2.5 text-[13px] font-medium text-ink hover:bg-surface-sunken';

/** Time left in the WhatsApp service window, from the customer's last inbound message. */
export function windowState(c: Conversation, messages: Message[] | undefined, now: number): { open: boolean; leftMs: number | null } | null {
  if (c.channel !== 'WHATSAPP') return null;
  const lastIn = [...(messages ?? [])].reverse().find((m) => m.direction === 'IN');
  const leftMs = lastIn ? new Date(lastIn.createdAt).getTime() + WINDOW_MS - now : null;
  const open = c.windowOpen ?? (leftMs === null ? true : leftMs > 0);
  return { open, leftMs };
}

function Bubble({ m, c, meId, meName }: { m: Message; c: Conversation; meId: string | undefined; meName: string }) {
  const t = useTranslations('inbox');
  const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (m.direction === 'INTERNAL') {
    return (
      <div className="my-0.5 flex flex-col gap-1 self-stretch rounded-r-[8px] bg-champagne-tint px-3 py-2 shadow-[inset_2px_0_0_var(--k-champagne)]">
        <span className="flex items-center gap-2 text-[12px] text-champagne-text">
          <strong className="text-[11px] font-bold tracking-[0.06em]">{t('noteLabel')}</strong>
          <span className="text-slate-strong">{t('noteMeta', { name: m.senderMemberId && m.senderMemberId === meId ? meName : t('agent'), time })}</span>
        </span>
        <span className="whitespace-pre-wrap text-[14px] leading-[1.55]">{m.body}</span>
      </div>
    );
  }
  if (m.kind === 'USSD') return <UssdCard m={m} time={time} />;
  const out = m.direction === 'OUT';
  const bot = m.senderType === 'BOT';
  const name = out ? (bot ? t('bot') : m.senderMemberId && m.senderMemberId === meId ? meName : t('agent')) : (c.personName ?? c.subject);
  const failed = m.status === 'FAILED';
  const read = m.status === 'READ';
  const sent = ['SENT', 'DELIVERED'].includes(m.status);
  return (
    <div className={cn('flex max-w-[78%] flex-col gap-[3px]', out ? 'self-end' : 'self-start')}>
      <span className={cn('flex items-center gap-1.5 text-[12px] text-slate', out && 'justify-end')}>
        {bot && <ChatbotsIcon size={14} aria-label={t('bot')} className="text-slate" />}
        <span className="font-medium text-slate-strong">{name}</span>
        <span>{time}</span>
        {out && read && <ReadIcon size={14} aria-label={t('msgStatus.READ')} className="text-jade-text" />}
        {out && sent && <SentIcon size={14} aria-label={t(`msgStatus.${m.status}`)} className="text-slate" />}
        {out && failed && (
          <span className="inline-flex items-center gap-1 font-medium text-status-critical-text"><WarningIcon size={12} aria-hidden />{t('notSent')}</span>
        )}
      </span>
      <div className={cn('whitespace-pre-wrap py-0.5 pl-3 text-[14px] leading-[1.55] text-ink', out ? 'shadow-[inset_2px_0_0_var(--k-jade)]' : 'shadow-[inset_2px_0_0_var(--k-ring-control)]')}>
        {m.body}
      </div>
      {(m.media ?? []).map((x, i) => {
        const label = x.filename ?? x.name ?? t('attachment');
        const Glyph = /\.(jpe?g|png|gif|webp)$/i.test(label) ? ImageIcon : FileIcon;
        return (
          <div key={i} className="ml-3 mt-1 flex h-9 max-w-[340px] items-center gap-2.5 rounded-[8px] pl-2 pr-1.5 shadow-[inset_0_0_0_1px_var(--k-divider)]">
            <Glyph size={16} aria-hidden className="text-slate-strong" />
            <span className="min-w-0 flex-1 truncate text-[13px]">{label}</span>
          </div>
        );
      })}
      {failed && m.error && <span role="alert" className="pl-3 text-[12px] text-status-critical-text">{m.error}</span>}
    </div>
  );
}

/** One USSD session in the thread: the menu path the customer took, then how it ended. */
function UssdCard({ m, time }: { m: Message; time: string }) {
  const t = useTranslations('inbox');
  const steps = (m.body ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-1.5 self-stretch rounded-[8px] bg-surface-sunken px-3 py-2 shadow-[inset_0_0_0_1px_var(--k-divider)]">
      <span className="flex items-center gap-2 text-[12px] text-slate">
        <UssdIcon size={14} aria-hidden className="text-slate-strong" />
        <span className="font-medium text-slate-strong">{t('ussdSession')}</span>
        <span>{time}</span>
      </span>
      <ol className="flex flex-col gap-0.5 font-mono text-[12.5px] text-ink">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </div>
  );
}

function DayDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="h-px flex-1 bg-divider" />
      <Eyebrow>{label}</Eyebrow>
      <span className="h-px flex-1 bg-divider" />
    </div>
  );
}

function TemplatePicker({ conv, onClose, onSent }: { conv: Conversation; onClose: () => void; onSent: () => void }) {
  const t = useTranslations('inbox');
  const confirm = useConfirm();
  const { confirmTemplate } = usePreferences();
  const list = useTemplates(conv.channel);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [vars, setVars] = useState<string[]>([]);
  const items = useMemo(() => (list.data ?? []).filter((x) => x.status === 'APPROVED' && x.name.toLowerCase().includes(q.toLowerCase())), [list.data, q]);
  const tpl: Template | undefined = items[Math.min(sel, items.length - 1)];
  const body = tpl ? templateBody(tpl) : '';
  const slots = useMemo(() => [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((x) => Number(x[1])))].sort((a, b) => a - b), [body]);
  useEffect(() => setVars([]), [tpl?.id]);
  const preview = body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => vars[Number(n) - 1] || `{{${n}}}`);
  const send = useInboxAction(() => inboxApi.reply(conv.id, { template: { name: tpl!.name, language: tpl!.language, variables: slots.map((n) => vars[n - 1] ?? '') } }), { onDone: onSent });
  const canSend = !!tpl && slots.every((n) => (vars[n - 1] ?? '').trim()) && !send.isPending;
  // App preferences > "Confirm before sending a WhatsApp template".
  const submit = async () => {
    if (confirmTemplate && !(await confirm({ title: t('tpl.confirmTitle'), description: t('tpl.confirmBody', { name: tpl?.name ?? '' }), confirmLabel: t('tpl.send') }))) return;
    send.mutate(undefined);
  };
  return (
    <div
      role="dialog"
      aria-label={t('tpl.title')}
      className="absolute inset-x-4 bottom-[calc(100%-4px)] z-[3] grid grid-cols-[260px_minmax(0,1fr)] overflow-hidden rounded-[12px] bg-surface shadow-[0_0_0_1px_var(--k-ring),var(--k-shadow-overlay)]"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
        if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canSend) void submit();
      }}
    >
      <div className="flex flex-col gap-0.5 border-r border-divider p-2">
        <label className="mb-1 flex h-[30px] items-center gap-2 rounded-[7px] px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
          <SearchIcon size={14} aria-hidden className="text-slate" />
          <input autoFocus aria-label={t('tpl.search')} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} className="min-w-0 flex-1 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-focus" />
        </label>
        {items.map((x, i) => (
          <button key={x.id} type="button" onClick={() => setSel(i)} className={cn('flex h-[34px] items-center gap-2 rounded-[6px] px-2 text-left text-[13px]', tpl?.id === x.id && 'bg-divider')}>
            <span className={cn('truncate font-mono text-[12.5px]', tpl?.id === x.id && 'font-semibold')}>{x.name}</span>
            <span className="ml-auto whitespace-nowrap text-[12px] text-slate">{x.category.charAt(0) + x.category.slice(1).toLowerCase()} · {x.language.toUpperCase()}</span>
          </button>
        ))}
        <span className="mt-1.5 px-2 text-[12px] text-slate">{t('tpl.onlyApproved')}</span>
      </div>
      <div className="flex flex-col gap-2 px-3.5 py-3">
        {tpl ? (
          <>
            <span className="flex items-center gap-2 text-[12.5px] font-semibold text-jade-text"><CheckIcon size={14} aria-hidden />{t('tpl.approved', { category: tpl.category.charAt(0) + tpl.category.slice(1).toLowerCase() })}</span>
            {slots.map((n) => (
              <div key={n} className="grid grid-cols-[34px_minmax(0,1fr)] items-center gap-2">
                <span className="font-mono text-[12px] text-slate">{`{{${n}}}`}</span>
                <input aria-label={t('tpl.slot', { n })} value={vars[n - 1] ?? ''} onChange={(e) => setVars((v) => { const x = [...v]; x[n - 1] = e.target.value; return x; })}
                  className="h-[30px] rounded-[8px] bg-transparent px-2.5 text-[13px] tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]" />
              </div>
            ))}
            <div className="whitespace-pre-wrap rounded-[8px] bg-surface-sunken px-2.5 py-2 text-[13px] leading-[1.5]">{preview}</div>
            <span className="text-[12px] text-slate"><Kbd>↑</Kbd> <Kbd>↓</Kbd> {t('tpl.template')} · <Kbd>⌘↵</Kbd> {t('send')}</span>
            <button type="button" disabled={!canSend} onClick={() => void submit()} className="sr-only">{t('tpl.send')}</button>
          </>
        ) : <span className="text-[13px] text-slate">{t('tpl.none')}</span>}
      </div>
    </div>
  );
}

const templateBody = (tpl: Template): string => {
  const parts = Array.isArray(tpl.components) ? (tpl.components as { type?: string; text?: string }[]) : [];
  return parts.find((p) => p.type?.toUpperCase() === 'BODY')?.text ?? '';
};

export function Composer({ conv, viewers, closed }: { conv: Conversation; viewers: Viewer[]; closed: boolean }) {
  const t = useTranslations('inbox');
  const online = useOnline();
  const [draft, setDraft] = useState('');
  const [internal, setInternal] = useState(false);
  const [picker, setPicker] = useState(false);
  const canned = useCanned();
  const q = cannedQuery(draft);
  const matches = useMemo(() => (q === null ? [] : (canned.data ?? []).filter((c) => (c.shortcut ?? '').toLowerCase().startsWith(q) || c.name.toLowerCase().includes(q)).slice(0, 5)), [q, canned.data]);
  const send = useInboxAction(async (text: string) => (internal ? inboxApi.note(conv.id, text) : inboxApi.reply(conv.id, { text })), { onDone: () => setDraft('') });
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const others = viewers.filter((v) => v.state === 'typing');
  const textOff = closed && !internal;
  const Chan = CHANNEL_ICON[conv.channel] ?? CHANNEL_ICON.WEBCHAT!;
  const chars = draft.length;
  const sms = conv.channel === 'SMS';

  const onChange = (v: string) => {
    setDraft(v);
    if (typingTimer.current) clearTimeout(typingTimer.current);
    void inboxApi.presence(conv.id, 'typing').catch(() => undefined);
    typingTimer.current = setTimeout(() => void inboxApi.presence(conv.id, 'viewing').catch(() => undefined), 4000);
  };
  const pick = async (id: string) => setDraft((await inboxApi.render(conv.id, id)).data.text);
  const channelName = t(`channel.${conv.channel}`);
  const sendLabel = internal ? t('addNote') : textOff ? t('tpl.send') : online ? t('send') : t('queueReply');

  return (
    <div className="relative flex-none border-t border-divider pt-2.5">
      {picker && <TemplatePicker conv={conv} onClose={() => setPicker(false)} onSent={() => setPicker(false)} />}
      {others.length > 0 && <div role="status" className="px-4 pb-2 text-[12px] text-slate">{t('collision.typing', { name: others.map((o) => o.name).join(', ') })}</div>}
      {matches.length > 0 && (
        <ul className="mx-4 mb-2 rounded-[8px] bg-surface text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)]" aria-label={t('canned.title')}>
          {matches.map((c) => <li key={c.id}><button type="button" className="w-full p-2 text-left hover:bg-surface-sunken" onClick={() => void pick(c.id)}><span className="font-medium">/{c.shortcut ?? c.name}</span> <span className="text-slate">{c.body.slice(0, 60)}</span></button></li>)}
        </ul>
      )}
      <div className={cn('mx-4 mb-3.5 flex flex-col rounded-[12px]', internal ? 'bg-champagne-tint shadow-[inset_0_0_0_1.5px_var(--k-champagne)]' : cn('bg-surface', textOff ? 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-jade)]'))}>
        <div className="flex items-center gap-1.5 border-b border-divider px-2 py-1.5">
          <button type="button" aria-haspopup="listbox" title={`${t('switchChannel')} · ⌘⇧C`} className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-ring-control bg-surface px-2 text-[13px] font-medium text-ink">
            <Chan size={14} aria-hidden />{channelName}<ChevronDownIcon size={12} aria-hidden />
          </button>
          <span className="mx-0.5 h-[18px] w-px bg-divider" />
          <button type="button" aria-pressed={!internal} onClick={() => setInternal(false)} className={cn('h-7 rounded-[7px] px-2.5 text-[13px]', internal ? 'font-medium text-slate-strong' : 'bg-divider font-semibold text-ink')}>{t('composer')}</button>
          <button type="button" aria-pressed={internal} onClick={() => setInternal(true)} className={cn('h-7 rounded-[7px] px-2.5 text-[13px]', internal ? 'font-semibold text-champagne-text' : 'font-medium text-slate-strong')}>{t('internalNote')}</button>
          <span className="flex-1" />
          {textOff && <span className="text-[12px] font-medium text-champagne-text">{t('templatesOnly')}</span>}
        </div>
        {textOff ? (
          <div className="min-h-12 px-3 py-2.5 text-[14px] leading-[1.55] text-slate">{t('freeTextOff')} (<Kbd>⌘⇧T</Kbd>).</div>
        ) : (
          <textarea
            aria-label={t('composer')}
            placeholder={internal ? t('notePlaceholder') : t('placeholder', { channel: channelName })}
            value={draft}
            rows={2}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && draft.trim()) send.mutate(draft.trim()); }}
            className="min-h-12 resize-none bg-transparent px-3 py-2.5 text-[14px] leading-[1.55] text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate"
          />
        )}
        <div className="flex items-center gap-0.5 px-2 pb-2 pt-1">
          {[
            { Ic: EmojiIcon, label: t('emoji'), key: '⌘E' },
            { Ic: AttachIcon, label: t('attach'), key: '⌘⇧U' },
          ].map(({ Ic, label, key }) => (
            <button key={label} type="button" aria-label={`${label} · ${key}`} title={`${label} · ${key}`} className="flex size-[30px] items-center justify-center rounded-[7px] text-slate-strong hover:bg-surface-sunken"><Ic size={16} aria-hidden /></button>
          ))}
          <button type="button" aria-label={`${t('templates')} · ⌘⇧T`} title={`${t('templates')} · ⌘⇧T`} aria-expanded={picker} onClick={() => setPicker((v) => !v)} className="flex size-[30px] items-center justify-center rounded-[7px] text-slate-strong hover:bg-surface-sunken"><TemplatesIcon size={16} aria-hidden /></button>
          <span className="ml-1 text-[12px] text-slate"><Kbd>/</Kbd> {t('canned')}</span>
          {!online && <span className="ml-3 text-[12px] text-slate">{t('queuedHint')}</span>}
          <span className="flex-1" />
          {sms && !internal && <span className="mr-2.5 font-mono text-[12px] text-slate">{chars}/{chars <= 160 ? 160 : Math.ceil(chars / 153) * 153} · {t('smsCount', { count: Math.max(1, chars <= 160 ? 1 : Math.ceil(chars / 153)) })}</span>}
          <button
            type="button"
            disabled={textOff ? !picker : !draft.trim() || send.isPending}
            onClick={() => (textOff ? setPicker(true) : send.mutate(draft.trim()))}
            className={cn('inline-flex h-8 items-center gap-2 rounded-[10px] px-3 text-[13.5px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:opacity-60', internal ? 'bg-ink' : 'bg-jade')}
          >
            {sendLabel}<KbdChip tone="onPrimary">⌘↵</KbdChip>
          </button>
        </div>
      </div>
    </div>
  );
}

function SnoozeMenu({ id, onSnoozed }: { id: string; onSnoozed: (id: string) => void }) {
  const t = useTranslations('inbox');
  const [open, setOpen] = useState(false);
  const snooze = useInboxAction((at: string) => inboxApi.status(id, 'SNOOZED', at), { onDone: () => { setOpen(false); onSnoozed(id); } });
  return (
    <span className="relative">
      <button type="button" title={`${t('snooze')} · H`} aria-expanded={open} onClick={() => setOpen((v) => !v)} className={ghostBtn}>
        <ClockIcon size={14} aria-hidden />{t('snooze')}<span className="font-mono text-[11px] text-slate">H</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-10 mt-1 flex w-44 flex-col rounded-[8px] bg-surface p-1 shadow-[0_0_0_1px_var(--k-ring),var(--k-shadow-overlay)]">
          {snoozePresets(new Date()).map((p) => <button key={p.id} role="menuitem" type="button" className="h-8 rounded-[6px] px-2 text-left text-[13px] hover:bg-surface-sunken" onClick={() => snooze.mutate(p.at)}>{t(`snoozeOptions.${p.id}`)}</button>)}
        </div>
      )}
    </span>
  );
}

export function Thread({ id, viewers, onClosed }: { id: string; viewers: Viewer[]; onClosed: (id: string) => void }) {
  const t = useTranslations('inbox');
  const { state } = useAuth();
  const me = state.me;
  const conv = useConversation(id);
  const messages = useMessages(id);
  const now = useNow(30_000);
  const online = useOnline();
  const end = useRef<HTMLDivElement>(null);
  const done = useInboxAction((status: StatusTab) => inboxApi.status(id, status), { onDone: () => onClosed(id) });
  const assignMe = useInboxAction((memberId: string) => inboxApi.assign(id, { memberId }));
  useEffect(() => { void inboxApi.read(id).catch(() => undefined); }, [id, messages.data?.length]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages.data?.length]);
  const c = conv.data;
  if (!c) return <Skeleton className="m-4 h-64" />;
  const memberId = me?.memberships.find((m) => m.memberId)?.memberId;
  const meName = me?.user.name ?? t('agent');
  const win = windowState(c, messages.data, now);
  const closed = win ? !win.open : false;
  const others = viewers.filter((v) => v.state === 'viewing');
  const Chan = CHANNEL_ICON[c.channel] ?? CHANNEL_ICON.WEBCHAT!;
  const name = c.personName ?? c.subject;
  const log = messages.data ?? [];
  let lastDay = '';

  return (
    <section className="flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label={t('thread')}>
      <div className="flex min-h-14 flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-ring px-4 py-2.5 pl-5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong">{initials(name)}</span>
            <h2 className="whitespace-nowrap text-[15px] font-semibold">{name}</h2>
          </span>
          <span className="flex items-center gap-1.5 whitespace-nowrap pl-8 text-[12.5px] text-slate-strong">
            <Chan size={14} aria-hidden />{t(`channel.${c.channel}`)}{c.contactAddress ? <> · <span className="tabular-nums">{c.contactAddress}</span></> : null}
          </span>
        </div>
        {win && (
          <span
            title={t('windowHint')}
            className={cn('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[12.5px]', closed ? 'bg-champagne-tint font-semibold text-champagne-text' : 'bg-divider font-medium text-slate-strong')}
          >
            {closed ? <LockIcon size={14} aria-hidden /> : <ClockIcon size={14} aria-hidden />}
            {closed ? t('windowClosedPill') : win.leftMs === null ? t('windowOpenPill') : t(online ? 'windowLeft' : 'windowLeftApprox', { time: remaining(win.leftMs) })}
          </span>
        )}
        <span className="flex-1" />
        <div className="flex gap-1.5">
          <button type="button" title={`${t('assign')} · ⇧A`} disabled={!memberId} onClick={() => memberId && assignMe.mutate(memberId)} className={ghostBtn}>
            <AssignIcon size={14} aria-hidden />{t('assign')}<span className="font-mono text-[11px] text-slate">⇧A</span>
          </button>
          <SnoozeMenu id={id} onSnoozed={onClosed} />
          <button type="button" title={`${c.status === 'DONE' ? t('reopen') : t('resolve')} · E`} onClick={() => done.mutate(c.status === 'DONE' ? 'OPEN' : 'DONE')} className={ghostBtn}>
            <ResolveIcon size={14} aria-hidden />{c.status === 'DONE' ? t('reopen') : t('resolve')}<span className="font-mono text-[11px] text-slate">E</span>
          </button>
        </div>
      </div>
      {others.length > 0 && <div role="status" className="border-b border-divider bg-champagne-tint px-5 py-1 text-[12px] text-champagne-text">{t('collision.viewing', { name: others.map((o) => o.name).join(', ') })}</div>}
      <div role="log" aria-label={t('messages')} className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-auto px-5 py-4">
        <div className="flex-1" />
        {messages.isLoading ? <Skeleton className="h-24" /> : log.map((m) => {
          const day = dayLabel(m.createdAt, now);
          const divider = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id} className="contents">
              {divider && <DayDivider label={t(`day.${day}`)} />}
              <Bubble m={m} c={c} meId={memberId} meName={meName} />
            </div>
          );
        })}
        {closed && (
          <div className="inline-flex items-center gap-2 self-center rounded-[8px] bg-champagne-tint px-2.5 py-1.5 text-[12.5px] font-medium text-champagne-text">
            <LockIcon size={14} aria-hidden />
            <span role="alert">{t('windowClosedNote', { name })}</span>
          </div>
        )}
        <div ref={end} />
      </div>
      <Composer conv={c} viewers={viewers} closed={closed} />
    </section>
  );
}

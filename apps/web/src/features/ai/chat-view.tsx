'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FilePlus2, Filter as FilterIcon, ListChecks, Mic, Pencil, Plus, RotateCw, Search, Send, Share2, Sparkles, SquarePen, Trash2, Users, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Banner, Button, Card, Chip, DropdownMenu, IconButton, Input, Textarea, toast } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { Filter } from '@/lib/contracts';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { aiKeys, useAiStatus, useSkills, useThreads, type AiStatus, type Skill } from './api';
import { getFilterApplier, useLiveAiContext, type AiSelectionContext, type AiViewContext } from './context';
import { groupThreads } from './history';
import { suggestionsFor, type SuggestionKey } from './suggestions';
import { useVoiceInput } from './voice';
import { addUser, applyEvent, fromStored, type ChatItem, type PendingApproval, type ServerEvent, type StoredMessage } from './chat-state';
import { streamSse } from './sse';

type Mention = { object: string; id: string; label: string };

const MENTION_OBJECTS: Array<{ object: string; filter: (q: string) => unknown }> = [
  { object: 'person', filter: (q) => ({ or: [{ 'name.firstName': { contains: q } }, { 'name.lastName': { contains: q } }] }) },
  { object: 'company', filter: (q) => ({ name: { contains: q } }) },
  { object: 'opportunity', filter: (q) => ({ name: { contains: q } }) },
];

function labelOf(rec: Record<string, unknown>): string {
  const n = rec.name;
  if (n && typeof n === 'object') {
    const f = n as { firstName?: string; lastName?: string };
    return [f.firstName, f.lastName].filter(Boolean).join(' ');
  }
  return String(n ?? rec.title ?? rec.id ?? '');
}

/** Typing after "@" suggests skills (always) and records (2+ characters). */
function useMentionSuggestions(query: string | null, skills: Skill[]) {
  const records = useQuery({
    queryKey: ['ai', 'mention', query],
    enabled: query !== null && query.length >= 2,
    queryFn: async () => {
      const out: Mention[] = [];
      for (const o of MENTION_OBJECTS) {
        try {
          const r = await api.post<ListResponse<Record<string, unknown>>>(`/records/${o.object}/query`, { filter: o.filter(query ?? ''), limit: 4 });
          for (const rec of r.data) out.push({ object: o.object, id: String(rec.id), label: labelOf(rec) });
        } catch {
          // object not readable: skip
        }
      }
      return out;
    },
  });
  const q = (query ?? '').toLowerCase();
  const skillMatches = query === null ? [] : skills.filter((s) => s.isActive && (s.name.includes(q) || s.label.toLowerCase().includes(q))).slice(0, 5);
  return { skills: skillMatches, records: records.data ?? [] };
}

export type ChatViewProps = {
  /** Open this thread first. */
  threadId?: string | null;
  /** Start new threads linked to a record, and mention it. */
  record?: { object: string; id: string; label?: string };
  /** Show the thread list (full page). */
  showThreads?: boolean;
  initialPrompt?: string;
  /** The index view the user opened Ask AI from (a snapshot; the live view published by the page wins). */
  view?: AiViewContext;
  /** Rows selected when Ask AI was opened. */
  selection?: AiSelectionContext;
};

const SUGGESTION_ICON: Record<SuggestionKey, typeof Sparkles> = {
  summariseView: ListChecks, filterView: FilterIcon, createRecord: FilePlus2, findDuplicates: Users, summariseRecord: ListChecks,
  draftWhatsapp: Send, whatChanged: RotateCw, createTask: FilePlus2, summariseSelected: ListChecks, updateBulk: Pencil,
};

export function ChatView({ threadId: initialThread = null, record, showThreads = false, initialPrompt, view: viewProp, selection: selectionProp }: ChatViewProps) {
  const t = useTranslations('ai');
  const locale = useLocale();
  const status = useAiStatus();
  const live = useLiveAiContext();
  const [chipOff, setChipOff] = useState(false);
  const [threadQuery, setThreadQuery] = useState('');
  const [attaching, setAttaching] = useState(false);
  const [attachQuery, setAttachQuery] = useState('');
  const lastText = useRef('');
  // A record page talks about the record; otherwise the live view and selection of the page behind the panel.
  const view = record ? undefined : (live.view ?? viewProp);
  const selection = record ? undefined : (live.selection ?? selectionProp);
  const contextBody = chipOff ? undefined : { view: view ? { object: view.object, viewId: view.viewId, name: view.name, filter: view.filter, sort: view.sort, search: view.search || undefined, count: view.count } : undefined, selection: selection?.ids.length ? { object: selection.object, ids: selection.ids } : undefined };
  const qc = useQueryClient();
  const threads = useThreads();
  const skills = useSkills();
  const [threadId, setThreadId] = useState<string | null>(initialThread);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [text, setText] = useState(initialPrompt ?? '');
  const [busy, setBusy] = useState(false);
  const [mentions, setMentions] = useState<Mention[]>(record ? [{ object: record.object, id: record.id, label: record.label ?? record.object }] : []);
  const [skillChips, setSkillChips] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  const atQuery = useMemo(() => {
    const m = /(?:^|\s)@([\w-]*)$/.exec(text);
    return m ? (m[1] ?? '') : null;
  }, [text]);
  const suggestions = useMentionSuggestions(atQuery, skills.data ?? []);
  const attachSuggestions = useMentionSuggestions(attaching ? attachQuery : null, []);
  const voice = useVoiceInput(
    useCallback((v: string) => setText((cur) => (cur ? `${cur} ${v}` : v)), []),
    locale,
  );

  const load = useCallback(async (id: string) => {
    const r = await api.get<{ data: StoredMessage[]; pendingApprovals: PendingApproval[] }>(`/ai/threads/${id}/messages`);
    setItems(fromStored(r.data, r.pendingApprovals));
  }, []);

  // A thread this view just created has nothing to load; loading would wipe the message being sent.
  const createdHere = useRef<string | null>(null);
  useEffect(() => {
    if (threadId && threadId === createdHere.current) return;
    if (threadId) void load(threadId).catch((e) => notify.error(e));
    else setItems([]);
  }, [threadId, load]);

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [items]);
  useEffect(() => () => abort.current?.abort(), []);

  const run = useCallback(
    async (path: string, body: unknown) => {
      setBusy(true);
      abort.current = new AbortController();
      try {
        await streamSse(path, { body, signal: abort.current.signal, onEvent: (e) => setItems((cur) => applyEvent(cur, e as ServerEvent)) });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setItems((cur) => applyEvent(cur, { type: 'error', message: (e as Error).message, code: 'network' }));
      } finally {
        setBusy(false);
        void qc.invalidateQueries({ queryKey: aiKeys.threads });
      }
    },
    [qc],
  );

  const send = async (override?: string) => {
    const body = (override ?? text).trim();
    if (!body || busy || status.data?.configured === false) return;
    lastText.current = body;
    let id = threadId;
    try {
      if (!id) {
        const r = await api.post<ItemResponse<{ id: string }>>('/ai/threads', { recordRef: record ? { object: record.object, id: record.id } : undefined });
        id = r.data.id;
        createdHere.current = id;
        setThreadId(id);
      }
    } catch (e) {
      notify.error(e);
      return;
    }
    setItems((cur) => addUser(cur, body));
    setText('');
    await run(`/ai/threads/${id}/messages`, { text: body, mentions: mentions.map(({ object, id: mid }) => ({ object, id: mid })), skills: skillChips, context: contextBody });
    setSkillChips([]);
  };

  const decide = (approvalId: string, body: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }) => run(`/ai/approvals/${approvalId}/decision`, body);

  const retry = () => {
    const again = lastText.current;
    setItems((cur) => {
      const noErr = cur.filter((x) => x.kind !== 'error');
      return noErr[noErr.length - 1]?.kind === 'user' ? noErr.slice(0, -1) : noErr;
    });
    if (again) void send(again);
  };

  const newChat = () => {
    setThreadId(null);
    setItems([]);
    setChipOff(false);
    setMentions(record ? [{ object: record.object, id: record.id, label: record.label ?? record.object }] : []);
  };

  const removeThread = async (id: string) => {
    await api.delete(`/ai/threads/${id}`);
    if (id === threadId) setThreadId(null);
    void qc.invalidateQueries({ queryKey: aiKeys.threads });
  };

  const share = async (id: string) => {
    const raw = window.prompt(t('shareLabel'));
    if (!raw) return;
    try {
      await api.post(`/ai/threads/${id}/share`, { memberIds: raw.split(',').map((s) => s.trim()).filter(Boolean) });
      notify.success(t('shared'));
    } catch (e) {
      notify.error(e);
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {showThreads ? (
        <aside className="hidden w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border p-2 md:flex" aria-label={t('threads')}>
          <Button size="sm" variant="secondary" leftIcon={<SquarePen size={14} />} onClick={newChat}>
            {t('newChat')}
          </Button>
          <Input aria-label={t('searchThreads')} placeholder={t('searchThreads')} value={threadQuery} onChange={(e) => setThreadQuery(e.target.value)} />
          {groupThreads(threads.data ?? [], threadQuery).map((g) => (
            <div key={g.key} className="flex flex-col gap-1" role="group" aria-label={t(`group.${g.key}`)}>
              <h3 className="px-2 pt-2 text-sm font-medium text-fg-muted">{t(`group.${g.key}`)}</h3>
              {g.threads.map((th) => (
            <div key={th.id} className={`group flex items-center gap-1 rounded-md px-2 py-1.5 text-base hover:bg-surface-hover ${th.id === threadId ? 'bg-surface-active' : ''}`}>
              <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => setThreadId(th.id)}>
                {th.title ?? t('untitled')}
                {th.shared ? <Badge className="ml-2">{t('sharedBadge')}</Badge> : null}
              </button>
              {!th.shared ? (
                <>
                  <IconButton label={t('share')} icon={<Share2 size={14} />} size="sm" variant="ghost" onClick={() => void share(th.id)} />
                  <IconButton label={t('delete')} icon={<Trash2 size={14} />} size="sm" variant="ghost" onClick={() => void removeThread(th.id)} />
                </>
              ) : null}
            </div>
              ))}
            </div>
          ))}
          {threadQuery && !groupThreads(threads.data ?? [], threadQuery).length ? <p className="px-2 py-1 text-sm text-fg-muted">{t('noThreads')}</p> : null}
        </aside>
      ) : null}

      <section className="flex min-w-0 flex-1 flex-col">
        {!showThreads ? (
          <div className="flex items-center justify-end border-b border-border px-2 py-1">
            <IconButton size="sm" label={t('newChat')} icon={<SquarePen size={14} />} onClick={newChat} />
          </div>
        ) : null}
        <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
          {status.data && !status.data.configured ? (
            <Banner tone="warning" title={status.data.isAdmin ? t('notConfiguredTitle') : t('notConfiguredMember')}>
              {status.data.isAdmin ? <a className="underline" href={`/${getTenant() ?? ''}/settings/ai`}>{t('setUpLink')}</a> : null}
            </Banner>
          ) : null}
          {status.data?.configured && status.data.creditsExhausted ? <CreditsBanner status={status.data} locale={locale} /> : null}
          {items.length === 0 ? (
            <div className="flex flex-col gap-3 pt-4" data-testid="ai-empty">
              <h2 className="text-lg font-semibold">{t('helpTitle')}</h2>
              <div className="flex flex-col gap-1">
                {suggestionsFor({ view, selection }, !!record).map((sg) => {
                  const Icon = SUGGESTION_ICON[sg.key];
                  return (
                    <button key={sg.key} type="button" className="flex items-center gap-2 rounded-md px-2 py-2 text-left text-base hover:bg-surface-hover disabled:opacity-50" disabled={status.data?.configured === false} onClick={() => void send(t(`prompt.${sg.key}`, { count: sg.count ?? 0 }))}>
                      <Icon size={14} aria-hidden className="text-fg-muted" />
                      {t(`suggest.${sg.key}`, { count: sg.count ?? 0 })}
                    </button>
                  );
                })}
              </div>
              <p className="text-sm text-fg-muted">{t('emptyHint')}</p>
            </div>
          ) : null}
          {items.map((it) => (
            <ChatRow key={it.id} item={it} busy={busy} onDecide={decide} onRetry={retry} status={status.data} locale={locale} />
          ))}
          <div ref={bottom} />
        </div>

        <div className="border-t border-border p-3">
          {mentions.length || skillChips.length || ((view || selection?.ids.length) && !chipOff) ? (
            <div className="mb-2 flex flex-wrap gap-1">
              {!chipOff && (selection?.ids.length || view) ? (
                <Chip selected data-testid="context-chip" aria-label={t('removeContext')} onClick={() => setChipOff(true)}>
                  {selection?.ids.length
                    ? t('lookingSelected', { count: selection.ids.length, object: selection.objectLabel ?? selection.object })
                    : t('lookingView', { object: view!.objectLabel ?? view!.object, name: view!.name ?? '', count: view!.count ?? 0 })}{' '}
                  <X size={12} aria-hidden className="inline" />
                </Chip>
              ) : null}
              {mentions.map((m) => (
                <Chip key={m.id} selected onClick={() => setMentions((cur) => cur.filter((x) => x.id !== m.id))}>
                  {record && m.id === record.id ? t('lookingRecord', { label: m.label }) : `@${m.label}`}
                </Chip>
              ))}
              {skillChips.map((s) => (
                <Chip key={s} selected onClick={() => setSkillChips((cur) => cur.filter((x) => x !== s))}>
                  /{s}
                </Chip>
              ))}
            </div>
          ) : null}
          {atQuery !== null && (suggestions.skills.length || suggestions.records.length) ? (
            <Card className="mb-2 flex flex-col p-1" role="listbox" aria-label={t('mentions')}>
              {suggestions.skills.map((s) => (
                <button key={s.name} type="button" role="option" aria-selected={false} className="rounded px-2 py-1 text-left text-base hover:bg-surface-hover" onClick={() => { setSkillChips((c) => (c.includes(s.name) ? c : [...c, s.name])); setText((x) => x.replace(/@[\w-]*$/, '')); }}>
                  <span className="font-medium">/{s.name}</span> <span className="text-fg-muted">{s.description}</span>
                </button>
              ))}
              {suggestions.records.map((r) => (
                <button key={r.id} type="button" role="option" aria-selected={false} className="rounded px-2 py-1 text-left text-base hover:bg-surface-hover" onClick={() => { setMentions((c) => (c.some((x) => x.id === r.id) ? c : [...c, r])); setText((x) => x.replace(/@[\w-]*$/, '')); }}>
                  <span className="font-medium">@{r.label}</span> <span className="text-fg-muted">{r.object}</span>
                </button>
              ))}
            </Card>
          ) : null}
          {attaching ? (
            <Card className="mb-2 flex flex-col gap-1 p-2" aria-label={t('attachRecord')}>
              <Input autoFocus aria-label={t('attachSearch')} placeholder={t('attachSearch')} value={attachQuery} onChange={(e) => setAttachQuery(e.target.value)} />
              {attachSuggestions.records.map((r) => (
                <button key={r.id} type="button" className="rounded px-2 py-1 text-left text-base hover:bg-surface-hover" onClick={() => { setMentions((c) => (c.some((x) => x.id === r.id) ? c : [...c, r])); setAttaching(false); setAttachQuery(''); }}>
                  <span className="font-medium">{r.label}</span> <span className="text-fg-muted">{r.object}</span>
                </button>
              ))}
            </Card>
          ) : null}
          <div className="flex items-end gap-2">
            <Textarea
              aria-label={t('composer')}
              placeholder={t('placeholder')}
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              className="flex-1"
            />
          </div>
          <div className="mt-2 flex items-center gap-1">
            <DropdownMenu
              align="start"
              trigger={<IconButton label={t('attach')} size="sm" icon={<Plus size={14} />} />}
              items={[{ label: t('attachRecord'), icon: <Search size={14} aria-hidden />, onSelect: () => setAttaching(true) }]}
            />
            {voice.supported ? <IconButton label={voice.listening ? t('voiceStop') : t('voice')} size="sm" aria-pressed={voice.listening} icon={<Mic size={14} />} onClick={voice.toggle} /> : null}
            <span className="flex-1" />
            {busy ? (
              <Button variant="secondary" leftIcon={<X size={14} />} onClick={() => abort.current?.abort()}>
                {t('stop')}
              </Button>
            ) : (
              <Button variant="primary" leftIcon={<Send size={14} />} onClick={() => void send()} disabled={!text.trim() || status.data?.configured === false}>
                {t('send')}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

type Decide = (approvalId: string, body: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }) => void;

function CreditsBanner({ status, locale }: { status: AiStatus; locale: string }) {
  const t = useTranslations('ai');
  const value = status.credits ? new Intl.NumberFormat(locale, { style: 'currency', currency: status.credits.currency, maximumFractionDigits: 2 }).format(status.credits.valueMinor / 100) : null;
  return (
    <Banner tone="warning" title={t('creditsTitle')}>
      {value ? t('creditsLeft', { value }) : t('creditsHint')}
    </Banner>
  );
}

/** The structured filter a suggest_filter call returned, or null for any other tool result. */
export function parseFilterProposal(result: string | undefined): { object: string; filter: Filter; summary: string | null } | null {
  if (!result) return null;
  try {
    const r = JSON.parse(result) as { kind?: string; object?: string; filter?: Filter; summary?: string | null };
    return r.kind === 'view_filter' && r.object && r.filter ? { object: r.object, filter: r.filter, summary: r.summary ?? null } : null;
  } catch {
    return null;
  }
}

/** "Apply filter": changes the unsaved filter of the view behind the panel, with an Undo toast. No saved view is created. */
function FilterCard({ proposal }: { proposal: { object: string; filter: Filter; summary: string | null } }) {
  const t = useTranslations('ai');
  const [applied, setApplied] = useState(false);
  const applier = getFilterApplier();
  const canApply = !!applier && applier.object === proposal.object;
  const apply = () => {
    const a = getFilterApplier();
    if (!a || a.object !== proposal.object) return;
    const undo = a.apply(proposal.filter);
    setApplied(true);
    toast({ title: t('filterApplied'), variant: 'success', action: { label: t('undo'), onClick: () => { undo(); setApplied(false); } } });
  };
  return (
    <Card className="max-w-[90%] space-y-2 p-3" data-testid="filter-card">
      <div className="flex items-center gap-2 text-base font-medium"><FilterIcon size={14} aria-hidden />{t('filterProposal')}</div>
      {proposal.summary ? <p className="text-base">{proposal.summary}</p> : null}
      <pre className="max-h-40 overflow-auto rounded bg-bg-subtle p-2 text-sm">{JSON.stringify(proposal.filter, null, 2)}</pre>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" leftIcon={<Check size={14} />} disabled={!canApply || applied} onClick={apply}>{applied ? t('filterDone') : t('applyFilter')}</Button>
        {!canApply ? <span className="text-sm text-fg-muted">{t('filterNeedsView')}</span> : null}
      </div>
    </Card>
  );
}

function ChatRow({ item, busy, onDecide, onRetry, status, locale }: { item: ChatItem; busy: boolean; onDecide: Decide; onRetry: () => void; status?: AiStatus; locale: string }) {
  const t = useTranslations('ai');
  if (item.kind === 'user') return <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-lg bg-primary-subtle px-3 py-2 text-base">{item.text}</div>;
  if (item.kind === 'assistant') return <div className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-bg-subtle px-3 py-2 text-base">{item.text}{item.streaming ? <span className="animate-pulse"> ▍</span> : null}</div>;
  if (item.kind === 'error' && (item.code === 'ai_limit' || item.code === 'ai_policy')) return status ? <CreditsBanner status={status} locale={locale} /> : <div role="alert" className="rounded-lg bg-danger-subtle px-3 py-2 text-base text-danger">{item.message}</div>;
  if (item.kind === 'error')
    return (
      <div role="alert" className="flex items-center gap-2 rounded-lg bg-danger-subtle px-3 py-2 text-base text-danger">
        <span className="flex-1">{item.code === 'network' ? t('networkError') : item.message}</span>
        <Button size="sm" variant="secondary" leftIcon={<RotateCw size={14} />} disabled={busy} onClick={onRetry}>{t('retry')}</Button>
      </div>
    );
  if (item.kind === 'tool' && item.name === 'suggest_filter' && item.state === 'done') {
    const proposal = parseFilterProposal(item.result);
    if (proposal) return <FilterCard proposal={proposal} />;
  }
  return <ToolCard item={item} busy={busy} onDecide={onDecide} label={{ approve: t('approve'), reject: t('reject'), edit: t('edit'), answer: t('answer'), submit: t('submit') }} />;
}

function ToolCard({ item, busy, onDecide, label }: { item: Extract<ChatItem, { kind: 'tool' }>; busy: boolean; onDecide: Decide; label: Record<'approve' | 'reject' | 'edit' | 'answer' | 'submit', string> }) {
  const t = useTranslations('ai');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => JSON.stringify(item.args, null, 2));
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const tone = item.state === 'done' ? 'primary' : item.state === 'pending_approval' ? 'accent' : item.state === 'running' ? 'neutral' : 'danger';
  const pending = item.state === 'pending_approval' && item.approvalId;

  const approveEdited = () => {
    try {
      onDecide(item.approvalId as string, { decision: 'approve', editedArgs: JSON.parse(draft) as Record<string, unknown> });
    } catch {
      setError(t('invalidJson'));
    }
  };

  return (
    <Card className="max-w-[90%] space-y-2 p-3" data-testid={`tool-${item.name}`}>
      <div className="flex items-center gap-2">
        <span className="font-mono text-sm font-medium">{item.name}</span>
        <Badge tone={tone}>{t(`state.${item.state}`)}</Badge>
      </div>
      {item.summary ? <p className="text-base">{item.summary}</p> : null}
      {pending && item.toolKind === 'pause' ? (
        <div className="flex gap-2">
          <Textarea aria-label={label.answer} rows={2} value={answer} onChange={(e) => setAnswer(e.target.value)} className="flex-1" />
          <Button variant="primary" disabled={busy || !answer.trim()} onClick={() => onDecide(item.approvalId as string, { decision: 'approve', answer })}>{label.submit}</Button>
        </div>
      ) : pending ? (
        <>
          {editing ? <Textarea aria-label={label.edit} rows={6} className="font-mono text-sm" value={draft} onChange={(e) => setDraft(e.target.value)} /> : <pre className="max-h-40 overflow-auto rounded bg-bg-subtle p-2 text-sm">{JSON.stringify(item.args, null, 2)}</pre>}
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <div className="flex gap-2">
            <Button variant="primary" size="sm" leftIcon={<Check size={14} />} disabled={busy} onClick={() => (editing ? approveEdited() : onDecide(item.approvalId as string, { decision: 'approve' }))}>{label.approve}</Button>
            <Button variant="secondary" size="sm" leftIcon={<Pencil size={14} />} disabled={busy} onClick={() => setEditing((e) => !e)}>{label.edit}</Button>
            <Button variant="danger" size="sm" leftIcon={<X size={14} />} disabled={busy} onClick={() => onDecide(item.approvalId as string, { decision: 'reject' })}>{label.reject}</Button>
          </div>
        </>
      ) : item.result ? (
        <details>
          <summary className="cursor-pointer text-sm text-fg-muted">{t('result')}</summary>
          <pre className="max-h-48 overflow-auto rounded bg-bg-subtle p-2 text-sm">{item.result}</pre>
        </details>
      ) : null}
    </Card>
  );
}

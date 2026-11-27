'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Send, Share2, SquarePen, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Chip, EmptyState, IconButton, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { aiKeys, useSkills, useThreads, type Skill } from './api';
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
};

export function ChatView({ threadId: initialThread = null, record, showThreads = false, initialPrompt }: ChatViewProps) {
  const t = useTranslations('ai');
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

  const load = useCallback(async (id: string) => {
    const r = await api.get<{ data: StoredMessage[]; pendingApprovals: PendingApproval[] }>(`/ai/threads/${id}/messages`);
    setItems(fromStored(r.data, r.pendingApprovals));
  }, []);

  useEffect(() => {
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
        if ((e as Error).name !== 'AbortError') setItems((cur) => applyEvent(cur, { type: 'error', message: (e as Error).message }));
      } finally {
        setBusy(false);
        void qc.invalidateQueries({ queryKey: aiKeys.threads });
      }
    },
    [qc],
  );

  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    let id = threadId;
    try {
      if (!id) {
        const r = await api.post<ItemResponse<{ id: string }>>('/ai/threads', { recordRef: record ? { object: record.object, id: record.id } : undefined });
        id = r.data.id;
        setThreadId(id);
      }
    } catch (e) {
      notify.error(e);
      return;
    }
    setItems((cur) => addUser(cur, body));
    setText('');
    await run(`/ai/threads/${id}/messages`, { text: body, mentions: mentions.map(({ object, id: mid }) => ({ object, id: mid })), skills: skillChips });
    setSkillChips([]);
  };

  const decide = (approvalId: string, body: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }) => run(`/ai/approvals/${approvalId}/decision`, body);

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
          <Button size="sm" variant="secondary" leftIcon={<SquarePen size={14} />} onClick={() => setThreadId(null)}>
            {t('newChat')}
          </Button>
          {(threads.data ?? []).map((th) => (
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
        </aside>
      ) : null}

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
          {items.length === 0 ? <EmptyState title={t('emptyTitle')} description={t('emptyHint')} /> : null}
          {items.map((it) => (
            <ChatRow key={it.id} item={it} busy={busy} onDecide={decide} />
          ))}
          <div ref={bottom} />
        </div>

        <div className="border-t border-border p-3">
          {mentions.length || skillChips.length ? (
            <div className="mb-2 flex flex-wrap gap-1">
              {mentions.map((m) => (
                <Chip key={m.id} selected onClick={() => setMentions((cur) => cur.filter((x) => x.id !== m.id))}>
                  @{m.label}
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
            {busy ? (
              <Button variant="secondary" leftIcon={<X size={14} />} onClick={() => abort.current?.abort()}>
                {t('stop')}
              </Button>
            ) : (
              <Button variant="primary" leftIcon={<Send size={14} />} onClick={() => void send()} disabled={!text.trim()}>
                {t('send')}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function ChatRow({ item, busy, onDecide }: { item: ChatItem; busy: boolean; onDecide: (approvalId: string, body: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }) => void }) {
  const t = useTranslations('ai');
  if (item.kind === 'user') return <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-lg bg-primary-subtle px-3 py-2 text-base">{item.text}</div>;
  if (item.kind === 'assistant') return <div className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-bg-subtle px-3 py-2 text-base">{item.text}{item.streaming ? <span className="animate-pulse"> ▍</span> : null}</div>;
  if (item.kind === 'error') return <div role="alert" className="rounded-lg bg-danger-subtle px-3 py-2 text-base text-danger">{item.message}</div>;
  return <ToolCard item={item} busy={busy} onDecide={onDecide} label={{ approve: t('approve'), reject: t('reject'), edit: t('edit'), answer: t('answer'), submit: t('submit') }} />;
}

function ToolCard({ item, busy, onDecide, label }: { item: Extract<ChatItem, { kind: 'tool' }>; busy: boolean; onDecide: (approvalId: string, body: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }) => void; label: Record<'approve' | 'reject' | 'edit' | 'answer' | 'submit', string> }) {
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

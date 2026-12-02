'use client';

import { ArrowLeft, CornerDownLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cn, fuzzyBest, KbdShortcut, Modal, Skeleton, ChevronRightIcon, ClockIcon, NoResultsIcon, SearchIcon, SparklesIcon } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { CommandCatalog } from '@/features/actions/command-catalog';
import { flagFor } from '@/features/actions/command-flags';
import { getCommandTarget } from '@/features/actions/command-target';
import { getTenant } from '@/lib/api';
import { getRecent, pushRecent } from '@/navigation/shell-prefs';
import { setCommandMenuOpen, useCommandMenuOpen } from './command-menu-state';
import { looksLikeQuestion, parseQuery, type Mode } from './command-query';
import {
  getCommands,
  useActiveScopes,
  useCommandList,
  useSearchProviders,
  type Command,
  type CommandContext,
  type CommandPage,
  type SearchResult,
} from './registry/commands';
import { openSidePanel } from './registry/side-panels';

type Row = {
  key: string;
  label: string;
  description?: string;
  icon?: Command['icon'];
  shortcut?: string;
  group?: string;
  /** Right-aligned type label ("Contact", "Page"). */
  kind?: string;
  href?: string;
  section: 'context' | 'recent' | 'commands' | 'records' | 'ask';
  run: (ctx: CommandContext) => void | Promise<void> | CommandPage;
};

const fromCommand = (section: Row['section'], group?: string) => (c: Command): Row => ({ key: c.id, label: c.label, icon: c.icon, shortcut: c.shortcut, group: group ?? c.group, section, run: c.run });
const fromResult = (providerLabel: string, providerId: string) => (r: SearchResult): Row => ({
  key: `${providerId}:${r.id}`,
  label: r.label,
  description: r.description,
  icon: r.icon,
  group: providerLabel,
  kind: r.kind ?? providerLabel,
  href: r.href,
  section: 'records',
  run: (ctx) => {
    if (r.run) return r.run(ctx);
    if (r.href) ctx.push(r.href);
  },
});

// Reopening within 10 seconds restores the last query and selection.
const last = { query: '', key: null as string | null, at: 0 };
const RESTORE_MS = 10_000;

const rowCls = 'flex h-8 cursor-default items-center gap-2.5 pr-3.5 pl-4 text-md';

/** Mounted once by the shell. Registry API lives in ./registry/commands. */
export function CommandMenu() {
  const t = useTranslations('shell.commandMenu');
  const router = useRouter();
  const open = useCommandMenuOpen();
  const commands = useCommandList();
  const scopes = useActiveScopes();
  const providers = useSearchProviders();
  const { has } = useAccess();
  const [input, setInput] = useState('');
  const [stack, setStack] = useState<CommandPage[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [remote, setRemote] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [pageRows, setPageRows] = useState<Row[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const page = stack[stack.length - 1];
  const { mode, text } = useMemo(() => parseQuery(input), [input]);
  const q = text.trim();

  const reset = useCallback(() => {
    setInput('');
    setStack([]);
    setActiveKey(null);
    setRemote([]);
    setLoading(false);
  }, []);
  const close = useCallback(() => {
    last.query = input;
    last.key = activeKey;
    last.at = Date.now();
    setCommandMenuOpen(false);
    reset();
  }, [reset, input, activeKey]);

  // Restore the last session when reopened quickly.
  useEffect(() => {
    if (!open) return;
    if (last.at && Date.now() - last.at < RESTORE_MS) {
      setInput(last.query);
      setActiveKey(last.key);
    }
    last.at = 0;
  }, [open]);

  const ctxFor = useCallback(
    (opened: { v: boolean }): CommandContext => ({
      tenant: getTenant(),
      push: (href) => router.push(href),
      close,
      openSidePanel,
      openPage: (p) => {
        opened.v = true;
        setStack((s) => [...s, p]);
        setInput('');
        setActiveKey(null);
      },
    }),
    [router, close],
  );

  const execute = useCallback(
    async (row: Row, newTab = false) => {
      if (newTab && row.href) {
        window.open(row.href, '_blank', 'noopener,noreferrer');
        return;
      }
      const tenant = getTenant();
      if (tenant && row.href) pushRecent(tenant, { key: row.key, label: row.label, description: row.description, kind: row.kind ?? '', href: row.href });
      else if (tenant && (row.section === 'commands' || row.section === 'context')) pushRecent(tenant, { key: `cmd:${row.key}`, label: row.label, kind: t('kindCommand') });
      const opened = { v: false };
      const ctx = ctxFor(opened);
      const res = await row.run(ctx);
      if (res && typeof res === 'object' && 'commands' in res) ctx.openPage(res);
      else if (!opened.v) {
        last.at = 0;
        setCommandMenuOpen(false);
        reset();
      }
    },
    [ctxFor, reset, t],
  );

  // Commands triggered by their keyboard shortcut run without opening the menu.
  useEffect(() => {
    const onRun = (e: Event) => {
      const cmd = getCommands().find((c) => c.id === (e as CustomEvent<string>).detail);
      const flag = cmd && flagFor(cmd);
      if (cmd && (!flag || has(flag))) void execute(fromCommand('commands')(cmd));
    };
    window.addEventListener('kasuwa:run-command', onRun);
    return () => window.removeEventListener('kasuwa:run-command', onRun);
  }, [execute, has]);

  // Nested page with a dynamic command source.
  useEffect(() => {
    if (!page) return setPageRows((r) => (r.length ? [] : r));
    if (Array.isArray(page.commands)) return setPageRows(page.commands.map(fromCommand('commands')));
    const ac = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const list = await (page.commands as Exclude<CommandPage['commands'], Command[]>)(input, ac.signal);
        if (!ac.signal.aborted) setPageRows(list.map(fromCommand('commands')));
      } catch {
        /* aborted or failed: keep previous rows */
      }
    }, 150);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [page, input]);

  // Search providers (debounced, abortable). Earlier results stay on screen until new ones land.
  const wantRecords = !page && (mode === 'all' || mode === 'records');
  useEffect(() => {
    if (!wantRecords || q.length < 2 || !providers.length) {
      setLoading(false);
      return setRemote((r) => (r.length ? [] : r));
    }
    const ac = new AbortController();
    const slow = setTimeout(() => setLoading(true), 150);
    const timer = setTimeout(async () => {
      const lists = await Promise.all(
        providers.map((p) => p.search(q, { signal: ac.signal, tenant: getTenant() }).then((rs) => rs.slice(0, 8).map(fromResult(p.label, p.id))).catch(() => [] as Row[])),
      );
      if (!ac.signal.aborted) {
        setRemote(lists.flat());
        setLoading(false);
      }
    }, 200);
    return () => { clearTimeout(timer); clearTimeout(slow); ac.abort(); };
  }, [q, providers, wantRecords]);

  const allowed = useMemo(
    () => commands.filter((c) => scopes.has(c.scope) && (c.when?.() ?? true) && (!flagFor(c) || has(flagFor(c)!))),
    [commands, scopes, has],
  );
  const recordTarget = scopes.has('record') ? getCommandTarget('record') : undefined;
  const selectionTarget = scopes.has('selection') ? getCommandTarget('selection') : undefined;
  const contextChip = page ? null : selectionTarget ? t('selected', { count: selectionTarget.ids.length, object: selectionTarget.object }) : recordTarget ? t('thisRecord', { object: recordTarget.object }) : null;

  const rows = useMemo<Row[]>(() => {
    if (page) {
      if (!Array.isArray(page.commands) || !q) return pageRows;
      const byId = new Map(page.commands.map((c) => [c.id, c]));
      return pageRows
        .map((r) => ({ r, s: fuzzyBest(q, r.label, ...(byId.get(r.key)?.keywords ?? [])) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.r);
    }
    const rank = (c: Command) => (c.scope === 'selection' ? 0 : c.scope === 'record' ? 1 : 2);
    const contextHeading = selectionTarget ? t('groupSelection') : t('groupThisRecord');
    const toRow = (c: Command) => fromCommand(c.scope === 'global' ? 'commands' : 'context', c.scope === 'global' ? undefined : contextHeading)(c);
    let pool = [...allowed].sort((a, b) => rank(a) - rank(b));
    if (mode === 'commands') pool = pool.filter((c) => !c.id.startsWith('nav.'));
    if (mode === 'goto') pool = pool.filter((c) => c.id.startsWith('nav.'));
    if (mode === 'help') pool = pool.filter((c) => c.id === 'shell.shortcuts');
    if (mode === 'records') pool = [];

    if (!q) {
      const recent: Row[] = mode === 'all'
        ? getRecent(getTenant() ?? '').flatMap((e): Row[] => {
            const base = { key: `recent:${e.key}`, label: e.label, description: e.description, kind: e.kind, href: e.href, icon: ClockIcon, group: t('groupRecent'), section: 'recent' as const };
            if (!e.key.startsWith('cmd:')) return [{ ...base, run: (ctx: CommandContext) => { if (e.href) ctx.push(e.href); } }];
            // Recent commands re-run the live command, so access rules still apply.
            const live = allowed.find((c) => c.id === e.key.slice(4));
            return live ? [{ ...base, icon: live.icon ?? ClockIcon, shortcut: live.shortcut, run: live.run }] : [];
          })
        : [];
      const mapped = pool.map(toRow);
      const ctxRows = mapped.filter((r) => r.section === 'context');
      const rest = mapped.filter((r) => r.section !== 'context').map((r) => ({ ...r, group: r.group ?? t('groupSuggested') }));
      return [...ctxRows, ...recent, ...rest];
    }
    const scored = pool
      .map((c) => ({ c, s: fuzzyBest(q, c.label, ...(c.keywords ?? [])) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => toRow(x.c));
    const records = mode === 'all' || mode === 'records' ? remote : [];
    const out = [...records, ...scored];
    if (mode === 'all') {
      out.push({
        key: 'ask-ai',
        label: t('askAi', { query: q }),
        icon: SparklesIcon,
        group: t('groupAskAi'),
        section: 'ask',
        run: ({ close: done, openSidePanel: openPanel }) => { done(); openPanel('ai.chat', { initialPrompt: q }); },
      });
    }
    return out;
  }, [page, pageRows, allowed, mode, q, remote, selectionTarget, t]);

  // The selection follows the item, not the index. Questions preselect Ask AI.
  useEffect(() => {
    setActiveKey((cur) => {
      if (q && mode === 'all' && looksLikeQuestion(q) && !page) return 'ask-ai';
      if (cur && rows.some((r) => r.key === cur)) return cur;
      return rows[0]?.key ?? null;
    });
  }, [rows, q, mode, page]);
  const activeIndex = Math.max(0, rows.findIndex((r) => r.key === activeKey));
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${activeIndex}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  const move = (to: number) => setActiveKey(rows[Math.max(0, Math.min(rows.length - 1, to))]?.key ?? null);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(activeIndex + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(activeIndex - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = rows[activeIndex]; if (r) void execute(r, e.metaKey || e.ctrlKey); }
    else if (e.key === 'Backspace' && !input && stack.length) { e.preventDefault(); setStack((s) => s.slice(0, -1)); }
    else if (e.key === 'Escape' && stack.length) { e.preventDefault(); e.stopPropagation(); setStack((s) => s.slice(0, -1)); }
    else if (page && !input && /^[1-9]$/.test(e.key) && rows[Number(e.key) - 1]) { e.preventDefault(); void execute(rows[Number(e.key) - 1]!); }
  };

  const active = rows[activeIndex];
  const showSkeleton = loading && wantRecords && q.length >= 2 && remote.length === 0;
  const modeLabel: Partial<Record<Mode, string>> = { commands: t('modeCommands'), records: t('modeRecords'), goto: t('modeGoto'), help: t('modeHelp') };
  const narrow: [string, string][] = [['>', t('narrowHint.commands')], ['#', t('narrowHint.records')], ['/', t('narrowHint.goto')], ['?', t('narrowHint.help')]];

  return (
    <>
      <CommandCatalog />
      <Modal open={open} onOpenChange={(o) => (o ? setCommandMenuOpen(true) : close())} label={t('title')} className="top-28! max-w-[640px]! rounded-menu">
        <div className="flex h-[52px] items-center gap-2.5 border-b border-divider pr-3.5 pl-4">
          {page ? (
            <button type="button" aria-label={t('backToCommands')} onClick={() => setStack((s) => s.slice(0, -1))} className="text-slate hover:text-ink">
              <ArrowLeft size={16} />
            </button>
          ) : (
            <SearchIcon size={16} className="shrink-0 text-slate" aria-hidden />
          )}
          {contextChip && <span className="shrink-0 truncate rounded-chip bg-seg-track px-2 py-0.5 text-sm font-medium text-slate-strong">{contextChip}</span>}
          {page && (
            <span className="flex shrink-0 items-center gap-1 rounded-chip bg-jade-tint px-2 py-0.5 text-sm font-medium text-jade-text">
              {page.title}
              <ChevronRightIcon size={12} aria-hidden />
            </span>
          )}
          {!page && modeLabel[mode] && <span className="shrink-0 rounded-chip bg-seg-track px-2 py-0.5 text-sm font-medium text-slate-strong">{modeLabel[mode]}</span>}
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="cmd-list"
            aria-activedescendant={active ? `cmd-${active.key}` : undefined}
            aria-label={t('title')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={page?.placeholder ?? t('placeholder')}
            className="h-full min-w-0 flex-1 bg-transparent text-lg text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate"
          />
          <kbd className="rounded-chip border border-ring-control px-1.5 py-px font-mono text-xs text-slate">esc</kbd>
        </div>
        <div id="cmd-list" ref={listRef} role="listbox" aria-label={t('results')} className="h-[420px] overflow-auto py-1">
          {!page && !input && (
            <div className="flex h-8 flex-wrap items-center gap-3.5 px-4 text-sm text-slate">
              {t('narrow')}
              {narrow.map(([p, hint]) => (
                <span key={p}><span className="font-mono font-medium text-ink">{p}</span> {hint}</span>
              ))}
            </div>
          )}
          {rows.length === 0 && !showSkeleton && <div className="px-4 py-8 text-center text-md text-slate">{t('empty')}</div>}
          {input.trim() && !showSkeleton && rows.length > 0 && rows.every((r) => r.section === 'ask') && (
            <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
              <NoResultsIcon size={22} className="text-slate" aria-hidden />
              <div className="text-md font-semibold text-ink">{t('noResults', { query: input.trim() })}</div>
              <div className="text-base text-slate">{t('noResultsHint')}</div>
            </div>
          )}
          {rows.map((r, i) => {
            const I = r.icon;
            const isActive = i === activeIndex;
            const showHeading = r.group && r.group !== rows[i - 1]?.group;
            return (
              <div key={r.key} role="presentation">
                {showHeading && <div className="flex h-7 items-center px-4 text-xs font-medium tracking-[0.06em] text-slate uppercase">{r.group}</div>}
                <div
                  id={`cmd-${r.key}`}
                  role="option"
                  aria-selected={isActive}
                  data-index={i}
                  onMouseMove={() => setActiveKey(r.key)}
                  onClick={(e) => void execute(r, e.metaKey || e.ctrlKey)}
                  className={cn(rowCls, isActive && 'bg-surface-sunken shadow-[inset_2px_0_0_var(--k-jade)]')}
                >
                  {I && <I size={16} className={cn('shrink-0', isActive ? 'text-jade-text' : 'text-slate')} aria-hidden />}
                  <span className="min-w-0 truncate text-ink">{r.label}</span>
                  {r.description ? <span className="min-w-0 flex-1 truncate text-base text-slate">{r.description}</span> : <span className="flex-1" />}
                  {r.kind ? <span className="shrink-0 pl-3 text-sm text-slate">{r.kind}</span> : null}
                  {r.shortcut ? <KbdShortcut combo={r.shortcut} className="shrink-0" /> : isActive && !r.kind ? <CornerDownLeft size={12} className="shrink-0 text-slate" aria-hidden /> : null}
                </div>
              </div>
            );
          })}
          {showSkeleton && (
            <div role="status" aria-label={t('loadingRecords')} className="flex flex-col">
              <div className="flex h-7 items-center px-4 text-xs font-medium tracking-[0.06em] text-slate uppercase">{t('groupRecords')}</div>
              {[0, 1, 2].map((n) => <div key={n} className="flex h-8 items-center px-4"><Skeleton className="h-3.5 w-2/3" /></div>)}
            </div>
          )}
        </div>
        <div className="flex h-[34px] items-center gap-4 border-t border-divider bg-surface-sunken px-4 text-xs text-slate">
          <span>{t('hintMove')}</span>
          <span>{page ? t('hintChoose') : t('hintOpen')}</span>
          {active?.href && <span>{t('hintNewTab')}</span>}
          {page && <span>{t('hintPick')}</span>}
          {page && <span>{t('hintBack')}</span>}
          <span className="ml-auto">{mode !== 'all' && !page ? t('hintClearPrefix') : t('hintClose')}</span>
        </div>
      </Modal>
    </>
  );
}

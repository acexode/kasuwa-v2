'use client';

import { ArrowLeft, CornerDownLeft, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cn, fuzzyBest, KbdShortcut, Modal } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { CommandCatalog } from '@/features/actions/command-catalog';
import { flagFor } from '@/features/actions/command-flags';
import { getTenant } from '@/lib/api';
import { setCommandMenuOpen, useCommandMenuOpen } from './command-menu-state';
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

type Row = { key: string; label: string; description?: string; icon?: Command['icon']; shortcut?: string; group?: string; run: (ctx: CommandContext) => void | Promise<void> | CommandPage };

const fromCommand = (c: Command): Row => ({ key: c.id, label: c.label, icon: c.icon, shortcut: c.shortcut, group: c.group, run: c.run });
const fromResult = (providerLabel: string, providerId: string) => (r: SearchResult): Row => ({
  key: `${providerId}:${r.id}`,
  label: r.label,
  description: r.description,
  icon: r.icon,
  group: providerLabel,
  run: (ctx) => {
    if (r.run) return r.run(ctx);
    if (r.href) ctx.push(r.href);
  },
});

/** Mounted once by the shell. Registry API lives in ./registry/commands. */
export function CommandMenu() {
  const t = useTranslations('shell.commandMenu');
  const router = useRouter();
  const open = useCommandMenuOpen();
  const commands = useCommandList();
  const scopes = useActiveScopes();
  const providers = useSearchProviders();
  const { has } = useAccess();
  const [query, setQuery] = useState('');
  const [stack, setStack] = useState<CommandPage[]>([]);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<Row[]>([]);
  const [pageRows, setPageRows] = useState<Row[]>([]);
  const listRef = useRef<HTMLUListElement>(null);
  const page = stack[stack.length - 1];

  const reset = useCallback(() => {
    setQuery('');
    setStack([]);
    setActive(0);
    setRemote([]);
  }, []);
  const close = useCallback(() => {
    setCommandMenuOpen(false);
    reset();
  }, [reset]);

  const ctxFor = useCallback(
    (opened: { v: boolean }): CommandContext => ({
      tenant: getTenant(),
      push: (href) => router.push(href),
      close,
      openSidePanel,
      openPage: (p) => {
        opened.v = true;
        setStack((s) => [...s, p]);
        setQuery('');
        setActive(0);
      },
    }),
    [router, close],
  );

  const execute = useCallback(
    async (run: Row['run']) => {
      const opened = { v: false };
      const ctx = ctxFor(opened);
      const res = await run(ctx);
      if (res && typeof res === 'object' && 'commands' in res) ctx.openPage(res);
      else if (!opened.v) close();
    },
    [ctxFor, close],
  );

  // Commands triggered by their keyboard shortcut run without opening the menu.
  useEffect(() => {
    const onRun = (e: Event) => {
      const cmd = getCommands().find((c) => c.id === (e as CustomEvent<string>).detail);
      const flag = cmd && flagFor(cmd);
      if (cmd && (!flag || has(flag))) void execute(cmd.run);
    };
    window.addEventListener('kasuwa:run-command', onRun);
    return () => window.removeEventListener('kasuwa:run-command', onRun);
  }, [execute, has]);

  // Nested page with a dynamic command source.
  useEffect(() => {
    if (!page) return setPageRows((r) => (r.length ? [] : r));
    if (Array.isArray(page.commands)) return setPageRows(page.commands.map(fromCommand));
    const ac = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const list = await (page.commands as Exclude<CommandPage['commands'], Command[]>)(query, ac.signal);
        if (!ac.signal.aborted) setPageRows(list.map(fromCommand));
      } catch {
        /* aborted or failed: keep previous rows */
      }
    }, 150);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [page, query]);

  // Search providers (debounced, abortable).
  useEffect(() => {
    if (page || query.trim().length < 2 || !providers.length) return setRemote((r) => (r.length ? [] : r));
    const ac = new AbortController();
    const timer = setTimeout(async () => {
      const lists = await Promise.all(
        providers.map((p) => p.search(query.trim(), { signal: ac.signal, tenant: getTenant() }).then((rs) => rs.slice(0, 8).map(fromResult(p.label, p.id))).catch(() => [] as Row[])),
      );
      if (!ac.signal.aborted) setRemote(lists.flat());
    }, 200);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [query, providers, page]);

  const rows = useMemo<Row[]>(() => {
    // Record / selection commands first (they are what the user is acting on), then the rest in registration order.
    const rank = (c: Command) => (c.scope === 'selection' ? 0 : c.scope === 'record' ? 1 : 2);
    const base = page
      ? pageRows
      : commands
          .filter((c) => scopes.has(c.scope) && (c.when?.() ?? true) && (!flagFor(c) || has(flagFor(c)!)))
          .sort((a, b) => rank(a) - rank(b))
          .map(fromCommand);
    const dynamicPage = page && !Array.isArray(page.commands);
    if (!query.trim() || dynamicPage) return page ? base : [...base];
    const scored = base
      .map((r) => {
        const cmd = commands.find((c) => c.id === r.key);
        return { r, s: fuzzyBest(query, r.label, ...(cmd?.keywords ?? [])) };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.r);
    return [...scored, ...remote];
  }, [page, pageRows, commands, scopes, query, remote, has]);

  useEffect(() => setActive(0), [query, page]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = rows[active]; if (r) void execute(r.run); }
    else if (e.key === 'Backspace' && !query && stack.length) { e.preventDefault(); setStack((s) => s.slice(0, -1)); }
    else if (e.key === 'Escape' && stack.length) { e.preventDefault(); e.stopPropagation(); setStack((s) => s.slice(0, -1)); }
  };

  // Group headings only when browsing (no query) so ranked results stay in score order.
  const grouped = !query.trim() || !!page;

  return (
    <>
    <CommandCatalog />
    <Modal open={open} onOpenChange={(o) => (o ? setCommandMenuOpen(true) : close())} label={t('title')}>
      <div className="flex items-center gap-2 border-b border-border px-3">
        {page ? (
          <button type="button" aria-label={t('backToCommands')} onClick={() => setStack((s) => s.slice(0, -1))} className="text-fg-muted hover:text-fg">
            <ArrowLeft size={16} />
          </button>
        ) : (
          <Search size={16} className="text-fg-subtle" aria-hidden />
        )}
        {page && <span className="rounded bg-primary-subtle px-1.5 py-0.5 text-sm font-medium text-primary-fg">{page.title}</span>}
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="cmd-list"
          aria-activedescendant={rows[active] ? `cmd-${rows[active]!.key}` : undefined}
          aria-label={t('title')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={page?.placeholder ?? t('placeholder')}
          className="h-11 flex-1 bg-transparent text-md outline-none placeholder:text-fg-subtle"
        />
      </div>
      <ul id="cmd-list" ref={listRef} role="listbox" className="max-h-[50vh] overflow-auto p-1">
        {rows.length === 0 && <li className="px-3 py-6 text-center text-base text-fg-subtle">{t('empty')}</li>}
        {rows.map((r, i) => {
          const I = r.icon;
          const showHeading = grouped ? r.group && r.group !== rows[i - 1]?.group : r.group && r.group !== rows[i - 1]?.group && remote.includes(r);
          return (
            <li key={r.key} role="presentation">
              {showHeading && <div className="px-2 pt-2 pb-1 text-xs font-medium text-fg-subtle uppercase">{r.group}</div>}
              <div
                id={`cmd-${r.key}`}
                role="option"
                aria-selected={i === active}
                data-index={i}
                onMouseMove={() => setActive(i)}
                onClick={() => void execute(r.run)}
                className={cn('flex h-9 cursor-default items-center gap-2 rounded px-2 text-base', i === active && 'bg-surface-active')}
              >
                {I && <I size={16} className="shrink-0 text-fg-muted" aria-hidden />}
                <span className="flex-1 truncate">{r.label}</span>
                {r.description && <span className="truncate text-sm text-fg-subtle">{r.description}</span>}
                {r.shortcut && <KbdShortcut combo={r.shortcut} />}
                {i === active && !r.shortcut && <CornerDownLeft size={12} className="text-fg-subtle" aria-hidden />}
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
    </>
  );
}

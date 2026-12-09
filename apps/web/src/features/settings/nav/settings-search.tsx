'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { cn, SearchIcon } from '@kasuwa/ui';
import type { SettingsGroupView, SettingsPage } from './registry';

type Hit = { page: SettingsPage; group: string; label: string; desc: string };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Marks the first occurrence of the query inside a label. */
function Mark({ text, q }: { text: string; q: string }) {
  const i = q ? norm(text).indexOf(norm(q)) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[2px] bg-champagne-tint text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

const key = 'rounded-[4px] border border-ring-control px-1 font-mono text-[11px] whitespace-nowrap text-slate';

/** "/" in Settings: finds pages by name, description or group. Individual settings are not indexed yet. */
export function SettingsSearchDialog({ tenant, groups, open, onClose }: { tenant: string; groups: SettingsGroupView[]; open: boolean; onClose: () => void }) {
  const t = useTranslations('settingsNav');
  const tr = useTranslations();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) { setQ(''); setActive(0); setTimeout(() => input.current?.focus(), 0); }
  }, [open]);

  const all = useMemo<Hit[]>(
    () => groups.flatMap((g) => g.pages.map((p) => ({
      page: p,
      group: tr(g.labelKey),
      label: p.labelKey ? tr(p.labelKey) : (p.label ?? p.id),
      desc: tr.has(`settingsNav.desc.${p.id}`) ? tr(`settingsNav.desc.${p.id}`) : '',
    }))),
    [groups, tr],
  );
  const hits = useMemo(() => {
    const n = norm(q.trim());
    if (!n) return all;
    return all.filter((h) => norm(`${h.label} ${h.desc} ${h.group}`).includes(n));
  }, [all, q]);
  useEffect(() => setActive(0), [q]);
  if (!open) return null;

  const go = (h: Hit | undefined) => { if (h) { onClose(); router.push(h.page.href(tenant)); } };
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-[60] bg-ink/25 md:left-[280px]" onClick={onClose} />
      <div
        role="dialog"
        aria-label={t('search')}
        className="fixed inset-x-4 top-6 z-[61] flex max-w-[760px] flex-col rounded-[14px] bg-surface shadow-[0_0_0_1px_var(--k-ring),0_12px_32px_rgb(11_15_23/0.10)] md:left-[calc(248px+32px)] md:right-8"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); go(hits[active]); }
        }}
      >
        <label className="flex h-14 items-center gap-3 border-b border-divider px-4 text-[17px]">
          <SearchIcon size={18} className="text-slate" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="min-w-0 flex-1 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
          <span className="ml-auto text-[12.5px] text-slate">{t('results', { count: hits.length, q })}</span>
        </label>
        <div className="flex max-h-[60vh] flex-col gap-0.5 overflow-auto p-2" role="listbox" aria-label={t('search')}>
          {hits.length === 0 && <p className="m-0 px-3 py-4 text-sm text-slate">{t('noMatch', { q })}</p>}
          {hits.map((h, i) => (
            <Fragment key={h.page.id}>
              {i === 0 && <span className="px-3 pb-0.5 pt-1.5 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('pagesHeading')}</span>}
              <div
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => go(h)}
                className={cn('grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-menu px-3 py-2', i === active && 'bg-divider')}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium"><Mark text={h.label} q={q} /></span>
                  <span className="text-[12.5px] text-slate">{h.group}{h.desc ? ` · ${h.desc}` : ''}</span>
                </span>
                {i === active && <span className={key}>↵</span>}
              </div>
            </Fragment>
          ))}
        </div>
        <div className="flex gap-4 rounded-b-[14px] border-t border-divider bg-field px-5 py-2.5 text-[12.5px] text-slate">
          <span><span className={key}>↑</span> <span className={key}>↓</span> {t('move')}</span>
          <span><span className={key}>↵</span> {t('openPage')}</span>
          <span className="ml-auto"><span className={key}>esc</span> {t('close')}</span>
        </div>
      </div>
    </>
  );
}

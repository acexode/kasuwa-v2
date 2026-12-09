'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, ChevronDownIcon, DropdownMenu, GlobeTimezoneIcon, PlusIcon, SearchIcon, Skeleton, SortIcon, SparklesIcon, ViewedIcon, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BodyRow, Crumbs, FilterChip, HeadRow, Initials, InsightCard, Meter, Pill, RelayHeader, RelayPage, RelayTabs, SearchBox, Surface, relChip, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { notify } from '@/shell/notify';
import { ArticleEditor, type Article } from './article-editor';
import { KnowledgeAssistSheet } from './knowledge-assist';

export { actionsFor } from './article-editor';

export type OverviewArticle = {
  id: string; title: string; summary: string | null; status: string; visibility: string; locale: string; categoryId: string | null; categoryName: string | null;
  updatedAt: string; languages: string[]; views30d: number; helpfulPct: number | null; helpfulVotes: number; tickets: number; owner: string | null;
};
export type Overview = {
  counts: { all: number; published: number; in_review: number; draft: number; archived: number };
  answeredThisMonth: number;
  categories: { id: string; name: string; count: number }[];
  articles: OverviewArticle[];
  gaps: { query: string; searches: number }[];
  reusedReplies: { key: string; topic: string; tickets: number }[];
  aiAvailable: boolean;
};

type StatusTab = 'all' | 'published' | 'in_review' | 'draft' | 'archived';
type SortKey = 'views' | 'updated' | 'helpful' | 'tickets';
const COLS = 'minmax(0,2fr) 112px 152px 80px 112px 80px 96px';

/** Helpfulness colour: jade from 80%, champagne from 65%, critical below. */
export const helpfulTone = (pct: number): string => (pct >= 80 ? 'bg-jade' : pct >= 65 ? 'bg-champagne' : 'bg-status-critical');
const statusTone = (s: string): PillTone => (s === 'published' ? 'jade' : s === 'in_review' ? 'champagne' : 'neutral');

/** "today", "yesterday", otherwise "3 Nov". */
export function updatedLabel(iso: string, locale: string, now = new Date()): { key: 'today' | 'yesterday' | null; date: string } {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return { key: 'today', date: '' };
  if (diff === 1) return { key: 'yesterday', date: '' };
  // Day before month ("3 Nov") as in the design; English stays on the British order.
  return { key: null, date: d.toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short' }) };
}

function Editing({ id, title, onClose, onOpen }: { id: string | null; title?: string; onClose: () => void; onOpen: (id: string) => void }) {
  const q = useServiceQuery<Article>(id ? `/records/knowledgeArticle/${id}` : null, 'article');
  if (id && !q.data) return <Skeleton className="m-6 h-40" />;
  return <ArticleEditor key={id ?? 'new'} article={q.data ?? null} initialTitle={title} onClose={onClose} onOpenArticle={onOpen} />;
}

export function KnowledgePage() {
  const t = useTranslations('knowledge');
  const ta = useTranslations('w24b.ka');
  const locale = useLocale();
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const [tab, setTab] = useState<StatusTab>('all');
  const [q, setQ] = useState('');
  const [audience, setAudience] = useState('');
  const [lang, setLang] = useState('');
  const [collection, setCollection] = useState('');
  const [sort, setSort] = useState<SortKey>('views');
  const [editing, setEditing] = useState<{ id: string | null; title?: string } | null>(() => {
    // Links from tickets and replies open the article straight away.
    const id = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('article');
    return id ? { id } : null;
  });
  const [assistOpen, setAssistOpen] = useState(false);
  const [addingCollection, setAddingCollection] = useState(false);
  const [collectionName, setCollectionName] = useState('');
  const overview = useServiceQuery<Overview>('/knowledge/overview', 'overview');
  const o = overview.data;

  // "C" starts a new article unless a field has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey || el?.closest('input,textarea,select,[contenteditable],[role="dialog"]')) return;
      e.preventDefault();
      setEditing({ id: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const addCollection = useServiceAction(() => api.post('/knowledge/categories', { name: collectionName.trim() }), { onDone: () => { setCollectionName(''); setAddingCollection(false); } });
  const draft = useServiceAction((key: string) => api.post<{ data: { articleId: string; aiDrafted: boolean } }>('/knowledge/drafts/from-reply', { key }), {
    onDone: (r) => { notify.success(r.data.aiDrafted ? t('drafted') : t('draftedPlain')); setEditing({ id: r.data.articleId }); },
  });

  const draftSearch = useServiceAction((query: string) => api.post<{ data: { articleId: string; aiDrafted: boolean } }>('/knowledge/drafts/from-search', { query }), {
    onDone: (r) => { notify.success(r.data.aiDrafted ? t('drafted') : t('gaps.drafted')); setEditing({ id: r.data.articleId }); },
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (o?.articles ?? []).filter((a) => (tab === 'all' || a.status === tab) && (!collection || a.categoryId === collection)
      && (!audience || a.visibility === audience) && (!lang || a.languages.includes(lang))
      && (!needle || a.title.toLowerCase().includes(needle) || (a.summary ?? '').toLowerCase().includes(needle)));
    const by: Record<SortKey, (a: OverviewArticle, b: OverviewArticle) => number> = {
      views: (a, b) => b.views30d - a.views30d, updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      helpful: (a, b) => (a.helpfulPct ?? 101) - (b.helpfulPct ?? 101), tickets: (a, b) => b.tickets - a.tickets,
    };
    return [...list].sort(by[sort]);
  }, [o, tab, q, audience, lang, collection, sort]);

  const preview = async () => {
    try {
      const portals = (await api.get<{ data: { slug: string; kind: string; status: string }[] }>('/portals')).data;
      const p = portals.find((x) => x.kind === 'customer' && x.status === 'active') ?? portals.find((x) => x.kind === 'customer');
      if (p) { window.open(`/portal/${tenant}/${p.slug}`, '_blank', 'noopener'); return; }
    } catch { /* not allowed to list portals: send them to settings instead */ }
    router.push(`/${tenant}/settings/portals`);
  };

  if (editing) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Editing id={editing.id} title={editing.title} onClose={() => setEditing(null)} onOpen={(id) => setEditing({ id })} />
      </div>
    );
  }

  const languages = [...new Set((o?.articles ?? []).flatMap((a) => a.languages))];
  const answered = o && o.answeredThisMonth > 0 ? (
    <span tabIndex={0} title={t('counts.answeredHint')} aria-label={`${t('counts.answered', { count: o.answeredThisMonth })}. ${t('counts.answeredHint')}`} className="cursor-help underline decoration-dotted decoration-slate underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-focus">{t('counts.answered', { count: o.answeredThisMonth })}</span>
  ) : null;
  const subtitle = o
    ? [t('counts.published', { count: o.counts.published }), t('counts.drafts', { count: o.counts.draft }), t('counts.inReview', { count: o.counts.in_review })].join(' · ')
    : ' ';
  const when = (a: OverviewArticle) => { const u = updatedLabel(a.updatedAt, locale); return u.key ? t(`when.${u.key}`) : u.date; };
  const side = (on: boolean) => cn('-mx-3 flex h-9 items-center justify-between rounded-r-[8px] px-3 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-jade-tint font-semibold text-ink shadow-[inset_2px_0_0_var(--k-jade)]' : 'text-slate-strong');
  const linkBtn = 'inline-flex h-8 flex-none items-center justify-center whitespace-nowrap rounded-[10px] px-3 text-md font-semibold text-jade-link outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

  return (
    <RelayPage>
      <Crumbs items={[t('service'), t('title')]} />
      <RelayHeader
        title={t('title')}
        subtitle={answered ? <>{subtitle} · {answered}</> : subtitle}
        actions={
          <>
            <button type="button" className={relRowBtn} onClick={() => setAssistOpen(true)}><SparklesIcon size={16} strokeWidth={2} aria-hidden />{ta('open')}</button>
            <button type="button" className={relRowBtn} onClick={() => void preview()}><ViewedIcon size={16} strokeWidth={2} aria-hidden />{t('preview')}</button>
            <button type="button" className={relPrimary} onClick={() => setEditing({ id: null })}><PlusIcon size={16} strokeWidth={2} aria-hidden />{t('new')}<span className="font-mono text-[12px] font-normal opacity-[0.72]">C</span></button>
          </>
        }
      />
      <KnowledgeAssistSheet open={assistOpen} onOpenChange={setAssistOpen} onOpenArticle={(id) => setEditing({ id })} />
      <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-5 max-lg:grid-cols-1">
        <section className="flex min-w-0 flex-col gap-1 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('collections')}</span>
          <button type="button" aria-current={collection === ''} onClick={() => setCollection('')} className={side(collection === '')}>
            {t('allArticles')}<span className="text-[13px] font-medium text-slate tabular-nums">{o?.counts.all ?? ''}</span>
          </button>
          {(o?.categories ?? []).map((c) => (
            <button key={c.id} type="button" aria-current={collection === c.id} onClick={() => setCollection(collection === c.id ? '' : c.id)} className={side(collection === c.id)}>
              <span className="truncate">{c.name}</span><span className="text-[13px] font-medium text-slate tabular-nums">{c.count}</span>
            </button>
          ))}
          {addingCollection ? (
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (collectionName.trim()) addCollection.mutate(undefined); }}>
              <input autoFocus aria-label={t('collectionName')} placeholder={t('collectionName')} value={collectionName} onChange={(e) => setCollectionName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAddingCollection(false); }}
                className="h-8 min-w-0 flex-1 rounded-[8px] bg-surface px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-focus)]" />
              <button type="submit" disabled={!collectionName.trim() || addCollection.isPending} className="h-8 rounded-[8px] px-2 text-[13px] font-semibold text-jade-link disabled:opacity-50">{t('add')}</button>
            </form>
          ) : (
            <button type="button" onClick={() => setAddingCollection(true)} className="mt-2 inline-flex items-center gap-1.5 self-start text-[13px] font-semibold text-jade-link"><PlusIcon size={14} strokeWidth={2} aria-hidden />{t('newCollection')}</button>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-5">
          <div className="grid grid-cols-2 gap-5 max-xl:grid-cols-1">
            <InsightCard icon={<SearchIcon size={16} strokeWidth={2} aria-hidden />} title={t('gaps.title')} aside={t('gaps.window')}>
              {!o ? <Skeleton className="h-24" /> : o.gaps.length === 0 ? <p className="m-0 border-t border-divider pt-3 text-md text-slate">{t('gaps.empty')}</p> : o.gaps.map((g) => (
                <div key={g.query} className="flex min-h-10 items-center gap-3 border-t border-divider text-md">
                  <span className="min-w-0 flex-1 truncate">“{g.query}”</span>
                  <span className="text-[13px] text-slate tabular-nums">{t('gaps.searches', { count: g.searches })}</span>
                  <button type="button" className={linkBtn} disabled={draftSearch.isPending} onClick={() => draftSearch.mutate(g.query)}>{t('gaps.write')}</button>
                </div>
              ))}
            </InsightCard>
            <InsightCard icon={<SparklesIcon size={16} strokeWidth={2} aria-hidden />} title={t('reused.title')} aside={t('reused.window')}>
              {!o ? <Skeleton className="h-24" /> : o.reusedReplies.length === 0 ? <p className="m-0 border-t border-divider pt-3 text-md text-slate">{t('reused.empty')}</p> : o.reusedReplies.map((r) => (
                <div key={r.key} className="flex min-h-10 items-center gap-3 border-t border-divider text-md">
                  <span className="flex min-w-0 flex-1 flex-col"><span className="truncate">{r.topic}</span><span className="text-[12px] text-slate tabular-nums">{t('reused.tickets', { count: r.tickets })}</span></span>
                  <button type="button" className={linkBtn} disabled={draft.isPending} onClick={() => draft.mutate(r.key)}>{o.aiAvailable ? t('reused.draftAi') : t('reused.draft')}</button>
                </div>
              ))}
            </InsightCard>
          </div>

          <RelayTabs
            label={t('title')}
            value={tab}
            onChange={(v) => setTab(v as StatusTab)}
            tabs={[
              { key: 'all', label: t('tabs.all'), count: o?.counts.all }, { key: 'published', label: t('tabs.published'), count: o?.counts.published }, { key: 'in_review', label: t('tabs.inReview'), count: o?.counts.in_review },
              { key: 'draft', label: t('tabs.drafts'), count: o?.counts.draft }, { key: 'archived', label: t('tabs.archived'), count: o?.counts.archived },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox className="w-[320px]" value={q} onChange={setQ} placeholder={t('search')} hint="/" />
            <FilterChip label={t('audience')} idle={t('audienceIdle')} value={audience} onChange={setAudience} options={[{ value: 'public', label: t('aud.public') }, { value: 'internal', label: t('aud.internal') }]} anyLabel={t('aud.any')} />
            <FilterChip label={t('language')} idle={t('languageIdle')} icon={<GlobeTimezoneIcon size={14} strokeWidth={2} aria-hidden />} value={lang} onChange={setLang} options={languages.map((l) => ({ value: l, label: l.toUpperCase() }))} anyLabel={t('aud.any')} />
            <span className="flex-1" />
            <DropdownMenu
              trigger={<button type="button" className={relChip}><SortIcon size={14} strokeWidth={2} aria-hidden />{t('sortChip', { by: t(`sortBy.${sort}`) })}<ChevronDownIcon size={12} aria-hidden /></button>}
              items={(['views', 'updated', 'helpful', 'tickets'] as SortKey[]).map((k) => ({ label: t(`sortBy.${k}`), icon: sort === k ? <CheckIcon size={14} /> : <span className="size-3.5" />, onSelect: () => setSort(k) }))}
            />
          </div>

          {!o ? <Skeleton className="h-64 w-full" /> : rows.length === 0 ? (
            <Surface className="p-6"><p className="m-0 text-md text-slate">{o.counts.all === 0 ? t('empty') : t('noMatch')}</p></Surface>
          ) : (
            <Surface>
              <div role="grid" aria-label={t('title')} className="overflow-x-auto">
                <div className="min-w-[860px]">
                  <HeadRow cols={COLS}>
                    <span role="columnheader">{t('col.article')}</span><span role="columnheader">{t('col.status')}</span><span role="columnheader">{t('col.languages')}</span>
                    <span role="columnheader" className="text-right">{t('col.views')}</span><span role="columnheader">{t('col.helpful')}</span><span role="columnheader" className="text-right">{t('col.tickets')}</span><span role="columnheader">{t('col.owner')}</span>
                  </HeadRow>
                  {rows.map((a) => (
                    <BodyRow key={a.id} cols={COLS} min={56} className="cursor-pointer hover:bg-surface-sunken" onClick={() => setEditing({ id: a.id })}>
                      <span className="flex min-w-0 flex-col">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setEditing({ id: a.id }); }} className="truncate text-left font-semibold text-ink outline-none focus-visible:underline">{a.title}</button>
                        <span className="truncate text-[12px] text-slate">{[a.categoryName, t('updatedOn', { date: when(a) })].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Pill tone={statusTone(a.status)}>{t(`status.${a.status}`)}</Pill>
                      <span className="text-[13px] text-slate-strong">{a.languages.map((l) => l.toUpperCase()).join(' · ')}</span>
                      <span className="text-right tabular-nums">{a.status === 'published' ? a.views30d.toLocaleString(locale) : '—'}</span>
                      {a.helpfulPct === null ? <span className="text-slate">—</span> : (
                        <span className="flex items-center gap-2" title={t('foundHelpful', { pct: a.helpfulPct })}>
                          <Meter pct={a.helpfulPct} tone={helpfulTone(a.helpfulPct)} />
                          <span className="w-8 text-right text-[13px] font-semibold tabular-nums">{a.helpfulPct}%</span>
                        </span>
                      )}
                      <span className="text-right tabular-nums">{a.tickets > 0 ? a.tickets : '—'}</span>
                      <span className="flex items-center gap-2">{a.owner && <Initials name={a.owner} />}</span>
                    </BodyRow>
                  ))}
                </div>
              </div>
            </Surface>
          )}
        </div>
      </div>
    </RelayPage>
  );
}

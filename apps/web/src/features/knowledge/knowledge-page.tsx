'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Breadcrumb, ChevronLeftIcon, CloseIcon, DropdownMenu, LockIcon, PlusIcon, SearchIcon, Select, Skeleton, SortIcon, WebchatIcon, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { Eyebrow, PageHead, ViewTabs } from '@/features/service/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Article = { id: string; title: string; summary: string | null; body: string; status: string; visibility: string; locale: string; version: number; reviewNote: string | null; viewCount: number; helpfulYes: number; helpfulNo: number; updatedAt?: string };
type Version = { version: number; note: string | null; createdAt: string };

/** Which review actions the UI offers for a status. Mirrors the server's transition table; the server stays the authority. */
export function actionsFor(status: string): ('submit' | 'approve' | 'reject' | 'archive' | 'restore')[] {
  switch (status) {
    case 'draft': return ['submit', 'archive'];
    case 'in_review': return ['approve', 'reject'];
    case 'published': return ['archive'];
    case 'archived': return ['restore'];
    default: return [];
  }
}

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));
const helpfulPct = (a: Article) => (a.helpfulYes + a.helpfulNo > 0 ? Math.round((a.helpfulYes / (a.helpfulYes + a.helpfulNo)) * 100) : null);
const btn = 'inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-[10px] px-3.5 text-[14px] font-semibold';

function Editor({ article, onClose }: { article: Article | null; onClose: () => void }) {
  const t = useTranslations('knowledge');
  const [title, setTitle] = useState(article?.title ?? '');
  const [summary, setSummary] = useState(article?.summary ?? '');
  const [body, setBody] = useState(article?.body ?? '');
  const [visibility, setVisibility] = useState(article?.visibility ?? 'internal');
  const [note, setNote] = useState('');
  const versions = useServiceQuery<Version[]>(article ? `/knowledge/articles/${article.id}/versions` : null);
  const save = useServiceAction(
    () => (article ? api.patch(`/knowledge/articles/${article.id}`, { title, summary: summary || null, body, visibility }) : api.post('/knowledge/articles', { title, summary: summary || null, body, visibility })),
    { success: t('saved'), onDone: onClose },
  );
  const act = useServiceAction((action: string) => api.post(`/knowledge/articles/${article!.id}/${action}`, action === 'reject' ? { note } : {}), { onDone: onClose });
  const locked = article?.status === 'in_review';
  const actions = article ? actionsFor(article.status) : [];
  const primary = actions.includes('submit') ? 'submit' : actions.includes('approve') ? 'approve' : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 items-center gap-2 border-b border-divider px-6">
        <button type="button" aria-label={t('close')} onClick={onClose} className="flex size-8 items-center justify-center rounded-[8px] text-slate-strong hover:bg-surface-sunken"><ChevronLeftIcon size={16} aria-hidden /></button>
        <span className="inline-flex h-[18px] items-center rounded-[3px] bg-divider px-[5px] font-mono text-[11px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{article?.locale ?? 'en'}</span>
        {article && <span className="text-[12.5px] text-slate">{t(`status.${article.status}`)} · v{article.version}</span>}
        <span className="flex-1" />
        {!locked && <button type="button" disabled={!title.trim() || save.isPending} onClick={() => save.mutate(undefined)} className={cn(btn, 'border border-ring-control bg-surface text-ink disabled:opacity-60')}>{t('save')}</button>}
        {article && actions.filter((a) => a !== primary).map((a) => (
          <button key={a} type="button" disabled={a === 'reject' && !note.trim()} onClick={() => act.mutate(a)} className={cn(btn, 'border border-ring-control bg-surface text-ink disabled:opacity-60')}>{t(`actions.${a}`)}</button>
        ))}
        {primary && <button type="button" onClick={() => act.mutate(primary)} className={cn(btn, 'bg-jade text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]')}>{t(`actions.${primary}`)}<span className="font-mono text-[11px] font-medium opacity-70">⌘↵</span></button>}
      </div>
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3 px-6 py-8">
        {article?.status === 'published' && <p className="m-0 text-[13px] text-champagne-text">{t('editPublishedWarning')}</p>}
        {article?.reviewNote && article.status === 'draft' && <p className="m-0 text-[13px] text-slate">{t('reviewNote', { note: article.reviewNote })}</p>}
        <input aria-label={t('articleTitle')} placeholder={t('articleTitle')} value={title} disabled={locked} onChange={(e) => setTitle(e.target.value)} className="border-0 bg-transparent p-0 text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em] outline-none placeholder:text-text-disabled" />
        <input aria-label={t('summary')} placeholder={t('summary')} value={summary} disabled={locked} onChange={(e) => setSummary(e.target.value)} className="border-0 bg-transparent p-0 text-[16px] leading-[1.5] text-slate-strong outline-none placeholder:text-text-disabled" />
        <div className="flex items-center gap-3 text-[12.5px] text-slate">
          <label className="flex items-center gap-2">{t('visibility')}
            <Select aria-label={t('visibility')} value={visibility} disabled={locked} onValueChange={setVisibility} options={[{ value: 'internal', label: t('internal') }, { value: 'public', label: t('public') }]} />
          </label>
          {article && <span className="tabular-nums">{t('stats', { views: article.viewCount, yes: article.helpfulYes, no: article.helpfulNo })}</span>}
        </div>
        <textarea aria-label={t('body')} placeholder={t('body')} rows={16} value={body} disabled={locked} onChange={(e) => setBody(e.target.value)} className="resize-y border-0 bg-transparent p-0 text-[15px] leading-[1.65] outline-none placeholder:text-text-disabled" />
        {article?.status === 'in_review' && <input aria-label={t('rejectNote')} placeholder={t('rejectNote')} value={note} onChange={(e) => setNote(e.target.value)} className="h-[34px] rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none" />}
        {article && versions.data && (
          <details>
            <summary className="cursor-pointer text-[13px] text-slate">{t('versions', { count: versions.data.length })}</summary>
            <ul className="mt-1 text-[13px]">{versions.data.map((v) => <li key={v.version}>v{v.version} · {v.note ?? ''} · <time>{new Date(v.createdAt).toLocaleString()}</time></li>)}</ul>
          </details>
        )}
      </div>
    </div>
  );
}

export function KnowledgePage() {
  const t = useTranslations('knowledge');
  const f = useFormat();
  const [tab, setTab] = useState<'published' | 'draft' | 'in_review'>('published');
  const [q, setQ] = useState('');
  const [audience, setAudience] = useState<'any' | 'public' | 'internal'>('any');
  const [lang, setLang] = useState('any');
  const [editing, setEditing] = useState<Article | 'new' | null>(null);
  const list = (s: string) => `/records/knowledgeArticle?filter=${encodeURIComponent(JSON.stringify({ status: { eq: s } }))}&sort=viewCount:desc&limit=100`;
  const lists = { published: useServiceQuery<Article[]>(list('published'), 'published'), draft: useServiceQuery<Article[]>(list('draft'), 'draft'), in_review: useServiceQuery<Article[]>(list('in_review'), 'in_review') };
  const active = lists[tab];
  const rows = useMemo(() => (active.data ?? []).filter((a) => (audience === 'any' || a.visibility === audience) && (lang === 'any' || a.locale === lang)).filter((a) => !q || a.title.toLowerCase().includes(q.toLowerCase()) || (a.summary ?? '').toLowerCase().includes(q.toLowerCase())), [active.data, q, audience, lang]);
  if (editing) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
        <Editor key={editing === 'new' ? 'new' : editing.id} article={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot><Breadcrumb navLabel={t('title')} items={[{ label: t('service') }, { label: t('title') }, { label: t(`tabs.${tab === 'published' ? 'articles' : tab === 'draft' ? 'drafts' : 'inReview'}`) }]} /></BreadcrumbSlot>
      <header className="flex flex-col px-6 pt-5">
        <Eyebrow>{t('eyebrow')}</Eyebrow>
        <PageHead title={t('title')} count={t('articleCount', { count: lists.published.data?.length ?? 0 })}>
          <button type="button" onClick={() => setEditing('new')} className={cn(btn, 'h-10 rounded-[12px] bg-jade pl-3.5 pr-3 text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]')}><PlusIcon size={16} aria-hidden />{t('new')}<span className="font-mono text-[11px] font-medium opacity-70">C</span></button>
          <AskAiButton />
        </PageHead>
      </header>
      <div className="flex items-end gap-4 border-b border-divider px-6">
        <ViewTabs
          label={t('title')}
          value={tab}
          onChange={(v) => setTab(v as typeof tab)}
          tabs={[
            { id: 'published', label: t('tabs.articles'), count: lists.published.data?.length },
            { id: 'draft', label: t('tabs.drafts'), count: lists.draft.data?.length },
            { id: 'in_review', label: t('tabs.inReview'), count: lists.in_review.data?.length },
          ]}
        />
      </div>
      <div className="flex items-center gap-3 px-6 py-2.5">
        <label className="flex h-[30px] max-w-[420px] flex-1 items-center gap-2 rounded-[8px] px-2.5 text-[13.5px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
          <SearchIcon size={14} aria-hidden />
          <input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-slate" />
          <span className="font-mono text-[11px]">/</span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-6 pb-2.5">
        <DropdownMenu
          trigger={<button type="button" className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-ring-control bg-surface px-2.5 text-[13.5px]"><span className="text-slate-strong">{t('audience')}</span><span className="text-slate">{t('is')}</span><span className="font-semibold">{t(`aud.${audience}`)}</span>{audience !== 'any' && <span role="button" aria-label={t('clearFilter')} onClick={(e) => { e.stopPropagation(); setAudience('any'); }}><CloseIcon size={12} aria-hidden /></span>}</button>}
          items={(['any', 'public', 'internal'] as const).map((a) => ({ label: t(`aud.${a}`), onSelect: () => setAudience(a) }))}
        />
        <DropdownMenu
          trigger={<button type="button" className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-ring-control bg-surface px-2.5 text-[13.5px]"><span className="text-slate-strong">{t('language')}</span><span className="text-slate">{t('is')}</span><span className="font-semibold">{lang === 'any' ? t('aud.any') : lang}</span>{lang !== 'any' && <span role="button" aria-label={t('clearFilter')} onClick={(e) => { e.stopPropagation(); setLang('any'); }}><CloseIcon size={12} aria-hidden /></span>}</button>}
          items={['any', ...new Set((active.data ?? []).map((a) => a.locale))].map((l) => ({ label: l === 'any' ? t('aud.any') : l, onSelect: () => setLang(l) }))}
        />
        <span className="flex-1" />
        <span className="inline-flex h-[30px] items-center gap-1.5 px-2 text-[13.5px] text-slate-strong"><SortIcon size={14} aria-hidden />{t('sort')}<span className="font-medium text-ink">{t('mostViewed')}</span></span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-6">
        <div className="max-w-[880px]">
          {active.isLoading ? <Skeleton className="h-24" /> : rows.length ? rows.map((a) => {
            const pct = helpfulPct(a);
            return (
              <article key={a.id} className="grid grid-cols-[minmax(0,1fr)_90px_120px] items-center gap-6 border-b border-divider py-4">
                <div className="flex min-w-0 flex-col gap-[5px]">
                  <button type="button" onClick={() => setEditing(a)} className="text-left text-[16.5px] font-semibold tracking-[-0.01em] text-ink">{a.title}</button>
                  {a.summary && <p className="m-0 truncate text-[14px] leading-[1.5] text-slate-strong">{a.summary}</p>}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-slate">
                    <span className="inline-flex items-center gap-1">{a.visibility === 'public' ? <WebchatIcon size={12} aria-hidden /> : <LockIcon size={12} aria-hidden />}{a.visibility === 'public' ? t('portal') : t('internal')}</span>
                    <span className="inline-flex h-[18px] items-center rounded-[3px] bg-divider px-[5px] font-mono text-[11px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{a.locale}</span>
                    {a.updatedAt && <span>{t('updated', { date: f.relative(a.updatedAt) })}</span>}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-0.5"><span className="text-[15px] font-semibold tabular-nums">{compact(a.viewCount)}</span><span className="text-[12px] text-slate">{t('views')}</span></div>
                <div className="flex flex-col items-end gap-1">
                  {pct !== null && (
                    <span title={t('foundHelpful', { pct })} className="inline-flex items-center gap-2 tabular-nums">
                      <span className="h-1 w-14 overflow-hidden rounded-[2px] bg-divider"><span style={{ width: `${pct}%` }} className="block h-full bg-slate-strong" /></span>
                      <span className="text-[13px] font-medium">{pct}%</span>
                    </span>
                  )}
                  <span className="text-[12px] text-slate">{t('helpful')}</span>
                </div>
              </article>
            );
          }) : <p className="py-6 text-slate">{t('empty')}</p>}
        </div>
      </div>
    </div>
  );
}

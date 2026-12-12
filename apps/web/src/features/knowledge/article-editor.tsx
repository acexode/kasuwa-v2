'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, ChevronRightIcon, ClockIcon, Dialog, DropdownMenu, MoreIcon, SmsIcon, SparklesIcon, ViewedIcon } from '@kasuwa/ui';
import { useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { uploadFile } from '@/features/activities/upload';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { Pill, RelayPage, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { ghostIconBtn, FeedItem } from '@/features/relay/detail-ui';
import { BodyEditor, type AssistMode } from './body-editor';
import { MarkdownView } from './markdown';
import { PublishingPanel, type Check, type Language, type Member } from './publishing-panel';
import { useConfirm } from '@/shell/confirm';

export type Article = {
  id: string; title: string; summary: string | null; body: string; status: string; visibility: string; locale: string; version: number; reviewNote: string | null; viewCount: number; helpfulYes: number; helpfulNo: number;
  updatedAt?: string; categoryId?: string | null; createdBy?: { name?: string } | null;
};
type Version = { version: number; note: string | null; createdAt: string; createdBy?: string | null };
type Category = { id: string; name: string };
type Translation = { id: string; locale: string; status: string; title: string };
type LinkedTicket = { id: string; number: number; subject: string; status: string };
type Sources = { tickets?: { id: string; number: number; subject: string }[]; searches?: { query: string; searches: number }[] };
export type Meta = { searchTerms: string[]; factsChecked: boolean; reviewerId: string | null; sources: Sources; aiAvailable: boolean };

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

const STATUS_PILL: Record<string, PillTone> = { draft: 'neutral', in_review: 'champagne', published: 'jade', archived: 'neutral' };
const FALLBACK_LANGUAGES: Language[] = [{ code: 'en', name: 'English' }, { code: 'pcm', name: 'Nigerian Pidgin' }, { code: 'yo', name: 'Yorùbá' }, { code: 'ha', name: 'Hausa' }];
const AUTOSAVE_MS = 2500;
/** Title and summary are single-line fields that wrap on small screens; pasted line breaks become spaces. */
const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ');
const TITLE_MAX = 70;

/** What has to be true before an article can go to review. Pure, so the rules are tested without a screen. */
export function reviewChecks(a: { title: string; summary: string; categoryId: string; body: string; factsChecked: boolean; reviewerId: string }, label: (k: string) => string): Check[] {
  return [
    { key: 'title', label: label('title'), met: !!a.title.trim() && !!a.summary.trim() },
    { key: 'collection', label: label('collection'), met: !!a.categoryId },
    { key: 'heading', label: label('heading'), met: /^#{1,3}[ \t]+\S/m.test(a.body) },
    { key: 'facts', label: label('facts'), met: a.factsChecked },
    { key: 'reviewer', label: label('reviewer'), met: !!a.reviewerId },
  ];
}

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; at: Date } | { kind: 'failed' };

export function ArticleEditor({ article, initialTitle, onClose, onOpenArticle }: { article: Article | null; initialTitle?: string; onClose: () => void; onOpenArticle?: (id: string) => void }) {
  const t = useTranslations('knowledge');
  const te = useTranslations('knowledge.editor');
  const confirm = useConfirm();
  const f = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const { state: auth } = useAuth();
  const tenantId = auth.status === 'authenticated' ? auth.me.memberships.find((m) => m.slug === tenant)?.tenantId : undefined;

  const [id, setId] = useState<string | null>(article?.id ?? null);
  const [title, setTitle] = useState(article?.title ?? initialTitle ?? '');
  const [summary, setSummary] = useState(article?.summary ?? '');
  const [body, setBody] = useState(article?.body ?? '');
  const [visibility, setVisibility] = useState(article?.visibility ?? 'internal');
  const [categoryId, setCategoryId] = useState(article?.categoryId ?? '');
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [preview, setPreview] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [translating, setTranslating] = useState<string | null>(null);
  const [terms, setTerms] = useState<string[]>([]);
  const [facts, setFacts] = useState(false);
  const [reviewerId, setReviewerId] = useState('');
  const metaLoaded = useRef(false);

  const status = article?.status ?? 'draft';
  const locked = status === 'in_review' || status === 'archived';
  const autosave = status === 'draft';

  const versions = useServiceQuery<Version[]>(id ? `/knowledge/articles/${id}/versions` : null);
  const categories = useServiceQuery<Category[]>('/knowledge/categories');
  const translations = useServiceQuery<Translation[]>(id ? `/knowledge/articles/${id}/translations` : null);
  const tickets = useServiceQuery<LinkedTicket[]>(id ? `/knowledge/articles/${id}/tickets` : null);
  const meta = useServiceQuery<Meta>(id ? `/knowledge/articles/${id}/meta` : null);
  const stats = useServiceQuery<{ today: number; last30: number }>(id ? `/knowledge/articles/${id}/term-stats` : null, terms.join('|'));
  const langs = useServiceQuery<Language[]>('/knowledge/languages');
  const members = useServiceQuery<Member[]>('/members/directory?limit=100');

  // The panel starts from what the server stored; after that the screen is the source of truth.
  useEffect(() => {
    if (!meta.data || metaLoaded.current) return;
    metaLoaded.current = true;
    setTerms(meta.data.searchTerms);
    setFacts(meta.data.factsChecked);
    setReviewerId(meta.data.reviewerId ?? '');
  }, [meta.data]);

  const latest = useRef({ title, summary, body, categoryId, visibility });
  latest.current = { title, summary, body, categoryId, visibility };
  const idRef = useRef(id);
  idRef.current = id;
  const edits = useRef(0);
  const flight = useRef<Promise<void> | null>(null);

  const touch = () => { edits.current += 1; setDirty(true); };

  /** Writes the screen to the server: creates the article the first time, patches it after. */
  const persist = useCallback(async (): Promise<string | null> => {
    const v = latest.current;
    if (!v.title.trim()) return idRef.current;
    const at = edits.current;
    const payload = { title: v.title.trim(), summary: v.summary.trim() || null, body: v.body, visibility: v.visibility as 'internal' | 'public', categoryId: v.categoryId || null };
    setSave({ kind: 'saving' });
    try {
      let articleId = idRef.current;
      if (articleId) await api.patch(`/knowledge/articles/${articleId}`, payload);
      else {
        articleId = (await api.post<{ data: { id: string } }>('/knowledge/articles', payload)).data.id;
        idRef.current = articleId;
        setId(articleId);
      }
      setSave({ kind: 'saved', at: new Date() });
      if (edits.current === at) setDirty(false);
      return articleId;
    } catch (e) {
      setSave({ kind: 'failed' });
      notify.error(e);
      return null;
    }
  }, []);
  const persistOnce = useCallback(() => {
    if (!flight.current) flight.current = persist().then(() => undefined).finally(() => { flight.current = null; });
    return flight.current;
  }, [persist]);

  useEffect(() => {
    if (!dirty || !autosave || locked || !title.trim()) return;
    const h = setTimeout(() => void persistOnce(), AUTOSAVE_MS);
    return () => clearTimeout(h);
  }, [dirty, autosave, locked, title, summary, body, categoryId, visibility, persistOnce]);

  // Leaving the screen with unsaved draft text still saves it.
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty && autosave && !locked;
  useEffect(() => () => { if (dirtyRef.current) void persist(); }, [persist]);

  const saveMeta = useCallback(async (articleId: string, patch: Partial<Pick<Meta, 'searchTerms' | 'factsChecked' | 'reviewerId'>>) => {
    try { await api.patch(`/knowledge/articles/${articleId}/meta`, patch); } catch (e) { notify.error(e); }
  }, []);
  const ensureId = useCallback(async (): Promise<string | null> => {
    if (idRef.current) return idRef.current;
    if (!latest.current.title.trim()) { notify.error(new Error(te('publishing.translateNeedsSave'))); return null; }
    return persist();
  }, [persist, te]);

  // A new article gets its first save once it has a title; the panel choices made before that follow it.
  const flushedMeta = useRef(false);
  useEffect(() => {
    if (!id || flushedMeta.current || article?.id) return;
    flushedMeta.current = true;
    if (terms.length || facts || reviewerId) void saveMeta(id, { searchTerms: terms, factsChecked: facts, reviewerId: reviewerId || null });
  }, [id, article?.id, terms, facts, reviewerId, saveMeta]);

  const changeTerms = (next: string[]) => { setTerms(next); if (idRef.current) void saveMeta(idRef.current, { searchTerms: next }).then(() => void stats.refetch()); };
  const changeFacts = (v: boolean) => { setFacts(v); if (idRef.current) void saveMeta(idRef.current, { factsChecked: v }); };
  const changeReviewer = (v: string) => { setReviewerId(v); if (idRef.current) void saveMeta(idRef.current, { reviewerId: v }); };

  const qc = useQueryClient();
  // The toast outlives the editor, so the undo talks to the API directly and refreshes the lists itself.
  const undoable = (title: string, path: string) => notify.undoable(title, async () => {
    try { await api.post(path); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'service') }); notify.success(te('undone')); } catch (e) { notify.error(e); }
  }, te('undo'));
  const act = useServiceAction(async (action: string) => {
    const articleId = await ensureId();
    if (!articleId) throw new Error(te('saveFailed'));
    if (dirty && action !== 'reject') { const ok = await persist(); if (!ok) throw new Error(te('saveFailed')); }
    await api.post(`/knowledge/articles/${articleId}/${action}`, action === 'reject' ? { note } : action === 'submit' ? { reviewerId: reviewerId || null } : {});
    return { action, articleId };
  }, {
    onDone: (r) => {
      onClose();
      if (r.action === 'archive') undoable(te('archivedToast'), `/knowledge/articles/${r.articleId}/restore`);
    },
  });
  const restoreVersion = useServiceAction((v: number) => api.post(`/knowledge/articles/${id}/versions/${v}/restore`), { success: te('restored'), onDone: onClose });
  const remove = useServiceAction(() => api.delete(`/records/knowledgeArticle/${id}`), {
    onDone: () => { onClose(); undoable(te('deleted'), `/records/knowledgeArticle/${id}/restore`); },
  });
  const saveNow = useServiceAction(async () => { const ok = await persist(); if (!ok) throw new Error(te('saveFailed')); }, { success: t('saved') });

  const translate = async (code: string) => {
    const articleId = await ensureId();
    if (!articleId) return;
    if (dirty) await persist();
    setTranslating(code);
    try {
      await api.post(`/knowledge/articles/${articleId}/translations/ai`, { locale: code });
      notify.success(te('publishing.translated'));
      await translations.refetch();
    } catch (e) {
      notify.error(e);
    } finally {
      setTranslating(null);
    }
  };

  const uploadImage = async (file: File): Promise<string> => {
    const articleId = await ensureId();
    if (!articleId || !tenantId) throw new Error(te('imageFailed'));
    const { fileId } = await uploadFile(file, { target: { object: 'knowledgeArticle', id: articleId } });
    return `/api/v1/knowledge-images/${tenantId}/${fileId}`;
  };
  const resolveImage = async (src: string): Promise<string | null> => {
    const m = /\/knowledge-images\/[^/]+\/([0-9a-f-]{36})/.exec(src);
    if (!m) return null;
    return (await api.get<{ data: { url: string } }>(`/files/${m[1]}/download-url`)).data.url;
  };
  const assist = async (mode: AssistMode, text: string): Promise<string> => {
    try { return (await api.post<{ data: { text: string } }>('/knowledge/assist', { mode, text })).data.text; } catch (e) { throw new Error((e as Error).message || te('aiFailed'), { cause: e }); }
  };

  const aiAvailable = meta.data?.aiAvailable ?? false;
  const checks = useMemo(() => reviewChecks({ title, summary, categoryId, body, factsChecked: facts, reviewerId }, (k) => te(`publishing.check${k.charAt(0).toUpperCase()}${k.slice(1)}`)), [title, summary, categoryId, body, facts, reviewerId, te]);
  const missing = checks.filter((c) => !c.met);
  const canSubmit = missing.length === 0;
  const sources = meta.data?.sources ?? {};
  const sourceTickets = sources.tickets ?? [];
  const sourceSearches = sources.searches ?? [];
  const showBanner = sourceTickets.length > 0 || sourceSearches.length > 0;
  const rated = article ? article.helpfulYes + article.helpfulNo : 0;
  const helpfulPct = rated ? Math.round((article!.helpfulYes / rated) * 100) : null;
  const actions = article ? actionsFor(status) : ['submit', 'archive'];
  const languages = (langs.data?.length ? langs.data : FALLBACK_LANGUAGES);

  const savedLabel = save.kind === 'saving' ? te('saving') : save.kind === 'saved' ? te('saved', { time: f.time(save.at) })
    : save.kind === 'failed' ? te('saveFailed') : article?.updatedAt ? te('saved', { time: f.time(article.updatedAt) }) : te('notSaved');
  const ticked = save.kind === 'saved' || (save.kind === 'idle' && !!article && !dirty);

  const submitBtn = (() => {
    if (status === 'draft') return <button type="button" disabled={!canSubmit || act.isPending} title={canSubmit ? undefined : te('publishing.needs', { items: missing.map((m) => m.label).join(', ') })} onClick={() => act.mutate('submit')} className={relPrimary}>{t('actions.submit')}</button>;
    if (status === 'published') return <button type="button" disabled={!dirty || !title.trim() || saveNow.isPending} onClick={() => saveNow.mutate(undefined)} className={relPrimary}>{te('saveChanges')}</button>;
    if (status === 'in_review') return <button type="button" onClick={() => act.mutate('approve')} className={relPrimary}>{t('actions.approve')}</button>;
    return <button type="button" onClick={() => act.mutate('restore')} className={relPrimary}>{t('actions.restore')}</button>;
  })();

  const menu = [
    ...(actions.includes('archive') && article ? [{ label: te('menu.archive'), onSelect: () => act.mutate('archive') }] : []),
    { label: te('menu.history'), disabled: !versions.data?.length, children: (versions.data ?? []).map((v, i) => ({ label: `v${v.version}${v.note ? ` · ${v.note}` : ''}`, disabled: i === 0 || locked, onSelect: () => restoreVersion.mutate(v.version) })) },
    ...(status === 'draft' && id ? [{ label: te('menu.deleteDraft'), danger: true, onSelect: async () => { if (await confirm({ title: te('menu.discard'), danger: true, confirmLabel: te('menu.deleteDraft') })) remove.mutate(undefined); } }] : []),
  ];

  const count = title.length;

  return (
    <RelayPage>
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] text-slate">
          <span>{t('service')}</span>
          <ChevronRightIcon size={12} aria-hidden />
          <Link href={`/${tenant}/knowledge`} onClick={(e) => { e.preventDefault(); onClose(); }} className="text-slate no-underline hover:text-ink">{t('title')}</Link>
          <ChevronRightIcon size={12} aria-hidden />
          <span aria-current="page" className="text-ink">{title.trim() || te('newTitle')}</span>
        </nav>
        <span className="flex-1" />
        {!locked && (
          <span role="status" className="inline-flex items-center gap-1.5 text-[13px] text-slate">
            {ticked && <CheckIcon size={14} strokeWidth={2.4} className="flex-none text-jade-text" aria-hidden />}
            {dirty && save.kind === 'idle' ? te('unsavedChanges') : savedLabel}
          </span>
        )}
        <Pill tone={STATUS_PILL[status] ?? 'neutral'}>{t(`status.${status}`)}</Pill>
        {status === 'in_review' && (
          <button type="button" disabled={!note.trim() || act.isPending} onClick={() => act.mutate('reject')} className={relBtn}>{t('actions.reject')}</button>
        )}
        <button type="button" onClick={() => setPreview(true)} className={relBtn}><ViewedIcon size={16} strokeWidth={2} aria-hidden />{te('preview')}</button>
        {submitBtn}
        <DropdownMenu align="end" trigger={<button type="button" aria-label={te('moreActions')} title={te('moreActions')} className={ghostIconBtn}><MoreIcon size={18} strokeWidth={1.9} aria-hidden /></button>} items={menu} />
      </div>

      {status === 'published' && (
        <div className="rounded-[12px] bg-champagne-tint px-4 py-3 text-[13px] text-champagne-text shadow-[inset_0_0_0_1px_var(--k-ring),inset_2px_0_0_var(--k-champagne)]">{t('editPublishedWarning')}</div>
      )}
      {article?.reviewNote && status === 'draft' && (
        <div className="rounded-[12px] bg-champagne-tint px-4 py-3 text-[13px] text-champagne-text shadow-[inset_0_0_0_1px_var(--k-ring),inset_2px_0_0_var(--k-champagne)]">{t('reviewNote', { note: article.reviewNote })}</div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-5 max-lg:grid-cols-1">
        <div className="min-w-0">
          <section className="flex flex-col gap-5 rounded-card bg-surface px-12 py-8 shadow-[0_0_0_1px_var(--k-ring)] max-sm:px-4 max-sm:py-5">
            {showBanner && (
              <div className="flex items-center gap-3 rounded-[12px] bg-jade-tint px-4 py-3 text-[13px] leading-normal text-slate-strong">
                <span className="text-jade-text"><SparklesIcon size={16} strokeWidth={2} className="flex-none" aria-hidden /></span>
                <span className="flex-1">
                  {sourceTickets.length > 0 && sourceSearches[0] ? (
                    <><span className="font-semibold text-ink">{te('banner.tickets', { count: sourceTickets.length })}</span>{te('banner.andSearch', { query: sourceSearches[0].query, count: sourceSearches[0].searches })}</>
                  ) : sourceTickets.length > 0 ? (
                    <><span className="font-semibold text-ink">{te('banner.tickets', { count: sourceTickets.length })}</span>{te('banner.ticketsEnd')}</>
                  ) : (
                    <span className="font-semibold text-ink">{te('banner.onlySearch', { query: sourceSearches[0]!.query, count: sourceSearches[0]!.searches })}</span>
                  )}
                  {te('banner.check')}
                </span>
                <button type="button" onClick={() => setSourcesOpen(true)} className="flex-none rounded-[6px] font-semibold whitespace-nowrap text-jade-link outline-none focus-visible:ring-2 focus-visible:ring-focus">{te('banner.seeSources')}</button>
              </div>
            )}
            <div className="flex flex-col gap-2">
              <textarea rows={1} aria-label={te('titleLabel')} placeholder={te('titlePlaceholder')} value={title} disabled={locked} onChange={(e) => { setTitle(oneLine(e.target.value)); touch(); }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                className="m-0 box-border w-full border-0 bg-transparent p-0 text-[32px] leading-[1.15] font-semibold tracking-[-0.025em] text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled field-sizing-content resize-none" />
              <textarea rows={1} aria-label={t('summary')} placeholder={te('summaryPlaceholder')} value={summary} disabled={locked} onChange={(e) => { setSummary(oneLine(e.target.value)); touch(); }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                className="m-0 box-border w-full border-0 bg-transparent p-0 text-[16px] leading-normal text-slate-strong outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled field-sizing-content resize-none" />
              <span className={`text-[12px] tabular-nums ${count > TITLE_MAX ? 'text-status-critical-text' : 'text-slate'}`}>{te('titleHint', { count })}</span>
            </div>
            <div className="h-px bg-divider" />
            <BodyEditor
              value={article?.body ?? ''}
              onChange={(md) => { setBody(md); touch(); }}
              disabled={locked}
              ariaLabel={t('body')}
              placeholder={te('bodyHint')}
              onUploadImage={uploadImage}
              resolveImage={resolveImage}
              onAssist={aiAvailable ? assist : undefined}
              assistHint={te('tool.askAiOff')}
              onError={(m) => notify.error(new Error(m || te('imageFailed')))}
            />
          </section>
          {status === 'in_review' && (
            <section className="mt-5 flex flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
              <span className="text-[16px] font-semibold">{te('reviewTitle')}</span>
              <p className="m-0 text-md text-slate-strong">{te('reviewHint')}</p>
              <input aria-label={t('rejectNote')} placeholder={t('rejectNote')} value={note} onChange={(e) => setNote(e.target.value)} className="h-9 rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
            </section>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <PublishingPanel
            locked={locked}
            categories={categories.data ?? []}
            categoryId={categoryId}
            onCategory={(v) => { setCategoryId(v); touch(); }}
            visibility={visibility}
            onVisibility={(v) => { setVisibility(v); touch(); }}
            sourceLocale={article?.locale ?? 'en'}
            languages={languages}
            translations={(translations.data ?? []).filter((x) => x.id !== id)}
            statusLabel={(s) => t(`status.${s}`)}
            aiAvailable={aiAvailable}
            canTranslate={!!id || !!title.trim()}
            translating={translating}
            onTranslate={(code) => void translate(code)}
            onOpenTranslation={(tid) => onOpenArticle?.(tid)}
            terms={terms}
            onTerms={changeTerms}
            stats={id ? (stats.data ?? null) : null}
            reviewers={members.data ?? []}
            reviewerId={reviewerId}
            onReviewer={changeReviewer}
            checks={checks}
            factsChecked={facts}
            onFacts={changeFacts}
          />
          <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <span className="text-[16px] font-semibold">{te('live.title')}</span>
            {status === 'draft' || !article ? (
              <span className="text-[13px] leading-normal text-slate-strong">{te('live.draft')}</span>
            ) : (
              <div className="flex flex-col gap-3 pt-1">
                <div className="flex flex-col gap-2">
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{te('fact.views')}</span><span className="tabular-nums">{f.number(article.viewCount)}</span></div>
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{te('helpfulYes')}</span><span className="tabular-nums">{article.helpfulYes}</span></div>
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{te('helpfulNo')}</span><span className="tabular-nums">{article.helpfulNo}</span></div>
                  <span className="block h-1.5 rounded-[3px] bg-divider"><span className="block h-full rounded-[3px] bg-jade" style={{ width: `${helpfulPct ?? 0}%` }} /></span>
                  <span className="text-[13px] text-slate">{helpfulPct === null ? te('noRatings') : t('foundHelpful', { pct: helpfulPct })}</span>
                </div>
                <div className="flex flex-col gap-1 border-t border-divider pt-3">
                  <span className="flex items-center justify-between text-[14px] font-semibold">{te('ticketsTitle')}<span className="text-[13px] font-normal text-slate tabular-nums">{tickets.data?.length ?? 0}</span></span>
                  {tickets.data?.length ? tickets.data.map((k) => (
                    <FeedItem key={k.id} icon={<SmsIcon size={14} strokeWidth={2} />} title={<Link href={`/${tenant}/service/${k.id}`} className="text-ink no-underline hover:underline">TK-{k.number} · {k.subject}</Link>} sub={k.status.replace('_', ' ')} />
                  )) : <p className="m-0 py-1 text-md text-slate-strong">{te('noTickets')}</p>}
                </div>
                <div className="flex flex-col gap-1 border-t border-divider pt-3">
                  <span className="flex items-center justify-between text-[14px] font-semibold">{te('historyTitle')}{versions.data && <span className="text-[13px] font-normal text-slate tabular-nums">{t('versions', { count: versions.data.length })}</span>}</span>
                  {versions.data?.length ? versions.data.map((v, i) => (
                    <FeedItem
                      key={v.version}
                      icon={i === 0 ? <CheckIcon size={14} strokeWidth={2} /> : <ClockIcon size={14} strokeWidth={2} />}
                      title={<span className="flex items-center gap-2">v{v.version}{v.note ? ` · ${v.note}` : ''}{i > 0 && !locked && <button type="button" className="ml-auto text-[12px] font-semibold text-jade-link" onClick={() => restoreVersion.mutate(v.version)}>{te('restore')}</button>}</span>}
                      sub={f.dateTime(v.createdAt)}
                    />
                  )) : <p className="m-0 py-1 text-md text-slate-strong">{te('noHistory')}</p>}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      <Dialog open={preview} onOpenChange={setPreview} title={title.trim() || te('newTitle')} description={summary || undefined} size="lg" closeLabel={te('banner.close')}>
        <div className="max-h-[60vh] overflow-y-auto"><MarkdownView source={body} className="text-[16px]" /></div>
      </Dialog>
      <Dialog open={sourcesOpen} onOpenChange={setSourcesOpen} title={te('banner.sourcesTitle')} closeLabel={te('banner.close')}>
        <div className="flex flex-col gap-4">
          {sourceTickets.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{te('banner.sourceTickets')}</span>
              {sourceTickets.map((k) => <Link key={k.id} href={`/${tenant}/service/${k.id}`} className="text-md text-ink no-underline hover:underline">TK-{k.number} · {k.subject}</Link>)}
            </div>
          )}
          {sourceSearches.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{te('banner.sourceSearches')}</span>
              {sourceSearches.map((s) => <span key={s.query} className="flex justify-between gap-3 text-md"><span>“{s.query}”</span><span className="text-slate tabular-nums">{te('banner.searchCount', { count: s.searches })}</span></span>)}
            </div>
          )}
        </div>
      </Dialog>
    </RelayPage>
  );
}

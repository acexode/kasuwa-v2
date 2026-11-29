'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { CheckIcon, ClockIcon, DropdownMenu, KbdChip, LinkIcon, PlusIcon, Select, SmsIcon, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { Crumbs, RelayPage, Seg, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { DCard, DetailGrid, Fact, FactGroup, FactsCard, FeedItem, HeadCard, linkBtn, StageStrip, type Stage } from '@/features/relay/detail-ui';
import { applyFormat, MarkdownView, type Format } from './markdown';

export type Article = {
  id: string; title: string; summary: string | null; body: string; status: string; visibility: string; locale: string; version: number; reviewNote: string | null; viewCount: number; helpfulYes: number; helpfulNo: number;
  updatedAt?: string; categoryId?: string | null; createdBy?: { name?: string } | null;
};
type Version = { version: number; note: string | null; createdAt: string; createdBy?: string | null };
type Category = { id: string; name: string };
type Translation = { id: string; locale: string; status: string; title: string };
type LinkedTicket = { id: string; number: number; subject: string; status: string };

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
const LOCALES = ['en', 'fr', 'pcm'] as const;
const tool = 'inline-flex h-8 min-w-8 items-center justify-center rounded-[8px] px-2 text-[13px] font-semibold text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40';
const field = 'flex min-h-9 items-center rounded-[8px] bg-surface px-2.5 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';

export function ArticleEditor({ article, initialTitle, onClose }: { article: Article | null; initialTitle?: string; onClose: () => void }) {
  const t = useTranslations('knowledge');
  const te = useTranslations('knowledge.editor');
  const f = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const [title, setTitle] = useState(article?.title ?? initialTitle ?? '');
  const [summary, setSummary] = useState(article?.summary ?? '');
  const [body, setBody] = useState(article?.body ?? '');
  const [visibility, setVisibility] = useState(article?.visibility ?? 'internal');
  const [categoryId, setCategoryId] = useState(article?.categoryId ?? '');
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [note, setNote] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const versions = useServiceQuery<Version[]>(article ? `/knowledge/articles/${article.id}/versions` : null);
  const categories = useServiceQuery<Category[]>('/knowledge/categories');
  const translations = useServiceQuery<Translation[]>(article ? `/knowledge/articles/${article.id}/translations` : null);
  const tickets = useServiceQuery<LinkedTicket[]>(article ? `/knowledge/articles/${article.id}/tickets` : null);
  const payload = () => ({ title, summary: summary || null, body, visibility, categoryId: categoryId || null });
  const save = useServiceAction(
    () => (article ? api.patch(`/knowledge/articles/${article.id}`, payload()) : api.post('/knowledge/articles', payload())),
    { success: t('saved'), onDone: onClose },
  );
  const act = useServiceAction((action: string) => api.post(`/knowledge/articles/${article!.id}/${action}`, action === 'reject' ? { note } : {}), { onDone: onClose });
  const restoreVersion = useServiceAction((v: number) => api.post(`/knowledge/articles/${article!.id}/versions/${v}/restore`), { success: te('restored'), onDone: onClose });
  const addTranslation = useServiceAction((loc: string) => api.post(`/knowledge/articles/${article!.id}/translations`, { locale: loc }), { success: te('translationAdded') });

  const locked = article?.status === 'in_review';
  const actions = article ? actionsFor(article.status) : [];
  const primary = actions.includes('submit') ? 'submit' : actions.includes('approve') ? 'approve' : null;
  const status = article?.status ?? 'draft';
  const rated = article ? article.helpfulYes + article.helpfulNo : 0;
  const helpfulPct = rated ? Math.round((article!.helpfulYes / rated) * 100) : null;
  const collection = categories.data?.find((c) => c.id === categoryId)?.name;
  const updated = article?.updatedAt ? f.date(article.updatedAt, 'medium') : null;
  const author = article?.createdBy?.name;
  const have = new Set((translations.data ?? []).map((x) => x.locale));
  const missing = LOCALES.filter((l) => !have.has(l) && l !== (article?.locale ?? 'en'));

  const format = (fmt: Format) => {
    const el = area.current;
    if (!el || locked) return;
    const r = applyFormat(body, el.selectionStart, el.selectionEnd, fmt);
    setBody(r.text);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(r.start, r.end); });
  };
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); format('bold'); } else if (k === 'i') { e.preventDefault(); format('italic'); } else if (k === 'k') { e.preventDefault(); format('link'); }
  };

  const stages: Stage[] = [
    { key: 'draft', label: te('stage.draft'), state: status === 'draft' ? 'current' : 'done', sub: article ? te('stage.version', { version: article.version }) : te('stage.unsaved') },
    { key: 'review', label: te('stage.review'), state: status === 'in_review' ? 'current' : status === 'published' || status === 'archived' ? 'done' : 'todo', sub: status === 'in_review' ? te('stage.waiting') : status === 'draft' ? te('stage.notSubmitted') : te('stage.approved') },
    { key: 'published', label: te('stage.published'), state: status === 'published' ? 'current' : status === 'archived' ? 'done' : 'todo', sub: status === 'published' ? (visibility === 'public' ? te('stage.livePortal') : te('stage.liveInternal')) : te('stage.notLive') },
    { key: 'archived', label: te('stage.archived'), state: status === 'archived' ? 'current' : 'todo', sub: status === 'archived' ? te('stage.retired') : ' ' },
  ];

  const toolbar: [Format, string, string][] = [['h2', 'H2', te('tool.h2')], ['h3', 'H3', te('tool.h3')], ['bold', 'B', te('tool.bold')], ['italic', 'I', te('tool.italic')], ['ul', '•', te('tool.ul')], ['ol', '1.', te('tool.ol')], ['quote', '❝', te('tool.quote')], ['code', '</>', te('tool.code')]];

  return (
    <RelayPage>
      <Crumbs items={[t('service'), { label: t('title'), href: `/${tenant}/knowledge` }, title.trim() || te('newTitle')]} />
      <HeadCard
        eyebrowText={te('eyebrow', { locale: (article?.locale ?? 'en').toUpperCase() })}
        title={title}
        titleNode={
          <input aria-label={t('articleTitle')} placeholder={t('articleTitle')} value={title} disabled={locked} onChange={(e) => setTitle(e.target.value)} className="m-0 field-sizing-content max-w-full min-w-[240px] border-0 bg-transparent p-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none placeholder:text-text-disabled" />
        }
        pill={{ tone: STATUS_PILL[status] ?? 'neutral', text: t(`status.${status}`) }}
        context={[collection, t(visibility === 'public' ? 'public' : 'internal'), article ? te('stage.version', { version: article.version }) : null, updated ? te('updatedOn', { date: updated }) : null].filter(Boolean).join(' · ')}
        figureLabel={te('helpfulLabel')}
        figure={helpfulPct === null ? '—' : `${helpfulPct}%`}
        actions={
          <>
            {!locked && <button type="button" disabled={!title.trim() || save.isPending} onClick={() => save.mutate(undefined)} className={relBtn}>{t('save')}</button>}
            {article && actions.filter((a) => a !== primary).map((a) => (
              <button key={a} type="button" disabled={a === 'reject' && !note.trim()} onClick={() => act.mutate(a)} className={relBtn}>{t(`actions.${a}`)}</button>
            ))}
            {primary && <button type="button" onClick={() => act.mutate(primary)} className={relPrimary}>{t(`actions.${primary}`)}<KbdChip tone="onPrimary">⌘↵</KbdChip></button>}
          </>
        }
        trailing={<button type="button" onClick={onClose} className={linkBtn}>{te('back')}</button>}
      >
        <StageStrip stages={stages} label={te('stages')} />
      </HeadCard>

      <DetailGrid
        left={
          <FactsCard title={te('details')}>
            <FactGroup title={te('group.article')}>
              <Fact label={te('fact.status')}>{t(`status.${status}`)}</Fact>
              <Fact label={te('fact.collection')}>
                <Select aria-label={te('fact.collection')} value={categoryId} placeholder={te('noCollection')} disabled={locked} onValueChange={setCategoryId} options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
              </Fact>
              <Fact label={t('visibility')}>
                <Select aria-label={t('visibility')} value={visibility} disabled={locked} onValueChange={setVisibility} options={[{ value: 'internal', label: t('internal') }, { value: 'public', label: t('public') }]} />
              </Fact>
            </FactGroup>
            <FactGroup title={te('group.languages')}>
              <Fact label={te('fact.language')}>{(article?.locale ?? 'en').toUpperCase()}</Fact>
              <Fact label={te('fact.translations')}>
                <span className="flex flex-col gap-1">
                  {(translations.data ?? []).filter((x) => x.id !== article?.id).map((x) => <span key={x.id} className="inline-flex items-center gap-2"><span className="font-mono text-[12px] uppercase">{x.locale}</span><span className="text-slate-strong">{t(`status.${x.status}`)}</span></span>)}
                  {article && !(translations.data ?? []).some((x) => x.id !== article.id) && <span className="text-slate-strong">{te('noTranslations')}</span>}
                  {article && missing.length > 0 && (
                    <DropdownMenu trigger={<button type="button" className={cn(linkBtn, '!h-7 w-fit !px-0')}><PlusIcon size={14} strokeWidth={2} aria-hidden />{te('addTranslation')}</button>} items={missing.map((l) => ({ label: l.toUpperCase(), onSelect: () => addTranslation.mutate(l) }))} />
                  )}
                </span>
              </Fact>
            </FactGroup>
            <FactGroup title={te('group.record')}>
              <Fact label={te('fact.author')}>{author ?? '—'}</Fact>
              <Fact label={te('fact.updated')}>{updated ?? '—'}</Fact>
              <Fact label={te('fact.views')}>{article ? f.number(article.viewCount) : '—'}</Fact>
              <Fact label={te('fact.helpful')}>{helpfulPct === null ? te('noRatings') : t('foundHelpful', { pct: helpfulPct })}</Fact>
              <Fact label={te('fact.tickets')}>{article ? (tickets.data?.length ?? 0) : '—'}</Fact>
            </FactGroup>
          </FactsCard>
        }
        main={
          <>
            {(article?.status === 'published' || (article?.reviewNote && article.status === 'draft')) && (
              <div className="rounded-[12px] bg-champagne-tint px-4 py-3 text-[13px] text-champagne-text shadow-[inset_0_0_0_1px_var(--k-ring),inset_2px_0_0_var(--k-champagne)]">
                {article.status === 'published' ? t('editPublishedWarning') : t('reviewNote', { note: article.reviewNote ?? '' })}
              </div>
            )}
            <DCard
              title={te('articleCard')}
              action={<Seg size={28} label={te('mode')} value={mode} onChange={setMode} options={[{ value: 'write', label: te('write') }, { value: 'preview', label: te('previewTab') }]} />}
            >
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-slate">{t('summary')}</span>
                <span className={field}><input aria-label={t('summary')} placeholder={te('summaryHint')} value={summary} disabled={locked} onChange={(e) => setSummary(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-text-disabled" /></span>
              </label>
              {mode === 'write' ? (
                <div className="flex flex-col overflow-hidden rounded-[10px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
                  <div role="toolbar" aria-label={te('toolbar')} className="flex flex-wrap items-center gap-0.5 border-b border-divider bg-surface-sunken px-1.5 py-1">
                    {toolbar.map(([fmt, glyph, label]) => <button key={fmt} type="button" aria-label={label} title={label} disabled={locked} onClick={() => format(fmt)} className={cn(tool, fmt === 'italic' && 'italic', fmt === 'code' && 'font-mono text-[12px]')}>{glyph}</button>)}
                    <button type="button" aria-label={te('tool.link')} title={`${te('tool.link')} · ⌘K`} disabled={locked} onClick={() => format('link')} className={tool}><LinkIcon size={14} strokeWidth={2} aria-hidden /></button>
                  </div>
                  <textarea ref={area} aria-label={t('body')} placeholder={te('bodyHint')} rows={18} value={body} disabled={locked} onChange={(e) => setBody(e.target.value)} onKeyDown={onKey} className="resize-y border-0 bg-transparent px-4 py-3 text-[15px] leading-[1.65] outline-none placeholder:text-text-disabled" />
                </div>
              ) : (
                <div className="min-h-[200px] rounded-[10px] px-4 py-3 shadow-[inset_0_0_0_1px_var(--k-divider)]">
                  {body.trim() ? <MarkdownView source={body} /> : <p className="m-0 text-md text-slate">{te('previewEmpty')}</p>}
                </div>
              )}
              <span className="text-[12px] text-slate">{te('formatHint')}</span>
            </DCard>
            {locked && (
              <DCard title={te('reviewTitle')} gap={2}>
                <p className="m-0 text-md text-slate-strong">{te('reviewHint')}</p>
                <input aria-label={t('rejectNote')} placeholder={t('rejectNote')} value={note} onChange={(e) => setNote(e.target.value)} className="h-9 rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none" />
              </DCard>
            )}
          </>
        }
        right={
          <>
            <DCard title={te('performance')} gap={2}>
              {article ? (
                <>
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{te('fact.views')}</span><span className="tabular-nums">{f.number(article.viewCount)}</span></div>
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{te('helpfulYes')}</span><span className="tabular-nums">{article.helpfulYes}</span></div>
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{te('helpfulNo')}</span><span className="tabular-nums">{article.helpfulNo}</span></div>
                  <span className="block h-1.5 rounded-[3px] bg-divider"><span className="block h-full rounded-[3px] bg-jade" style={{ width: `${helpfulPct ?? 0}%` }} /></span>
                  <span className="text-[13px] text-slate">{helpfulPct === null ? te('noRatings') : t('foundHelpful', { pct: helpfulPct })}</span>
                </>
              ) : <p className="m-0 text-md text-slate-strong">{te('performanceNew')}</p>}
            </DCard>
            <DCard title={te('ticketsTitle')} gap={1} action={<span className="text-[13px] text-slate tabular-nums">{tickets.data?.length ?? 0}</span>}>
              {tickets.data?.length ? tickets.data.map((k) => (
                <FeedItem key={k.id} icon={<SmsIcon size={14} strokeWidth={2} />} title={<Link href={`/${tenant}/service/${k.id}`} className="text-ink no-underline hover:underline">TK-{k.number} · {k.subject}</Link>} sub={k.status.replace('_', ' ')} />
              )) : <p className="m-0 py-1 text-md text-slate-strong">{te('noTickets')}</p>}
            </DCard>
            <DCard title={te('historyTitle')} gap={1} action={versions.data ? <span className="text-[13px] text-slate tabular-nums">{t('versions', { count: versions.data.length })}</span> : undefined}>
              {versions.data?.length ? versions.data.map((v, i) => (
                <FeedItem
                  key={v.version}
                  icon={i === 0 ? <CheckIcon size={14} strokeWidth={2} /> : <ClockIcon size={14} strokeWidth={2} />}
                  title={<span className="flex items-center gap-2">v{v.version}{v.note ? ` · ${v.note}` : ''}{i > 0 && !locked && <button type="button" className="ml-auto text-[12px] font-semibold text-jade-link" onClick={() => restoreVersion.mutate(v.version)}>{te('restore')}</button>}</span>}
                  sub={f.dateTime(v.createdAt)}
                />
              )) : <p className="m-0 py-1 text-md text-slate-strong">{te('noHistory')}</p>}
            </DCard>
          </>
        }
      />
    </RelayPage>
  );
}

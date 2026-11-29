'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { KbdChip, ChevronLeftIcon, Select, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';

export type Article = { id: string; title: string; summary: string | null; body: string; status: string; visibility: string; locale: string; version: number; reviewNote: string | null; viewCount: number; helpfulYes: number; helpfulNo: number; updatedAt?: string };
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

const btn = 'inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-[10px] px-3.5 text-[14px] font-semibold';

export function ArticleEditor({ article, initialTitle, onClose }: { article: Article | null; initialTitle?: string; onClose: () => void }) {
  const t = useTranslations('knowledge');
  const [title, setTitle] = useState(article?.title ?? initialTitle ?? '');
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
        {primary && <button type="button" onClick={() => act.mutate(primary)} className={cn(btn, 'bg-jade text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]')}>{t(`actions.${primary}`)}<KbdChip tone="onPrimary">⌘↵</KbdChip></button>}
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


'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Checkbox, KnowledgeBaseIcon, Sheet, Skeleton, SparklesIcon } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { Pill, Seg, SearchBox, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { eyebrow } from '@/features/relay/detail-ui';
import { useKnowledgeAnswer, useKnowledgeSearch, type AnswerResult, type SearchScope } from './use-knowledge-assist';

const CONFIDENCE_TONE: Record<AnswerResult['confidence'], PillTone> = { high: 'jade', low: 'champagne', none: 'neutral' };

function SearchPane({ onOpenArticle }: { onOpenArticle: (id: string) => void }) {
  const t = useTranslations('w24b.ka');
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<SearchScope>('internal');
  const hits = useKnowledgeSearch(q, scope);
  const list = hits.data ?? [];
  return (
    <div className="flex flex-col gap-4 p-6">
      <SearchBox className="w-full" value={q} onChange={setQ} placeholder={t('search.placeholder')} />
      <div className="flex flex-wrap items-center gap-3">
        <Seg<SearchScope> label={t('search.scope')} size={32} value={scope} onChange={setScope} options={[{ value: 'internal', label: t('search.internal') }, { value: 'public', label: t('search.public') }]} />
        <p className="m-0 min-w-0 flex-1 text-[12.5px] text-slate">{scope === 'internal' ? t('search.internalHint') : t('search.publicHint')}</p>
      </div>
      {!q.trim() ? (
        <p className="m-0 rounded-[10px] bg-surface-sunken px-3 py-4 text-[13px] text-slate">{t('search.start')}</p>
      ) : hits.isLoading ? <Skeleton className="h-32" /> : hits.isError ? <Banner tone="danger" title={t('search.failed')}>{t('search.failedHint')}</Banner> : list.length === 0 ? (
        <p className="m-0 rounded-[10px] bg-surface-sunken px-3 py-4 text-[13px] text-slate">{t('search.none', { q: q.trim() })}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" aria-label={t('search.results')}>
          {list.map((h) => (
            <li key={h.articleId} className="border-b border-divider last:border-b-0">
              <button type="button" onClick={() => onOpenArticle(h.articleId)} className="flex w-full flex-col gap-1 py-3 text-left outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
                <span className="flex items-center gap-2">
                  <KnowledgeBaseIcon size={14} aria-hidden className="flex-none text-slate-strong" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{h.title}</span>
                  {h.slug === null && <Pill tone="champagne">{t('search.internalOnly')}</Pill>}
                  <span className="flex-none font-mono text-[12px] uppercase text-slate">{h.locale}</span>
                </span>
                {h.summary && <span className="line-clamp-2 pl-[22px] text-[13px] text-slate">{h.summary}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AskPane({ onOpenArticle }: { onOpenArticle: (id: string) => void }) {
  const t = useTranslations('w24b.ka');
  const api = useKnowledgeAnswer();
  const [question, setQuestion] = useState('');
  const [internal, setInternal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AnswerResult | null>(null);
  const ask = async () => {
    setBusy(true);
    setAnswer(null);
    try { setAnswer(await api.ask(question.trim(), { includeInternal: internal })); } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-4 p-6">
      <label className="flex flex-col gap-1.5 text-[13px] font-medium">
        {t('ask.label')}
        <textarea rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={t('ask.placeholder')} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && question.trim() && !busy) { e.preventDefault(); void ask(); } }}
          className="w-full resize-y rounded-nav bg-surface px-3 py-2.5 text-[14px] font-normal leading-[1.55] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:text-slate focus-visible:ring-2 focus-visible:ring-focus" />
      </label>
      <div className="flex items-center gap-3">
        <span className="flex-1 text-[13px] text-slate-strong"><Checkbox checked={internal} onCheckedChange={(v) => setInternal(v === true)} label={t('ask.includeInternal')} /></span>
        <button type="button" className={relPrimary} disabled={!question.trim() || busy} onClick={() => void ask()}><SparklesIcon size={16} strokeWidth={2} aria-hidden />{t('ask.action')}</button>
      </div>
      {busy && <Skeleton className="h-28" />}
      {answer && (
        <section aria-label={t('ask.answer')} className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex items-center gap-2">
            <span className={eyebrow}>{t('ask.answer')}</span>
            <span className="flex-1" />
            <Pill tone={CONFIDENCE_TONE[answer.confidence]}>{t(`ask.confidence.${answer.confidence}`)}</Pill>
          </div>
          <p className="m-0 whitespace-pre-wrap text-[14px] leading-[1.55]">{answer.answer}</p>
          {answer.handoff && <Banner tone="warning">{t('ask.handoff')}</Banner>}
          {answer.citations.length > 0 && (
            <div className="flex flex-col gap-1.5 border-t border-divider pt-3">
              <span className={eyebrow}>{t('ask.sources')}</span>
              <ul className="m-0 flex list-none flex-col p-0">
                {answer.citations.map((c) => (
                  <li key={c.articleId}><button type="button" onClick={() => onOpenArticle(c.articleId)} className="inline-flex items-center gap-2 py-1 text-left text-[13.5px] font-medium text-jade-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus"><KnowledgeBaseIcon size={14} aria-hidden />{c.title}</button></li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Agent-side panel on the knowledge page: search every article (internal ones too) or ask a question and get a cited answer. */
export function KnowledgeAssistSheet({ open, onOpenChange, onOpenArticle }: { open: boolean; onOpenChange: (o: boolean) => void; onOpenArticle: (id: string) => void }) {
  const t = useTranslations('w24b.ka');
  const [tab, setTab] = useState<'search' | 'ask'>('search');
  const open1 = (id: string) => { onOpenChange(false); onOpenArticle(id); };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle')} closeLabel={t('close')} className="!max-w-[560px]">
      <div className="flex flex-col">
        <div className="px-6 pt-4">
          <Seg<'search' | 'ask'> label={t('title')} size={32} value={tab} onChange={setTab} options={[{ value: 'search', label: t('tabs.search') }, { value: 'ask', label: t('tabs.ask') }]} />
        </div>
        {tab === 'search' ? <SearchPane onOpenArticle={open1} /> : <AskPane onOpenArticle={open1} />}
      </div>
    </Sheet>
  );
}

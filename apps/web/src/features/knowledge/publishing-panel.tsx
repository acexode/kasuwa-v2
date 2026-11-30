'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon, DropdownMenu, KnowledgeBaseIcon, cn } from '@kasuwa/ui';
import { Pill, type PillTone } from '@/features/relay/relay-ui';

export type Language = { code: string; name: string };
export type TranslationRow = { id: string; locale: string; status: string };
export type Member = { id: string; name: string; email: string };
export type Check = { key: string; label: string; met: boolean };

const card = 'flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]';
const section = 'flex flex-col gap-3 border-t border-divider py-4';
const label = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';
const selectBox = 'flex h-9 w-full items-center justify-between gap-2 rounded-[10px] bg-transparent px-3 text-left text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={section}>
      <div className="flex items-center justify-between"><span className={label}>{title}</span></div>
      {children}
    </div>
  );
}

/** A 36px select that opens the shared menu; the trigger is drawn to the design, the menu is the app's. */
function PickBox({ value, placeholder, options, onPick, disabled, icon, ariaLabel }: { value: string; placeholder: string; options: { value: string; label: string }[]; onPick: (v: string) => void; disabled?: boolean; icon?: ReactNode; ariaLabel: string }) {
  const current = options.find((o) => o.value === value);
  return (
    <DropdownMenu
      className="min-w-[var(--radix-dropdown-menu-trigger-width)]"
      trigger={
        <button type="button" aria-label={ariaLabel} disabled={disabled} className={selectBox}>
          <span className={cn('inline-flex min-w-0 items-center gap-2', !current && 'text-text-disabled')}>{icon}<span className="truncate">{current?.label ?? placeholder}</span></span>
          <ChevronDownIcon size={14} strokeWidth={2} className="flex-none text-slate" aria-hidden />
        </button>
      }
      items={options.map((o) => ({ label: o.label, icon: o.value === value ? <CheckIcon size={14} /> : <span className="size-3.5" />, onSelect: () => onPick(o.value) }))}
    />
  );
}

function AudienceCard({ on, title, hint, onPick, disabled, name }: { on: boolean; title: string; hint: string; onPick: () => void; disabled?: boolean; name: string }) {
  return (
    <label className={cn('flex cursor-pointer gap-3 rounded-[10px] p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus', on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]', disabled && 'cursor-default opacity-60')}>
      <input type="radio" name={name} checked={on} disabled={disabled} onChange={onPick} className="sr-only" />
      <span aria-hidden className={cn('mt-0.5 size-4 flex-none rounded-full', on ? 'shadow-[inset_0_0_0_5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')} />
      <span className="flex flex-col gap-0.5"><span className="text-[14px] font-semibold">{title}</span><span className="text-[12px] text-slate">{hint}</span></span>
    </label>
  );
}

function Terms({ terms, onChange, disabled }: { terms: string[]; onChange: (t: string[]) => void; disabled?: boolean }) {
  const t = useTranslations('knowledge.editor.publishing');
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const add = (raw: string) => {
    const v = raw.trim().replace(/\s+/g, ' ');
    setDraft('');
    if (v && !terms.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...terms, v]);
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {terms.map((x) => (
        <span key={x} className="group inline-flex h-6 flex-none items-center gap-1 rounded-[3px] bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong">
          {x}
          {/* Hidden until hover or focus, so the chip reads exactly as designed at rest. */}
          {!disabled && <button type="button" aria-label={t('removeTerm', { term: x })} onClick={() => onChange(terms.filter((y) => y !== x))} className="hidden size-3.5 items-center justify-center rounded-[3px] text-[12px] leading-none text-slate outline-none group-focus-within:inline-flex group-hover:inline-flex hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">×</button>}
        </span>
      ))}
      {!disabled && (
        <input
          ref={input}
          aria-label={t('addTermLabel')}
          placeholder={t('addTerm')}
          value={draft}
          size={Math.max(4, draft.length + 1)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => add(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(draft); }
            else if (e.key === 'Backspace' && !draft && terms.length) onChange(terms.slice(0, -1));
          }}
          className="h-6 min-w-12 bg-transparent px-2 text-[12px] text-ink outline-none placeholder:text-slate focus-visible:rounded-[3px] focus-visible:ring-2 focus-visible:ring-focus"
        />
      )}
    </div>
  );
}

const STATUS_TONE: Record<string, PillTone> = { draft: 'neutral', in_review: 'champagne', published: 'jade', archived: 'neutral' };

export type PublishingPanelProps = {
  locked: boolean;
  categories: { id: string; name: string }[];
  categoryId: string;
  onCategory: (id: string) => void;
  visibility: string;
  onVisibility: (v: 'internal' | 'public') => void;
  sourceLocale: string;
  languages: Language[];
  translations: TranslationRow[];
  statusLabel: (s: string) => string;
  aiAvailable: boolean;
  canTranslate: boolean;
  translating: string | null;
  onTranslate: (code: string) => void;
  onOpenTranslation: (id: string) => void;
  terms: string[];
  onTerms: (t: string[]) => void;
  stats: { today: number; last30: number } | null;
  reviewers: Member[];
  reviewerId: string;
  onReviewer: (id: string) => void;
  checks: Check[];
  factsChecked: boolean;
  onFacts: (v: boolean) => void;
};

/** The right-hand "Publishing" card: collection, audience, languages, search terms and the review checklist. */
export function PublishingPanel(p: PublishingPanelProps) {
  const t = useTranslations('knowledge.editor.publishing');
  const te = useTranslations('knowledge.editor');
  const name = (l: Language) => (te.has(`langName.${l.code}`) ? te(`langName.${l.code}`) : l.name);
  const source = p.languages.find((l) => l.code === p.sourceLocale) ?? { code: p.sourceLocale, name: p.sourceLocale.toUpperCase() };
  const others = p.languages.filter((l) => l.code !== source.code);
  const aiOff = !p.aiAvailable;
  return (
    <section className={card} aria-label={t('title')}>
      <span className="text-[16px] font-semibold">{t('title')}</span>
      <Section title={t('collection')}>
        <PickBox ariaLabel={t('collection')} value={p.categoryId} placeholder={t('collectionPlaceholder')} disabled={p.locked} icon={<KnowledgeBaseIcon size={14} strokeWidth={2} className="flex-none text-slate-strong" aria-hidden />}
          options={p.categories.map((c) => ({ value: c.id, label: c.name }))} onPick={p.onCategory} />
      </Section>
      <Section title={t('who')}>
        <div role="radiogroup" aria-label={t('who')} className="flex flex-col gap-3">
          <AudienceCard name="kb-audience" on={p.visibility === 'public'} title={t('everyone')} hint={t('everyoneHint')} disabled={p.locked} onPick={() => p.onVisibility('public')} />
          <AudienceCard name="kb-audience" on={p.visibility !== 'public'} title={t('agents')} hint={t('agentsHint')} disabled={p.locked} onPick={() => p.onVisibility('internal')} />
        </div>
      </Section>
      <Section title={t('languages')}>
        <div className="flex min-h-9 items-center gap-2 text-[14px]">
          <span className="w-10 font-mono text-[13px] font-semibold uppercase">{source.code}</span>
          <span className="flex-1 text-slate-strong">{t('sourceLanguage', { name: name(source as Language) })}</span>
          <Pill tone="neutral">{t('writing')}</Pill>
        </div>
        {others.map((l) => {
          const have = p.translations.find((x) => x.locale === l.code);
          const busy = p.translating === l.code;
          const reason = !p.canTranslate ? t('translateNeedsSave') : aiOff ? t('translateOff') : undefined;
          return (
            <div key={l.code} className="flex min-h-9 items-center gap-2 text-[14px]">
              <span className="w-10 font-mono text-[13px] font-semibold uppercase">{l.code}</span>
              <span className="flex-1 text-slate-strong">{name(l)}</span>
              {have ? (
                <button type="button" onClick={() => p.onOpenTranslation(have.id)} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus"><Pill tone={STATUS_TONE[have.status] ?? 'neutral'}>{p.statusLabel(have.status)}</Pill></button>
              ) : (
                <button type="button" disabled={!!reason || busy || !!p.translating} title={reason} onClick={() => p.onTranslate(l.code)}
                  className="inline-flex h-7 flex-none items-center justify-center gap-2 rounded-[10px] bg-transparent px-3 text-[14px] font-semibold whitespace-nowrap text-jade-link outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50">
                  {busy ? t('translating') : t('translate')}
                </button>
              )}
            </div>
          );
        })}
      </Section>
      <Section title={t('searchTerms')}>
        <Terms terms={p.terms} onChange={p.onTerms} disabled={p.locked} />
        {p.stats && p.terms.length > 0 && <span className="text-[12px] leading-[1.5] text-slate">{t('termStats', { today: p.stats.today, last30: p.stats.last30 })}</span>}
      </Section>
      <Section title={t('review')}>
        <PickBox ariaLabel={t('reviewer')} value={p.reviewerId} placeholder={t('reviewerPlaceholder')} disabled={p.locked} options={p.reviewers.map((m) => ({ value: m.id, label: m.name }))} onPick={p.onReviewer} />
        <ul aria-label={t('checklist')} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {p.checks.map((c) => {
            const facts = c.key === 'facts';
            const row = (
              <>
                <span className={c.met ? 'text-jade-text' : 'text-slate'} aria-hidden>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="inline"><path d={c.met ? 'm5 12 5 5 9-10' : 'M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z'} /></svg>
                </span>
                {c.label}
                <span className="sr-only">{c.met ? t('checkMet') : t('checkOpen')}</span>
              </>
            );
            const cls = cn('flex items-center gap-2 text-[13px]', c.met ? 'text-slate-strong' : 'text-ink');
            return (
              <li key={c.key}>
                {facts && !p.locked ? (
                  <button type="button" role="checkbox" aria-checked={p.factsChecked} onClick={() => p.onFacts(!p.factsChecked)} className={cn(cls, 'w-full rounded-[6px] bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus')}>{row}</button>
                ) : <div className={cls}>{row}</div>}
              </li>
            );
          })}
        </ul>
      </Section>
    </section>
  );
}

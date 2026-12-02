'use client';

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Button, CheckIcon, CloseIcon, Dialog, DropdownMenu, LineItemsIcon, MoreIcon, PlusIcon, Skeleton, cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useObjectMeta } from '@/features/objects/use-object';
import { Pill, relBtn } from '@/features/relay/relay-ui';
import { SaveBar, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { Labelled, LabelledSelect, YouInput, fieldCls } from '@/features/settings/you-ui';
import { sales, type Board, type Pipeline } from './api';
import { keyFromName, moveItem, requirableFields, toDraft, toPayload, validateDraft, type StageDraft } from './stage-draft';
import { compactTotals, sumTotals } from './totals';

const blank = (): StageDraft[] => [
  { key: 'QUALIFY', name: 'Qualify', probability: '20', type: 'OPEN', rotAfterDays: '14', tips: '', checklist: '', requiredFields: [] },
  { key: 'WON', name: 'Won', probability: '100', type: 'WON', rotAfterDays: '', tips: '', checklist: '', requiredFields: [] },
  { key: 'LOST', name: 'Lost', probability: '0', type: 'LOST', rotAfterDays: '', tips: '', checklist: '', requiredFields: [] },
];

const items = (d: StageDraft) => (d.checklist ? d.checklist.split(';') : []);
const joinItems = (list: string[]) => list.join(';');

/** Which parts of a stage differ from the saved one, as translation keys ("probability", "checklist"...). */
export function changedParts(before: StageDraft | undefined, now: StageDraft): string[] {
  if (!before) return ['added'];
  const out: string[] = [];
  if (before.name !== now.name) out.push('name');
  if (before.type !== now.type || before.probability !== now.probability) out.push('probability');
  if (before.rotAfterDays !== now.rotAfterDays) out.push('stale');
  if (before.requiredFields.join() !== now.requiredFields.join()) out.push('required');
  if (before.checklist !== now.checklist) out.push('checklist');
  if (before.tips !== now.tips) out.push('tips');
  return out;
}

/** Stage-by-stage summary of what changed, for the save bar: "Proposal: probability, checklist". */
export function changeSummary(saved: StageDraft[], drafts: StageDraft[], label: (part: string) => string): string {
  const parts: string[] = [];
  drafts.forEach((d) => {
    const c = changedParts(saved.find((s) => s.key === d.key), d);
    if (c.length) parts.push(`${d.name || d.key}: ${c.map(label).join(', ')}`);
  });
  const removed = saved.some((s) => !drafts.some((d) => d.key === s.key));
  const shared = drafts.filter((d) => saved.some((s) => s.key === d.key)).map((d) => d.key).join();
  if (removed || shared !== saved.filter((s) => drafts.some((d) => d.key === s.key)).map((s) => s.key).join()) parts.push(label('order'));
  return parts.slice(0, 2).join(' · ') + (parts.length > 2 ? ` +${parts.length - 2}` : '');
}

function StageEditor({ pipeline, board }: { pipeline: Pipeline; board?: Board }) {
  const t = useTranslations('dataSettings.pipelines');
  const qc = useQueryClient();
  const locale = useLocale();
  const saved = useMemo(() => pipeline.stages.map(toDraft), [pipeline]);
  const [drafts, setDrafts] = useState<StageDraft[]>(saved);
  const [sel, setSel] = useState(0);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  useEffect(() => { setDrafts(saved); setSel(0); }, [saved]);
  const deal = useObjectMeta('opportunity');
  const requirable = requirableFields(deal.data?.fields ?? []);
  const labelOf = (api: string) => requirable.find((f) => f.apiName === api)?.label ?? api;
  const problems = validateDraft(drafts);
  const dirty = JSON.stringify(drafts) !== JSON.stringify(saved);
  const save = useMutation({
    mutationFn: () => sales.replaceStages(pipeline.id, toPayload(drafts, pipeline.stages)),
    onSuccess: () => { notify.success(t('saved')); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales') }); },
    onError: (e) => notify.error(e),
  });
  const set = (i: number, patch: Partial<StageDraft>) => setDrafts((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const has = (i: number, field: string) => problems.some((p) => p.index === i && p.field === field);
  const idx = Math.min(sel, drafts.length - 1);
  const cur = drafts[idx];
  const isSaved = (d: StageDraft) => pipeline.stages.some((s) => s.key === d.key);
  const stat = (d: StageDraft) => board?.stages.find((s) => s.key === d.key);
  const move = (from: number, to: number) => { setDrafts((x) => moveItem(x, from, to)); setSel(to); };
  const addable = requirable.filter((f) => !cur?.requiredFields.includes(f.apiName));

  return (
    <div className="flex flex-col gap-5">
      {problems.filter((p) => p.index === -1).map((p) => <p key={p.code} role="alert" className="m-0 text-[13px] text-status-critical-text">{t(`problem.${p.code}`)}</p>)}
      <ol className="m-0 grid list-none gap-3 overflow-x-auto p-0" style={{ gridTemplateColumns: `repeat(${Math.max(1, drafts.length)}, minmax(150px, 1fr))` }} aria-label={t('stages')}>
        {drafts.map((d, i) => {
          const s = stat(d);
          const on = i === idx;
          const prob = d.type === 'WON' ? 100 : d.type === 'LOST' ? 0 : Number(d.probability) || 0;
          return (
            <li
              key={`${d.key}-${i}`} data-testid={`stage-row-${i}`} draggable
              onDragStart={() => setDragFrom(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); }}
            >
              <button
                type="button" aria-pressed={on} aria-label={t('stageCard', { name: d.name || d.key })} onClick={() => setSel(i)}
                onKeyDown={(e) => { if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); move(i, i - 1); } if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); move(i, i + 1); } }}
                className={cn('flex h-full w-full flex-col gap-1.5 rounded-card bg-surface p-3 text-left text-[13px] text-slate outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken')}
              >
                <span className="flex items-baseline justify-between gap-2 text-[14px] font-semibold text-ink"><span className="truncate">{d.name || t('unnamed')}</span><span className="tabular-nums">{prob}%</span></span>
                <span className="block h-1 overflow-hidden rounded-full bg-divider"><span className="block h-full rounded-full bg-jade" style={{ width: `${prob}%` }} /></span>
                <span className="tabular-nums">{d.type === 'OPEN' ? (s ? t('dealsTotal', { n: s.count, total: compactTotals(s.total, locale) }) : t('dealsNone')) : s ? t('closedCount', { n: s.count, kind: t(`closed.${d.type}`) }) : t(`closed.${d.type}`)}</span>
                <span>{d.type === 'OPEN' ? (d.rotAfterDays ? t('staleAfter', { n: Number(d.rotAfterDays) }) : t('neverStale')) : t(`closedKind.${d.type}`)}</span>
                <span className="tabular-nums">{t('requiredChecklist', { required: d.requiredFields.length, checklist: items(d).filter((x) => x.trim()).length })}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {cur ? (
        <SettingsCard>
          <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 first:border-t-0 max-md:grid-cols-1 max-md:gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-[14px] font-semibold">{t('stage')}</h2>
              <p className="m-0 text-[13px] leading-normal text-slate">{t('stageSummary', { name: cur.name || t('unnamed'), deals: stat(cur)?.count ?? 0, total: compactTotals(stat(cur)?.total, locale) })}</p>
            </div>
            <div className="grid grid-cols-4 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
              <Labelled label={t('stageName')} hint={<span className="font-mono">{cur.key || '—'}</span>} error={has(idx, 'name') ? t('problem.required') : has(idx, 'key') ? t('problem.key') : undefined}>
                {(id) => <YouInput id={id} value={cur.name} onChange={(e) => set(idx, { name: e.target.value, ...(isSaved(cur) ? {} : { key: keyFromName(e.target.value) }) })} />}
              </Labelled>
              <Labelled label={t('probability')} hint={cur.type === 'OPEN' ? t('probabilityHint') : t('fixedByType')} error={has(idx, 'probability') ? t('problem.range') : undefined}>
                {(id) => <YouInput id={id} inputMode="numeric" disabled={cur.type !== 'OPEN'} value={cur.type === 'WON' ? '100' : cur.type === 'LOST' ? '0' : cur.probability} onChange={(e) => set(idx, { probability: e.target.value.replace(/[^\d]/g, '') })} />}
              </Labelled>
              <Labelled label={t('rotAfter')} hint={t('rotHint')}>
                {(id) => <YouInput id={id} inputMode="numeric" disabled={cur.type !== 'OPEN'} value={cur.rotAfterDays} placeholder={cur.type === 'OPEN' ? t('days') : ''} onChange={(e) => set(idx, { rotAfterDays: e.target.value.replace(/\D/g, '') })} />}
              </Labelled>
              <LabelledSelect label={t('type')} hint={t('typeHint')} value={cur.type} onValueChange={(v) => set(idx, { type: v as StageDraft['type'] })} options={(['OPEN', 'WON', 'LOST'] as const).map((v) => ({ value: v, label: t(`types.${v}`) }))} />
            </div>
          </div>

          {cur.type !== 'LOST' ? (
            <div data-testid={`stage-required-${idx}`} className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 max-md:grid-cols-1 max-md:gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="m-0 text-[14px] font-semibold">{t('requiredTitle')}</h2>
                <p className="m-0 text-[13px] leading-normal text-slate">{t('requiredHint')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {cur.requiredFields.map((f) => (
                  <span key={f} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-seg-track pl-3 pr-2 text-[13px] font-medium">
                    {labelOf(f)}
                    <button type="button" aria-label={t('removeField', { name: labelOf(f) })} onClick={() => set(idx, { requiredFields: cur.requiredFields.filter((x) => x !== f) })} className="flex size-5 items-center justify-center rounded-full text-slate hover:text-ink"><CloseIcon size={10} /></button>
                  </span>
                ))}
                {addable.length > 0 ? (
                  <DropdownMenu
                    trigger={<button type="button" className="inline-flex h-8 items-center gap-1 rounded-full bg-surface px-3 text-[13px] font-medium text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken"><PlusIcon size={12} />{t('addField')}</button>}
                    items={addable.map((f) => ({ label: f.label, onSelect: () => set(idx, { requiredFields: [...cur.requiredFields, f.apiName] }) }))}
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 max-md:grid-cols-1 max-md:gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-[14px] font-semibold">{t('checklist')}</h2>
              <p className="m-0 text-[13px] leading-normal text-slate">{t('checklistHint')}</p>
            </div>
            <div className="flex flex-col gap-2">
              {items(cur).map((label, k) => (
                <div key={k} className="flex h-9 items-center gap-2 rounded-[8px] bg-surface pl-2 pr-1 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                  <LineItemsIcon size={14} aria-hidden className="flex-none text-text-disabled" />
                  <span aria-hidden className="size-4 flex-none rounded-[4px] shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]" />
                  <input aria-label={t('checklistItem', { n: k + 1 })} value={label.trimStart()} onChange={(e) => set(idx, { checklist: joinItems(items(cur).map((x, j) => (j === k ? e.target.value.replace(/;/g, ',') : x))) })} className="min-w-0 flex-1 bg-transparent text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
                  <button type="button" aria-label={t('removeItem', { n: k + 1 })} onClick={() => set(idx, { checklist: joinItems(items(cur).filter((_, j) => j !== k)) })} className="flex size-7 flex-none items-center justify-center rounded-[6px] text-slate hover:bg-seg-track"><CloseIcon size={12} /></button>
                </div>
              ))}
              <button type="button" onClick={() => set(idx, { checklist: joinItems([...items(cur), ' ']) })} className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-jade-link hover:underline"><PlusIcon size={12} />{t('addItem')}</button>
            </div>
          </div>

          <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 max-md:grid-cols-1 max-md:gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-[14px] font-semibold">{t('tips')}</h2>
              <p className="m-0 text-[13px] leading-normal text-slate">{t('tipsHint')}</p>
            </div>
            <textarea aria-label={t('tips')} rows={3} value={cur.tips} onChange={(e) => set(idx, { tips: e.target.value })} className={cn(fieldCls, '!h-auto min-h-24 py-2.5 leading-normal')} />
          </div>

          <div className="flex items-center gap-2 border-t border-divider px-6 py-3">
            <Button size="sm" variant="ghost" disabled={idx === 0} onClick={() => move(idx, idx - 1)}>{t('up')}</Button>
            <Button size="sm" variant="ghost" disabled={idx === drafts.length - 1} onClick={() => move(idx, idx + 1)}>{t('down')}</Button>
            <Button size="sm" variant="ghost" className="text-status-critical-text" disabled={drafts.length <= 2} onClick={() => { setDrafts((x) => x.filter((_, j) => j !== idx)); setSel(Math.max(0, idx - 1)); }}>{t('remove')}</Button>
          </div>
        </SettingsCard>
      ) : null}

      <div className="flex">
        <button type="button" className={relBtn} onClick={() => { setDrafts((x) => [...x, { key: '', name: '', probability: '50', type: 'OPEN', rotAfterDays: '', tips: '', checklist: '', requiredFields: [] }]); setSel(drafts.length); }}><PlusIcon size={16} />{t('addStage')}</button>
      </div>
      <SaveBar dirty={dirty} saving={save.isPending} summary={changeSummary(saved, drafts, (p) => t(`parts.${p}`))} onDiscard={() => { setDrafts(saved); setSel(0); }} onSave={() => { if (problems.length === 0) save.mutate(); }} />
    </div>
  );
}

/** Settings > Pipelines: create pipelines, order stages, set probability, rot thresholds, required fields, checklist and tips. */
export function PipelinesAdminPage() {
  const t = useTranslations('dataSettings.pipelines');
  const locale = useLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: qk(getTenant(), 'sales', 'pipelines', 'all'), queryFn: () => sales.pipelines(true) });
  const boards = useQueries({ queries: (q.data ?? []).map((p) => ({ queryKey: qk(getTenant(), 'sales', 'board', p.id), queryFn: () => sales.board(p.id) })) });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const current = q.data?.find((p) => p.id === selected) ?? q.data?.[0];
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales') });
  const create = useMutation({
    mutationFn: () => sales.createPipeline({ name: name.trim(), stages: toPayload(blank()) }),
    onSuccess: (p) => { setName(''); setCreating(false); setSelected(p.id); refresh(); },
    onError: (e) => notify.error(e),
  });
  const patch = useMutation({ mutationFn: (v: { id: string; body: unknown }) => sales.updatePipeline(v.id, v.body), onSuccess: refresh, onError: (e) => notify.error(e) });
  const remove = useMutation({ mutationFn: (id: string) => sales.deletePipeline(id), onSuccess: () => { setSelected(null); refresh(); }, onError: (e) => notify.error(e) });
  const boardOf = (id: string) => boards[(q.data ?? []).findIndex((p) => p.id === id)]?.data;
  const open = (b?: Board) => {
    const st = (b?.stages ?? []).filter((s) => s.type === 'OPEN');
    return { n: st.reduce((a, s) => a + s.count, 0), total: sumTotals(st.map((s) => s.total)) };
  };

  return (
    <SettingsPage wide title={t('title')} description={t('intro')}>
      {q.isLoading ? <Skeleton className="h-40" /> : (
        <>
          <div className="flex flex-wrap gap-3">
            {q.data?.map((p) => {
              const o = open(boardOf(p.id));
              const on = p.id === current?.id;
              return (
                <button
                  key={p.id} type="button" aria-pressed={on} onClick={() => setSelected(p.id)}
                  className={cn('flex min-w-[240px] max-w-[480px] flex-[1_1_240px] flex-col gap-0.5 rounded-card bg-surface px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken', !p.isActive && 'opacity-70')}
                >
                  <span className="text-[14px] font-semibold">{p.name}</span>
                  <span className="text-[12px] text-slate tabular-nums">{[p.isDefault ? t('default') : null, !p.isActive ? t('inactive') : null, t('openMoney', { n: o.n, total: compactTotals(o.total, locale) })].filter(Boolean).join(' · ')}</span>
                </button>
              );
            })}
            <button type="button" onClick={() => setCreating(true)} className="inline-flex w-40 items-center justify-center gap-2 rounded-card bg-surface-sunken px-4 py-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={16} />{t('newPipeline')}</button>
          </div>
          {current ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="m-0 text-[18px] font-semibold">{current.name}</h2>
                {current.isDefault ? <Pill tone="jade">{t('default')}</Pill> : null}
                <span className="flex-1" />
                <span className="text-[13px] text-slate">{t('dragHint')}</span>
                <DropdownMenu
                  trigger={<button type="button" aria-label={t('more')} className="flex size-8 items-center justify-center rounded-[10px] text-slate-strong hover:bg-seg-track"><MoreIcon size={16} /></button>}
                  items={[
                    { label: t('makeDefault'), icon: <CheckIcon size={14} />, disabled: current.isDefault, onSelect: () => patch.mutate({ id: current.id, body: { isDefault: true } }) },
                    { label: current.isActive ? t('deactivate') : t('activate'), disabled: current.isDefault, onSelect: () => patch.mutate({ id: current.id, body: { isActive: !current.isActive } }) },
                    { label: t('rename'), onSelect: () => setRenaming(current.name) },
                    { label: t('delete'), danger: true, disabled: current.isDefault, onSelect: async () => { if (await confirm({ title: t('deleteTitle', { name: current.name }), description: t('deleteBody'), confirmLabel: t('delete'), danger: true })) remove.mutate(current.id); } },
                  ]}
                />
              </div>
              <StageEditor pipeline={current} board={boardOf(current.id)} />
            </>
          ) : null}
        </>
      )}
      <Dialog
        open={renaming !== null} onOpenChange={(o) => { if (!o) setRenaming(null); }} title={t('rename')}
        footer={<><Button variant="secondary" onClick={() => setRenaming(null)}>{t('cancel')}</Button><Button variant="primary" disabled={!renaming?.trim() || renaming.trim() === current?.name} onClick={() => { if (current && renaming?.trim()) patch.mutate({ id: current.id, body: { name: renaming.trim() } }, { onSuccess: () => setRenaming(null) }); }}>{t('save')}</Button></>}
      >
        <Labelled label={t('name')}>{(id) => <YouInput id={id} value={renaming ?? ''} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && current && renaming?.trim() && renaming.trim() !== current.name) patch.mutate({ id: current.id, body: { name: renaming.trim() } }, { onSuccess: () => setRenaming(null) }); }} />}</Labelled>
      </Dialog>
      <Dialog
        open={creating} onOpenChange={setCreating} title={t('newPipeline')} description={t('newHint')}
        footer={<><Button variant="secondary" onClick={() => setCreating(false)}>{t('cancel')}</Button><Button variant="primary" loading={create.isPending} disabled={!name.trim()} onClick={() => create.mutate()}>{t('create')}</Button></>}
      >
        <Labelled label={t('newName')}>{(id) => <YouInput id={id} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) create.mutate(); }} />}</Labelled>
      </Dialog>
    </SettingsPage>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { EmptyState, LineItemsIcon, PlusIcon, Select, Sheet, Skeleton, Textarea, WarningIcon } from '@kasuwa/ui';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage, SaveBar } from '@/features/settings/chrome';
import { Labelled, YouInput, ToggleRow } from '@/features/settings/you-ui';
import { BodyRow, HeadRow, Surface, relPrimary } from '@/features/relay/relay-ui';
import { btnSecondary32, CardHead, MoreMenu, NoteBar } from '@/features/channels/ch-ui';
import { put, post, useAct, useGet } from './hooks';
import type { DispositionNode } from './types';

export type NodeDraft = { code: string; label: string; parentCode: string; wrapupSeconds: number; requiredFields: string; mapping: string; callback: boolean; externalCode: string; category: string };
type Tree = { id: string; name: string; campaign: string | null; nodes: DispositionNode[] };

const MAPPING_LINE = /^(person|company|opportunity|lead|ticket)\.([A-Za-z][A-Za-z0-9]*)=(.*)$/;

/** `person.status=Customer` lines to API mapping rules. Lines that do not match are returned as errors. */
export function parseMapping(text: string): { rules: { target: string; field: string; value: string }[]; bad: string[] } {
  const rules: { target: string; field: string; value: string }[] = [];
  const bad: string[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = MAPPING_LINE.exec(line);
    if (m) rules.push({ target: m[1]!, field: m[2]!, value: m[3]! });
    else bad.push(line);
  }
  return { rules, bad };
}
export const formatMapping = (rules: { target: string; field: string; value: unknown }[]): string => rules.map((r) => `${r.target}.${r.field}=${String(r.value)}`).join('\n');

/** Nested tree to the flat rows the builder edits. Parents come before children. */
export function toDrafts(nodes: DispositionNode[], parent = ''): NodeDraft[] {
  return nodes.flatMap((n) => [
    { code: n.code, label: n.label, parentCode: parent, wrapupSeconds: n.wrapupSeconds, requiredFields: n.requiredFields.join(', '), mapping: formatMapping(n.mapping), callback: n.callback, externalCode: n.externalCode ?? '', category: n.category ?? '' },
    ...toDrafts(n.children, n.code),
  ]);
}

/** Draft rows to the PUT body, or the problems that stop it. */
export function toPayload(rows: NodeDraft[]): { nodes: object[] } | { errors: string[] } {
  const errors: string[] = [];
  const nodes = rows.map((r, position) => {
    const { rules, bad } = parseMapping(r.mapping);
    if (bad.length) errors.push(`${r.code || '?'}: ${bad[0]}`);
    return {
      code: r.code.trim(), label: r.label.trim(), parentCode: r.parentCode || null, position, wrapupSeconds: r.wrapupSeconds,
      requiredFields: r.requiredFields.split(',').map((x) => x.trim()).filter(Boolean), mapping: rules, callback: r.callback,
      externalCode: r.externalCode || null, category: r.category || null,
    };
  });
  return errors.length ? { errors } : { nodes };
}

const blank = (): NodeDraft => ({ code: '', label: '', parentCode: '', wrapupSeconds: 0, requiredFields: '', mapping: '', callback: false, externalCode: '', category: '' });
const COLS = '24px minmax(0,1.2fr) 72px minmax(0,1fr) minmax(0,1.3fr) 40px';

/** Dot colour of a group: jade for answered calls, critical for do-not-contact, none otherwise. */
export const groupTone = (category: string): 'ok' | 'bad' | null => {
  const c = category.toLowerCase();
  if (/do not|dnc|never/.test(c)) return 'bad';
  return /connected/.test(c) && !/not/.test(c) ? 'ok' : null;
};
/** Groups in order of first appearance; rows keep their order inside each group. */
export const groupRows = (rows: { category: string }[]): { category: string; idx: number[] }[] => {
  const out: { category: string; idx: number[] }[] = [];
  rows.forEach((r, i) => {
    const g = out.find((x) => x.category === r.category);
    if (g) g.idx.push(i); else out.push({ category: r.category, idx: [i] });
  });
  return out;
};

function OutcomeSheet({ row, rows, open, onOpenChange, onSave }: { row: NodeDraft | null; rows: NodeDraft[]; open: boolean; onOpenChange: (o: boolean) => void; onSave: (r: NodeDraft) => void }) {
  const t = useTranslations('telephony.dispositionsAdmin');
  const tc = useTranslations('chan.dispositions');
  const [f, setF] = useState<NodeDraft>(blank());
  useEffect(() => { if (open) setF(row ?? blank()); }, [open, row]);
  const set = (k: keyof NodeDraft) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={row ? row.label || row.code : t('addOutcome')} subtitle={tc('sheetHint')} closeLabel={tc('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{tc('cancel')}</button><button type="button" className={relPrimary} disabled={!f.code.trim() || !f.label.trim()} onClick={() => { onSave(f); onOpenChange(false); }}>{tc('apply')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <div className="grid grid-cols-2 gap-4">
          <Labelled label={t('code')}>{(id) => <YouInput id={id} value={f.code} onChange={set('code')} />}</Labelled>
          <Labelled label={t('label')}>{(id) => <YouInput id={id} value={f.label} onChange={set('label')} />}</Labelled>
        </div>
        <Labelled label={t('parent')}>{(id) => <Select id={id} className="!h-10 !min-h-10 !rounded-nav !bg-surface !px-3 !text-[14px]" value={f.parentCode || '__root'} onValueChange={(v) => setF({ ...f, parentCode: v === '__root' ? '' : v })} options={[{ value: '__root', label: t('topLevel') }, ...rows.filter((x) => x.code && x.code !== row?.code).map((x) => ({ value: x.code, label: x.label || x.code }))]} />}</Labelled>
        <div className="grid grid-cols-2 gap-4">
          <Labelled label={t('category')} hint={tc('categoryHint')}>{(id) => <YouInput id={id} value={f.category} onChange={set('category')} />}</Labelled>
          <Labelled label={t('externalCode')}>{(id) => <YouInput id={id} value={f.externalCode} onChange={set('externalCode')} />}</Labelled>
        </div>
        <Labelled label={t('wrapup')}>{(id) => <YouInput id={id} type="number" min={0} value={f.wrapupSeconds} onChange={(e) => setF({ ...f, wrapupSeconds: Number(e.target.value) || 0 })} />}</Labelled>
        <Labelled label={t('required')}>{(id) => <YouInput id={id} value={f.requiredFields} onChange={set('requiredFields')} />}</Labelled>
        <ToggleRow title={t('callback')} hint={tc('callbackHint')} checked={f.callback} onChange={(v) => setF({ ...f, callback: v })} />
        <Labelled label={t('mapping')} hint={t('mappingHint')}>{(id) => <Textarea id={id} rows={3} value={f.mapping} onChange={set('mapping')} />}</Labelled>
      </div>
    </Sheet>
  );
}

/** What happens after the agent picks this outcome, in one line. */
export function thenOf(r: NodeDraft, callbackLabel: string): string {
  const parts: string[] = [];
  if (r.callback) parts.push(callbackLabel);
  const { rules } = parseMapping(r.mapping);
  if (rules.length) parts.push(rules.map((x) => `${x.target}.${x.field} = ${x.value}`).join(', '));
  return parts.join(' · ') || '—';
}

function TreeEditor({ id, name, campaign }: { id: string; name: string; campaign: string | null }) {
  const t = useTranslations('telephony.dispositionsAdmin');
  const tc = useTranslations('chan.dispositions');
  const confirm = useConfirm();
  const tree = useGet<Tree>(`/dispositions/trees/${id}`);
  const [rows, setRows] = useState<NodeDraft[]>([]);
  const [saved, setSaved] = useState<NodeDraft[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [sheet, setSheet] = useState<{ open: boolean; index: number | null }>({ open: false, index: null });
  const [moved, setMoved] = useState(0);
  useEffect(() => { if (tree.data) { const d = toDrafts(tree.data.nodes); setRows(d); setSaved(d); setMoved(0); } }, [tree.data]);
  const save = useAct((nodes: object[]) => put(`/dispositions/trees/${id}/nodes`, { nodes }), { success: t('saved') });
  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);
  const groups = useMemo(() => groupRows(rows), [rows]);
  if (tree.isLoading) return <Skeleton className="h-40 w-full" />;
  const submit = () => {
    const p = toPayload(rows);
    if ('errors' in p) return setErrors(p.errors);
    setErrors([]);
    save.mutate(p.nodes, { onError: (e) => setErrors(((e as { errors?: { field: string; message: string }[] }).errors ?? []).map((x) => `${x.field}: ${x.message}`)) });
  };
  const move = (i: number, dir: -1 | 1) => {
    const g = groups.find((x) => x.idx.includes(i))!;
    const at = g.idx.indexOf(i) + dir;
    if (at < 0 || at >= g.idx.length) return;
    const j = g.idx[at]!;
    const next = [...rows];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setRows(next);
    setMoved((m) => m + 1);
  };
  const apply = (r: NodeDraft) => setRows(sheet.index === null ? [...rows, r] : rows.map((x, j) => (j === sheet.index ? r : x)));
  const summary = [moved ? tc('reordered', { count: moved }) : null, dirty && !moved ? tc('edited') : null].filter(Boolean).join(' · ');
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Surface className="flex flex-col gap-3 px-6 py-5">
        <CardHead title={name} hint={tc('treeHint', { campaign: campaign ?? tc('allCampaigns'), count: rows.length })} actions={<button type="button" className={btnSecondary32} onClick={() => setSheet({ open: true, index: null })}><PlusIcon size={16} />{t('addOutcome')}</button>} />
      </Surface>
      {errors.length > 0 && <NoteBar icon={<WarningIcon size={16} />}><span role="alert">{errors.map((e) => <span key={e} className="block">{e}</span>)}</span></NoteBar>}
      <Surface>
        {rows.length === 0 ? <div className="p-6"><EmptyState title={tc('noOutcomes')} description={tc('noOutcomesHint')} /></div> : (
          <div role="table" aria-label={name}>
            <HeadRow cols={COLS}><span /><span>{tc('col.outcome')}</span><span>{tc('col.code')}</span><span>{tc('col.fill')}</span><span>{tc('col.then')}</span><span /></HeadRow>
            {groups.map((g) => {
              const tone = groupTone(g.category);
              return (
                <div key={g.category || '__none'} role="rowgroup">
                  <div className="flex h-8 items-center bg-surface-sunken px-4 text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{g.category || tc('noCategory')}</div>
                  {g.idx.map((i) => {
                    const r = rows[i]!;
                    return (
                      <BodyRow key={`${r.code}-${i}`} cols={COLS} className="last:border-b-0">
                        <LineItemsIcon size={14} className="text-text-disabled" aria-hidden />
                        <span className="flex min-w-0 items-center gap-2 font-medium" style={{ paddingLeft: r.parentCode ? 16 : 0 }}>
                          {tone && <span aria-hidden className={`size-2 flex-none rounded-full ${tone === 'ok' ? 'bg-jade' : 'bg-status-critical'}`} />}
                          <span className="truncate">{r.label || r.code}</span>
                        </span>
                        <span className="font-mono text-[12px] text-slate-strong">{r.code}</span>
                        <span className="truncate text-[13px] text-slate-strong">{r.requiredFields || '—'}</span>
                        <span className="flex min-w-0 flex-col text-[13px]"><span className="truncate">{thenOf(r, tc('then.callback'))}</span>{r.callback ? <span className="text-[12px] text-status-available-text">{tc('agentSetsCallback')}</span> : null}</span>
                        <MoreMenu label={tc('outcomeActions')} items={[
                          { label: tc('edit'), onSelect: () => setSheet({ open: true, index: i }) },
                          { label: tc('moveUp'), onSelect: () => move(i, -1) },
                          { label: tc('moveDown'), onSelect: () => move(i, 1) },
                          { label: t('remove'), danger: true, onSelect: async () => { if (await confirm({ title: tc('removeTitle', { name: r.label || r.code }), danger: true })) setRows(rows.filter((_, j) => j !== i)); } },
                        ]} />
                      </BodyRow>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </Surface>
      <OutcomeSheet row={sheet.index === null ? null : rows[sheet.index] ?? null} rows={rows} open={sheet.open} onOpenChange={(o) => setSheet({ ...sheet, open: o })} onSave={apply} />
      <SaveBar dirty={dirty} saving={save.isPending} onSave={submit} onDiscard={() => { setRows(saved); setErrors([]); setMoved(0); }} summary={summary ? `${name}: ${summary}` : undefined} />
    </div>
  );
}

/** What an agent sees at the end of a call: the first outcomes of the selected list, numbered. */
function Preview({ id }: { id: string }) {
  const tc = useTranslations('chan.dispositions');
  const tree = useGet<Tree>(`/dispositions/trees/${id}`);
  const nodes = tree.data?.nodes ?? [];
  return (
    <Surface className="flex flex-col gap-3 p-4">
      <div className="flex items-baseline gap-2"><span className="flex-1 text-[14px] font-semibold">{tc('preview.question')}</span><span className="text-[12px] text-slate">{tc('preview.wrap', { n: nodes[0]?.wrapupSeconds ?? 0 })}</span></div>
      <div className="flex flex-col gap-1.5">
        {nodes.slice(0, 5).map((n, i) => (
          <span key={n.id} className={`flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-[13px] ${i === 1 ? 'bg-jade-tint font-semibold shadow-[inset_0_0_0_1px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}>
            <span className="flex-1 truncate">{n.label}</span><span className="text-slate tabular-nums">{i + 1}</span>
          </span>
        ))}
        {nodes.length === 0 && <span className="text-[13px] text-slate">{tc('preview.none')}</span>}
      </div>
    </Surface>
  );
}

type TreeRow = { id: string; name: string; campaign: string | null; nodeCount: number };

function NewListSheet({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const t = useTranslations('telephony.dispositionsAdmin');
  const tc = useTranslations('chan.dispositions');
  const [name, setName] = useState('');
  const [campaign, setCampaign] = useState('');
  const create = useAct(() => post<{ id: string }>('/dispositions/trees', { name: name.trim(), campaign: campaign.trim() || null }), { onDone: (r) => { setName(''); setCampaign(''); onOpenChange(false); onCreated(r.id); } });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={tc('newList')} subtitle={tc('newListHint')} closeLabel={tc('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{tc('cancel')}</button><button type="button" className={relPrimary} disabled={!name.trim() || create.isPending} onClick={() => create.mutate(undefined)}>{t('createTree')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('treeName')}>{(id) => <YouInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <Labelled label={t('campaign')}>{(id) => <YouInput id={id} value={campaign} onChange={(e) => setCampaign(e.target.value)} />}</Labelled>
      </div>
    </Sheet>
  );
}

export function DispositionsPage() {
  const t = useTranslations('telephony.dispositionsAdmin');
  const tc = useTranslations('chan.dispositions');
  const trees = useGet<TreeRow[]>('/dispositions/trees');
  const [picked, setPicked] = useState('');
  const [adding, setAdding] = useState(false);
  const list = trees.data ?? [];
  const sel = list.find((x) => x.id === picked) ?? list[0];
  return (
    <SettingsPage wide title={t('title')} description={tc('description')} actions={<button type="button" className={relPrimary} onClick={() => setAdding(true)}><PlusIcon size={16} />{tc('newList')}</button>}>
      {trees.isLoading ? <Skeleton className="h-40 w-full" /> : list.length === 0 ? (
        <Surface className="p-6"><EmptyState title={tc('noLists')} description={tc('noListsHint')} /></Surface>
      ) : (
        <div className="grid grid-cols-[280px_minmax(0,1fr)] items-start gap-6 max-lg:grid-cols-1">
          <div className="flex flex-col gap-3">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{tc('lists')}</span>
            <div role="listbox" aria-label={tc('lists')} className="flex flex-col gap-2">
              {list.map((x) => {
                const on = x.id === sel?.id;
                return (
                  <button key={x.id} type="button" role="option" aria-selected={on} onClick={() => setPicked(x.id)}
                    className={`flex flex-col gap-0.5 rounded-[12px] bg-surface p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken'}`}>
                    <span className="flex items-baseline gap-2 text-[14px] font-semibold"><span className="flex-1 truncate">{x.name}</span><span className="font-medium text-slate tabular-nums">{x.nodeCount}</span></span>
                    <span className="truncate text-[12px] text-slate">{x.campaign ?? tc('allCampaigns')}</span>
                  </button>
                );
              })}
            </div>
            {sel && (<><span className="mt-2 text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{tc('preview.title')}</span><Preview key={sel.id} id={sel.id} /></>)}
          </div>
          {sel && <TreeEditor key={sel.id} id={sel.id} name={sel.name} campaign={sel.campaign} />}
        </div>
      )}
      <NewListSheet open={adding} onOpenChange={setAdding} onCreated={setPicked} />
    </SettingsPage>
  );
}

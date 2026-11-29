'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AiHistoryIcon, CalendarIcon, CheckIcon, ChevronDownIcon, ConditionIcon, ConversationsIcon, Dialog, DragHandleIcon, DropdownMenu, ExitIcon, FormsIcon, HelpIcon, PlayIcon, PlusIcon, Select,
  ShieldIcon, Skeleton, Switch, TransferIcon, WarningIcon, cn,
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { Crumbs, Pill, RelayPage, relBtn, relChip, relPrimary } from '@/features/relay/relay-ui';
import { ClientApprovalCard, type ClientApproval } from './client-approval';
import {
  insertAfter, isTerminal, languageCoverage, layoutGraph, newNode, nextId, nodeIssues, NODE_TYPES, removeNode, stepOrder, toGraph,
  type EditNode, type FieldKind, type FormField, type Graph, type LayoutItem, type NodeType,
} from './graph-edit';
import { ScriptRunner } from './script-runner';
import { shortAgo } from './scripts-page';

type Version = { id: string; version: number; variant: string; weight: number; status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'; graph: Graph; publishedAt: string | null; updatedAt: string };
type ScriptDetail = {
  id: string; name: string; queue: string | null; campaign: string | null; direction: 'INBOUND' | 'OUTBOUND' | 'BOTH' | null; programmeId?: string | null;
  clientApproval?: ClientApproval; editedAt: string; versions: Version[];
};

const ICONS: Record<NodeType, typeof ConversationsIcon> = {
  say: ConversationsIcon, question: HelpIcon, branch: ConditionIcon, form: FormsIcon, compliance: ShieldIcon, consent: CheckIcon, callback: CalendarIcon, transfer: TransferIcon, end: ExitIcon,
};
const TOKENS = ['{customer.first}', '{customer.phone}', '{customer.email}', '{agent.first}', '{call.queue}', '{company.name}'];
const LANGUAGES = ['ha', 'yo', 'ig', 'pcm', 'fr', 'sw'] as const;
const FIELD_OBJECTS = ['person', 'company', 'opportunity', 'lead', 'ticket'] as const;
const BASE_LANG = 'en';
const SAVE_DELAY = 1200;

const badge = 'inline-flex h-6 flex-none items-center gap-1 justify-self-start whitespace-nowrap rounded-[3px] bg-divider px-2 text-[12px] font-medium text-slate-strong';
const control = 'flex h-10 w-full items-center rounded-[10px] bg-surface px-3 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]';
const eyebrowCls = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';
const connector = <span aria-hidden className="h-5 w-px flex-none bg-ring-control" />;

/** Pure: a step's one-line summary on the canvas. */
export function summaryOf(n: EditNode, t: (k: string, v?: Record<string, string>) => string, issue?: string): string {
  if (issue === 'empty') return t('canvas.empty');
  if (n.type === 'form') {
    const names = (n.fields ?? []).filter((f) => f.field).map((f) => f.label || f.field);
    return names.length ? t('canvas.formSummary', { fields: names.join(' · ') }) : t('canvas.noFields');
  }
  if (n.type === 'branch') return n.variable ? t('canvas.branchSummary', { variable: n.variable }) : t('canvas.noCases');
  if (n.type === 'transfer') return n.text || (n.target ? t('canvas.transferTo', { target: n.target }) : t('canvas.noTarget'));
  if (n.type === 'end') return n.text || t('canvas.endDefault');
  return n.text || t('canvas.empty');
}

/** Call centre · Script editor: steps on a canvas, the selected step on the right, languages and versions above. */
export function ScriptEditorPage({ id }: { id: string }) {
  const t = useTranslations('callCentre.editor');
  const tl = useTranslations('callCentre.editor.languages');
  const tAgo = useTranslations('callCentre.ago');
  const tenant = getTenant();
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: qk(tenant, 'cc', 'script', id), queryFn: async () => (await api.get<{ data: ScriptDetail }>(`/scripts/${id}`)).data });
  const queues = useQuery({ queryKey: qk(tenant, 'routing', 'queues'), queryFn: async () => (await api.get<{ data: { id: string; name: string }[] }>('/routing/queues')).data });
  const [graph, setGraph] = useState<Graph | null>(null);
  const [selected, setSelected] = useState('');
  const [lang, setLang] = useState(BASE_LANG);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [shownVersion, setShownVersion] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [serverIssues, setServerIssues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [title, setTitle] = useState('');
  const loaded = useRef(false);
  const saving = useRef(false);

  const versions = detail.data?.versions ?? [];
  const live = versions.find((v) => v.status === 'PUBLISHED');
  const latest = versions[0];

  const load = useCallback((v: Version) => {
    setGraph(v.graph);
    setSelected(v.graph.start || v.graph.nodes[0]?.id || '');
    setDraftId(v.status === 'DRAFT' ? v.id : null);
    setShownVersion(v.version);
    setDirty(false);
    setSavedAt(v.status === 'DRAFT' ? v.updatedAt : null);
    setServerIssues({});
  }, []);
  useEffect(() => {
    if (loaded.current || !detail.data) return;
    const vs = detail.data.versions;
    setTitle(detail.data.name);
    loaded.current = true;
    const base = vs.find((v) => v.status === 'DRAFT') ?? vs[0];
    if (base) load(base);
    else { const g: Graph = { start: 'say1', nodes: [{ ...newNode('say', 'say1'), next: 'end1' }, newNode('end', 'end1')] }; setGraph(g); setSelected('say1'); setDirty(true); }
  }, [detail.data, load]);

  const issues = useMemo(() => (graph ? { ...nodeIssues(graph), ...serverIssues } : {}), [graph, serverIssues]);
  const layout = useMemo(() => (graph ? layoutGraph(graph, t('canvas.otherwise')) : []), [graph, t]);
  const order = useMemo(() => stepOrder(layout), [layout]);
  const byId = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const node = byId.get(selected);

  const edit = (next: Graph) => { setGraph(next); setDirty(true); setServerIssues({}); };
  const patchNode = (nid: string, patch: Partial<EditNode>) => graph && edit({ ...graph, nodes: graph.nodes.map((n) => (n.id === nid ? { ...n, ...patch } : n)) });

  const refresh = () => { void qc.invalidateQueries({ queryKey: qk(tenant, 'cc', 'scripts') }); void qc.invalidateQueries({ queryKey: qk(tenant, 'cc', 'script', id) }); };
  const save = useMutation({
    mutationFn: async (g: Graph) => {
      const body = { graph: toGraph(g) };
      if (draftId) { await api.put(`/scripts/versions/${draftId}`, body); return { id: draftId, version: shownVersion }; }
      const r = (await api.post<{ data: { id: string; version: number } }>(`/scripts/${id}/versions`, body)).data;
      return { id: r.id, version: r.version };
    },
    onSuccess: (r) => { setDraftId(r.id); setShownVersion(r.version); setSavedAt(new Date().toISOString()); setDirty(false); refresh(); },
    onError: (e) => notify.error(e),
  });
  const { mutate: saveDraft } = save;
  // Autosave: a pause in editing writes the draft, so closing the tab never loses more than a second or two.
  useEffect(() => {
    if (!dirty || !graph || saving.current) return;
    const h = setTimeout(() => { saving.current = true; saveDraft(graph, { onSettled: () => { saving.current = false; } }); }, SAVE_DELAY);
    return () => clearTimeout(h);
  }, [dirty, graph, saveDraft]);

  const publish = useMutation({
    mutationFn: async () => {
      let vid = draftId;
      if (!vid || dirty) vid = (await save.mutateAsync(graph!)).id;
      await api.post(`/scripts/versions/${vid}/publish`);
    },
    onSuccess: () => { notify.success(t('published')); setDraftId(null); setServerIssues({}); refresh(); },
    onError: (e) => {
      const errs = (e as { errors?: { field: string; message: string }[] }).errors ?? [];
      setServerIssues(Object.fromEntries(errs.filter((x) => x.field !== 'script').map((x) => [x.field, 'server'])));
      notify.error(e);
    },
  });
  const patchScript = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/scripts/${id}`, body),
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });

  if (detail.isLoading || !graph) return <RelayPage><CallCentreNav current="scripts" /><Skeleton className="h-96" /></RelayPage>;
  const d = detail.data!;
  const nextVersion = (latest?.version ?? 0) + (draftId || !latest ? 0 : 1);
  const publishNo = draftId ? shownVersion ?? nextVersion : nextVersion;
  const canPublish = !!draftId || dirty;
  const cov = languageCoverage(graph);
  const langName = (c: string) => (c === BASE_LANG ? tl('en') : tl(c as never));
  const runsOn = d.queue ? t('runsOn', { target: [d.queue, d.direction ? t(`direction.${d.direction}`) : null].filter(Boolean).join(' · ') }) : d.campaign ? t('runsOn', { target: d.campaign }) : t('runsOnNone');
  const now = Date.now();
  const savedText = save.isPending ? t('saving') : dirty ? t('unsaved') : savedAt ? t('savedAgo', { ago: shortAgo(savedAt, now, { now: tAgo('now'), min: tAgo('min'), h: tAgo('h'), d: tAgo('d'), wk: tAgo('wk'), ago: tAgo.raw('ago') as string }) }) : t('allSaved');
  const addStep = (type: NodeType) => {
    const n = newNode(type, nextId(graph.nodes, type));
    edit(insertAfter(graph, node?.id, n));
    setSelected(n.id);
  };

  const renderItems = (items: LayoutItem[], narrow: boolean): ReactNode =>
    items.map((it, i) => {
      const n = byId.get(it.id)!;
      return (
        <div key={it.id} className="flex flex-col items-center">
          {i > 0 && connector}
          <StepCard node={n} index={order.indexOf(n.id) + 1} narrow={narrow} selected={selected === n.id} issue={issues[n.id]} onSelect={() => setSelected(n.id)} t={t} lang={lang} translations={graph.translations} />
          {it.columns && it.columns.length > 0 && (
            <>
              {connector}
              <div className="flex items-start gap-6">
                {it.columns.map((c, ci) => (
                  <div key={`${c.label}-${ci}`} className="flex flex-col items-center">
                    <span className={badge}>{c.label}</span>
                    {c.items.length > 0 && connector}
                    {renderItems(c.items, true)}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      );
    });

  return (
    <RelayPage>
      <CallCentreNav current="scripts" />
      <div className="flex items-start gap-4 max-lg:flex-col">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Crumbs items={[{ label: t('crumb'), href: `/${tenant}/scripts` }, title || d.name]} />
          <div className="flex flex-wrap items-center gap-3">
            <input
              aria-label={t('titleLabel')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => { if (title.trim() && title.trim() !== d.name) patchScript.mutate({ name: title.trim() }); else setTitle(d.name); }}
              className="m-0 min-w-0 max-w-full border-0 bg-transparent p-0 text-2xl font-semibold tracking-[-0.02em] text-ink outline-none [field-sizing:content] focus-visible:rounded-[6px] focus-visible:ring-2 focus-visible:ring-focus"
            />
            {live && <Pill tone="jade">{t('publishedV', { v: live.version })}</Pill>}
            {draftId && <Pill tone="champagne">{t('draftV', { v: shownVersion ?? publishNo })}</Pill>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu
              trigger={<button type="button" className={relChip}>{runsOn}<ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden /></button>}
              items={[
                { label: t('runsOnNone'), onSelect: () => patchScript.mutate({ queue: null }) },
                ...(queues.data ?? []).map((q) => ({ label: q.name, onSelect: () => patchScript.mutate({ queue: q.name }) })),
                ...(['INBOUND', 'OUTBOUND', 'BOTH'] as const).map((v) => ({ label: t(`directionOption.${v}`), onSelect: () => patchScript.mutate({ direction: v }) })),
              ]}
            />
            <span className="text-[13px] text-slate">{savedText}</span>
          </div>
        </div>
        <div className="flex flex-none flex-wrap items-center gap-2">
          <span className="flex flex-wrap gap-1">
            {cov.map((c) => (
              <button
                key={c.code}
                type="button"
                title={t('translated', { name: langName(c.code), pct: c.pct })}
                aria-pressed={lang === c.code}
                onClick={() => setLang(c.code)}
                className={cn('inline-flex h-6 items-center gap-1 rounded-[3px] bg-divider px-1.5 text-[12px] font-semibold text-slate-strong tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-focus', lang === c.code && lang !== BASE_LANG && 'shadow-[inset_0_0_0_1.5px_var(--k-jade)]')}
              >
                {c.code.toUpperCase()}<span className={cn('font-medium', c.pct < 100 ? 'text-champagne-text' : 'text-slate')}>{c.pct}%</span>
              </button>
            ))}
          </span>
          <DropdownMenu
            trigger={<button type="button" className="inline-flex h-8 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border-0 bg-transparent px-3 text-md font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={16} aria-hidden />{t('addLanguage')}</button>}
            items={LANGUAGES.filter((c) => !(c in (graph.translations ?? {}))).map((c) => ({ label: langName(c), onSelect: () => { edit({ ...graph, translations: { ...graph.translations, [c]: {} } }); setLang(c); } }))}
          />
          <span aria-hidden className="h-6 w-px bg-ring" />
          <DropdownMenu
            trigger={<button type="button" className={relChip}><AiHistoryIcon size={14} aria-hidden />{draftId ? t('versionDraft', { v: shownVersion ?? publishNo }) : t('versionLabel', { v: shownVersion ?? live?.version ?? 1 })}<ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden /></button>}
            items={versions.map((v) => ({ label: `v${v.version} · ${t(`status.${v.status}`)}`, onSelect: () => load(v) }))}
          />
          <button type="button" className={relBtn} onClick={() => { if (dirty) saveDraft(graph); setPreview(true); }}><PlayIcon size={16} aria-hidden />{t('preview')}</button>
          <button type="button" className={relPrimary} disabled={!canPublish || publish.isPending || Object.keys(nodeIssues(graph)).length > 0} onClick={() => publish.mutate()}>{t('publish', { v: publishNo })}</button>
        </div>
      </div>

      <div className="grid grid-cols-[240px_minmax(0,1fr)_380px] items-start gap-5 max-xl:grid-cols-[220px_minmax(0,1fr)] max-lg:grid-cols-1">
        <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex flex-col gap-0.5">
            <span className={eyebrowCls}>{t('palette.title')}</span>
            <span className="text-[12px] text-slate">{node ? t(isTerminal(node.type) ? 'palette.before' : 'palette.after', { name: node.name || t(`types.${node.type}`) }) : t('palette.atEnd')}</span>
          </div>
          {NODE_TYPES.map((type) => {
            const Icon = ICONS[type];
            return (
              <button key={type} type="button" onClick={() => addStep(type)} className="flex items-center gap-3 rounded-[10px] border-0 bg-transparent p-2 text-left text-ink shadow-[inset_0_0_0_1px_var(--k-ring)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
                <span className="flex size-8 flex-none items-center justify-center rounded-[8px] bg-surface-sunken text-slate-strong"><Icon size={16} strokeWidth={1.9} aria-hidden /></span>
                <span className="flex flex-col"><span className="text-[14px] font-semibold">{t(`types.${type}`)}</span><span className="text-[12px] text-slate">{t(`typeHint.${type}`)}</span></span>
              </button>
            );
          })}
        </section>

        <div className="relative flex min-w-0 flex-col items-center overflow-x-auto rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)] [background-image:radial-gradient(var(--k-ring-control)_1px,transparent_1px)] [background-size:16px_16px]">
          {renderItems(layout, false)}
        </div>

        <section className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)] max-xl:col-span-2 max-lg:col-span-1">
          {node ? (
            <Inspector
              key={node.id}
              node={node}
              graph={graph}
              index={order.indexOf(node.id) + 1}
              total={order.length}
              lang={lang}
              langName={langName(lang)}
              t={t}
              onPatch={(p) => patchNode(node.id, p)}
              onTranslate={(text) => edit({ ...graph, translations: { ...graph.translations, [lang]: { ...graph.translations?.[lang], [node.id]: text } } })}
              onRemove={() => { const next = removeNode(graph, node.id); edit(next); setSelected(next.nodes[0]?.id ?? ''); }}
              label={(n) => `${order.indexOf(n.id) + 1} · ${n.name || t(`types.${n.type}`)}`}
            />
          ) : <p className="m-0 text-md text-slate">{t('pick')}</p>}
        </section>
      </div>

      {d.programmeId && <ClientApprovalCard scriptId={id} programmeId={d.programmeId} approval={d.clientApproval} />}

      <Dialog open={preview} onOpenChange={setPreview} title={t('previewTitle')} size="md">
        {preview && (draftId ?? latest?.id) ? <ScriptRunner versionId={(draftId ?? latest!.id)} /> : <p className="text-md text-slate">{t('previewNone')}</p>}
      </Dialog>
    </RelayPage>
  );
}

function StepCard({ node, index, narrow, selected, issue, onSelect, t, lang, translations }: {
  node: EditNode; index: number; narrow: boolean; selected: boolean; issue?: string; onSelect: () => void; t: (k: string, v?: Record<string, string>) => string; lang: string; translations?: Record<string, Record<string, string>>;
}) {
  const Icon = ICONS[node.type];
  const compact = node.type === 'transfer' && !issue;
  const shown = lang !== BASE_LANG && translations?.[lang]?.[node.id] ? { ...node, text: translations[lang]![node.id] } : node;
  const ring = selected ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : issue ? 'shadow-[inset_0_0_0_1px_var(--k-status-critical)]' : 'shadow-[0_0_0_1px_var(--k-ring)]';
  if (compact) {
    return (
      <button type="button" onClick={onSelect} aria-pressed={selected} className={cn('w-[200px] max-w-full rounded-[12px] border-0 bg-surface p-4 text-left text-[13px] leading-normal text-slate-strong outline-none focus-visible:ring-2 focus-visible:ring-focus', ring)}>
        <span className="mb-1 block text-[14px] font-semibold text-ink">{node.name || t(`types.${node.type}`)}</span>
        {summaryOf(shown, t, issue)}
      </button>
    );
  }
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={cn('box-border flex max-w-full flex-col gap-2 rounded-[12px] border-0 bg-surface p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', narrow ? 'w-[320px]' : 'w-[420px]', ring)}>
      <span className="flex items-center gap-2">
        <span className="font-mono text-[12px] text-slate">{index}</span>
        <span className={badge}><Icon size={12} strokeWidth={2} aria-hidden />{t(`types.${node.type}`)}</span>
        <span className="flex-1 truncate text-[14px] font-semibold text-ink">{node.name || t(`types.${node.type}`)}</span>
        {issue && <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-status-critical-text"><WarningIcon size={12} strokeWidth={2.2} aria-hidden />{t('canvas.issue')}</span>}
      </span>
      <span className="text-[13px] leading-normal text-slate-strong">{summaryOf(shown, t, issue)}</span>
    </button>
  );
}

function Inspector({ node, graph, index, total, lang, langName, t, onPatch, onTranslate, onRemove, label }: {
  node: EditNode; graph: Graph; index: number; total: number; lang: string; langName: string; t: (k: string, v?: Record<string, string>) => string;
  onPatch: (p: Partial<EditNode>) => void; onTranslate: (text: string) => void; onRemove: () => void; label: (n: EditNode) => string;
}) {
  const Icon = ICONS[node.type];
  const hasText = node.type === 'say' || node.type === 'question' || node.type === 'compliance' || node.type === 'consent' || node.type === 'form' || node.type === 'callback' || node.type === 'end' || node.type === 'transfer';
  const textRef = useRef<HTMLTextAreaElement>(null);
  const translated = lang !== BASE_LANG;
  const value = translated ? graph.translations?.[lang]?.[node.id] ?? '' : node.text ?? '';
  const setText = (v: string) => (translated ? onTranslate(v) : onPatch({ text: v }));
  const insert = (token: string) => {
    const el = textRef.current;
    const at = el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    setText(`${value.slice(0, at[0])}${token}${value.slice(at[1])}`);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at[0]! + token.length, at[0]! + token.length); });
  };
  const options = [{ value: '__end', label: t('inspector.endScript') }, ...graph.nodes.filter((n) => n.id !== node.id).map((n) => ({ value: n.id, label: label(n) }))];
  const setField = (i: number, patch: Partial<FormField>) => onPatch({ fields: (node.fields ?? []).map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const [open, setOpen] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    const fields = [...(node.fields ?? [])];
    const [f] = fields.splice(from, 1);
    fields.splice(to, 0, f!);
    onPatch({ fields });
  };
  const kindLabel = (k?: FieldKind) => t(`kinds.${k ?? 'text'}`);

  return (
    <>
      <div className="flex items-center justify-between">
        <span className={badge}><Icon size={12} strokeWidth={2} aria-hidden />{t(`types.${node.type}`)}</span>
        <span className="text-[13px] text-slate">{t('inspector.stepOf', { n: String(index), total: String(total) })}</span>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-medium">{t('inspector.name')}</span>
        <input className={control} value={node.name ?? ''} onChange={(e) => onPatch({ name: e.target.value })} placeholder={t(`types.${node.type}`)} />
      </label>
      {hasText && node.type !== 'transfer' && (
        <div className="flex flex-col gap-1">
          <label htmlFor="step-text" className="text-[13px] font-medium">{t(node.type === 'end' || node.type === 'callback' ? 'inspector.note' : 'inspector.says', { language: langName })}</label>
          <textarea
            id="step-text"
            ref={textRef}
            value={value}
            onChange={(e) => setText(e.target.value)}
            placeholder={translated ? node.text : undefined}
            className="min-h-[72px] resize-none [field-sizing:content] rounded-[10px] bg-surface p-3 text-[14px] leading-normal text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]"
          />
        </div>
      )}
      {node.type === 'transfer' && (
        <>
          <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('inspector.target')}</span><input className={control} value={node.target ?? ''} onChange={(e) => onPatch({ target: e.target.value })} /></label>
          <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('inspector.note', { language: langName })}</span><input className={control} value={node.text ?? ''} onChange={(e) => onPatch({ text: e.target.value })} /></label>
        </>
      )}
      {hasText && node.type !== 'transfer' && node.type !== 'end' && (
        <div className="flex flex-col gap-2">
          <span className={eyebrowCls}>{t('inspector.insert')}</span>
          <div className="flex flex-wrap gap-1.5">
            {TOKENS.map((tok) => (
              <button key={tok} type="button" onClick={() => insert(tok)} className="inline-flex h-7 items-center rounded-[6px] border-0 bg-surface px-2 font-mono text-[12px] text-jade-text shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-jade-tint focus-visible:ring-2 focus-visible:ring-focus">{tok}</button>
            ))}
          </div>
        </div>
      )}

      {node.type === 'question' && (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('inspector.variable')}</span><input className={cn(control, 'font-mono text-[13px]')} value={node.variable ?? ''} onChange={(e) => onPatch({ variable: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })} /></label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] font-medium">{t('inspector.answerType')}</span>
            <Select className="bg-surface" value={node.answerType ?? 'text'} onValueChange={(v) => onPatch({ answerType: v as EditNode['answerType'] })} options={(['text', 'choice', 'yesno'] as const).map((v) => ({ value: v, label: t(`answer.${v}`) }))} />
          </label>
          {node.answerType === 'choice' && <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('inspector.options')}</span><input className={control} value={(node.options ?? []).join(', ')} onChange={(e) => onPatch({ options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} placeholder={t('inspector.optionsHint')} /></label>}
          <div className="flex items-center justify-between text-[14px]">{t('inspector.required')}<Switch checked={node.required !== false} onCheckedChange={(v) => onPatch({ required: v })} aria-label={t('inspector.required')} /></div>
        </div>
      )}

      {node.type === 'branch' && (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1"><span className="text-[13px] font-medium">{t('inspector.branchOn')}</span><input className={cn(control, 'font-mono text-[13px]')} value={node.variable ?? ''} onChange={(e) => onPatch({ variable: e.target.value })} placeholder="contact.city" /></label>
          <div className="flex flex-col gap-2">
            <span className="flex justify-between"><span className={eyebrowCls}>{t('inspector.cases')}</span><button type="button" className="border-0 bg-transparent p-0 text-[12px] font-semibold text-jade-link" onClick={() => onPatch({ cases: [...(node.cases ?? []), { equals: '', next: '' }] })}>{t('inspector.addCase')}</button></span>
            {(node.cases ?? []).map((c, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-[8px] p-2 shadow-[inset_0_0_0_1px_var(--k-ring)]">
                <div className="flex gap-2">
                  <input className={cn(control, 'h-8 text-[13px]')} aria-label={t('inspector.caseLabel')} placeholder={t('inspector.caseLabel')} value={c.label ?? ''} onChange={(e) => onPatch({ cases: (node.cases ?? []).map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <input className={cn(control, 'h-8 text-[13px]')} aria-label={t('inspector.caseEquals')} placeholder={t('inspector.caseEquals')} value={c.equals ?? ''} onChange={(e) => onPatch({ cases: (node.cases ?? []).map((x, j) => (j === i ? { ...x, equals: e.target.value } : x)) })} />
                </div>
                <div className="flex items-center gap-2">
                  <Select aria-label={t('inspector.thenGo')} value={c.next || '__end'} onValueChange={(v) => onPatch({ cases: (node.cases ?? []).map((x, j) => (j === i ? { ...x, next: v === '__end' ? '' : v } : x)) })} options={options} className="h-8 flex-1 bg-surface" />
                  <button type="button" aria-label={t('inspector.removeCase')} className="border-0 bg-transparent px-1 text-[12px] text-slate hover:text-ink" onClick={() => onPatch({ cases: (node.cases ?? []).filter((_, j) => j !== i) })}>×</button>
                </div>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 text-[14px]">
              {t('inspector.otherwise')}
              <Select aria-label={t('inspector.otherwise')} value={node.default ?? '__end'} onValueChange={(v) => onPatch({ default: v === '__end' ? undefined : v })} options={options} className="h-8 w-[200px] bg-surface" />
            </div>
          </div>
        </div>
      )}

      {node.type === 'form' && (
        <div className="flex flex-col gap-2">
          <span className="flex justify-between text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('inspector.fields')}
            <button type="button" className="border-0 bg-transparent p-0 font-semibold tracking-normal normal-case text-jade-link" onClick={() => { onPatch({ fields: [...(node.fields ?? []), { object: 'person', field: '', label: '', required: false, kind: 'text' }] }); setOpen((node.fields ?? []).length); }}>{t('inspector.addField')}</button>
          </span>
          {(node.fields ?? []).map((f, i) => (
            <div key={i} draggable onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag !== null && drag !== i) move(drag, i); setDrag(null); }} className="flex flex-col rounded-[8px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
              <button type="button" onClick={() => setOpen(open === i ? null : i)} className="flex min-h-10 items-center gap-2 border-0 bg-transparent px-2 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus">
                <DragHandleIcon size={14} className="flex-none text-slate" aria-hidden />
                <span className="flex-1 truncate">{f.label || f.field || t('inspector.newField')}</span>
                <span className="text-[12px] text-slate">{kindLabel(f.kind)} · {t(f.required ? 'inspector.requiredShort' : 'inspector.optionalShort')}</span>
              </button>
              {open === i && (
                <div className="flex flex-col gap-2 border-t border-divider p-2">
                  <input className={cn(control, 'h-8 text-[13px]')} aria-label={t('inspector.fieldLabel')} placeholder={t('inspector.fieldLabel')} value={f.label} onChange={(e) => setField(i, { label: e.target.value })} />
                  <div className="flex gap-2">
                    <Select aria-label={t('inspector.fieldObject')} value={f.object} onValueChange={(v) => setField(i, { object: v })} options={FIELD_OBJECTS.map((o) => ({ value: o, label: t(`objects.${o}`) }))} className="h-8 flex-1 bg-surface" />
                    <input className={cn(control, 'h-8 flex-1 font-mono text-[13px]')} aria-label={t('inspector.fieldKey')} placeholder="city" value={f.field} onChange={(e) => setField(i, { field: e.target.value.replace(/[^A-Za-z0-9]/g, '') })} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Select aria-label={t('inspector.fieldKind')} value={f.kind ?? 'text'} onValueChange={(v) => setField(i, { kind: v as FieldKind })} options={(['text', 'number', 'date', 'money'] as const).map((k) => ({ value: k, label: t(`kinds.${k}`) }))} className="h-8 flex-1 bg-surface" />
                    <label className="flex items-center gap-2 text-[13px]">{t('inspector.requiredShort')}<Switch checked={f.required} onCheckedChange={(v) => setField(i, { required: v })} aria-label={t('inspector.requiredShort')} /></label>
                    <button type="button" aria-label={t('inspector.removeField')} className="border-0 bg-transparent px-1 text-slate hover:text-ink" onClick={() => { onPatch({ fields: (node.fields ?? []).filter((_, j) => j !== i) }); setOpen(null); }}>×</button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {!(node.fields ?? []).length && <p className="m-0 text-[13px] text-slate">{t('inspector.noFields')}</p>}
        </div>
      )}

      {(node.type === 'say' || node.type === 'compliance' || node.type === 'consent' || !isTerminal(node.type)) && node.type !== 'branch' && (
        <div className="flex flex-col gap-3 border-t border-divider pt-3">
          <span className={eyebrowCls}>{t('inspector.settings')}</span>
          {(node.type === 'say' || node.type === 'compliance' || node.type === 'consent') && (
            <div className="flex items-center justify-between text-[14px]">{t('inspector.verbatim')}<Switch checked={node.verbatim === true} onCheckedChange={(v) => onPatch({ verbatim: v })} aria-label={t('inspector.verbatim')} /></div>
          )}
          {!isTerminal(node.type) && (
            <div className="flex items-center justify-between gap-2 text-[14px]">
              {t('inspector.thenGo')}
              <Select aria-label={t('inspector.thenGo')} value={node.next ?? '__end'} onValueChange={(v) => onPatch({ next: v === '__end' ? undefined : v })} options={options} className="h-8 w-[200px] bg-surface" />
            </div>
          )}
        </div>
      )}
      <button type="button" onClick={onRemove} className="self-start border-0 bg-transparent p-0 text-[13px] font-medium text-status-critical-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus">{t('inspector.remove')}</button>
    </>
  );
}


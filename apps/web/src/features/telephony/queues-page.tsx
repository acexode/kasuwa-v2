'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CallIcon, CalendarIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, CloseIcon, ConversationsIcon, DropdownMenu, EmptyState, Field, HeadsetIcon, HourglassIcon, Input, KeypadIcon, MoreIcon,
  PlayIcon, PlusIcon, Select, Sheet, Skeleton, Switch, VoicemailIcon, cn,
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { ghostIconBtn } from '@/features/relay/detail-ui';
import { BodyRow, HeadRow, Pill, RelayHeader, RelayPage, RelayTabs, Seg, Surface, relBtn, relChip, relPrimary } from '@/features/relay/relay-ui';
import { uploadFile } from '@/features/activities/upload';
import { mss, prettyNumber } from './calls-page';
import { useConfirm } from '@/shell/confirm';

/** Length in whole seconds of an audio file, read in the browser; null when the browser cannot decode it. */
function audioSeconds(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v: number | null) => { URL.revokeObjectURL(url); resolve(v); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? Math.round(a.duration) : null);
    a.onerror = () => done(null);
    a.src = url;
    // Some formats never report a length; the upload must not wait for it.
    setTimeout(() => done(null), 2000);
  });
}

/** The recording a key plays: upload, replace and listen. The file goes through the files API; the menu keeps its id, name and length. */
function RecordingField({ recording, onChange }: { recording: Message['recording']; onChange: (r: NonNullable<Message['recording']>) => void }) {
  const t = useTranslations('callCentre.queues');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('audio/')) { setError(t('inspect.notAudio')); return; }
    setBusy(true);
    try {
      const [{ fileId }, seconds] = await Promise.all([uploadFile(file), audioSeconds(file)]);
      onChange({ name: file.name, seconds, uploadedAt: null, fileId });
      setPreview(null);
    } catch (e) {
      setError((e as Error).message || t('inspect.uploadFailed'));
    } finally {
      setBusy(false);
    }
  };
  const listen = async () => {
    if (!recording?.fileId) return;
    try {
      const r = await api.get<{ data: { url: string } }>(`/files/${recording.fileId}/download-url`);
      setPreview(r.data.url);
    } catch {
      setError(t('inspect.uploadFailed'));
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {recording ? (
        <div className="flex items-center gap-3 rounded-[10px] px-3 py-2 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
          <button type="button" aria-label={t('inspect.listen')} disabled={!recording.fileId} onClick={() => void listen()} className="flex size-8 flex-none items-center justify-center rounded-full border-0 bg-jade text-white outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><PlayIcon size={12} strokeWidth={2.2} /></button>
          <span className="flex flex-1 flex-col"><span className="text-[14px] font-medium">{recording.name}</span><span className="text-[12px] text-slate tabular-nums">{[recording.seconds != null ? mss(recording.seconds) : null, recording.uploadedAt ? new Date(recording.uploadedAt).toLocaleDateString() : null].filter(Boolean).join(' · ')}</span></span>
          <label className={cn(relBtn, 'cursor-pointer', busy && 'pointer-events-none opacity-60')}>{busy ? t('inspect.uploading') : t('inspect.replace')}<input type="file" accept="audio/*" className="sr-only" disabled={busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-[10px] bg-surface-sunken px-3 py-2">
          <p className="m-0 flex-1 text-[13px] text-slate-strong">{t('inspect.noRecording')}</p>
          <label className={cn(relBtn, 'cursor-pointer', busy && 'pointer-events-none opacity-60')}>{busy ? t('inspect.uploading') : t('inspect.upload')}<input type="file" accept="audio/*" className="sr-only" disabled={busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
        </div>
      )}
      {preview && <audio controls autoPlay src={preview} className="h-9 w-full" />}
      {error && <span role="alert" className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}

// ---- types (mirror the API) ------------------------------------------------------------------------------------------

type KeyAction = 'QUEUE' | 'MESSAGE' | 'MENU' | 'VOICEMAIL';
type Message = { mode: 'RECORDING' | 'TEXT'; text: string; recording?: { name: string; seconds?: number | null; uploadedAt?: string | null; fileId?: string | null } | null };
type LeafKey = { key: string; name: string; action: Exclude<KeyAction, 'MENU'>; queueId?: string | null; thenQueue: boolean; message?: Message };
type MenuKey = { key: string; name: string; action: KeyAction; queueId?: string | null; thenQueue: boolean; message?: Message; submenu?: { name: string; keys: LeafKey[] } | null };
export type Ivr = {
  number?: string | null; lineName: string; hours: { open: string; close: string; days: 'EVERY_DAY' | 'WEEKDAYS'; zone: string };
  greeting: { languages: string[]; text: string }; keys: MenuKey[];
  noKey: { afterSeconds: number; times: number; then: 'ANY_AGENT' | 'VOICEMAIL' | 'HANGUP' }; hold: { announceEverySeconds: number; message: string }; voicemail: { destination: string };
};
type QueueRow = {
  id: string; name: string; skills: string[]; routingStrategy: string; menuKey: string | null; agents: number; signedIn: number; free: number; waiting: number; oldestWaitSeconds: number;
  serviceLevelPct: number | null; slTargetPct: number; slTargetSeconds: number; callbackAfterSeconds: number | null; voicemailAfterSeconds: number | null;
  keyLabel: { key: string; sub: string | null; via: string | null } | null;
};
type Overview = { line: { name: string; number: string | null }; assignedAgents: number; queues: QueueRow[] };
type QueueEdit = Partial<Pick<QueueRow, 'callbackAfterSeconds' | 'voicemailAfterSeconds'>>;
type Sel = { kind: 'line' } | { kind: 'menu' } | { kind: 'key'; path: [number] | [number, number] } | { kind: 'nokey' } | { kind: 'hold' } | { kind: 'voicemail' };
type Tab = 'journey' | 'queues' | 'hours' | 'hold';

const STRATEGIES = ['LONGEST_IDLE', 'SKILLS_FIRST', 'ROUND_ROBIN', 'ACCOUNT_OWNER'] as const;
const ACTION_ICON = { QUEUE: HeadsetIcon, MESSAGE: ConversationsIcon, MENU: KeypadIcon, VOICEMAIL: VoicemailIcon } as const;
const DOT = { QUEUE: 'bg-chart-1', MESSAGE: 'bg-champagne', MENU: 'bg-status-available', VOICEMAIL: 'bg-chart-other' } as const;
const inputCls = 'flex h-10 w-full items-center rounded-[10px] bg-surface px-3 text-[14px] tabular-nums text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]';
const lbl = 'text-[13px] font-medium';
const eyebrow = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';
const LIST_COLS = 'minmax(0,1.3fr) 140px 136px 96px 96px 96px 120px minmax(0,1fr) 40px';

const minutes = (s: number | null | undefined): number => Math.round((s ?? 0) / 60);

/** Pure: "Callback 3 min · voicemail 10 min" from the queue's long-wait rules; empty when there are none. */
export function longWaitText(q: Pick<QueueRow, 'callbackAfterSeconds' | 'voicemailAfterSeconds'>, w: { callback: string; voicemail: string }): string {
  const parts = [q.callbackAfterSeconds ? w.callback.replace('{n}', String(minutes(q.callbackAfterSeconds))) : null, q.voicemailAfterSeconds ? w.voicemail.replace('{n}', String(minutes(q.voicemailAfterSeconds))) : null].filter(Boolean) as string[];
  return parts.join(' · ');
}

/** Pure: the key at a selection path, in the menu or in a second menu. */
export function keyAt(cfg: Ivr, path: [number] | [number, number]): MenuKey | LeafKey | undefined {
  const top = cfg.keys[path[0]];
  return path.length === 1 ? top : top?.submenu?.keys[path[1]];
}

function patchKey(cfg: Ivr, path: [number] | [number, number], patch: Partial<MenuKey>): Ivr {
  const keys = cfg.keys.map((k, i) => {
    if (i !== path[0]) return k;
    if (path.length === 1) return { ...k, ...patch };
    return { ...k, submenu: k.submenu ? { ...k.submenu, keys: k.submenu.keys.map((c, j) => (j === path[1] ? ({ ...c, ...patch } as LeafKey) : c)) } : k.submenu };
  });
  return { ...cfg, keys };
}

function Stepper({ value, unit, onChange, min = 0, max = 99, step = 1, label }: { value: number; unit: string; onChange: (v: number) => void; min?: number; max?: number; step?: number; label: string }) {
  return (
    <div className="flex h-10 items-center gap-2 rounded-[10px] px-1 shadow-[inset_0_0_0_1px_var(--k-ring-control)]" role="group" aria-label={label}>
      <button type="button" aria-label={`${label} −`} onClick={() => onChange(Math.max(min, value - step))} className="size-8 rounded-[8px] border-0 bg-transparent text-[16px] text-ink hover:bg-surface-sunken">−</button>
      <span className="flex-1 text-center text-[16px] font-semibold tabular-nums">{value}<span className="text-[13px] font-medium text-slate"> {unit}</span></span>
      <button type="button" aria-label={`${label} +`} onClick={() => onChange(Math.min(max, value + step))} className="size-8 rounded-[8px] border-0 bg-transparent text-[16px] text-ink hover:bg-surface-sunken">+</button>
    </div>
  );
}

/** Call centre · Queues: the caller journey on the left, the selected step on the right; the queue list and hours behind tabs. */
export function QueuesPage() {
  const t = useTranslations('callCentre.queues');
  const confirm = useConfirm();
  const tenant = getTenant();
  const qc = useQueryClient();
  const initial = useSearchParams().get('tab');
  const [tab, setTab] = useState<Tab>(initial === 'queues' || initial === 'hours' || initial === 'hold' ? initial : 'journey');
  const [cfg, setCfg] = useState<Ivr | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<Sel>({ kind: 'key', path: [0] });
  const [edits, setEdits] = useState<Record<string, QueueEdit>>({});
  const [sheet, setSheet] = useState<QueueRow | 'new' | null>(null);
  const ivr = useQuery({ queryKey: qk(tenant, 'cc', 'ivr'), queryFn: async () => (await api.get<{ data: { config: Ivr } }>('/telephony/ivr')).data.config });
  const overview = useQuery({ queryKey: qk(tenant, 'cc', 'queue-overview'), queryFn: async () => (await api.get<{ data: Overview }>('/telephony/queues')).data, refetchInterval: 15_000 });
  useEffect(() => { if (ivr.data && !cfg) setCfg(ivr.data); }, [ivr.data, cfg]);

  const refresh = () => { void qc.invalidateQueries({ queryKey: qk(tenant, 'cc', 'ivr') }); void qc.invalidateQueries({ queryKey: qk(tenant, 'cc', 'queue-overview') }); void qc.invalidateQueries({ queryKey: qk(tenant, 'routing') }); };
  const save = useMutation({
    mutationFn: async () => {
      await api.put('/telephony/ivr', cfg);
      for (const [id, patch] of Object.entries(edits)) await api.patch(`/routing/queues/${id}`, patch);
    },
    onSuccess: () => { notify.success(t('saved')); setDirty(false); setEdits({}); refresh(); },
    onError: (e) => notify.error(e),
  });
  const testCall = useMutation({
    mutationFn: () => api.post('/telephony/calls/click-to-call', { to: cfg?.number ?? overview.data?.line.number }),
    onSuccess: () => notify.success(t('testPlaced')),
    onError: (e) => notify.error(e),
  });
  const removeQueue = useMutation({ mutationFn: (id: string) => api.delete(`/routing/queues/${id}`), onSuccess: () => { notify.success(t('queueDeleted')); refresh(); }, onError: (e) => notify.error(e) });

  const queues = overview.data?.queues ?? [];
  const change = (next: Ivr) => { setCfg(next); setDirty(true); };
  const counts = useMemo(() => ({ queues: queues.length }), [queues.length]);
  const line = cfg?.number ?? overview.data?.line.number ?? null;
  const subtitle = tab === 'queues' ? [t('subtitle.line', { number: prettyNumber(line) ?? '—' }), t('subtitle.queues', { count: queues.length }), t('subtitle.agents', { count: overview.data?.assignedAgents ?? 0 })].join(' · ')
    : tab === 'journey' ? t('subtitle.journey') : tab === 'hours' ? t('subtitle.hours') : t('subtitle.hold');
  const ready = !!cfg;

  const actions = tab === 'queues' ? (
    <>
      <button type="button" className={relBtn} disabled={!line || testCall.isPending} onClick={() => testCall.mutate()}><CallIcon size={16} aria-hidden />{t('testCall')}</button>
      <button type="button" className={relPrimary} onClick={() => setSheet('new')}><PlusIcon size={16} aria-hidden />{t('newQueue')}</button>
    </>
  ) : (
    <>
      <DropdownMenu trigger={<button type="button" className={relChip}><CallIcon size={14} aria-hidden />{[prettyNumber(line) ?? t('noNumber'), cfg?.lineName].filter(Boolean).join(' · ')}<ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden /></button>} items={[{ label: [prettyNumber(line) ?? t('noNumber'), cfg?.lineName].filter(Boolean).join(' · '), onSelect: () => setSel({ kind: 'line' }) }]} />
      {(dirty || Object.keys(edits).length > 0) && <Pill tone="champagne">{t('unsaved')}</Pill>}
      <button type="button" className={relBtn} disabled={!line || testCall.isPending} onClick={() => testCall.mutate()}><CallIcon size={16} aria-hidden />{t('testCall')}</button>
      <button type="button" className={relPrimary} disabled={!(dirty || Object.keys(edits).length > 0) || save.isPending} onClick={() => save.mutate()}>{t('save')}</button>
    </>
  );

  return (
    <RelayPage>
      <CallCentreNav current="queues" />
      <RelayHeader title={t('title')} subtitle={subtitle} actions={actions} />
      <RelayTabs
        label={t('tabsLabel')}
        value={tab}
        onChange={(k) => setTab(k as Tab)}
        tabs={[{ key: 'journey', label: t('tabs.journey') }, { key: 'queues', label: t('tabs.queues'), count: counts.queues }, { key: 'hours', label: t('tabs.hours') }, { key: 'hold', label: t('tabs.hold') }]}
      />
      {tab === 'journey' && (ready ? <Journey cfg={cfg} queues={queues} edits={edits} sel={sel} setSel={setSel} change={change} setEdits={setEdits} t={t} /> : <Skeleton className="h-96" />)}
      {tab === 'queues' && <QueueList queues={queues} loading={overview.isLoading} onEdit={setSheet} onDelete={async (q) => { if (await confirm({ title: t('confirmDelete', { name: q.name }), danger: true, confirmLabel: t('delete') })) removeQueue.mutate(q.id); }} t={t} />}
      {tab === 'hours' && cfg && <HoursCard cfg={cfg} change={change} t={t} />}
      {tab === 'hold' && cfg && <HoldCard cfg={cfg} change={change} t={t} />}
      <QueueSheet target={sheet} onClose={() => setSheet(null)} onSaved={refresh} t={t} />
    </RelayPage>
  );
}

// ---- journey ---------------------------------------------------------------------------------------------------------

function StepRow({ icon: Icon, eyebrowText, title, sub, onClick, active }: { icon: typeof CallIcon; eyebrowText: string; title: string; sub: string; onClick: () => void; active: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={cn('flex w-full items-center gap-3 rounded-[12px] border-0 bg-surface px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', active ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken')}>
      <span className="flex size-9 flex-none items-center justify-center rounded-[10px] bg-rail text-white"><Icon size={18} strokeWidth={1.9} aria-hidden /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={eyebrow}>{eyebrowText}</span>
        <span className="truncate text-[14px] font-semibold">{title}</span>
        <span className="truncate text-[12px] text-slate">{sub}</span>
      </span>
      <ChevronRightIcon size={16} strokeWidth={2} className="flex-none text-slate" aria-hidden />
    </button>
  );
}

function KeyRow({ k, active, onClick, label, indexLabel, small }: { k: MenuKey | LeafKey; active: boolean; onClick: () => void; label: string; indexLabel: string; small?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={cn('flex w-full items-center gap-3 rounded-[10px] border-0 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', active ? 'bg-jade-tint shadow-[inset_2px_0_0_var(--k-jade)]' : 'bg-surface-sunken hover:bg-divider')}>
      <span className="flex size-7 flex-none items-center justify-center rounded-[6px] bg-surface font-mono text-[14px] font-semibold shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{k.key}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[14px] font-medium">{k.name}</span>
        <span className="truncate text-[12px] text-slate">{small ? '' : indexLabel}</span>
      </span>
      <span className="inline-flex items-center gap-1.5 text-[13px] text-slate-strong"><span className={cn('size-2 rounded-[2px]', DOT[k.action])} />{label}</span>
    </button>
  );
}

type Tr = (k: string, v?: Record<string, string | number>) => string;

function Journey({ cfg, queues, edits, sel, setSel, change, setEdits, t }: { cfg: Ivr; queues: QueueRow[]; edits: Record<string, QueueEdit>; sel: Sel; setSel: (s: Sel) => void; change: (c: Ivr) => void; setEdits: (e: Record<string, QueueEdit>) => void; t: Tr }) {
  const queueName = (id?: string | null) => queues.find((q) => q.id === id)?.name ?? t('journey.anyAgent');
  const label = (k: MenuKey | LeafKey): string => {
    if (k.action === 'QUEUE') return queueName(k.queueId);
    if (k.action === 'MENU') return t('journey.secondMenu');
    if (k.action === 'VOICEMAIL') return t('journey.voicemail');
    return k.thenQueue ? t('journey.messageThenQueue') : t('journey.message');
  };
  const firstQueue = queues.find((q) => q.id === cfg.keys.find((k) => k.action === 'QUEUE')?.queueId) ?? queues[0];
  const callback = firstQueue?.callbackAfterSeconds;
  const voicemail = firstQueue?.voicemailAfterSeconds;
  const isSel = (s: Sel) => JSON.stringify(s) === JSON.stringify(sel);
  const hoursText = `${cfg.hours.open}–${cfg.hours.close} ${cfg.hours.zone}, ${t(`hours.${cfg.hours.days}`)}`;
  const addKey = () => {
    const used = new Set(cfg.keys.map((k) => k.key));
    const key = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '*', '#'].find((c) => !used.has(c));
    if (!key) return;
    change({ ...cfg, keys: [...cfg.keys, { key, name: t('journey.newKey'), action: 'QUEUE', queueId: queues[0]?.id ?? null, thenQueue: false }] });
    setSel({ kind: 'key', path: [cfg.keys.length] });
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_520px] items-start gap-5 max-xl:grid-cols-1">
      <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex flex-col gap-1">
          <span className="text-lg font-semibold">{t('journey.title')}</span>
          <span className="text-[13px] text-slate">{t('journey.subtitle')}</span>
          <span className="flex flex-wrap gap-3 text-[12px] text-slate-strong">
            {(['QUEUE', 'MESSAGE', 'MENU', 'VOICEMAIL'] as const).map((a) => <span key={a} className="inline-flex items-center gap-1"><span className={cn('size-2 rounded-[2px]', DOT[a])} />{t(`journey.legend.${a}`)}</span>)}
          </span>
        </div>
        <StepRow icon={CallIcon} eyebrowText={t('journey.step1')} title={prettyNumber(cfg.number ?? null) ?? t('noNumber')} sub={`${cfg.lineName} · ${t('journey.open', { hours: hoursText })}`} onClick={() => setSel({ kind: 'line' })} active={isSel({ kind: 'line' })} />
        <StepRow icon={KeypadIcon} eyebrowText={t('journey.step2')} title={t('journey.menuTitle')} sub={[cfg.greeting.languages.join(t('journey.then')), cfg.greeting.text ? `“${cfg.greeting.text.split(/[.,]/)[0]}…”` : null].filter(Boolean).join(' · ')} onClick={() => setSel({ kind: 'menu' })} active={isSel({ kind: 'menu' })} />
        <div className="ml-[18px] flex flex-col gap-1.5 pl-5 shadow-[inset_1px_0_0_var(--k-ring-control)]">
          {cfg.keys.map((k, i) => (
            <div key={`${k.key}-${i}`} className="flex flex-col gap-1.5">
              <KeyRow k={k} active={isSel({ kind: 'key', path: [i] })} onClick={() => setSel({ kind: 'key', path: [i] })} label={label(k)} indexLabel={t('journey.presses', { key: k.key })} />
              {k.action === 'MENU' && k.submenu && (
                <div className="ml-10 flex flex-col gap-1 pl-3 shadow-[inset_1px_0_0_var(--k-ring-control)]">
                  <span className="text-[12px] font-semibold tracking-[0.06em] text-status-available-text uppercase">{t('journey.secondMenuTitle', { name: k.submenu.name })}</span>
                  {k.submenu.keys.map((c, j) => <KeyRow key={`${c.key}-${j}`} k={c} small active={isSel({ kind: 'key', path: [i, j] })} onClick={() => setSel({ kind: 'key', path: [i, j] })} label={label(c)} indexLabel="" />)}
                </div>
              )}
            </div>
          ))}
          <button type="button" onClick={addKey} className="inline-flex h-8 items-center gap-1.5 self-start rounded-[8px] border-0 bg-transparent px-3 text-[13px] font-semibold text-jade-link shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={14} aria-hidden />{t('journey.addKey')}</button>
          <button type="button" onClick={() => setSel({ kind: 'nokey' })} className={cn('flex items-center gap-3 rounded-[10px] border-0 bg-surface px-3 py-2 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-focus', isSel({ kind: 'nokey' }) ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring)]')}>
            <ClockIcon size={14} className="flex-none text-slate" aria-hidden />
            <span className="flex-1">{t('journey.noKey', { s: cfg.noKey.afterSeconds, times: cfg.noKey.times })}</span>
            <Pill tone="jade">{t(`noKeyThen.${cfg.noKey.then}`)}</Pill>
          </button>
        </div>
        <StepRow icon={HourglassIcon} eyebrowText={t('journey.step3')} title={t('journey.holdTitle')} sub={[t('journey.announce', { s: cfg.hold.announceEverySeconds }), callback ? t('journey.callbackAfter', { n: minutes(callback) }) : null].filter(Boolean).join(' · ')} onClick={() => setSel({ kind: 'hold' })} active={isSel({ kind: 'hold' })} />
        <StepRow icon={VoicemailIcon} eyebrowText={t('journey.step4')} title={t('journey.voicemailTitle')} sub={[voicemail ? t('journey.afterMinutes', { n: minutes(voicemail) }) : t('journey.afterHours'), t('journey.landsIn', { where: cfg.voicemail.destination })].join(' · ')} onClick={() => setSel({ kind: 'voicemail' })} active={isSel({ kind: 'voicemail' })} />
      </section>
      <Inspector cfg={cfg} queues={queues} edits={edits} sel={sel} setSel={setSel} change={change} setEdits={setEdits} t={t} />
    </div>
  );
}

function Inspector({ cfg, queues, edits, sel, setSel, change, setEdits, t }: { cfg: Ivr; queues: QueueRow[]; edits: Record<string, QueueEdit>; sel: Sel; setSel: (s: Sel) => void; change: (c: Ivr) => void; setEdits: (e: Record<string, QueueEdit>) => void; t: Tr }) {
  const shell = (children: ReactNode) => <section className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">{children}</section>;
  if (sel.kind === 'line') {
    return shell(<>
      <PanelHead eyebrowText={t('journey.step1')} title={t('inspect.lineTitle')} sub={t('inspect.lineSub')} />
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.number')}</span><input className={inputCls} value={cfg.number ?? ''} onChange={(e) => change({ ...cfg, number: e.target.value || null })} placeholder="+234 1 700 0550" /></label>
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.lineName')}</span><input className={inputCls} value={cfg.lineName} onChange={(e) => change({ ...cfg, lineName: e.target.value })} /></label>
      <p className="m-0 text-[13px] text-slate">{t('inspect.hoursHint')}</p>
    </>);
  }
  if (sel.kind === 'menu') {
    return shell(<>
      <PanelHead eyebrowText={t('journey.step2')} title={t('journey.menuTitle')} sub={t('inspect.menuSub')} />
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.languages')}</span><input className={inputCls} value={cfg.greeting.languages.join(', ')} onChange={(e) => change({ ...cfg, greeting: { ...cfg.greeting, languages: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })} /></label>
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.greeting')}</span><textarea className="min-h-[96px] resize-none rounded-[10px] bg-surface p-3 text-[14px] leading-normal shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" value={cfg.greeting.text} onChange={(e) => change({ ...cfg, greeting: { ...cfg.greeting, text: e.target.value } })} /></label>
    </>);
  }
  if (sel.kind === 'nokey') {
    return shell(<>
      <PanelHead eyebrowText={t('journey.step2')} title={t('inspect.noKeyTitle')} sub={t('inspect.noKeySub')} />
      <div className="flex gap-3">
        <div className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('inspect.after')}</span><Stepper label={t('inspect.after')} value={cfg.noKey.afterSeconds} unit="s" min={1} max={60} onChange={(v) => change({ ...cfg, noKey: { ...cfg.noKey, afterSeconds: v } })} /></div>
        <div className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('inspect.times')}</span><Stepper label={t('inspect.times')} value={cfg.noKey.times} unit="×" min={1} max={5} onChange={(v) => change({ ...cfg, noKey: { ...cfg.noKey, times: v } })} /></div>
      </div>
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.thenDo')}</span><Select className="bg-surface" value={cfg.noKey.then} onValueChange={(v) => change({ ...cfg, noKey: { ...cfg.noKey, then: v as Ivr['noKey']['then'] } })} options={(['ANY_AGENT', 'VOICEMAIL', 'HANGUP'] as const).map((v) => ({ value: v, label: t(`noKeyOption.${v}`) }))} /></label>
    </>);
  }
  if (sel.kind === 'hold') {
    return shell(<>
      <PanelHead eyebrowText={t('journey.step3')} title={t('journey.holdTitle')} sub={t('inspect.holdSub')} />
      <div className="flex flex-col gap-1"><span className={lbl}>{t('inspect.announceEvery')}</span><Stepper label={t('inspect.announceEvery')} value={cfg.hold.announceEverySeconds} unit="s" min={10} max={600} step={10} onChange={(v) => change({ ...cfg, hold: { ...cfg.hold, announceEverySeconds: v } })} /></div>
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.holdMessage')}</span><textarea className="min-h-[72px] resize-none rounded-[10px] bg-surface p-3 text-[14px] leading-normal shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" value={cfg.hold.message} onChange={(e) => change({ ...cfg, hold: { ...cfg.hold, message: e.target.value } })} /></label>
    </>);
  }
  if (sel.kind === 'voicemail') {
    return shell(<>
      <PanelHead eyebrowText={t('journey.step4')} title={t('journey.voicemailTitle')} sub={t('inspect.voicemailSub')} />
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.lands')}</span><input className={inputCls} value={cfg.voicemail.destination} onChange={(e) => change({ ...cfg, voicemail: { destination: e.target.value } })} /></label>
      <p className="m-0 text-[13px] text-slate">{t('inspect.voicemailHint')}</p>
    </>);
  }
  const k = keyAt(cfg, sel.path);
  if (!k) return shell(<p className="m-0 text-md text-slate">{t('inspect.pick')}</p>);
  const nested = sel.path.length === 2;
  const parent = cfg.keys[sel.path[0]]!;
  const setK = (patch: Partial<MenuKey>) => change(patchKey(cfg, sel.path, patch));
  const queue = queues.find((q) => q.id === k.queueId);
  const edit = (patch: QueueEdit) => queue && setEdits({ ...edits, [queue.id]: { ...edits[queue.id], ...patch } });
  const callback = edits[queue?.id ?? '']?.callbackAfterSeconds ?? queue?.callbackAfterSeconds;
  const voicemail = edits[queue?.id ?? '']?.voicemailAfterSeconds ?? queue?.voicemailAfterSeconds;
  const msg: Message = k.message ?? { mode: 'TEXT', text: '' };
  const setMsg = (patch: Partial<Message>) => setK({ message: { ...msg, ...patch } });
  const remove = () => {
    if (nested) change({ ...cfg, keys: cfg.keys.map((x, i) => (i === sel.path[0] ? { ...x, submenu: x.submenu ? { ...x.submenu, keys: x.submenu.keys.filter((_, j) => j !== sel.path[1]) } : x.submenu } : x)) });
    else change({ ...cfg, keys: cfg.keys.filter((_, i) => i !== sel.path[0]) });
    setSel({ kind: 'menu' });
  };
  const actions = (['QUEUE', 'MESSAGE', ...(nested ? [] : ['MENU']), 'VOICEMAIL'] as KeyAction[]);
  return shell(<>
    <div className="flex items-start gap-3">
      <PanelHead eyebrowText={nested ? t('inspect.nestedEyebrow', { menu: parent.submenu?.name ?? '', key: k.key }) : t('inspect.keyEyebrow', { key: k.key })} title={k.name} sub={t('inspect.keySub', { key: k.key })} />
      <button type="button" onClick={remove} className="inline-flex h-8 flex-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border-0 bg-transparent px-3 text-md font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><CloseIcon size={16} aria-hidden />{t('inspect.removeKey')}</button>
    </div>
    <div className="flex gap-3">
      <label className="flex w-24 flex-col gap-1"><span className={lbl}>{t('inspect.key')}</span><input className={inputCls} value={k.key} maxLength={1} onChange={(e) => /^[0-9*#]?$/.test(e.target.value) && e.target.value && setK({ key: e.target.value })} /></label>
      <label className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('inspect.keyName')}</span><input className={inputCls} value={k.name} onChange={(e) => setK({ name: e.target.value })} /></label>
    </div>
    <div className="flex flex-col gap-2">
      <span className={lbl}>{t('inspect.whenPressed')}</span>
      <div className="flex gap-2">
        {actions.map((a) => {
          const Icon = ACTION_ICON[a];
          const on = k.action === a;
          return (
            <button key={a} type="button" aria-pressed={on} onClick={() => setK({ action: a, ...(a === 'MENU' && !(k as MenuKey).submenu ? { submenu: { name: k.name, keys: [] } } : {}) })} className={cn('flex flex-1 flex-col gap-1 rounded-[10px] border-0 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken')}>
              <span className={on ? 'text-jade-text' : 'text-slate-strong'}><Icon size={16} strokeWidth={1.9} aria-hidden /></span>
              <span className="text-[14px] font-semibold">{t(`actions.${a}`)}</span>
              <span className="text-[12px] text-slate">{t(`actionHint.${a}`)}</span>
            </button>
          );
        })}
      </div>
    </div>
    {k.action === 'MENU' && (
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.submenuName')}</span><input className={inputCls} value={(k as MenuKey).submenu?.name ?? ''} onChange={(e) => setK({ submenu: { name: e.target.value, keys: (k as MenuKey).submenu?.keys ?? [] } })} />
        <button type="button" className="mt-1 inline-flex h-8 items-center gap-1.5 self-start rounded-[8px] border-0 bg-transparent px-3 text-[13px] font-semibold text-jade-link shadow-[inset_0_0_0_1px_var(--k-ring-control)]" onClick={() => {
          const sub = (k as MenuKey).submenu ?? { name: k.name, keys: [] };
          const used = new Set(sub.keys.map((x) => x.key));
          const key = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].find((c) => !used.has(c));
          if (key) { setK({ submenu: { ...sub, keys: [...sub.keys, { key, name: t('journey.newKey'), action: 'QUEUE', queueId: queues[0]?.id ?? null, thenQueue: false }] } }); setSel({ kind: 'key', path: [sel.path[0], sub.keys.length] }); }
        }}><PlusIcon size={14} aria-hidden />{t('journey.addKey')}</button>
      </label>
    )}
    {(k.action === 'QUEUE' || (k.action === 'MESSAGE' && k.thenQueue)) && (
      <label className="flex flex-col gap-1">
        <span className={lbl}>{t('inspect.whichQueue')}</span>
        <Select className="bg-surface" value={k.queueId ?? undefined} onValueChange={(v) => setK({ queueId: v })} placeholder={t('inspect.pickQueue')} options={queues.map((q) => ({ value: q.id, label: t('inspect.queueOption', { name: q.name, signedIn: q.signedIn, free: q.free }) }))} />
        {queue && <span className="text-[12px] text-slate">{t('inspect.waitsHint', { name: queue.name })}</span>}
      </label>
    )}
    {(k.action === 'QUEUE' || k.action === 'MESSAGE') && (
      <div className="flex flex-col gap-2">
        <span className="flex items-center justify-between text-[13px] font-medium">
          {t('inspect.hearsFirst')}
          <Seg label={t('inspect.hearsFirst')} value={msg.mode} onChange={(v) => setMsg({ mode: v })} options={[{ value: 'RECORDING', label: t('inspect.recording') }, { value: 'TEXT', label: t('inspect.readOut') }]} />
        </span>
        {msg.mode === 'RECORDING' ? (
          <RecordingField recording={msg.recording} onChange={(recording) => setMsg({ recording })} />
        ) : (
          <textarea aria-label={t('inspect.readOut')} className="min-h-[72px] resize-none rounded-[10px] bg-surface p-3 text-[14px] leading-normal shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" value={msg.text} onChange={(e) => setMsg({ text: e.target.value })} />
        )}
        {k.action === 'MESSAGE' && <div className="flex items-center justify-between text-[14px]">{t('inspect.thenQueue')}<Switch checked={k.thenQueue} onCheckedChange={(v) => setK({ thenQueue: v })} aria-label={t('inspect.thenQueue')} /></div>}
      </div>
    )}
    {k.action === 'QUEUE' && queue && (
      <div className="flex flex-col gap-2 border-t border-divider pt-3">
        <span className={lbl}>{t('inspect.longestWait', { name: queue.name })}</span>
        <div className="flex gap-3">
          <div className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('inspect.callbackAfter')}</span><Stepper label={t('inspect.callbackAfter')} value={minutes(callback)} unit={t('min')} onChange={(v) => edit({ callbackAfterSeconds: v ? v * 60 : null })} /></div>
          <div className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('inspect.voicemailAfter')}</span><Stepper label={t('inspect.voicemailAfter')} value={minutes(voicemail)} unit={t('min')} onChange={(v) => edit({ voicemailAfterSeconds: v ? v * 60 : null })} /></div>
        </div>
        <div className="flex gap-2 rounded-[10px] bg-surface-sunken px-3 py-2 text-[13px] leading-normal text-slate-strong"><ClockIcon size={14} className="mt-0.5 flex-none text-slate" aria-hidden />{t('inspect.countedFrom')}</div>
      </div>
    )}
  </>);
}

function PanelHead({ eyebrowText, title, sub }: { eyebrowText: string; title: string; sub: string }) {
  return (
    <span className="flex flex-1 flex-col gap-1">
      <span className={eyebrow}>{eyebrowText}</span>
      <span className="text-lg font-semibold">{title}</span>
      <span className="text-[13px] text-slate">{sub}</span>
    </span>
  );
}

// ---- queue list ------------------------------------------------------------------------------------------------------

function QueueList({ queues, loading, onEdit, onDelete, t }: { queues: QueueRow[]; loading: boolean; onEdit: (q: QueueRow) => void; onDelete: (q: QueueRow) => void; t: Tr }) {
  const w = { callback: t('list.callback', { n: '{n}' }), voicemail: t('list.voicemail', { n: '{n}' }) };
  return (
    <Surface>
      <div role="table" aria-label={t('tabs.queues')} className="max-lg:overflow-x-auto">
        <div className="max-lg:min-w-[980px]">
          <HeadRow cols={LIST_COLS}>
            <span>{t('list.col.queue')}</span><span>{t('list.col.routing')}</span><span>{t('list.col.skills')}</span><span className="text-right">{t('list.col.agents')}</span><span className="text-right">{t('list.col.waiting')}</span>
            <span className="text-right">{t('list.col.oldest')}</span><span className="text-right">{t('list.col.sl')}</span><span>{t('list.col.long')}</span><span />
          </HeadRow>
          {loading && <div className="p-4"><Skeleton className="h-40" /></div>}
          {queues.map((q) => {
            const below = q.serviceLevelPct !== null && q.serviceLevelPct < q.slTargetPct;
            const key = q.keyLabel;
            const sub = key ? (key.via ? t('list.keyVia', { key: key.key, via: key.via }) : key.sub ? t('list.keyNamed', { key: key.key, name: key.sub }) : t('list.keyOnly', { key: key.key })) : t('list.noKey');
            const long = longWaitText(q, w) || (q.routingStrategy === 'ACCOUNT_OWNER' ? t('list.ownerThenTeam') : '—');
            return (
              <BodyRow key={q.id} cols={LIST_COLS} min={63}>
                <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{q.name}</span><span className="truncate text-[12px] text-slate">{sub}</span></span>
                <span className="text-slate-strong">{t(`strategy.${q.routingStrategy}`)}</span>
                <span className="text-[13px] text-slate-strong">{q.skills.join(', ') || '—'}</span>
                <span className="text-right tabular-nums">{t('list.agentsFree', { agents: q.agents, free: q.free })}</span>
                <span className={cn('text-right tabular-nums', q.waiting > 0 && 'font-semibold')}>{q.waiting}</span>
                <span className="text-right tabular-nums">{mss(q.oldestWaitSeconds)}</span>
                <span className="flex flex-col items-end">
                  <span className={cn('font-semibold tabular-nums', below ? 'text-champagne-text' : 'text-ink')}>{q.serviceLevelPct === null ? '—' : `${q.serviceLevelPct}%`}</span>
                  <span className="text-[12px] text-slate">{t('list.target', { pct: q.slTargetPct, s: q.slTargetSeconds })}</span>
                </span>
                <span className="text-[13px] text-slate-strong">{long}</span>
                <DropdownMenu
                  trigger={<button type="button" aria-label={t('list.actions')} title={t('list.actions')} className={cn(ghostIconBtn, 'size-8')}><MoreIcon size={18} strokeWidth={1.9} aria-hidden /></button>}
                  items={[{ label: t('list.edit'), onSelect: () => onEdit(q) }, { label: t('list.delete'), danger: true, onSelect: () => onDelete(q) }]}
                />
              </BodyRow>
            );
          })}
          {!loading && !queues.length && <div className="p-8"><EmptyState title={t('list.empty')} description={t('list.emptyHint')} /></div>}
        </div>
      </div>
    </Surface>
  );
}

function QueueSheet({ target, onClose, onSaved, t }: { target: QueueRow | 'new' | null; onClose: () => void; onSaved: () => void; t: Tr }) {
  const q = target && target !== 'new' ? target : null;
  const [f, setF] = useState({ name: '', strategy: 'LONGEST_IDLE', skills: '', pct: 80, seconds: 20, callback: 0, voicemail: 0, key: '' });
  useEffect(() => {
    if (!target) return;
    setF(q ? { name: q.name, strategy: q.routingStrategy, skills: q.skills.join(', '), pct: q.slTargetPct, seconds: q.slTargetSeconds, callback: minutes(q.callbackAfterSeconds), voicemail: minutes(q.voicemailAfterSeconds), key: q.menuKey ?? '' }
      : { name: '', strategy: 'LONGEST_IDLE', skills: '', pct: 80, seconds: 20, callback: 0, voicemail: 0, key: '' });
  }, [target, q]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(), mode: 'PULL', routingStrategy: f.strategy, requiredSkills: f.skills.split(',').map((x) => x.trim()).filter(Boolean), slTargetPct: f.pct, slTargetSeconds: f.seconds,
        callbackAfterSeconds: f.callback ? f.callback * 60 : null, voicemailAfterSeconds: f.voicemail ? f.voicemail * 60 : null, menuKey: f.key || null,
      };
      return q ? api.patch(`/routing/queues/${q.id}`, body) : api.post('/routing/queues', body);
    },
    onSuccess: () => { notify.success(t('sheet.saved')); onSaved(); onClose(); },
    onError: (e) => notify.error(e),
  });
  return (
    <Sheet
      open={!!target}
      onOpenChange={(o) => !o && onClose()}
      title={q ? t('sheet.editTitle', { name: q.name }) : t('sheet.newTitle')}
      subtitle={t('sheet.subtitle')}
      footer={<div className="flex justify-end gap-2"><button type="button" className={relBtn} onClick={onClose}>{t('sheet.cancel')}</button><button type="button" className={relPrimary} disabled={!f.name.trim() || save.isPending} onClick={() => save.mutate()}>{q ? t('sheet.save') : t('sheet.create')}</button></div>}
    >
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('sheet.name')}>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('sheet.routing')}>{(id) => <Select id={id} value={f.strategy} onValueChange={(v) => setF({ ...f, strategy: v })} options={STRATEGIES.map((s) => ({ value: s, label: t(`strategy.${s}`) }))} />}</Field>
        <Field label={t('sheet.skills')} hint={t('sheet.skillsHint')}>{(id) => <Input id={id} value={f.skills} onChange={(e) => setF({ ...f, skills: e.target.value })} />}</Field>
        <div className="flex gap-3">
          <Field className="flex-1" label={t('sheet.slPct')}>{(id) => <Input id={id} type="number" min={1} max={100} value={f.pct} onChange={(e) => setF({ ...f, pct: Number(e.target.value) || 1 })} />}</Field>
          <Field className="flex-1" label={t('sheet.slSeconds')}>{(id) => <Input id={id} type="number" min={1} value={f.seconds} onChange={(e) => setF({ ...f, seconds: Number(e.target.value) || 1 })} />}</Field>
        </div>
        <div className="flex gap-3">
          <Field className="flex-1" label={t('sheet.callback')} hint={t('sheet.zeroOff')}>{(id) => <Input id={id} type="number" min={0} value={f.callback} onChange={(e) => setF({ ...f, callback: Number(e.target.value) || 0 })} />}</Field>
          <Field className="flex-1" label={t('sheet.voicemail')} hint={t('sheet.zeroOff')}>{(id) => <Input id={id} type="number" min={0} value={f.voicemail} onChange={(e) => setF({ ...f, voicemail: Number(e.target.value) || 0 })} />}</Field>
        </div>
        <Field label={t('sheet.menuKey')} hint={t('sheet.menuKeyHint')}>{(id) => <Input id={id} maxLength={1} value={f.key} onChange={(e) => /^[0-9*#]?$/.test(e.target.value) && setF({ ...f, key: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}

// ---- hours and hold --------------------------------------------------------------------------------------------------

function HoursCard({ cfg, change, t }: { cfg: Ivr; change: (c: Ivr) => void; t: Tr }) {
  const set = (patch: Partial<Ivr['hours']>) => change({ ...cfg, hours: { ...cfg.hours, ...patch } });
  return (
    <section className="flex max-w-xl flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex flex-col gap-1"><span className="text-lg font-semibold">{t('hoursCard.title')}</span><span className="text-[13px] text-slate">{t('hoursCard.sub')}</span></div>
      <label className="flex flex-col gap-1"><span className={lbl}>{t('hoursCard.days')}</span><Select className="bg-surface" value={cfg.hours.days} onValueChange={(v) => set({ days: v as Ivr['hours']['days'] })} options={(['EVERY_DAY', 'WEEKDAYS'] as const).map((v) => ({ value: v, label: t(`hours.${v}`) }))} /></label>
      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('hoursCard.opens')}</span><input type="time" className={inputCls} value={cfg.hours.open} onChange={(e) => e.target.value && set({ open: e.target.value })} /></label>
        <label className="flex flex-1 flex-col gap-1"><span className={lbl}>{t('hoursCard.closes')}</span><input type="time" className={inputCls} value={cfg.hours.close} onChange={(e) => e.target.value && set({ close: e.target.value })} /></label>
      </div>
      <p className="m-0 flex gap-2 rounded-[10px] bg-surface-sunken px-3 py-2 text-[13px] text-slate-strong"><CalendarIcon size={14} className="mt-0.5 flex-none text-slate" aria-hidden />{t('hoursCard.note', { zone: cfg.hours.zone })}</p>
    </section>
  );
}

function HoldCard({ cfg, change, t }: { cfg: Ivr; change: (c: Ivr) => void; t: Tr }) {
  return (
    <section className="flex max-w-xl flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex flex-col gap-1"><span className="text-lg font-semibold">{t('holdCard.title')}</span><span className="text-[13px] text-slate">{t('holdCard.sub')}</span></div>
      <div className="flex flex-col gap-1"><span className={lbl}>{t('inspect.announceEvery')}</span><Stepper label={t('inspect.announceEvery')} value={cfg.hold.announceEverySeconds} unit="s" min={10} max={600} step={10} onChange={(v) => change({ ...cfg, hold: { ...cfg.hold, announceEverySeconds: v } })} /></div>
      <label className="flex flex-col gap-1"><span className={lbl}>{t('inspect.holdMessage')}</span><textarea className="min-h-[96px] resize-none rounded-[10px] bg-surface p-3 text-[14px] leading-normal shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-jade)]" value={cfg.hold.message} onChange={(e) => change({ ...cfg, hold: { ...cfg.hold, message: e.target.value } })} /></label>
      <p className="m-0 flex gap-2 rounded-[10px] bg-surface-sunken px-3 py-2 text-[13px] text-slate-strong"><ClockIcon size={14} className="mt-0.5 flex-none text-slate" aria-hidden />{t('holdCard.music')}</p>
    </section>
  );
}

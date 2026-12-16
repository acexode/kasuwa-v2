'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQueries } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { AlertIcon, EmptyState, PaperPlaneIcon, PlusIcon, RetryIcon, Sheet, Skeleton, Switch, ViewedIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { BodyRow, HeadRow, Surface } from '@/features/relay/relay-ui';
import { btnPrimary32, MoreMenu, NoteBar, StatusDot, timeAgo, type Tone } from '@/features/channels/ch-ui';
import { SettingsPage } from '../chrome';
import { Labelled, YouInput } from '../you-ui';
import { MonoChip } from '../integrations/intg-ui';
import { relRowBtn } from '@/features/relay/relay-ui';
import { useWfMutation, useWfQuery, wfApi, type Delivery, type TestResult, type Webhook } from './../../workflows/api';

const COLS = 'minmax(0,1.6fr) minmax(0,1.5fr) 96px 150px 40px';
const DAY = 86_400_000;

type Health = { rate: number | null; failed: number; since: string | null; last: Delivery | null };
/** Success rate of the last seven days, failures counted from dead letters, and when the current failing streak began. */
function healthOf(rows: Delivery[] | undefined, now: number): Health {
  const recent = (rows ?? []).filter((d) => now - new Date(d.createdAt).getTime() <= 7 * DAY);
  const done = recent.filter((d) => d.status === 'DELIVERED' || d.status === 'DEAD');
  const failed = recent.filter((d) => d.status === 'DEAD').length;
  const last = [...(rows ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  const dead = recent.filter((d) => d.status === 'DEAD').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  return { rate: done.length ? Math.round(((done.length - failed) / done.length) * 1000) / 10 : null, failed, since: dead?.createdAt ?? null, last };
}
const toneOf = (h: Health, active: boolean): Tone => (!active ? 'off' : h.rate !== null && h.rate < 90 ? 'bad' : 'ok');

function Edit({ hook, open, onOpenChange, onSecret }: { hook: Partial<Webhook> | null; open: boolean; onOpenChange: (o: boolean) => void; onSecret: (s: string) => void }) {
  const t = useTranslations('developers');
  const ti = useTranslations('intg.webhooks');
  const [draft, setDraft] = useState<Partial<Webhook> | null>(null);
  const cur = draft ?? hook ?? {};
  const save = useWfMutation((w: Partial<Webhook> & { url: string; eventPatterns: string[] }) => wfApi.saveWebhook(w), [['webhooks']]);
  const close = (o: boolean) => { if (!o) setDraft(null); onOpenChange(o); };
  return (
    <Sheet open={open} onOpenChange={close} title={cur.id ? t('webhooks.edit') : t('webhooks.new')} subtitle={ti('sheetHint')} closeLabel={ti('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={relRowBtn} onClick={() => close(false)}>{ti('cancel')}</button><button type="button" className={`${btnPrimary32} !h-9`} disabled={!WEB_URL_OK(cur.url) || save.isPending} onClick={() => save.mutate({ ...cur, url: cur.url!, eventPatterns: cur.eventPatterns ?? [] }, { onSuccess: (w) => { close(false); if (w.secret) onSecret(w.secret); } })}>{t('save')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('webhooks.url')} error={cur.url && !WEB_URL_OK(cur.url) ? t('webhooks.urlInvalid') : undefined}>{(id) => <YouInput id={id} className="font-mono" value={cur.url ?? ''} onChange={(e) => setDraft({ ...cur, url: e.target.value })} />}</Labelled>
        <Labelled label={t('webhooks.patterns')} hint={t('webhooks.patternsHint')}>{(id) => <YouInput id={id} className="font-mono" value={(cur.eventPatterns ?? []).join(', ')} onChange={(e) => setDraft({ ...cur, eventPatterns: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />}</Labelled>
        <div className="flex items-center gap-4"><span className="flex-1 text-[14px] font-medium">{t('webhooks.active')}</span><Switch aria-label={t('webhooks.active')} checked={cur.isActive ?? true} onCheckedChange={(v) => setDraft({ ...cur, isActive: v === true })} /></div>
      </div>
    </Sheet>
  );
}

function Deliveries({ hook }: { hook: Webhook }) {
  const t = useTranslations('developers');
  const ti = useTranslations('intg.webhooks');
  const locale = useLocale();
  const list = useWfQuery(['deliveries', hook.id], () => wfApi.deliveries(hook.id));
  const replay = useWfMutation((id: string) => wfApi.replay(id), [['deliveries', hook.id]]);
  const [open, setOpen] = useState<string | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const sendTest = useWfMutation((id: string) => wfApi.sendTest(id), [['deliveries', hook.id]]);
  const time = userDateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return (
    <Surface className="flex flex-col gap-1 p-6">
      <div className="flex items-center gap-3 pb-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-lg font-semibold">{ti('recent', { name: hook.description || hook.url })}</span>
          <span className="text-[13px] text-slate">{ti('signed')}</span>
        </div>
        <button type="button" className={relRowBtn} disabled={sendTest.isPending} aria-busy={sendTest.isPending} onClick={() => { setResult(null); sendTest.mutate(hook.id, { onSuccess: setResult, onError: () => setResult({ deliveryId: '', ok: false, status: null, durationMs: 0, error: ti('testUnreachable') }) }); }}>
          <PaperPlaneIcon size={16} />{sendTest.isPending ? ti('testSending') : ti('sendTest')}
        </button>
      </div>
      {result && (
        <p role="status" className={`m-0 pb-2 text-[13px] ${result.ok ? 'text-jade-deep' : 'text-status-critical-text'}`}>
          {result.ok ? ti('testOk', { status: result.status ?? 0, ms: result.durationMs }) : ti('testFailed', { detail: result.status ? `HTTP ${result.status}` : result.error ?? '' })}
        </p>
      )}
      {list.isLoading ? <Skeleton className="h-16 w-full" /> : !list.data?.length ? <p className="m-0 border-t border-divider pt-4 text-[14px] text-slate">{t('webhooks.noDeliveries')}</p> : (
        <ul className="m-0 list-none p-0">
          {list.data.map((d) => {
            const last = d.log[d.log.length - 1];
            const ok = d.status === 'DELIVERED';
            return (
              <li key={d.id} className="border-t border-divider">
                <div className="grid min-h-12 grid-cols-[56px_minmax(0,1fr)_90px_130px_40px] items-center gap-3 text-[14px] max-sm:grid-cols-[56px_minmax(0,1fr)_40px]">
                  <span className={`font-mono text-[13px] font-semibold ${ok ? 'text-jade-deep' : 'text-status-critical-text'}`}>{last?.status ?? '—'}</span>
                  <button type="button" className="min-w-0 truncate border-0 bg-transparent p-0 text-left font-mono text-[13px] text-ink" onClick={() => setOpen(open === d.id ? null : d.id)}>{d.eventType} · {t('webhooks.attempts', { n: d.attempts })}{d.isTest ? <span className="ml-2 align-middle"><MonoChip>{ti('testBadge')}</MonoChip></span> : null}</button>
                  <span className="text-[13px] text-slate tabular-nums max-sm:hidden">{time.format(new Date(d.createdAt))}</span>
                  <span className={`text-[13px] max-sm:hidden ${ok ? 'text-slate' : 'text-status-critical-text'}`}>{ok ? (last ? `${last.durationMs} ms` : '') : t(`deliveryStatus.${d.status}`)}</span>
                  {ok ? (
                    <button type="button" aria-label={ti('details')} title={ti('details')} className="flex size-8 items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong hover:bg-surface-sunken" onClick={() => setOpen(open === d.id ? null : d.id)}><ViewedIcon size={18} /></button>
                  ) : (
                    <button type="button" aria-label={t('webhooks.replay')} title={t('webhooks.replay')} className="flex size-8 items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong hover:bg-surface-sunken" onClick={() => replay.mutate(d.id, { onSuccess: () => notify.success(t('webhooks.replayed')) })}><RetryIcon size={18} /></button>
                  )}
                </div>
                {open === d.id && (
                  <ol className="m-0 flex list-none flex-col gap-1 pb-3 pl-0 text-[12px] text-slate">
                    {d.log.map((l) => <li key={l.attempt}>#{l.attempt} · {l.status ?? l.error} · {l.durationMs}ms · {new Date(l.at).toLocaleString(locale)}</li>)}
                    {d.nextAttemptAt && <li>{t('webhooks.nextAttempt', { at: new Date(d.nextAttemptAt).toLocaleString(locale) })}</li>}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Surface>
  );
}

/** Settings → Webhooks: endpoints, their seven-day success and the deliveries of the one selected. */
const WEB_URL_OK = (v?: string) => { try { const u = new URL((v ?? '').trim()); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } };

export function WebhooksPage() {
  const t = useTranslations('developers');
  const ti = useTranslations('intg.webhooks');
  const locale = useLocale();
  const confirm = useConfirm();
  const list = useWfQuery(['webhooks'], wfApi.webhooks);
  const hooks = list.data ?? [];
  const reads = useQueries({ queries: hooks.map((h) => ({ queryKey: qk(getTenant(), 'wf', 'deliveries', h.id), queryFn: () => wfApi.deliveries(h.id) })) });
  const now = Date.now();
  const health = new Map(hooks.map((h, i) => [h.id, healthOf(reads[i]?.data, now)]));
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ hook: Partial<Webhook> | null; open: boolean }>({ hook: null, open: false });
  const [secret, setSecret] = useState<string | null>(null);
  const del = useWfMutation((id: string) => wfApi.deleteWebhook(id), [['webhooks']]);
  const patchHook = useWfMutation((w: Partial<Webhook> & { url: string; eventPatterns: string[] }) => wfApi.saveWebhook(w), [['webhooks']]);
  const sel = hooks.find((h) => h.id === (selected ?? hooks[0]?.id)) ?? null;
  const worst = hooks.map((h) => ({ h, v: health.get(h.id)! })).filter((x) => x.h.isActive && x.v.failed > 0 && x.v.rate !== null && x.v.rate < 90).sort((a, b) => b.v.failed - a.v.failed)[0];
  const label = (h: Webhook) => h.description || new URL(h.url, 'http://x').host || h.url;

  return (
    <SettingsPage wide title={t('webhooks.title')} description={ti('description')}
      actions={<button type="button" className={`${btnPrimary32} !h-9`} onClick={() => setEditing({ hook: { url: '', eventPatterns: ['record.*'], isActive: true }, open: true })}><PlusIcon size={16} />{t('webhooks.new')}</button>}>
      {secret && <NoteBar icon={<AlertIcon size={16} />} action={<button type="button" className={relRowBtn} onClick={() => setSecret(null)}>{ti('close')}</button>}><b>{t('webhooks.secretTitle')}</b> {t('webhooks.secretHint')} <code className="font-mono">{secret}</code></NoteBar>}
      {worst && (
        <NoteBar icon={<AlertIcon size={16} />} action={<button type="button" className={`${relRowBtn} !bg-surface`} onClick={() => setSelected(worst.h.id)}>{ti('viewErrors')}</button>}>
          <b className="text-ink">{ti('failing', { name: label(worst.h), count: worst.v.failed, date: worst.v.since ? userDateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(worst.v.since)) : '' })}</b> {ti('failingHint')}
        </NoteBar>
      )}
      {list.isLoading ? <Skeleton className="h-32 w-full" /> : hooks.length === 0 ? (
        <Surface className="p-6"><EmptyState title={t('webhooks.empty')} description={ti('emptyHint')} /></Surface>
      ) : (
        <Surface className="overflow-x-auto">
          <div role="table" aria-label={t('webhooks.title')} className="min-w-[760px]">
            <HeadRow cols={COLS}><span>{ti('col.endpoint')}</span><span>{ti('col.events')}</span><span>{ti('col.success')}</span><span>{ti('col.status')}</span><span /></HeadRow>
            {hooks.map((h) => {
              const v = health.get(h.id)!;
              const tone = toneOf(v, h.isActive);
              return (
                <BodyRow key={h.id} cols={COLS} min={64} onClick={() => setSelected(h.id)} className={`cursor-pointer last:border-b-0 ${sel?.id === h.id ? 'bg-jade-tint' : ''}`}>
                  <button type="button" aria-pressed={sel?.id === h.id} className="flex min-w-0 flex-col border-0 bg-transparent p-0 text-left" onClick={() => setSelected(h.id)}>
                    <span className="truncate text-[14px] font-semibold">{label(h)}</span>
                    <span className="truncate font-mono text-[12px] text-slate">{h.url}</span>
                  </button>
                  <span className="flex min-w-0 flex-wrap gap-1.5">{h.eventPatterns.map((p) => <MonoChip key={p}>{p}</MonoChip>)}</span>
                  <span className="text-[14px] font-semibold tabular-nums">{v.rate === null ? '—' : `${v.rate}%`}</span>
                  <span className="flex flex-col">
                    <StatusDot tone={tone}>{!h.isActive ? t('webhooks.paused') : tone === 'bad' ? ti('failingState') : ti('working')}</StatusDot>
                    <span className="text-[12px] text-slate">{tone === 'bad' && v.since ? ti('failingSince', { date: userDateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(v.since)) }) : v.last ? timeAgo(v.last.createdAt, locale) : ti('noEvents')}</span>
                  </span>
                  <MoreMenu label={ti('actions')} items={[
                    { label: t('edit'), onSelect: () => setEditing({ hook: h, open: true }) },
                    { label: h.isActive ? ti('pause') : ti('resume'), onSelect: () => patchHook.mutate({ ...h, url: h.url, eventPatterns: h.eventPatterns, isActive: !h.isActive }) },
                    { label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: ti('deleteTitle', { name: label(h) }), description: ti('deleteBody'), danger: true })) del.mutate(h.id); } },
                  ]} />
                </BodyRow>
              );
            })}
          </div>
        </Surface>
      )}
      {sel ? <Deliveries key={sel.id} hook={sel} /> : null}
      <Edit key={editing.hook?.id ?? 'new'} hook={editing.hook} open={editing.open} onOpenChange={(o) => setEditing({ ...editing, open: o })} onSecret={setSecret} />
    </SettingsPage>
  );
}

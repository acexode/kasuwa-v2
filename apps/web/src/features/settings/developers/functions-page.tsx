'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { EmptyState, PlayIcon, PlusIcon, SearchIcon, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { relRowBtn, Surface } from '@/features/relay/relay-ui';
import { btnPrimary32, TypeChip } from '@/features/channels/ch-ui';
import { SaveBar, SettingsPage } from '../chrome';
import { Labelled, YouInput } from '../you-ui';
import { CodeEditor } from '../../workflows/code-editor';
import { useWfMutation, useWfQuery, wfApi, type LogicFunction } from '../../workflows/api';

const TEMPLATE = '// Body of async main(input, ctx). ctx.env has your variables; return a JSON value.\nreturn { ok: true, echo: input };\n';
const DAY = 86_400_000;

export function FunctionLogs({ id }: { id: string }) {
  const t = useTranslations('developers');
  const locale = useLocale();
  const logs = useWfQuery(['fn-logs', id], () => wfApi.functionLogs(id));
  if (!logs.data?.length) return <p className="m-0 text-[14px] text-slate">{t('functions.noLogs')}</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="fn-logs">
      {logs.data.map((l) => (
        <li key={l.id} className="rounded-[10px] bg-surface-sunken p-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-2"><TypeChip tone={l.ok ? 'jade' : 'neutral'}>{l.ok ? t('functions.ok') : t('functions.failed')}</TypeChip><span>{l.triggerType} · {l.durationMs}ms</span><span className="text-slate">{new Date(l.createdAt).toLocaleString(locale)}</span></div>
          {l.error && <p className="m-0 mt-1 text-status-critical-text">{l.error}</p>}
          {l.logs.length > 0 && <pre className="m-0 mt-1 font-mono text-[12px] text-slate-strong">{l.logs.join('\n')}</pre>}
        </li>
      ))}
    </ul>
  );
}

/** "On quote save"-style line under a function's name in the list. */
function useTriggerText() {
  const t = useTranslations('intg.functions');
  return (f: Pick<LogicFunction, 'triggers'>): string => {
    const tr = f.triggers ?? {};
    if (tr.event?.pattern) return t('onEvent', { event: tr.event.pattern });
    if (tr.cron?.expression) return t('onCron', { cron: tr.cron.expression });
    if (tr.http?.path) return t('onHttp', { path: tr.http.path });
    return t('noTrigger');
  };
}

function Stats({ id }: { id: string }) {
  const t = useTranslations('intg.functions');
  const logs = useWfQuery(['fn-logs', id], () => wfApi.functionLogs(id));
  const day = (logs.data ?? []).filter((l) => Date.now() - new Date(l.createdAt).getTime() <= DAY);
  const errors = day.filter((l) => !l.ok).length;
  const slow = day.reduce((m, l) => Math.max(m, l.durationMs), 0);
  const row = (k: string, v: string) => <div className="flex justify-between text-[14px]"><span className="text-slate">{k}</span><span className="font-medium tabular-nums">{v}</span></div>;
  return (
    <Surface className="flex flex-col gap-2 p-6">
      <span className="text-lg font-semibold">{t('last24')}</span>
      {row(t('runs'), String(day.length))}
      {row(t('errors'), String(errors))}
      {row(t('slowest'), day.length ? `${Math.round(slow)} ms` : '—')}
    </Surface>
  );
}

/** Settings → Functions: your small pieces of code, their triggers, a test run and the last day's activity. */
export function FunctionsPage() {
  const t = useTranslations('developers');
  const ti = useTranslations('intg.functions');
  const trigText = useTriggerText();
  const list = useWfQuery(['functions'], wfApi.functions);
  const [cur, setCur] = useState<Partial<LogicFunction> | null>(null);
  const [saved, setSaved] = useState('');
  const [q, setQ] = useState('');
  const [testInput, setTestInput] = useState('{}');
  const [testOut, setTestOut] = useState<{ ok: boolean; text: string; ms?: number } | null>(null);
  const save = useWfMutation((f: Partial<LogicFunction> & { name: string; code: string }) => wfApi.saveFunction(f), [['functions']]);
  const pick = (f: Partial<LogicFunction> | null) => { setCur(f); setSaved(JSON.stringify(f)); setTestOut(null); };
  const dirty = !!cur && JSON.stringify(cur) !== saved;
  const files = (list.data ?? []).filter((f) => !q.trim() || f.name.toLowerCase().includes(q.trim().toLowerCase()));

  // Open the first function when the list arrives, as the design does.
  useEffect(() => { if (!cur && list.data?.length) pick(list.data[0]!); }, [list.data]);

  const runTest = async () => {
    if (!cur?.id) return;
    const started = performance.now();
    try {
      const r = await wfApi.testFunction(cur.id, JSON.parse(testInput));
      setTestOut({ ok: r.ok, text: r.ok ? JSON.stringify(r.value, null, 2) : (r.error ?? ''), ms: Math.round(performance.now() - started) });
    } catch { notify.error(t('functions.testFailed')); }
  };
  const onSave = () => save.mutate({ ...cur, name: cur!.name!, code: cur!.code ?? '' }, { onSuccess: (f) => { pick(f); notify.success(t('saved')); } });

  return (
    <SettingsPage wide title={ti('title')} description={ti('description')}
      actions={<button type="button" className={`${btnPrimary32} !h-9`} onClick={() => pick({ name: '', code: TEMPLATE, timeoutMs: 5000, isActive: true, triggers: {} })}><PlusIcon size={16} />{t('functions.new')}</button>}>
      <div className="grid grid-cols-[256px_minmax(0,1fr)] items-start gap-6 max-lg:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-2">
          <label className="flex h-8 items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
            <SearchIcon size={14} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={ti('find')} aria-label={ti('find')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
          </label>
          {list.isLoading ? <Skeleton className="h-24 w-full" /> : files.length === 0 && !cur ? <EmptyState title={t('functions.empty')} /> : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {files.map((f) => (
                <li key={f.id}>
                  <button type="button" aria-current={cur?.id === f.id ? 'true' : undefined} onClick={() => pick(f)}
                    className={`flex w-full flex-col gap-0.5 rounded-card border-0 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${cur?.id === f.id ? 'bg-surface shadow-[0_0_0_1px_var(--k-ring)]' : 'bg-transparent hover:bg-surface-sunken'}`}>
                    <span className="truncate font-mono text-[13px] font-semibold">{f.name}</span>
                    <span className="truncate text-[12px] text-slate">{trigText(f)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {cur ? (
          <div className="flex min-w-0 flex-col gap-5">
            <Surface className="flex flex-col">
              <div className="flex flex-wrap items-center gap-3 px-6 py-4">
                <span className="font-mono text-[14px] font-semibold">{cur.name ? `${cur.name}.ts` : ti('untitled')}</span>
                {cur.id ? <TypeChip tone="jade">{cur.isActive === false ? t('webhooks.paused') : ti('live')}</TypeChip> : <TypeChip>{ti('draft')}</TypeChip>}
              </div>
              <div className="grid grid-cols-4 gap-3 px-6 pb-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
                <Labelled label={t('functions.name')}>{(id) => <YouInput id={id} className="font-mono" value={cur.name ?? ''} onChange={(e) => setCur({ ...cur, name: e.target.value })} />}</Labelled>
                <Labelled label={t('functions.eventPattern')}>{(id) => <YouInput id={id} className="font-mono" value={cur.triggers?.event?.pattern ?? ''} onChange={(e) => setCur({ ...cur, triggers: { ...cur.triggers, event: e.target.value ? { pattern: e.target.value } : undefined } })} />}</Labelled>
                <Labelled label={t('functions.cron')}>{(id) => <YouInput id={id} className="font-mono" value={cur.triggers?.cron?.expression ?? ''} onChange={(e) => setCur({ ...cur, triggers: { ...cur.triggers, cron: e.target.value ? { expression: e.target.value } : undefined } })} />}</Labelled>
                <Labelled label={t('functions.httpPath')}>{(id) => <YouInput id={id} className="font-mono" value={cur.triggers?.http?.path ?? ''} onChange={(e) => setCur({ ...cur, triggers: { ...cur.triggers, http: e.target.value ? { path: e.target.value } : undefined } })} />}</Labelled>
                <Labelled label={t('functions.timeout')}>{(id) => <YouInput id={id} inputMode="numeric" value={String(cur.timeoutMs ?? 5000)} onChange={(e) => setCur({ ...cur, timeoutMs: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Labelled>
              </div>
              <div className="bg-rail">
                <CodeEditor dark label={t('functions.code')} height={300} value={cur.code ?? ''} onChange={(v) => setCur({ ...cur, code: v })} />
              </div>
            </Surface>

            {cur.id && (
              <div className="grid grid-cols-[minmax(0,1fr)_256px] items-start gap-5 max-lg:grid-cols-1">
                <Surface className="flex flex-col gap-3 p-6">
                  <div className="flex items-center gap-3">
                    <span className="flex-1 text-lg font-semibold">{ti('testTitle')}</span>
                    <button type="button" className={relRowBtn} onClick={() => void runTest()}><PlayIcon size={14} />{t('functions.test')}</button>
                  </div>
                  <Labelled label={t('functions.testInput')}>{(id) => <textarea id={id} rows={3} value={testInput} onChange={(e) => setTestInput(e.target.value)} className="w-full rounded-nav bg-surface p-3 font-mono text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />}</Labelled>
                  {testOut && (
                    <div data-testid="fn-test-out" className="rounded-[10px] bg-surface-sunken p-3 font-mono text-[12px] leading-[1.7]">
                      <span className={testOut.ok ? 'text-jade-deep' : 'text-status-critical-text'}>{testOut.ok ? '✓' : '✕'} {testOut.ms} ms</span>
                      <pre className="m-0 whitespace-pre-wrap text-slate-strong">{testOut.text}</pre>
                    </div>
                  )}
                </Surface>
                <Stats id={cur.id} />
              </div>
            )}
            {cur.id && (
              <Surface className="flex flex-col gap-3 p-6">
                <span className="text-lg font-semibold">{t('functions.logs')}</span>
                <FunctionLogs id={cur.id} />
              </Surface>
            )}
          </div>
        ) : !list.isLoading ? <Surface className="p-6"><EmptyState title={t('functions.pick')} /></Surface> : null}
      </div>
      <SaveBar dirty={dirty && !!cur?.name} saving={save.isPending} summary={cur?.name ? `${cur.name}.ts` : undefined} onSave={onSave} onDiscard={() => cur && pick(JSON.parse(saved) as Partial<LogicFunction>)} />
    </SettingsPage>
  );
}

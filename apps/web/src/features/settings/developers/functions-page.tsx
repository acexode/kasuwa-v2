'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, EmptyState, Field, Input, NumberInput, Textarea } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { CodeEditor } from '../../workflows/code-editor';
import { useWfMutation, useWfQuery, wfApi, type LogicFunction } from '../../workflows/api';

const TEMPLATE = '// Body of async main(input, ctx). ctx.env has your variables; return a JSON value.\nreturn { ok: true, echo: input };\n';

export function FunctionLogs({ id }: { id: string }) {
  const t = useTranslations('developers');
  const logs = useWfQuery(['fn-logs', id], () => wfApi.functionLogs(id));
  if (!logs.data?.length) return <p className="text-fg-muted">{t('functions.noLogs')}</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="fn-logs">
      {logs.data.map((l) => (
        <li key={l.id} className="rounded-md border border-border p-2 text-sm">
          <div className="flex items-center gap-2"><Badge tone={l.ok ? 'accent' : 'danger'}>{l.ok ? t('functions.ok') : t('functions.failed')}</Badge><span>{l.triggerType} · {l.durationMs}ms</span><span className="text-fg-subtle">{new Date(l.createdAt).toLocaleString()}</span></div>
          {l.error && <p className="text-danger">{l.error}</p>}
          {l.logs.length > 0 && <pre className="mt-1 text-xs text-fg-muted">{l.logs.join('\n')}</pre>}
        </li>
      ))}
    </ul>
  );
}

export function FunctionsPage() {
  const t = useTranslations('developers');
  const list = useWfQuery(['functions'], wfApi.functions);
  const [cur, setCur] = useState<Partial<LogicFunction> | null>(null);
  const [testInput, setTestInput] = useState('{}');
  const [testOut, setTestOut] = useState<string | null>(null);
  const save = useWfMutation((f: Partial<LogicFunction> & { name: string; code: string }) => wfApi.saveFunction(f), [['functions']]);

  const runTest = async () => {
    if (!cur?.id) return;
    try {
      const r = await wfApi.testFunction(cur.id, JSON.parse(testInput));
      setTestOut(JSON.stringify(r, null, 2));
    } catch { notify.error(t('functions.testFailed')); }
  };

  return (
    <div className="flex h-full">
      <aside className="w-64 shrink-0 overflow-y-auto border-r border-border p-3">
        <Button className="mb-2 w-full" onClick={() => { setCur({ name: '', code: TEMPLATE, timeoutMs: 5000, isActive: true, triggers: {} }); setTestOut(null); }}>{t('functions.new')}</Button>
        {list.data?.length === 0 && <EmptyState title={t('functions.empty')} />}
        <ul>{list.data?.map((f) => <li key={f.id}><button className={`w-full rounded px-2 py-1 text-left hover:bg-surface-hover ${cur?.id === f.id ? 'bg-surface-active' : ''}`} onClick={() => { setCur(f); setTestOut(null); }}>{f.name}</button></li>)}</ul>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {cur ? (
          <>
            <div className="flex gap-3">
              <Field label={t('functions.name')} className="flex-1">{(id) => <Input id={id} value={cur.name ?? ''} onChange={(e) => setCur({ ...cur, name: e.target.value })} />}</Field>
              <Field label={t('functions.timeout')} className="w-32">{(id) => <NumberInput id={id} value={cur.timeoutMs ?? 5000} onValueChange={(n) => setCur({ ...cur, timeoutMs: n ?? 5000 })} />}</Field>
            </div>
            <div className="flex gap-3">
              <Field label={t('functions.httpPath')} className="flex-1">{(id) => <Input id={id} value={cur.triggers?.http?.path ?? ''} onChange={(e) => setCur({ ...cur, triggers: { ...cur.triggers, http: e.target.value ? { path: e.target.value } : undefined } })} />}</Field>
              <Field label={t('functions.cron')} className="flex-1">{(id) => <Input id={id} value={cur.triggers?.cron?.expression ?? ''} onChange={(e) => setCur({ ...cur, triggers: { ...cur.triggers, cron: e.target.value ? { expression: e.target.value } : undefined } })} />}</Field>
              <Field label={t('functions.eventPattern')} className="flex-1">{(id) => <Input id={id} value={cur.triggers?.event?.pattern ?? ''} onChange={(e) => setCur({ ...cur, triggers: { ...cur.triggers, event: e.target.value ? { pattern: e.target.value } : undefined } })} />}</Field>
            </div>
            <Field label={t('functions.code')}>{() => <CodeEditor label={t('functions.code')} height={320} value={cur.code ?? ''} onChange={(v) => setCur({ ...cur, code: v })} />}</Field>
            <div className="flex gap-2">
              <Button disabled={!cur.name || save.isPending} onClick={() => save.mutate({ ...cur, name: cur.name!, code: cur.code ?? '' }, { onSuccess: (f) => { setCur(f); notify.success(t('saved')); } })}>{t('save')}</Button>
            </div>
            {cur.id && (
              <>
                <Field label={t('functions.testInput')}>{(id) => <Textarea id={id} className="font-mono" rows={3} value={testInput} onChange={(e) => setTestInput(e.target.value)} />}</Field>
                <div><Button variant="secondary" onClick={runTest}>{t('functions.test')}</Button></div>
                {testOut && <pre className="rounded bg-surface-hover p-2 text-xs" data-testid="fn-test-out">{testOut}</pre>}
                <h2 className="text-md font-semibold">{t('functions.logs')}</h2>
                <FunctionLogs id={cur.id} />
              </>
            )}
          </>
        ) : (
          <EmptyState title={t('functions.pick')} />
        )}
      </section>
    </div>
  );
}

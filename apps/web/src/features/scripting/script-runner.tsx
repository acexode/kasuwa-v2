'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Checkbox, Field, Input } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { fieldErrors, post } from '@/features/telephony/hooks';

export type RunNode = {
  id: string; type: 'say' | 'question' | 'branch' | 'form' | 'compliance' | 'consent' | 'callback' | 'transfer' | 'end'; renderedText?: string; text?: string; title?: string;
  variable?: string; answerType?: 'text' | 'choice' | 'yesno'; options?: string[]; required?: boolean;
  fields?: { object: string; field: string; label: string; required?: boolean }[];
};
export type RunView = { runId: string; versionId: string; completed: boolean; node: RunNode | null; path: string[]; answers: Record<string, string> };

/**
 * Agent script panel. The server owns the state machine: this renders the current step and sends the agent's input.
 * A compliance statement cannot be continued past until it is acknowledged (the server enforces the same rule).
 */
export function ScriptRunner({ callId, versionId, scriptId }: { callId?: string; versionId?: string; scriptId?: string }) {
  const t = useTranslations('scripting.runner');
  const [run, setRun] = useState<RunView | null>(null);
  const [answer, setAnswer] = useState('');
  const [ack, setAck] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const start = useMutation({ mutationFn: () => post<RunView>('/scripts/runs', { callId, versionId, scriptId }), onSuccess: setRun, onError: (e) => notify.error(e) });
  const { mutate: begin } = start;
  useEffect(() => begin(), [begin, callId, versionId, scriptId]);

  const advance = useMutation({
    mutationFn: () => post<RunView>(`/scripts/runs/${run!.runId}/advance`, { answer: answer || undefined, acknowledged: ack || undefined, fields }),
    onSuccess: (r) => { setRun(r); setAnswer(''); setAck(false); setFields({}); setErrors({}); },
    onError: (e) => setErrors(fieldErrors(e)),
  });

  if (start.isPending || (!run && !start.isError)) return <p className="text-sm text-fg-muted">{t('loading')}</p>;
  if (!run) return <Banner tone="warning">{t('none')}</Banner>;
  const n = run.node;
  if (run.completed || !n) return <Banner tone="success">{n?.renderedText ? `${t('done')} ${n.renderedText}` : t('done')}</Banner>;
  const blocked = (n.type === 'compliance' && !ack) || (n.type === 'question' && n.required !== false && !answer) || (n.type === 'consent' && !answer);
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {n.type === 'compliance' && <Banner tone="warning" title={t('mustRead')}>{n.renderedText}</Banner>}
      {(n.type === 'say' || n.type === 'callback') && n.renderedText && <p className="m-0 text-[20px] font-semibold leading-[1.25] tracking-[-0.01em]">{n.renderedText}</p>}
      {n.type === 'question' && (n.answerType === 'choice' || n.answerType === 'yesno') && (
        <div className="flex flex-col gap-3">
          <h4 className="m-0 text-[20px] font-semibold leading-[1.25] tracking-[-0.01em]">{n.renderedText}</h4>
          <div role="radiogroup" aria-label={n.renderedText ?? ''} className="grid grid-cols-2 gap-2">
            {(n.answerType === 'yesno' ? ['yes', 'no'] : n.options ?? []).map((o, i) => {
              const on = answer === o;
              return (
                <button key={o} type="button" role="radio" aria-checked={on} onClick={() => setAnswer(o)} className={`flex items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-left text-[14px] font-medium ${on ? 'bg-jade-tint shadow-[inset_0_0_0_1.5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}>
                  <span className="flex size-6 flex-none items-center justify-center rounded-[6px] bg-surface font-mono text-[11px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{i + 1}</span>{o}
                </button>
              );
            })}
          </div>
          {errors.answer && <p role="alert" className="m-0 text-[12px] text-status-critical-text">{errors.answer}</p>}
        </div>
      )}
      {n.type === 'question' && n.answerType !== 'choice' && n.answerType !== 'yesno' && (
        <Field label={n.renderedText ?? ''} error={errors.answer}>
          {(id) => <Input id={id} value={answer} onChange={(e) => setAnswer(e.target.value)} />}
        </Field>
      )}
      {n.type === 'consent' && (
        <div className="flex flex-col gap-3">
          <h4 className="m-0 text-[20px] font-semibold leading-[1.25] tracking-[-0.01em]">{n.renderedText}</h4>
          <div role="radiogroup" aria-label={n.renderedText ?? ''} className="grid grid-cols-2 gap-2">
            {['yes', 'no'].map((o) => (
              <button key={o} type="button" role="radio" aria-checked={answer === o} onClick={() => setAnswer(o)} className={`rounded-[10px] px-3 py-2.5 text-left text-[14px] font-medium ${answer === o ? 'bg-jade-tint shadow-[inset_0_0_0_1.5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}>{t(o === 'yes' ? 'yes' : 'no')}</button>
            ))}
          </div>
        </div>
      )}
      {n.type === 'form' && (
        <div className="flex flex-col gap-2">
          <h4 className="font-medium">{n.title}</h4>
          {n.renderedText && <p className="m-0 text-[14px] text-slate-strong">{n.renderedText}</p>}
          {n.fields?.map((f) => {
            const key = `${f.object}.${f.field}`;
            return <Field key={key} label={f.label} error={errors[key]}>{(id) => <Input id={id} value={fields[key] ?? ''} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />}</Field>;
          })}
        </div>
      )}
      {n.type === 'compliance' && <Checkbox checked={ack} onCheckedChange={(v) => setAck(v === true)} label={t('acknowledge')} />}
      <div><Button variant="primary" disabled={blocked} loading={advance.isPending} onClick={() => advance.mutate()}>{t('next')}</Button></div>
    </div>
  );
}

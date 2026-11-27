'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Checkbox, Field, Input, Select } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { fieldErrors, post } from '@/features/telephony/hooks';

export type RunNode = {
  id: string; type: 'say' | 'question' | 'branch' | 'form' | 'compliance' | 'end'; renderedText?: string; text?: string; title?: string;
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
  const blocked = (n.type === 'compliance' && !ack) || (n.type === 'question' && n.required !== false && !answer);
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {n.type === 'compliance' && <Banner tone="warning" title={t('mustRead')}>{n.renderedText}</Banner>}
      {n.type === 'say' && <p className="text-md">{n.renderedText}</p>}
      {n.type === 'question' && (
        <Field label={n.renderedText ?? ''} error={errors.answer}>
          {(id) => n.answerType === 'choice' || n.answerType === 'yesno'
            ? <Select id={id} value={answer} onValueChange={setAnswer} placeholder={t('choose')} options={(n.answerType === 'yesno' ? ['yes', 'no'] : n.options ?? []).map((o) => ({ value: o, label: o }))} />
            : <Input id={id} value={answer} onChange={(e) => setAnswer(e.target.value)} />}
        </Field>
      )}
      {n.type === 'form' && (
        <div className="flex flex-col gap-2">
          <h4 className="font-medium">{n.title}</h4>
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

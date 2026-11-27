'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Field, Input, Select, Textarea } from '@kasuwa/ui';
import { fieldErrors, post, useAct, useGet } from './hooks';
import type { DispositionNode } from './types';

export type FlatNode = DispositionNode & { path: string };

/** Depth-first list of every node with its breadcrumb label ("Sale > Upsell"). */
export function flatten(nodes: DispositionNode[], prefix = ''): FlatNode[] {
  return nodes.flatMap((n) => {
    const path = prefix ? `${prefix} › ${n.label}` : n.label;
    return [{ ...n, path }, ...flatten(n.children, path)];
  });
}

export function DispositionForm({ callId, onSaved }: { callId: string; onSaved?: () => void }) {
  const t = useTranslations('telephony.disposition');
  const tree = useGet<{ tree: { nodes: DispositionNode[] } | null }>(`/dispositions/calls/${callId}`);
  const [code, setCode] = useState('');
  const [notes, setNotes] = useState('');
  const [callbackAt, setCallbackAt] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const nodes = flatten(tree.data?.tree?.nodes ?? []);
  const node = nodes.find((n) => n.code === code);
  const save = useAct(
    () => post(`/dispositions/calls/${callId}/record`, { code, notes: notes || undefined, fields, callbackAt: node?.callback && callbackAt ? new Date(callbackAt).toISOString() : undefined }),
    { success: t('saved'), onDone: () => { setErrors({}); onSaved?.(); } },
  );
  const submit = () => save.mutate(undefined, { onError: (e) => setErrors(fieldErrors(e)) });
  if (tree.isLoading) return null;
  if (!tree.data?.tree) return <Banner tone="info">{t('noTree')}</Banner>;
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (code) submit(); }}>
      <Field label={t('outcome')} error={errors.code}>
        {(id) => <Select id={id} value={code} onValueChange={setCode} placeholder={t('pick')} options={nodes.map((n) => ({ value: n.code, label: n.path }))} />}
      </Field>
      {node && <p className="text-sm text-fg-muted">{t('wrapup', { seconds: node.wrapupSeconds })}</p>}
      {node?.requiredFields.filter((f) => f !== 'notes').map((f) => (
        <Field key={f} label={f} error={errors[f]}>{(id) => <Input id={id} value={fields[f] ?? ''} onChange={(e) => setFields({ ...fields, [f]: e.target.value })} />}</Field>
      ))}
      <Field label={t('notes')} error={errors.notes}>{(id) => <Textarea id={id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
      {node?.callback && (
        <Field label={t('callbackAt')} error={errors.callbackAt}>{(id) => <Input id={id} type="datetime-local" value={callbackAt} onChange={(e) => setCallbackAt(e.target.value)} />}</Field>
      )}
      <div><Button type="submit" variant="primary" disabled={!code} loading={save.isPending}>{t('save')}</Button></div>
    </form>
  );
}

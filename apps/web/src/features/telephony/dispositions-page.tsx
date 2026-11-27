'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Card, Checkbox, Input, Select, Skeleton, Textarea } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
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

function TreeEditor({ id }: { id: string }) {
  const t = useTranslations('telephony.dispositionsAdmin');
  const tree = useGet<Tree>(`/dispositions/trees/${id}`);
  const [rows, setRows] = useState<NodeDraft[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => { if (tree.data) setRows(toDrafts(tree.data.nodes)); }, [tree.data]);
  const save = useAct((nodes: object[]) => put(`/dispositions/trees/${id}/nodes`, { nodes }), { success: t('saved') });
  const edit = (i: number, patch: Partial<NodeDraft>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  if (tree.isLoading) return <Skeleton className="h-24" />;
  const submit = () => {
    const p = toPayload(rows);
    if ('errors' in p) return setErrors(p.errors);
    setErrors([]);
    save.mutate(p.nodes, { onError: (e) => setErrors(((e as { errors?: { field: string; message: string }[] }).errors ?? []).map((x) => `${x.field}: ${x.message}`)) });
  };
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <Card key={i} className="grid gap-2 sm:grid-cols-4">
          <Input aria-label={t('code')} placeholder={t('code')} value={r.code} onChange={(e) => edit(i, { code: e.target.value })} />
          <Input aria-label={t('label')} placeholder={t('label')} value={r.label} onChange={(e) => edit(i, { label: e.target.value })} />
          <Select aria-label={t('parent')} value={r.parentCode || '__root'} onValueChange={(v) => edit(i, { parentCode: v === '__root' ? '' : v })} options={[{ value: '__root', label: t('topLevel') }, ...rows.filter((x, j) => j !== i && x.code).map((x) => ({ value: x.code, label: x.label || x.code }))]} />
          <Input aria-label={t('wrapup')} type="number" min={0} value={r.wrapupSeconds} onChange={(e) => edit(i, { wrapupSeconds: Number(e.target.value) || 0 })} />
          <Input aria-label={t('required')} placeholder={t('required')} value={r.requiredFields} onChange={(e) => edit(i, { requiredFields: e.target.value })} />
          <Input aria-label={t('externalCode')} placeholder={t('externalCode')} value={r.externalCode} onChange={(e) => edit(i, { externalCode: e.target.value })} />
          <Input aria-label={t('category')} placeholder={t('category')} value={r.category} onChange={(e) => edit(i, { category: e.target.value })} />
          <Checkbox checked={r.callback} onCheckedChange={(v) => edit(i, { callback: v === true })} label={t('callback')} />
          <Textarea aria-label={t('mapping')} placeholder={t('mappingHint')} rows={2} className="sm:col-span-3" value={r.mapping} onChange={(e) => edit(i, { mapping: e.target.value })} />
          <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t('remove')}</Button>
        </Card>
      ))}
      {errors.length > 0 && <Banner tone="danger">{errors.map((e) => <div key={e}>{e}</div>)}</Banner>}
      <div className="flex gap-2">
        <Button onClick={() => setRows([...rows, blank()])}>{t('addOutcome')}</Button>
        <Button variant="primary" onClick={submit} loading={save.isPending}>{t('saveTree')}</Button>
      </div>
    </div>
  );
}

export function DispositionsPage() {
  const t = useTranslations('telephony.dispositionsAdmin');
  const trees = useGet<{ id: string; name: string; campaign: string | null; nodeCount: number }[]>('/dispositions/trees');
  const [name, setName] = useState('');
  const [campaign, setCampaign] = useState('');
  const [sel, setSel] = useState('');
  const create = useAct(() => post<{ id: string }>('/dispositions/trees', { name, campaign: campaign || null }), { onDone: (r) => { setName(''); setCampaign(''); setSel(r.id); } });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-wrap items-end gap-2">
        <Input aria-label={t('treeName')} placeholder={t('treeName')} value={name} onChange={(e) => setName(e.target.value)} />
        <Input aria-label={t('campaign')} placeholder={t('campaign')} value={campaign} onChange={(e) => setCampaign(e.target.value)} />
        <Button disabled={!name} onClick={() => create.mutate(undefined)}>{t('createTree')}</Button>
      </Card>
      <Select aria-label={t('pickTree')} placeholder={t('pickTree')} value={sel} onValueChange={setSel} options={(trees.data ?? []).map((x) => ({ value: x.id, label: `${x.name}${x.campaign ? ` (${x.campaign})` : ''}` }))} />
      {sel && <TreeEditor key={sel} id={sel} />}
    </div>
  );
}

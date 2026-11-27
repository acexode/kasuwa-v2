'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Card, Checkbox, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { post, put, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { ClientApprovalCard, type ClientApproval } from './client-approval';
import { casesToText, fieldsToText, newNode, nextId, NODE_TYPES, parseCases, parseFields, toGraph, type EditNode, type Graph, type NodeType } from './graph-edit';

type Version = { id: string; version: number; variant: string; weight: number; status: string; graph: Graph; publishedAt: string | null };
type ScriptDetail = { id: string; name: string; programmeId?: string | null; clientApproval?: ClientApproval; versions: Version[] };
type Stat = { variant: string; version: number; started: number; completed: number; completionRate: number | null };

const nodeOptions = (nodes: EditNode[], self: string) => [{ value: '__none', label: '—' }, ...nodes.filter((n) => n.id !== self).map((n) => ({ value: n.id, label: n.id }))];

function NodeCard({ node, nodes, onChange, onRemove, issue }: { node: EditNode; nodes: EditNode[]; onChange: (n: EditNode) => void; onRemove: () => void; issue?: string }) {
  const t = useTranslations('scripting.builder');
  const set = (patch: Partial<EditNode>) => onChange({ ...node, ...patch });
  const hasText = node.type === 'say' || node.type === 'question' || node.type === 'compliance' || node.type === 'end';
  return (
    <Card className="flex flex-col gap-2" data-testid={`node-${node.id}`}>
      <div className="flex items-center gap-2">
        <Tag color={node.type === 'compliance' ? 'amber' : node.type === 'end' ? 'gray' : 'blue'}>{t(`type.${node.type}`)}</Tag>
        <strong className="font-mono text-sm">{node.id}</strong>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onRemove}>{t('remove')}</Button>
      </div>
      {hasText && <Textarea aria-label={t('text')} rows={2} placeholder={t('textHint')} value={node.text ?? ''} onChange={(e) => set({ text: e.target.value })} />}
      {node.type === 'question' && (
        <div className="grid gap-2 sm:grid-cols-3">
          <Input aria-label={t('variable')} placeholder={t('variable')} value={node.variable ?? ''} onChange={(e) => set({ variable: e.target.value })} />
          <Select aria-label={t('answerType')} value={node.answerType ?? 'text'} onValueChange={(v) => set({ answerType: v as EditNode['answerType'] })} options={['text', 'choice', 'yesno'].map((v) => ({ value: v, label: t(`answer.${v}`) }))} />
          <Checkbox checked={node.required !== false} onCheckedChange={(v) => set({ required: v === true })} label={t('required')} />
          {node.answerType === 'choice' && <Input className="sm:col-span-3" aria-label={t('options')} placeholder={t('optionsHint')} value={(node.options ?? []).join(', ')} onChange={(e) => set({ options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />}
        </div>
      )}
      {node.type === 'branch' && (
        <div className="flex flex-col gap-2">
          <Input aria-label={t('variable')} placeholder={t('branchVariable')} value={node.variable ?? ''} onChange={(e) => set({ variable: e.target.value })} />
          <Textarea aria-label={t('cases')} rows={3} placeholder={t('casesHint')} defaultValue={casesToText(node.cases ?? [])} onBlur={(e) => set({ cases: parseCases(e.target.value) })} />
          <Select aria-label={t('default')} value={node.default ?? '__none'} onValueChange={(v) => set({ default: v === '__none' ? undefined : v })} options={nodeOptions(nodes, node.id)} />
        </div>
      )}
      {node.type === 'form' && (
        <div className="flex flex-col gap-2">
          <Input aria-label={t('formTitle')} placeholder={t('formTitle')} value={node.title ?? ''} onChange={(e) => set({ title: e.target.value })} />
          <Textarea aria-label={t('fields')} rows={3} placeholder={t('fieldsHint')} defaultValue={fieldsToText(node.fields ?? [])} onBlur={(e) => set({ fields: parseFields(e.target.value) })} />
        </div>
      )}
      {node.type !== 'branch' && node.type !== 'end' && (
        <Select aria-label={t('next')} value={node.next ?? '__none'} onValueChange={(v) => set({ next: v === '__none' ? undefined : v })} options={nodeOptions(nodes, node.id)} />
      )}
      {issue && <p className="text-sm text-danger">{issue}</p>}
    </Card>
  );
}

export function ScriptBuilderPage({ id }: { id: string }) {
  const t = useTranslations('scripting.builder');
  const script = useGet<ScriptDetail>(`/scripts/${id}`);
  const stats = useGet<Stat[]>(`/scripts/${id}/stats`);
  const [graph, setGraph] = useState<Graph>({ start: 'say1', nodes: [{ ...newNode('say', 'say1') }, newNode('end', 'end1')] });
  const [variant, setVariant] = useState('A');
  const [weight, setWeight] = useState(100);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [adding, setAdding] = useState<NodeType>('say');

  useEffect(() => {
    const vs = script.data?.versions;
    if (!vs?.length) return;
    const draft = vs.find((v) => v.status === 'DRAFT');
    const base = draft ?? vs[0]!;
    setGraph(base.graph);
    setVariant(base.variant);
    setWeight(base.weight);
    setDraftId(draft?.id ?? null);
  }, [script.data]);

  const onErr = (e: unknown) => {
    const errs = (e as { errors?: { field: string; message: string }[] }).errors ?? [];
    setIssues(Object.fromEntries(errs.map((x) => [x.field, x.message])));
    setGeneral(errs.length ? null : (e as Error).message);
  };
  const save = useAct(
    () => (draftId ? put<{ id: string }>(`/scripts/versions/${draftId}`, { graph: toGraph(graph), variant, weight }) : post<{ id: string }>(`/scripts/${id}/versions`, { graph: toGraph(graph), variant, weight })),
    { success: t('saved'), onDone: (r) => { setDraftId(r.id); setIssues({}); setGeneral(null); } },
  );
  const publish = useAct((vid: string) => post(`/scripts/versions/${vid}/publish`), { success: t('published'), onDone: () => { setIssues({}); setDraftId(null); } });

  const update = (i: number, n: EditNode) => setGraph({ ...graph, nodes: graph.nodes.map((x, j) => (j === i ? n : x)) });
  if (script.isLoading) return <Skeleton className="m-6 h-40" />;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{script.data?.name}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{script.data?.name}</h1>
      <ClientApprovalCard scriptId={id} programmeId={script.data?.programmeId ?? null} approval={script.data?.clientApproval} />
      <Card className="flex flex-wrap items-end gap-3">
        <Field label={t('start')}>{(fid) => <Select id={fid} value={graph.start} onValueChange={(v) => setGraph({ ...graph, start: v })} options={graph.nodes.map((n) => ({ value: n.id, label: n.id }))} />}</Field>
        <Field label={t('variant')}>{(fid) => <Input id={fid} value={variant} onChange={(e) => setVariant(e.target.value)} />}</Field>
        <Field label={t('weight')}>{(fid) => <Input id={fid} type="number" min={0} value={weight} onChange={(e) => setWeight(Number(e.target.value) || 0)} />}</Field>
      </Card>
      {general && <Banner tone="danger">{general}</Banner>}
      {issues.script && <Banner tone="danger">{issues.script}</Banner>}
      {graph.nodes.map((n, i) => (
        <NodeCard key={n.id} node={n} nodes={graph.nodes} issue={issues[n.id]} onChange={(x) => update(i, x)} onRemove={() => setGraph({ ...graph, nodes: graph.nodes.filter((_, j) => j !== i) })} />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={t('addType')} value={adding} onValueChange={(v) => setAdding(v as NodeType)} options={NODE_TYPES.map((x) => ({ value: x, label: t(`type.${x}`) }))} />
        <Button onClick={() => setGraph({ ...graph, nodes: [...graph.nodes, newNode(adding, nextId(graph.nodes, adding))] })}>{t('addNode')}</Button>
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onError: onErr })}>{t('saveDraft')}</Button>
        {draftId && <Button loading={publish.isPending} onClick={() => publish.mutate(draftId, { onError: onErr })}>{t('publish')}</Button>}
      </div>
      <Card className="flex flex-col gap-1">
        <h2 className="text-md font-semibold">{t('versions')}</h2>
        {script.data?.versions.map((v) => (
          <div key={v.id} className="flex items-center gap-2 text-sm">
            <span>v{v.version}</span><Tag>{v.variant}</Tag><span>{v.weight}%</span><Tag color={v.status === 'PUBLISHED' ? 'green' : v.status === 'DRAFT' ? 'amber' : 'gray'}>{t(`status.${v.status}`)}</Tag>
          </div>
        ))}
      </Card>
      {stats.data && stats.data.some((s) => s.started > 0) && (
        <Card className="flex flex-col gap-1">
          <h2 className="text-md font-semibold">{t('stats')}</h2>
          {stats.data.map((s) => <div key={`${s.version}`} className="text-sm">v{s.version} ({s.variant}): {t('statLine', { started: s.started, completed: s.completed, rate: s.completionRate ?? 0 })}</div>)}
        </Card>
      )}
    </div>
  );
}

'use client';

import { Chip } from './chip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Dialog, EmptyState, Field, Input, Select, Switch, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useData, useDo } from './hooks';

type Transfer = { id: string; destinationCountry: string; recipient: string; dataCategories: string[]; purpose: string; mechanism: string; status: string };
type Sub = { id: string; name: string; purpose: string; country: string; dataCategories: string[]; dpaSigned: boolean; status: string };
type Dpia = { id: string; title: string; template: string; status: string; riskLevel: string | null; answers: Record<string, string> };
type DpiaTemplate = { id: string; title: string; questions: { id: string; text: string }[] };
type DpaTemplate = { id: string; version: string; title: string; law: string };
type Dpa = { id: string; template: string; templateVersion: string; counterparty: string; body: string; bodyHash: string; status: string; acceptedName: string | null };

const MECHANISMS = ['ADEQUACY', 'CONTRACT_CLAUSES', 'BINDING_CORPORATE_RULES', 'CONSENT', 'CONTRACT_NECESSITY', 'OTHER'];
const csv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const RISK_TONE = { LOW: 'success', MEDIUM: 'warning', HIGH: 'danger' } as const;

function Transfers() {
  const t = useTranslations('compliance');
  const list = useData<Transfer[]>('/compliance/registers/transfers').data;
  const [f, setF] = useState({ destinationCountry: '', recipient: '', dataCategories: '', purpose: '', mechanism: 'CONTRACT_CLAUSES' });
  const save = useDo(() => api.put('/compliance/registers/transfers', { ...f, dataCategories: csv(f.dataCategories) }), { success: t('saved'), onDone: () => setF({ ...f, destinationCountry: '', recipient: '', dataCategories: '', purpose: '' }) });
  const del = useDo((id: string) => api.delete(`/compliance/registers/transfers/${id}`));
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="font-medium">{t('transfers')}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('destination')}>{(id) => <Input id={id} value={f.destinationCountry} onChange={(e) => setF({ ...f, destinationCountry: e.target.value })} />}</Field>
        <Field label={t('recipient')}>{(id) => <Input id={id} value={f.recipient} onChange={(e) => setF({ ...f, recipient: e.target.value })} />}</Field>
        <Field label={t('mechanism')}>{(id) => <Select id={id} value={f.mechanism} onValueChange={(v) => setF({ ...f, mechanism: v })} options={MECHANISMS.map((m) => ({ value: m, label: t(`mechanisms.${m}`) }))} />}</Field>
        <Field label={t('dataCategories')} hint={t('commaSeparated')}>{(id) => <Input id={id} value={f.dataCategories} onChange={(e) => setF({ ...f, dataCategories: e.target.value })} />}</Field>
        <Field label={t('purpose')}>{(id) => <Input id={id} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />}</Field>
      </div>
      <div><Button variant="primary" disabled={!f.destinationCountry || !f.recipient} loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('add')}</Button></div>
      {list && list.length === 0 ? <EmptyState title={t('transfersEmpty')} /> : null}
      <div className="divide-y divide-border">
        {list?.map((x) => (
          <div key={x.id} className="flex flex-wrap items-center gap-2 py-2">
            <Tag color="blue">{x.destinationCountry}</Tag><span>{x.recipient}</span><span className="text-sm text-fg-muted">{t(`mechanisms.${x.mechanism}`)}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => del.mutate(x.id)}>{t('remove')}</Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function SubProcessors() {
  const t = useTranslations('compliance');
  const list = useData<Sub[]>('/compliance/registers/sub-processors').data;
  const [f, setF] = useState({ name: '', country: '', purpose: '', dataCategories: '', dpaSigned: false });
  const save = useDo(() => api.put('/compliance/registers/sub-processors', { ...f, dataCategories: csv(f.dataCategories) }), { success: t('saved'), onDone: () => setF({ name: '', country: '', purpose: '', dataCategories: '', dpaSigned: false }) });
  const del = useDo((id: string) => api.delete(`/compliance/registers/sub-processors/${id}`));
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="font-medium">{t('subProcessors')}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('country')}>{(id) => <Input id={id} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} />}</Field>
        <Field label={t('purpose')}>{(id) => <Input id={id} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />}</Field>
        <Field label={t('dataCategories')} hint={t('commaSeparated')}>{(id) => <Input id={id} value={f.dataCategories} onChange={(e) => setF({ ...f, dataCategories: e.target.value })} />}</Field>
      </div>
      <Switch checked={f.dpaSigned} onCheckedChange={(v) => setF({ ...f, dpaSigned: v })} label={t('dpaSigned')} />
      <div><Button variant="primary" disabled={!f.name.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('add')}</Button></div>
      {list && list.length === 0 ? <EmptyState title={t('subProcessorsEmpty')} /> : null}
      <div className="divide-y divide-border">
        {list?.map((x) => (
          <div key={x.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="font-medium">{x.name}</span><Tag color="gray">{x.country}</Tag>
            <Chip tone={x.dpaSigned ? 'success' : 'warning'}>{x.dpaSigned ? t('dpaSigned') : t('dpaMissing')}</Chip>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => del.mutate(x.id)}>{t('remove')}</Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Dpias() {
  const t = useTranslations('compliance');
  const tpls = useData<DpiaTemplate[]>('/compliance/registers/dpia-templates').data;
  const list = useData<Dpia[]>('/compliance/registers/dpias').data;
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState('GENERAL');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const tpl = tpls?.find((x) => x.id === template);
  const save = useDo(() => api.put('/compliance/registers/dpias', { title, template, answers }), { success: t('saved'), onDone: () => { setTitle(''); setAnswers({}); } });
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="font-medium">{t('dpias')}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('title')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label={t('template')}>{(id) => <Select id={id} value={template} onValueChange={setTemplate} options={(tpls ?? []).map((x) => ({ value: x.id, label: x.title }))} />}</Field>
      </div>
      {tpl?.questions.map((q) => (
        <Field key={q.id} label={q.text}>{(id) => <Textarea id={id} rows={1} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />}</Field>
      ))}
      <div><Button variant="primary" disabled={!title.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button></div>
      <div className="divide-y divide-border">
        {list?.map((d) => (
          <div key={d.id} className="flex items-center gap-2 py-2"><span className="font-medium">{d.title}</span><Tag color="gray">{d.template}</Tag>{d.riskLevel ? <Chip tone={RISK_TONE[d.riskLevel as keyof typeof RISK_TONE] ?? 'neutral'}>{t(`risk.${d.riskLevel}`)}</Chip> : null}</div>
        ))}
      </div>
    </Card>
  );
}

function Dpas() {
  const t = useTranslations('compliance');
  const tpls = useData<DpaTemplate[]>('/compliance/registers/dpa-templates').data;
  const list = useData<Dpa[]>('/compliance/registers/dpas').data;
  const [f, setF] = useState({ template: 'NDPA', controller: '', processor: '' });
  const [open, setOpen] = useState<Dpa | null>(null);
  const [name, setName] = useState('');
  const gen = useDo(() => api.post<{ data: Dpa }>('/compliance/registers/dpas', f), { success: t('dpaGenerated'), onDone: (r) => setOpen(r.data) });
  const accept = useDo((d: Dpa) => api.post<{ data: Dpa }>(`/compliance/registers/dpas/${d.id}/accept`, { name, bodyHash: d.bodyHash }), { success: t('dpaAccepted'), onDone: () => { setOpen(null); setName(''); } });
  const current = open && list?.find((d) => d.id === open.id) || open;
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="font-medium">{t('dpas')}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('template')}>{(id) => <Select id={id} value={f.template} onValueChange={(v) => setF({ ...f, template: v })} options={(tpls ?? []).map((x) => ({ value: x.id, label: `${x.title} (v${x.version})` }))} />}</Field>
        <Field label={t('controller')}>{(id) => <Input id={id} value={f.controller} onChange={(e) => setF({ ...f, controller: e.target.value })} />}</Field>
        <Field label={t('processor')}>{(id) => <Input id={id} value={f.processor} onChange={(e) => setF({ ...f, processor: e.target.value })} />}</Field>
      </div>
      <div><Button variant="primary" disabled={!f.controller.trim() || !f.processor.trim()} loading={gen.isPending} onClick={() => gen.mutate(undefined)}>{t('dpaGenerate')}</Button></div>
      <div className="divide-y divide-border">
        {list?.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2 py-2">
            <Tag color="gray">{d.template} v{d.templateVersion}</Tag><span>{d.counterparty}</span>
            <Chip tone={d.status === 'ACCEPTED' ? 'success' : 'warning'}>{t(`dpaStatus.${d.status}`)}</Chip>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(d)}>{t('open')}</Button>
          </div>
        ))}
      </div>
      {current ? (
        <Dialog
          open size="lg" onOpenChange={(o) => !o && setOpen(null)} title={`${current.template} v${current.templateVersion}`} closeLabel={t('close')}
          footer={current.status === 'ACCEPTED' ? <Chip tone="success">{t('dpaAcceptedBy', { name: current.acceptedName ?? '' })}</Chip> : (
            <><Input aria-label={t('dpaSignName')} placeholder={t('dpaSignName')} value={name} onChange={(e) => setName(e.target.value)} /><Button variant="primary" disabled={!name.trim()} loading={accept.isPending} onClick={() => accept.mutate(current)}>{t('dpaAccept')}</Button></>
          )}
        >
          <Banner tone="info">{t('dpaReview')}</Banner>
          <pre className="mt-2 max-h-[50vh] overflow-auto whitespace-pre-wrap text-sm">{current.body}</pre>
        </Dialog>
      ) : null}
    </Card>
  );
}

/** Cross-border transfers, sub-processors, DPIAs and the DPA generator. */
export function RegistersTab() {
  return (
    <div className="flex flex-col gap-4">
      <Transfers />
      <SubProcessors />
      <Dpias />
      <Dpas />
    </div>
  );
}

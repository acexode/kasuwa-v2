'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, EmptyState, Field, Input, PlusIcon, Select, Switch, Textarea, TrashIcon, AbTestsIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { BodyRow, HeadRow, Pill, type PillTone } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { outlineBtn } from '@/features/settings/layouts-portals/lp-ui';
import { CountryTag, CpCard, CpEmpty, cpRow, countryParts, RowMenu, TableFrame } from './cp-ui';
import { useData, useDo } from './hooks';

export type Transfer = { id: string; destinationCountry: string; recipient: string; dataCategories: string[]; purpose: string; mechanism: string; status: string };
export type Sub = { id: string; name: string; purpose: string; country: string; dataCategories: string[]; dpaSigned: boolean; status: string };
type Dpia = { id: string; title: string; template: string; status: string; riskLevel: string | null; answers: Record<string, string> };
type DpiaTemplate = { id: string; title: string; questions: { id: string; text: string }[] };
type DpaTemplate = { id: string; version: string; title: string; law: string };
type Dpa = { id: string; template: string; templateVersion: string; counterparty: string; body: string; bodyHash: string; status: string; acceptedName: string | null };

const MECHANISMS = ['ADEQUACY', 'CONTRACT_CLAUSES', 'BINDING_CORPORATE_RULES', 'CONSENT', 'CONTRACT_NECESSITY', 'OTHER'];
const RISK: Record<string, PillTone> = { LOW: 'jade', MEDIUM: 'champagne', HIGH: 'critical' };
const TRANSFER_COLS = 'minmax(0,1fr) minmax(0,1fr) minmax(0,1.1fr) minmax(0,1.4fr) minmax(0,1fr) 40px';
const SUB_COLS = 'minmax(0,1.2fr) minmax(0,1fr) minmax(0,1.4fr) 130px 40px';
const csv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const addBtn = (label: string, onClick: () => void) => (
  <button type="button" className={outlineBtn} onClick={onClick}><PlusIcon size={16} aria-hidden />{label}</button>
);

function Transfers({ list }: { list: Transfer[] | undefined }) {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ destinationCountry: '', recipient: '', dataCategories: '', purpose: '', mechanism: 'CONTRACT_CLAUSES' });
  const save = useDo(() => api.put('/compliance/registers/transfers', { ...f, dataCategories: csv(f.dataCategories) }), { success: t('saved'), onDone: () => { setOpen(false); setF({ ...f, destinationCountry: '', recipient: '', dataCategories: '', purpose: '' }); } });
  const confirm = useConfirm();
  const del = useDo((id: string) => api.delete(`/compliance/registers/transfers/${id}`));
  const settings = useData<{ defaultCountry: string }>('/consent/settings').data;
  const home = settings ? countryParts(settings.defaultCountry, locale).name : t('registers.home');
  return (
    <CpCard title={t('registers.transfers', { home })} sub={t('registers.transfersSub')} action={addBtn(t('registers.addTransfer'), () => setOpen(true))}>
      <TableFrame className="mt-3">
        <HeadRow cols={TRANSFER_COLS}>
          <span>{t('registers.cols.to')}</span><span>{t('registers.cols.who')}</span><span>{t('registers.cols.why')}</span><span>{t('registers.cols.data')}</span><span>{t('registers.cols.safeguard')}</span><span />
        </HeadRow>
        {list && list.length === 0 ? <EmptyState title={tc('transfersEmpty')} /> : null}
        {list?.map((x) => {
          const c = countryParts(x.destinationCountry, locale);
          return (
            <BodyRow key={x.id} cols={TRANSFER_COLS} min={56}>
              <CountryTag code={c.code} name={c.name} />
              <span className="truncate font-semibold">{x.recipient}</span>
              <span className="text-slate-strong">{x.purpose}</span>
              <span className="flex flex-wrap gap-1.5">{x.dataCategories.map((d) => <Pill key={d} tone="neutral" className="!h-6 !rounded-tag !font-medium">{d}</Pill>)}</span>
              <span className="text-slate-strong">{tc(`mechanisms.${x.mechanism}`)}</span>
              <RowMenu label={t('registers.rowActions')} items={[{ label: tc('remove'), icon: <TrashIcon size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: tc('registerRemoveTitle', { name: x.recipient }), confirmLabel: tc('remove'), danger: true })) del.mutate(x.id); } }]} />
            </BodyRow>
          );
        })}
      </TableFrame>
      <Dialog
        open={open} onOpenChange={setOpen} title={t('registers.addTransfer')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!f.destinationCountry || !f.recipient} loading={save.isPending} onClick={() => save.mutate(undefined)}>{tc('add')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tc('destination')}>{(id) => <Input id={id} value={f.destinationCountry} onChange={(e) => setF({ ...f, destinationCountry: e.target.value })} />}</Field>
          <Field label={tc('recipient')}>{(id) => <Input id={id} value={f.recipient} onChange={(e) => setF({ ...f, recipient: e.target.value })} />}</Field>
          <Field label={tc('mechanism')}>{(id) => <Select id={id} value={f.mechanism} onValueChange={(v) => setF({ ...f, mechanism: v })} options={MECHANISMS.map((m) => ({ value: m, label: tc(`mechanisms.${m}`) }))} />}</Field>
          <Field label={tc('dataCategories')} hint={tc('commaSeparated')}>{(id) => <Input id={id} value={f.dataCategories} onChange={(e) => setF({ ...f, dataCategories: e.target.value })} />}</Field>
          <Field label={tc('purpose')}>{(id) => <Input id={id} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />}</Field>
        </div>
      </Dialog>
    </CpCard>
  );
}

function SubProcessors({ list }: { list: Sub[] | undefined }) {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', country: '', purpose: '', dataCategories: '', dpaSigned: false });
  const reset = { name: '', country: '', purpose: '', dataCategories: '', dpaSigned: false };
  const save = useDo(() => api.put('/compliance/registers/sub-processors', { ...f, dataCategories: csv(f.dataCategories) }), { success: t('saved'), onDone: () => { setOpen(false); setF(reset); } });
  const confirm = useConfirm();
  const del = useDo((id: string) => api.delete(`/compliance/registers/sub-processors/${id}`));
  const sign = useDo((x: Sub) => api.put('/compliance/registers/sub-processors', { id: x.id, name: x.name, country: x.country, purpose: x.purpose, dataCategories: x.dataCategories, dpaSigned: !x.dpaSigned }));
  return (
    <CpCard title={t('registers.subs')} sub={t('registers.subsSub')} action={addBtn(t('registers.addSub'), () => setOpen(true))}>
      <TableFrame className="mt-3">
        <HeadRow cols={SUB_COLS}>
          <span>{t('registers.cols.name')}</span><span>{t('registers.cols.country')}</span><span>{t('registers.cols.purpose')}</span><span>{t('registers.cols.dpa')}</span><span />
        </HeadRow>
        {list && list.length === 0 ? <EmptyState title={tc('subProcessorsEmpty')} /> : null}
        {list?.map((x) => (
          <BodyRow key={x.id} cols={SUB_COLS} min={48}>
            <span className="truncate font-semibold">{x.name}</span>
            <span className="text-slate-strong">{countryParts(x.country, locale).name}</span>
            <span className="text-slate-strong">{x.purpose}</span>
            <Pill tone={x.dpaSigned ? 'jade' : 'champagne'} className="!rounded-full">{x.dpaSigned ? t('registers.signed') : t('registers.notSigned')}</Pill>
            <RowMenu
              label={t('registers.rowActions')}
              items={[
                { label: x.dpaSigned ? t('registers.markUnsigned') : t('registers.markSigned'), onSelect: () => sign.mutate(x) },
                { label: tc('remove'), icon: <TrashIcon size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: tc('registerRemoveTitle', { name: x.name }), confirmLabel: tc('remove'), danger: true })) del.mutate(x.id); } },
              ]}
            />
          </BodyRow>
        ))}
      </TableFrame>
      <Dialog
        open={open} onOpenChange={setOpen} title={t('registers.addSub')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!f.name.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>{tc('add')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tc('name')}>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label={tc('country')}>{(id) => <Input id={id} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} />}</Field>
          <Field label={tc('purpose')}>{(id) => <Input id={id} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />}</Field>
          <Field label={tc('dataCategories')} hint={tc('commaSeparated')}>{(id) => <Input id={id} value={f.dataCategories} onChange={(e) => setF({ ...f, dataCategories: e.target.value })} />}</Field>
          <Switch checked={f.dpaSigned} onCheckedChange={(v) => setF({ ...f, dpaSigned: v })} label={tc('dpaSigned')} />
        </div>
      </Dialog>
    </CpCard>
  );
}

function Dpias() {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const tpls = useData<DpiaTemplate[]>('/compliance/registers/dpia-templates').data;
  const list = useData<Dpia[]>('/compliance/registers/dpias').data;
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState('GENERAL');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const tpl = tpls?.find((x) => x.id === template);
  const save = useDo(() => api.put('/compliance/registers/dpias', { title, template, answers }), { success: t('saved'), onDone: () => { setOpen(false); setTitle(''); setAnswers({}); } });
  return (
    <CpCard title={t('registers.dpias')} sub={t('registers.dpiasSub')} action={addBtn(t('registers.newDpia'), () => setOpen(true))}>
      {list && list.length === 0 ? <CpEmpty>{t('registers.dpiasEmpty')}</CpEmpty> : null}
      <div className="flex flex-col">
        {list?.map((d) => (
          <div key={d.id} className={cpRow}>
            <span className="min-w-0 flex-1 text-[14px] font-semibold">{d.title}</span>
            <Pill tone="neutral" className="!h-6 !rounded-tag !font-medium">{d.template}</Pill>
            {d.riskLevel ? <Pill tone={RISK[d.riskLevel] ?? 'neutral'} className="!rounded-full">{tc(`risk.${d.riskLevel}`)}</Pill> : null}
          </div>
        ))}
      </div>
      <Dialog
        open={open} onOpenChange={setOpen} title={t('registers.newDpia')} closeLabel={t('close')} size="lg"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!title.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>{tc('save')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tc('dpiaTitle')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
          <Field label={tc('template')}>{(id) => <Select id={id} value={template} onValueChange={setTemplate} options={(tpls ?? []).map((x) => ({ value: x.id, label: x.title }))} />}</Field>
          {tpl?.questions.map((q) => <Field key={q.id} label={q.text}>{(id) => <Textarea id={id} rows={1} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />}</Field>)}
        </div>
      </Dialog>
    </CpCard>
  );
}

function Dpas() {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const tpls = useData<DpaTemplate[]>('/compliance/registers/dpa-templates').data;
  const list = useData<Dpa[]>('/compliance/registers/dpas').data;
  const [gen, setGen] = useState(false);
  const [f, setF] = useState({ template: 'NDPA', controller: '', processor: '' });
  const [open, setOpen] = useState<Dpa | null>(null);
  const [name, setName] = useState('');
  const generate = useDo(() => api.post<{ data: Dpa }>('/compliance/registers/dpas', f), { success: tc('dpaGenerated'), onDone: (r) => { setGen(false); setOpen(r.data); } });
  const accept = useDo((d: Dpa) => api.post<{ data: Dpa }>(`/compliance/registers/dpas/${d.id}/accept`, { name, bodyHash: d.bodyHash }), { success: tc('dpaAccepted'), onDone: () => { setOpen(null); setName(''); } });
  const current = (open && list?.find((d) => d.id === open.id)) || open;
  return (
    <CpCard title={t('registers.dpas')} sub={t('registers.dpasSub')} action={addBtn(t('registers.newDpa'), () => setGen(true))}>
      {list && list.length === 0 ? <CpEmpty>{t('registers.dpasEmpty')}</CpEmpty> : null}
      <div className="flex flex-col">
        {list?.map((d) => (
          <div key={d.id} className={cpRow}>
            <Pill tone="neutral" className="!h-6 !rounded-tag !font-medium">{d.template} v{d.templateVersion}</Pill>
            <span className="min-w-0 flex-1 text-[14px] font-semibold">{d.counterparty}</span>
            <Pill tone={d.status === 'ACCEPTED' ? 'jade' : 'champagne'} className="!rounded-full">{tc(`dpaStatus.${d.status}`)}</Pill>
            <button type="button" className={outlineBtn} onClick={() => setOpen(d)}>{tc('open')}</button>
          </div>
        ))}
      </div>
      <Dialog
        open={gen} onOpenChange={setGen} title={t('registers.newDpa')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setGen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!f.controller.trim() || !f.processor.trim()} loading={generate.isPending} onClick={() => generate.mutate(undefined)}>{tc('dpaGenerate')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tc('template')}>{(id) => <Select id={id} value={f.template} onValueChange={(v) => setF({ ...f, template: v })} options={(tpls ?? []).map((x) => ({ value: x.id, label: `${x.title} (v${x.version})` }))} />}</Field>
          <Field label={tc('controller')}>{(id) => <Input id={id} value={f.controller} onChange={(e) => setF({ ...f, controller: e.target.value })} />}</Field>
          <Field label={tc('processor')}>{(id) => <Input id={id} value={f.processor} onChange={(e) => setF({ ...f, processor: e.target.value })} />}</Field>
        </div>
      </Dialog>
      {current ? (
        <Dialog
          open size="lg" onOpenChange={(o) => !o && setOpen(null)} title={`${current.template} v${current.templateVersion}`} closeLabel={t('close')}
          footer={current.status === 'ACCEPTED' ? <Pill tone="jade">{tc('dpaAcceptedBy', { name: current.acceptedName ?? '' })}</Pill> : (
            <><Input aria-label={tc('dpaSignName')} placeholder={tc('dpaSignName')} value={name} onChange={(e) => setName(e.target.value)} /><Button variant="primary" disabled={!name.trim()} loading={accept.isPending} onClick={() => accept.mutate(current)}>{tc('dpaAccept')}</Button></>
          )}
        >
          <Banner tone="info">{tc('dpaReview')}</Banner>
          <pre className="mt-2 max-h-[50vh] overflow-auto whitespace-pre-wrap text-sm">{current.body}</pre>
        </Dialog>
      ) : null}
    </CpCard>
  );
}

/** Registers: where customers' data goes and who handles it, plus impact assessments and processing agreements. */
export function RegistersPage() {
  const t = useTranslations('settingsCompliance');
  const transfers = useData<Transfer[]>('/compliance/registers/transfers').data;
  const subs = useData<Sub[]>('/compliance/registers/sub-processors').data;
  const exportAudit = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), transfers: transfers ?? [], subProcessors: subs ?? [] }, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'registers.json';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <SettingsPage
      wide
      title={t('registers.title')}
      description={t('registers.description')}
      actions={<button type="button" className={outlineBtn.replace('h-8', 'h-9')} onClick={exportAudit}><AbTestsIcon size={16} aria-hidden />{t('registers.export')}</button>}
    >
      <Transfers list={transfers} />
      <SubProcessors list={subs} />
      <Dpias />
      <Dpas />
    </SettingsPage>
  );
}

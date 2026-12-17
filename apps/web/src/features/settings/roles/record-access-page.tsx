'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, ChevronRightIcon, DropdownMenu, EmptyState, MoreIcon, PlusIcon, Select, Sheet, Skeleton, SkeletonRows, Switch } from '@kasuwa/ui';
import { useConfirm } from '@/shell/confirm';
import { BodyRow, HeadRow, Pill, Surface, monoCls, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { useSettingsFlags } from '../nav/use-flags';
import { AsideNote, Labelled, YouInput, selectCls } from '../you-ui';
import { moreBtnCls, MoreGlyph } from '../ws-ui';
import type { AccessObject, AccessPath } from './use-record-access';
import { useRecordAccess, useRecordAccessActions } from './use-record-access';

const PRIVATE_COLS = 'minmax(0,1.2fr) minmax(0,2fr) 72px';
const PATH_COLS = 'minmax(0,1.2fr) 160px minmax(0,1.6fr) 40px';
const FIELD = /^[A-Za-z][A-Za-z0-9]*$/;
const MAX_HOPS = 3;

function NewPathSheet({ open, onOpenChange, objects }: { open: boolean; onOpenChange: (o: boolean) => void; objects: AccessObject[] }) {
  const t = useTranslations('w24a.access');
  const { addPath } = useRecordAccessActions();
  const [objectId, setObjectId] = useState('');
  const [label, setLabel] = useState('');
  const [chain, setChain] = useState<{ fromField: string; toObject: string }[]>([{ fromField: '', toObject: '' }]);
  const valid = !!objectId && chain.every((h) => FIELD.test(h.fromField) && h.toObject);
  const setHop = (i: number, p: Partial<(typeof chain)[number]>) => setChain(chain.map((h, j) => (j === i ? { ...h, ...p } : h)));
  const reset = () => { setObjectId(''); setLabel(''); setChain([{ fromField: '', toObject: '' }]); };
  const options = objects.map((o) => ({ value: o.apiName, label: o.labelPlural }));
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('newPath')} subtitle={t('newPathSub')} closeLabel={t('close')} className="!max-w-[480px]"
      footer={
        <div className="flex justify-end gap-2 px-6 py-4">
          <button type="button" className="inline-flex h-9 items-center rounded-nav px-3 text-[14px] font-medium text-slate-strong hover:bg-seg-track" onClick={() => onOpenChange(false)}>{t('cancel')}</button>
          <Button variant="primary" disabled={!valid} loading={addPath.isPending} onClick={() => addPath.mutate({ objectId, label: label.trim(), chain }, { onSuccess: () => { reset(); onOpenChange(false); } })}>{t('createPath')}</Button>
        </div>
      }>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('grantFor')}>{(id) => <Select id={id} className={selectCls} value={objectId} placeholder={t('pickObject')} options={objects.map((o) => ({ value: o.id, label: o.labelPlural }))} onValueChange={setObjectId} />}</Labelled>
        <Labelled label={t('pathLabel')} hint={t('pathLabelHint')}>{(id) => <YouInput id={id} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />}</Labelled>
        <div className="flex flex-col gap-3">
          <span className="text-[13px] font-medium">{t('hops')}</span>
          {chain.map((h, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-card bg-surface-sunken p-3 shadow-[inset_0_0_0_1px_var(--k-divider)]">
              <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('hop', { n: i + 1 })}</span>
              <Labelled label={t('viaField')} error={h.fromField.length > 0 && !FIELD.test(h.fromField) ? t('fieldInvalid') : undefined}>{(id) => <YouInput id={id} className={monoCls} placeholder="companyId" value={h.fromField} aria-invalid={h.fromField.length > 0 && !FIELD.test(h.fromField)} onChange={(e) => setHop(i, { fromField: e.target.value })} />}</Labelled>
              <Labelled label={t('toObject')}>{(id) => <Select id={id} className={selectCls} value={h.toObject} placeholder={t('pickObject')} options={options} onValueChange={(v) => setHop(i, { toObject: v })} />}</Labelled>
              {chain.length > 1 ? <button type="button" className="self-start text-[13px] font-medium text-slate-strong hover:text-ink" onClick={() => setChain(chain.filter((_, j) => j !== i))}>{t('removeHop')}</button> : null}
            </div>
          ))}
          {chain.length < MAX_HOPS ? <button type="button" className="inline-flex items-center gap-2 self-start text-[14px] font-medium text-slate-strong hover:text-ink" onClick={() => setChain([...chain, { fromField: '', toObject: '' }])}><PlusIcon size={14} aria-hidden />{t('addHop')}</button> : <span className="text-[12px] text-slate">{t('maxHops', { n: MAX_HOPS })}</span>}
        </div>
        <Banner tone="info">{t('cycleNote')}</Banner>
      </div>
    </Sheet>
  );
}

/** Record access: which objects are private, and which access paths let one object's records follow another's. */
export function RecordAccessPage() {
  const t = useTranslations('w24a.access');
  const confirm = useConfirm();
  const q = useRecordAccess();
  const { setPrivate, removePath } = useRecordAccessActions();
  const flags = useSettingsFlags();
  const editable = flags === null || flags.has('ROLES');
  const [adding, setAdding] = useState(false);
  const objects = q.data?.objects ?? [];
  const paths = q.data?.paths ?? [];
  const nameOf = (apiName: string) => objects.find((o) => o.apiName === apiName)?.labelPlural ?? apiName;
  const objectOf = (id: string) => objects.find((o) => o.id === id)?.labelPlural ?? id;
  const privateCount = objects.filter((o) => o.isPrivate).length;

  return (
    <SettingsPage wide title={t('title')} description={t('subtitle')}
      actions={editable ? <button type="button" className={`${relPrimary} !h-10 !rounded-control !px-4`} onClick={() => setAdding(true)}><PlusIcon size={16} aria-hidden />{t('newPath')}</button> : null}>
      {!editable ? <Banner tone="info">{t('readOnly')}</Banner> : null}

      <section className="flex flex-col gap-3" aria-label={t('privateTitle')}>
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-[18px] font-semibold">{t('privateTitle')}</h2>
          <span className="text-[13px] text-slate">{t('privateHelp')}</span>
        </div>
        <Surface>
          <div className="overflow-x-auto"><div className="min-w-[560px]">
            <HeadRow cols={PRIVATE_COLS}><span>{t('colObject')}</span><span>{t('colVisibility')}</span><span>{t('colPrivate')}</span></HeadRow>
            {q.isPending ? <div className="p-4"><SkeletonRows count={4} /></div> : objects.map((o) => (
              <BodyRow key={o.id} cols={PRIVATE_COLS} min={52}>
                <span className="truncate font-medium">{o.labelPlural}</span>
                <span className="flex items-center gap-2 text-[13px] text-slate-strong">
                  <Pill tone={o.isPrivate ? 'champagne' : 'neutral'}>{o.isPrivate ? t('private') : t('open')}</Pill>
                  <span className="truncate">{o.isPrivate ? t('privateRow') : t('openRow')}</span>
                </span>
                <Switch checked={o.isPrivate} disabled={!editable || setPrivate.isPending} aria-label={t('makePrivate', { name: o.labelPlural })} onCheckedChange={(v) => setPrivate.mutate({ id: o.id, private: v })} />
              </BodyRow>
            ))}
          </div></div>
        </Surface>
        {!q.isPending ? <span className="text-[12px] text-slate">{t('privateCount', { count: privateCount, total: objects.length })}</span> : null}
      </section>

      <section className="flex flex-col gap-3" aria-label={t('pathsTitle')}>
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-[18px] font-semibold">{t('pathsTitle')}</h2>
          <span className="text-[13px] text-slate">{t('pathsHelp')}</span>
        </div>
        <Surface>
          {q.isPending ? <div className="p-4"><Skeleton className="h-24 w-full" /></div> : paths.length === 0 ? (
            <EmptyState title={t('pathsEmpty')} description={t('pathsEmptyHint')} action={editable ? <Button variant="primary" leftIcon={<PlusIcon size={14} />} onClick={() => setAdding(true)}>{t('newPath')}</Button> : undefined} />
          ) : (
            <div className="overflow-x-auto"><div className="min-w-[640px]">
              <HeadRow cols={PATH_COLS}><span>{t('colPath')}</span><span>{t('colObject')}</span><span>{t('colChain')}</span><span /></HeadRow>
              {paths.map((p: AccessPath) => (
                <BodyRow key={p.id} cols={PATH_COLS} min={56}>
                  <span className="truncate font-semibold">{p.label || t('unnamed')}</span>
                  <span className="truncate text-[13px] text-slate-strong">{objectOf(p.objectId)}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-[13px]">
                    {p.chain.map((h, i) => (
                      <span key={i} className="inline-flex items-center gap-1.5">
                        {i > 0 ? <ChevronRightIcon size={12} className="text-slate" aria-hidden /> : null}
                        <Pill tone="neutral" className="!font-medium"><span className={monoCls}>{h.fromField}</span><span aria-hidden className="text-slate">→</span>{nameOf(h.toObject)}</Pill>
                      </span>
                    ))}
                  </span>
                  {editable ? (
                    <DropdownMenu align="end" trigger={<button type="button" aria-label={t('rowMenu', { name: p.label })} className={moreBtnCls}><MoreGlyph /></button>}
                      items={[{ label: t('deletePath'), danger: true, onSelect: async () => { if (await confirm({ title: t('deleteConfirm', { name: p.label || objectOf(p.objectId) }), confirmLabel: t('deletePath'), danger: true })) removePath.mutate(p.id); } }]} />
                  ) : <MoreIcon size={18} className="text-text-disabled" aria-hidden />}
                </BodyRow>
              ))}
            </div></div>
          )}
        </Surface>
      </section>
      <AsideNote>{t('note')}</AsideNote>
      <NewPathSheet open={adding} onOpenChange={setAdding} objects={objects} />
    </SettingsPage>
  );
}

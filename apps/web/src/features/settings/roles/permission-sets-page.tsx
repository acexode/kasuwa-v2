'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, EmptyState, Field, Input, PlusIcon, Skeleton, Switch, Textarea, cn } from '@kasuwa/ui';
import { useConfirm } from '@/shell/confirm';
import { Pill, RelayTabs, Surface } from '@/features/relay/relay-ui';
import { SaveBar, SettingsPage } from '../chrome';
import { useSettingsFlags } from '../nav/use-flags';
import { ACTIONS, ALL_OF, GROUPS, ScopeCell, type Action, type ObjPerm } from './roles-page';
import type { RuleObject } from './rule-builder';
import type { PermissionSet } from './use-permission-sets';
import { usePermissionSetActions, usePermissionSets } from './use-permission-sets';

const ABILITIES = ['EXPORT_CSV', 'IMPORT_CSV', 'UPLOAD_FILE', 'DOWNLOAD_FILE', 'RECORDING_PLAYBACK', 'RECORDING_DOWNLOAD', 'FORECAST_ADJUST', 'PAYMENT_LINK_CREATE'] as const;

function SetEditor({ set, objects, flagNames, editable, onDeleted, saver }: { set: PermissionSet; objects: RuleObject[]; flagNames: string[]; editable: boolean; onDeleted: () => void; saver: (s: { dirty: boolean; pending: boolean; valid: boolean; run: () => void; discard: () => void; summary: string } | null) => void }) {
  const t = useTranslations('w24a.ps');
  const tn = useTranslations('w20b');
  const tw = useTranslations('wsettings.roles');
  const confirm = useConfirm();
  const { save, remove } = usePermissionSetActions();
  const [draft, setDraft] = useState(set);
  const [tab, setTab] = useState<'permissions' | 'abilities' | 'settings'>('permissions');
  const [more, setMore] = useState(false);
  useEffect(() => setDraft(set), [set]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(set);
  const saveRef = useRef(save);
  saveRef.current = save;
  const pending = save.isPending;
  useEffect(() => {
    saver(editable ? { dirty, pending, valid: draft.label.trim().length > 0 && draft.label.length <= 120, summary: draft.label, run: () => saveRef.current.mutate(draft), discard: () => setDraft(set) } : null);
    return () => saver(null);
  }, [editable, dirty, pending, draft, set, saver]);

  const byApi = useMemo(() => new Map(objects.map((o) => [o.apiName, o])), [objects]);
  const perm = (objectId: string): ObjPerm => draft.objectPermissions.find((p) => p.objectId === objectId) ?? { objectId, canRead: null, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null };
  const setPerm = (objectId: string, key: Action, v: boolean | null) => setDraft({ ...draft, objectPermissions: [...draft.objectPermissions.filter((p) => p.objectId !== objectId), { ...perm(objectId), [key]: v }] });
  const setFlag = (f: string, on: boolean) => setDraft({ ...draft, flags: on ? [...new Set([...draft.flags, f])] : draft.flags.filter((x) => x !== f) });
  const shown = new Set(GROUPS.flatMap((g) => g.objects));
  const rest = objects.filter((o) => !shown.has(o.apiName)).sort((a, b) => a.labelPlural.localeCompare(b.labelPlural));
  const cols = 'grid-cols-[minmax(150px,1.6fr)_repeat(5,minmax(104px,1fr))]';
  const row = (o: RuleObject) => (
    <div key={o.id} role="row" className={`grid ${cols} min-h-[45px] items-center gap-2 border-t border-divider px-5 text-[14px]`}>
      <span className="font-medium">{o.labelPlural}</span>
      {ACTIONS.map((a) => <ScopeCell key={a.key} v={perm(o.id)[a.key]} fallback={draft[ALL_OF[a.key]]} disabled={!editable} label={`${o.labelPlural} ${tn(`roles.col.${a.label}`)}`} onChange={(v) => setPerm(o.id, a.key, v)} />)}
    </div>
  );
  const heading = (text: string) => <div role="row" className="px-5 pt-3 pb-1.5 text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{text}</div>;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 text-[24px] font-semibold tracking-[-0.02em]">{draft.label}</h2>
          <Pill tone="neutral" className="!h-5 !text-[12px] !font-medium">{t('members', { count: set.memberCount })}</Pill>
        </div>
        {draft.description ? <p className="m-0 max-w-[560px] text-[14px] text-slate">{draft.description}</p> : null}
        <p className="m-0 text-[13px] text-slate">{t('grantsOnly')}</p>
      </div>
      <RelayTabs label={t('title')} value={tab} onChange={(k) => setTab(k as typeof tab)} tabs={[{ key: 'permissions', label: tw('permissions') }, { key: 'abilities', label: t('abilities') }, { key: 'settings', label: tw('settings') }]} />

      {tab === 'permissions' && (
        <div className="flex flex-col gap-5">
          <Surface as="div" className="overflow-x-auto">
            <div role="grid" aria-label={t('objects')} className="min-w-[720px]">
              <div role="row" className={`grid ${cols} h-[37px] items-center gap-2 bg-surface-sunken px-5 text-[12px] font-medium tracking-[0.06em] text-slate uppercase`}>
                <span>{tn('roles.col.what')}</span>
                {ACTIONS.map((a) => <span key={a.key}>{tn(`roles.col.${a.label}`)}</span>)}
              </div>
              {GROUPS.map((g) => {
                const rows = g.objects.map((a) => byApi.get(a)).filter((o): o is RuleObject => !!o);
                return rows.length ? <div key={g.id}>{heading(tn(`roles.group.${g.id}`))}{rows.map(row)}</div> : null;
              })}
              {more && rest.length > 0 && <div>{heading(tn('roles.group.other'))}{rest.map(row)}</div>}
              {rest.length > 0 && (
                <button type="button" onClick={() => setMore(!more)} className="flex w-full items-center border-t border-divider px-5 py-3 text-left text-[13px] text-slate outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
                  {more ? tn('roles.fewer') : tn('roles.more', { count: rest.length })}
                </button>
              )}
            </div>
          </Surface>
          <p className="m-0 text-[13px] text-slate-strong">{t('matrixHelp')}</p>
        </div>
      )}

      {tab === 'abilities' && (
        <Surface className="p-6">
          <h3 className="m-0 text-[16px] font-semibold">{tn('roles.abilities')}</h3>
          <p className="m-0 mt-0.5 mb-4 text-[13px] text-slate">{t('abilitiesHelp')}</p>
          <div className="grid grid-cols-2 gap-x-10 gap-y-5 max-md:grid-cols-1">
            {ABILITIES.filter((f) => flagNames.includes(f)).map((f) => (
              <div key={f} className="flex items-start gap-4">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[14px] font-medium">{tn(`roles.flag.${f}.title`)}</span>
                  <span className="text-[13px] text-slate">{tn(`roles.flag.${f}.hint`)}</span>
                </div>
                <Switch checked={draft.flags.includes(f)} disabled={!editable} onCheckedChange={(v) => setFlag(f, v)} aria-label={tn(`roles.flag.${f}.title`)} />
              </div>
            ))}
          </div>
        </Surface>
      )}

      {tab === 'settings' && (
        <Surface className="p-6">
          <div className="flex max-w-[640px] flex-col gap-5">
            <Field label={t('name')}>{(i) => <Input id={i} disabled={!editable} maxLength={120} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />}</Field>
            <Field label={t('description')}>{(i) => <Textarea id={i} rows={3} disabled={!editable} value={draft.description ?? ''} onChange={(e) => setDraft({ ...draft, description: e.target.value || null })} />}</Field>
            <section className="flex flex-col gap-2 border-t border-divider pt-4">
              <p className="m-0 text-sm text-slate">{t('deleteHelp')}</p>
              <div><Button variant="danger" disabled={!editable} loading={remove.isPending} onClick={async () => { if (await confirm({ title: t('deleteConfirm', { name: draft.label }), danger: true })) remove.mutate(set.id, { onSuccess: onDeleted }); }}>{t('delete')}</Button></div>
            </section>
          </div>
        </Surface>
      )}
    </div>
  );
}

/** Permission sets: extra grants a member holds on top of their role. Sits beside Roles and follows its layout. */
export function PermissionSetsPage() {
  const t = useTranslations('w24a.ps');
  const q = usePermissionSets();
  const { create } = usePermissionSetActions();
  const flags = useSettingsFlags();
  const editable = flags === null || flags.has('ROLES');
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saver, setSaver] = useState<{ dirty: boolean; pending: boolean; valid: boolean; run: () => void; discard: () => void; summary: string } | null>(null);
  const sets = q.data?.sets ?? [];
  useEffect(() => { if (!selected && sets[0]) setSelected(sets[0].id); }, [selected, sets]);
  const current = sets.find((s) => s.id === selected);
  const submit = () => create.mutate(name.trim(), { onSuccess: (s) => { setSelected(s.id); setName(''); setAdding(false); } });
  const addButton = editable ? <Button variant="primary" leftIcon={<PlusIcon size={14} />} onClick={() => setAdding(true)}>{t('new')}</Button> : null;

  return (
    <SettingsPage wide title={t('title')} description={t('subtitle')}>
      {!editable ? <Banner tone="info">{t('readOnly')}</Banner> : null}
      {q.isPending ? (
        <div className="flex gap-6 max-lg:flex-col" aria-busy="true">
          <div className="flex w-[248px] flex-col gap-2 max-lg:w-full">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full" />)}</div>
          <Skeleton className="h-96 flex-1" />
        </div>
      ) : sets.length === 0 && !adding ? (
        <Surface><EmptyState title={t('emptyTitle')} description={t('emptyHint')} action={addButton} /></Surface>
      ) : (
        <div className="flex gap-6 max-lg:flex-col">
          <nav aria-label={t('title')} className="flex w-[248px] shrink-0 flex-col gap-2 max-lg:w-full">
            <span className="px-1 pb-0.5 text-[12px] font-semibold tracking-[0.06em] text-slate">{t('count', { count: sets.length })}</span>
            {sets.map((s) => {
              const on = selected === s.id;
              return (
                <button key={s.id} type="button" aria-current={on ? 'true' : undefined} onClick={() => setSelected(s.id)}
                  className={cn('flex flex-col gap-0.5 rounded-card px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-surface shadow-[0_0_0_1px_var(--k-ring)]' : 'hover:bg-surface/60')}>
                  <span className="flex items-center gap-2">
                    <span className="flex-1 truncate text-[14px] font-semibold">{s.label}</span>
                    <span className="text-[13px] tabular-nums text-slate">{s.memberCount}</span>
                  </span>
                  {s.description ? <span className="line-clamp-2 text-[12px] leading-snug text-slate">{s.description}</span> : null}
                </button>
              );
            })}
            {adding ? (
              <div className="flex gap-1 pt-2">
                <Input autoFocus maxLength={120} aria-label={t('newName')} placeholder={t('newName')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) submit(); if (e.key === 'Escape') setAdding(false); }} />
                <Button disabled={!name.trim()} loading={create.isPending} onClick={submit}>{t('add')}</Button>
              </div>
            ) : editable ? (
              <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-2 px-4 pt-2 text-left text-[14px] font-medium text-slate-strong hover:text-ink"><PlusIcon size={14} aria-hidden />{t('new')}</button>
            ) : null}
          </nav>
          {current && q.data
            ? <SetEditor key={current.id} set={current} objects={q.data.objects} flagNames={q.data.flagNames} editable={editable} onDeleted={() => setSelected(null)} saver={setSaver} />
            : <p className="text-slate">{t('pick')}</p>}
        </div>
      )}
      <SaveBar dirty={!!saver?.dirty} canSave={saver?.valid ?? true} saving={saver?.pending} onSave={() => saver?.run()} onDiscard={() => saver?.discard()} summary={saver?.summary} />
    </SettingsPage>
  );
}

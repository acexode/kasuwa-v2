'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Checkbox, ChevronDownIcon, CopyIcon, DropdownMenu, Field, Input, LockIcon, PlusIcon, Select, Switch, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { Pill, RelayTabs, Surface, relBtn } from '@/features/relay/relay-ui';
import { SaveBar, SettingsPage } from '../chrome';
import { useAction, useData, type Role } from '../security/use-s1';
import { AssignmentTab } from './assignment-tab';
import { FieldPermissionsEditor, type FieldPerm } from './field-permissions';
import { RuleBuilder, type RuleObject } from './rule-builder';

type ObjectMeta = RuleObject;
export type ObjPerm = { objectId: string; canRead: boolean | null; canCreate: boolean | null; canUpdate: boolean | null; canSoftDelete: boolean | null; canDestroy: boolean | null };
type RoleDetail = Role & { objectPermissions: ObjPerm[]; fieldPermissions?: FieldPerm[] };
type Node = { id: string; label: string; memberCount: number; children: Node[] };
export type Action = 'canRead' | 'canCreate' | 'canUpdate' | 'canSoftDelete' | 'canDestroy';
export const ACTIONS: { key: Action; label: string }[] = [
  { key: 'canRead', label: 'see' }, { key: 'canCreate', label: 'create' }, { key: 'canUpdate', label: 'edit' }, { key: 'canSoftDelete', label: 'delete' }, { key: 'canDestroy', label: 'erase' },
];

/** Which objects sit under which heading. Every other object sits behind "more objects". */
export const ALL_OF = { canRead: 'canReadAll', canCreate: 'canCreateAll', canUpdate: 'canUpdateAll', canSoftDelete: 'canSoftDeleteAll', canDestroy: 'canDestroyAll' } as const;
export const GROUPS: { id: 'sales' | 'service' | 'money'; objects: string[] }[] = [
  { id: 'sales', objects: ['lead', 'person', 'company', 'opportunity', 'quote'] },
  { id: 'service', objects: ['conversation', 'call', 'ticket'] },
  { id: 'money', objects: ['invoice', 'payment'] },
];
/** Permission flags the "Special abilities" card shows as switches (the full list stays on the Settings tab). */
const ABILITIES = ['EXPORT_CSV', 'IMPORT_CSV', 'UPLOAD_FILE', 'DOWNLOAD_FILE', 'RECORDING_PLAYBACK', 'RECORDING_DOWNLOAD', 'FORECAST_ADJUST', 'PAYMENT_LINK_CREATE'] as const;

export type Saver = { dirty: boolean; pending: boolean; run: () => void; discard: () => void; summary: string };

/** One cell: a pill saying how far the role reaches, with a menu to change it. A denied action is a dash. */
export function ScopeCell({ v, fallback, disabled, label, onChange }: { v: boolean | null; fallback: boolean; disabled: boolean; label: string; onChange: (v: boolean | null) => void }) {
  const t = useTranslations('w20b');
  // An unset cell follows the role-wide switch ("can read all" and so on), so it shows what the role really does.
  const effective = v ?? fallback;
  const text = effective ? t('roles.scope.all') : '—';
  const tone = effective ? (v === null ? 'bg-jade-tint/60 text-jade-text' : 'bg-jade-tint text-jade-text') : 'text-text-disabled';
  const body = (
    <span className={cn('inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold whitespace-nowrap', tone)}>
      {text}
      {!disabled ? <ChevronDownIcon size={10} aria-hidden /> : null}
    </span>
  );
  if (disabled) return <span aria-label={`${label}: ${text}`} className="inline-flex">{body}</span>;
  return (
    <DropdownMenu
      trigger={<button type="button" aria-label={`${label}: ${text}`} className="inline-flex items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus">{body}</button>}
      items={[
        { label: t('roles.scope.all'), onSelect: () => onChange(true) },
        { label: t('roles.scope.inherit'), onSelect: () => onChange(null) },
        { label: t('roles.scope.none'), onSelect: () => onChange(false) },
      ]}
    />
  );
}

function RoleEditor({ id, role, roles, objects, flagNames, onDeleted, onDuplicated, register }: { id: string; role: Node | undefined; roles: Role[]; objects: ObjectMeta[]; flagNames: string[]; onDeleted: () => void; onDuplicated: (id: string) => void; register: (s: Saver | null) => void }) {
  const t = useTranslations('access');
  const tw = useTranslations('wsettings.roles');
  const tn = useTranslations('w20b');
  const detail = useData<RoleDetail>(`/roles/${id}`);
  const [draft, setDraft] = useState<RoleDetail | null>(null);
  const [tab, setTab] = useState<'permissions' | 'fields' | 'assignment' | 'settings'>('permissions');
  const [more, setMore] = useState(false);
  useEffect(() => { if (detail.data) setDraft(detail.data); }, [detail.data]);
  const save = useAction(async () => {
    if (!draft) return;
    const { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId } = draft;
    await api.patch(`/roles/${id}`, { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId });
    await api.put(`/roles/${id}/flags`, { flags: draft.flags });
    await api.put(`/roles/${id}/object-permissions`, draft.objectPermissions);
    await api.put(`/roles/${id}/field-permissions`, draft.fieldPermissions ?? []);
  }, () => notify.success(t('saved')));
  const duplicate = useAction(async () => {
    if (!draft) return null;
    const r = await api.post<{ data: Role }>('/roles', { label: tn('roles.copyOf', { name: draft.label }) });
    await api.put(`/roles/${r.data.id}/flags`, { flags: draft.flags });
    await api.put(`/roles/${r.data.id}/object-permissions`, draft.objectPermissions);
    await api.put(`/roles/${r.data.id}/field-permissions`, draft.fieldPermissions ?? []);
    onDuplicated(r.data.id);
    return r.data.id;
  }, () => notify.success(tn('roles.duplicated')));
  const saveRef = useRef(save);
  saveRef.current = save;
  const editable = draft?.isEditable ?? false;
  const dirty = !!draft && !!detail.data && JSON.stringify(draft) !== JSON.stringify(detail.data);
  // What changed, in a few words, for the unsaved-changes bar.
  const summary = !draft || !detail.data ? '' : `${draft.label}: ${[
    JSON.stringify(draft.objectPermissions) !== JSON.stringify(detail.data.objectPermissions) && tn('roles.changedPermissions'),
    JSON.stringify(draft.flags) !== JSON.stringify(detail.data.flags) && tn('roles.changedAbilities'),
    JSON.stringify(draft.fieldPermissions ?? []) !== JSON.stringify(detail.data.fieldPermissions ?? []) && tn('roles.changedFields'),
  ].filter(Boolean).join(', ') || tn('roles.changedSettings')}`;
  useEffect(() => {
    register(editable ? { dirty, summary, pending: save.isPending, run: () => saveRef.current.mutate(), discard: () => { if (detail.data) setDraft(detail.data); } } : null);
    return () => register(null);
  }, [editable, dirty, summary, save.isPending, register, detail.data]);
  const confirm = useConfirm();
  const remove = useAction(() => api.delete(`/roles/${id}`), onDeleted);
  const byApi = useMemo(() => new Map(objects.map((o) => [o.apiName, o])), [objects]);
  if (!draft) return null;
  const patch = (p: Partial<RoleDetail>) => setDraft({ ...draft, ...p });
  const perm = (objectId: string): ObjPerm => draft.objectPermissions.find((p) => p.objectId === objectId) ?? { objectId, canRead: null, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null };
  const setPerm = (objectId: string, key: Action, v: boolean | null) =>
    patch({ objectPermissions: [...draft.objectPermissions.filter((p) => p.objectId !== objectId), { ...perm(objectId), [key]: v }] });
  const all = [['canReadAll', 'read'], ['canCreateAll', 'create'], ['canUpdateAll', 'update'], ['canSoftDeleteAll', 'delete'], ['canDestroyAll', 'destroy']] as const;
  const shown = new Set(GROUPS.flatMap((g) => g.objects));
  const rest = objects.filter((o) => !shown.has(o.apiName)).sort((a, b) => a.labelPlural.localeCompare(b.labelPlural));
  const setFlag = (f: string, on: boolean) => patch({ flags: on ? [...new Set([...draft.flags, f])] : draft.flags.filter((x) => x !== f) });
  const cols = 'grid-cols-[minmax(150px,1.6fr)_repeat(5,minmax(104px,1fr))]';
  const row = (o: ObjectMeta) => (
    <div key={o.id} role="row" className={`grid ${cols} min-h-[45px] items-center gap-2 border-t border-divider px-5 text-[14px]`}>
      <span className="font-medium">{o.labelPlural}</span>
      {ACTIONS.map((a) => <ScopeCell key={a.key} v={perm(o.id)[a.key]} fallback={draft[ALL_OF[a.key]]} disabled={!editable} label={`${o.labelPlural} ${tn(`roles.col.${a.label}`)}`} onChange={(v) => setPerm(o.id, a.key, v)} />)}
    </div>
  );
  const heading = (text: string) => <div role="row" className="px-5 pt-3 pb-1.5 text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{text}</div>;
  const tabs = [
    { key: 'permissions', label: tw('permissions') },
    { key: 'fields', label: tn('roles.tabFields') },
    { key: 'assignment', label: tn('roles.tabMembers'), count: role?.memberCount },
    { key: 'settings', label: tw('settings') },
  ];

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="m-0 text-[24px] font-semibold tracking-[-0.02em]">{draft.label}</h2>
            <Pill tone="neutral" className="!h-5 !text-[12px] !font-medium">{tw('summary', { count: role?.memberCount ?? 0 })}</Pill>
          </div>
          {draft.description ? <p className="m-0 max-w-[560px] text-[14px] text-slate">{draft.description}</p> : null}
          {!editable && <p className="m-0 text-[13px] text-slate">{t('roles.builtIn')}</p>}
        </div>
        <button type="button" className={relBtn} disabled={duplicate.isPending} onClick={() => duplicate.mutate()}>
          <CopyIcon size={14} aria-hidden />{tn('roles.duplicate')}
        </button>
      </div>
      <RelayTabs label={t('roles.title')} value={tab} onChange={(k) => setTab(k as typeof tab)} tabs={tabs} />

      {tab === 'permissions' && (
        <div className="flex flex-col gap-5">
          <Surface as="div" className="overflow-x-auto">
            <div role="grid" aria-label={t('roles.objects')} className="min-w-[720px]">
              <div role="row" className={`grid ${cols} h-[37px] items-center gap-2 bg-surface-sunken px-5 text-[12px] font-medium tracking-[0.06em] text-slate uppercase`}>
                <span>{tn('roles.col.what')}</span>
                {ACTIONS.map((a) => <span key={a.key}>{tn(`roles.col.${a.label}`)}</span>)}
              </div>
              {GROUPS.map((g) => {
                const rows = g.objects.map((a) => byApi.get(a)).filter((o): o is ObjectMeta => !!o);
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
          <p className="m-0 text-[13px] text-slate-strong">{tn('roles.matrixHelp')}</p>

          <Surface className="p-6">
            <h3 className="m-0 text-[16px] font-semibold">{tn('roles.abilities')}</h3>
            <p className="m-0 mt-0.5 mb-4 text-[13px] text-slate">{tn('roles.abilitiesHelp')}</p>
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
        </div>
      )}

      {tab === 'fields' && (
        <Surface className="p-6">
          <p className="m-0 mb-4 text-[13px] text-slate">{tn('roles.fieldsHelp')}</p>
          <FieldPermissionsEditor objects={objects} value={draft.fieldPermissions ?? []} disabled={!editable} onChange={(fieldPermissions) => patch({ fieldPermissions })} />
        </Surface>
      )}

      {tab === 'assignment' && <AssignmentTab roleId={id} />}

      {tab === 'settings' && (
        <Surface className="p-6">
          <div className="flex max-w-[640px] flex-col gap-5">
            <Field label={t('roles.label')}>{(i) => <Input id={i} disabled={!editable} value={draft.label} onChange={(e) => patch({ label: e.target.value })} />}</Field>
            <Field label={t('roles.parent')} hint={t('roles.parentHint')}>
              {(i) => <Select id={i} value={draft.parentRoleId ?? ''} placeholder={t('roles.none')} options={roles.filter((r) => r.id !== id).map((r) => ({ value: r.id, label: r.label }))} onValueChange={(v) => patch({ parentRoleId: v || null })} />}
            </Field>
            <div className="grid grid-cols-2 gap-2">
              {all.map(([k, l]) => <Checkbox key={k} disabled={!editable} checked={draft[k]} onCheckedChange={(v) => patch({ [k]: v === true })} label={t(`roles.all.${l}`)} />)}
              <Checkbox disabled={!editable} checked={draft.accessAllProgrammes} onCheckedChange={(v) => patch({ accessAllProgrammes: v === true })} label={t('roles.allProgrammes')} />
              <Checkbox disabled={!editable} checked={draft.canUpdateSettings} onCheckedChange={(v) => patch({ canUpdateSettings: v === true })} label={t('roles.updateSettings')} />
            </div>
            <section className="flex flex-col gap-2 border-t border-divider pt-4">
              <h3 className="m-0 text-sm font-semibold">{t('roles.flags')}</h3>
              <div className="grid grid-cols-2 gap-2">
                {flagNames.map((f) => (
                  <Checkbox key={f} disabled={!editable} label={f} checked={draft.flags.includes(f)} onCheckedChange={(v) => setFlag(f, v === true)} />
                ))}
              </div>
            </section>
            <section className="flex flex-col gap-2 border-t border-divider pt-4">
              <h3 className="m-0 text-sm font-semibold">{t('roles.rules')}</h3>
              <RuleBuilder role={draft} objects={objects} />
            </section>
            <section className="flex flex-col gap-2 border-t border-divider pt-4">
              <p className="m-0 text-sm text-slate">{tw('deleteHelp')}</p>
              <div><Button variant="danger" disabled={!editable || draft.isDefault} onClick={async () => { if (await confirm({ title: tw('deleteConfirm', { name: draft.label }), danger: true })) remove.mutate(); }}>{tw('delete')}</Button></div>
            </section>
          </div>
        </Surface>
      )}
    </div>
  );
}

function flatten(nodes: Node[], depth = 0): (Node & { depth: number })[] {
  return nodes.flatMap((n) => [{ ...n, depth }, ...flatten(n.children, depth + 1)]);
}

export function RolesPage({ initialId = null }: { initialId?: string | null }) {
  const t = useTranslations('access');
  const tw = useTranslations('wsettings.roles');
  const roles = useData<Role[]>('/roles');
  const tree = useData<Node[]>('/roles/hierarchy');
  const flags = useData<string[]>('/roles/flags');
  const objects = useData<ObjectMeta[]>('/metadata/objects');
  const [selected, setSelected] = useState<string | null>(initialId);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [saver, setSaver] = useState<Saver | null>(null);
  const create = useAction(async () => { const r = await api.post<{ data: Role }>('/roles', { label: name }); setSelected(r.data.id); }, () => { setName(''); setAdding(false); });
  const list = flatten(tree.data ?? []);
  const current = list.find((n) => n.id === selected);
  useEffect(() => { if (!selected && list[0]) setSelected(list[0].id); }, [selected, list]);
  const describe = (id: string) => roles.data?.find((r) => r.id === id);

  return (
    <SettingsPage wide title={t('roles.title')} description={tw('subtitle')}>
      <div className="flex gap-6 max-lg:flex-col">
        <nav aria-label={t('roles.hierarchy')} className="flex w-[248px] shrink-0 flex-col gap-2 max-lg:w-full">
          <span className="px-1 pb-0.5 text-[12px] font-semibold tracking-[0.06em] text-slate">{tw('rolesCount', { count: list.length })}</span>
          {list.map((n) => {
            const r = describe(n.id);
            const on = selected === n.id;
            return (
              <button
                key={n.id}
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => setSelected(n.id)}
                style={{ marginLeft: n.depth * 12 }}
                className={cn('flex flex-col gap-0.5 rounded-card px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-surface shadow-[0_0_0_1px_var(--k-ring)]' : 'hover:bg-surface/60')}
              >
                <span className="flex items-center gap-2">
                  <span className="flex-1 truncate text-[14px] font-semibold">{n.label}</span>
                  {r && !r.isEditable ? <LockIcon size={12} aria-label={t('roles.builtIn')} className="text-slate" /> : null}
                  <span className="text-[13px] tabular-nums text-slate">{n.memberCount}</span>
                </span>
                {r?.description ? <span className="line-clamp-2 text-[12px] leading-snug text-slate">{r.description}</span> : null}
              </button>
            );
          })}
          {adding ? (
            <div className="flex gap-1 pt-2">
              <Input autoFocus aria-label={t('roles.newRole')} placeholder={t('roles.newRole')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name) create.mutate(); if (e.key === 'Escape') setAdding(false); }} />
              <Button disabled={!name} onClick={() => create.mutate()}>{t('roles.add')}</Button>
            </div>
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-2 px-4 pt-2 text-left text-[14px] font-medium text-slate-strong hover:text-ink"><PlusIcon size={14} aria-hidden />{tw('newRole')}</button>
          )}
        </nav>
        {selected && roles.data && objects.data && flags.data
          ? <RoleEditor key={selected} id={selected} role={current} roles={roles.data} objects={objects.data} flagNames={flags.data} onDeleted={() => setSelected(null)} onDuplicated={setSelected} register={setSaver} />
          : <p className="text-slate">{t('roles.pick')}</p>}
      </div>
      <SaveBar dirty={!!saver?.dirty} saving={saver?.pending} onSave={() => saver?.run()} onDiscard={() => saver?.discard()} summary={saver?.summary} />
    </SettingsPage>
  );
}

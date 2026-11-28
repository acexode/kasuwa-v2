'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Checkbox, cn, CloseIcon, Field, Input, LockIcon, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '../chrome';
import { useAction, useData, type Role } from '../security/use-s1';
import { AssignmentTab } from './assignment-tab';
import { FieldPermissionsEditor, type FieldPerm } from './field-permissions';
import { RuleBuilder, type RuleObject } from './rule-builder';

type ObjectMeta = RuleObject;
type ObjPerm = { objectId: string; canRead: boolean | null; canCreate: boolean | null; canUpdate: boolean | null; canSoftDelete: boolean | null; canDestroy: boolean | null };
type RoleDetail = Role & { objectPermissions: ObjPerm[]; fieldPermissions?: FieldPerm[] };
type Node = { id: string; label: string; memberCount: number; children: Node[] };
const ACTIONS = ['canRead', 'canCreate', 'canUpdate', 'canSoftDelete', 'canDestroy'] as const;

type Saver = { run: () => void; pending: boolean };
type OpenFields = { objectId: string } | null;

const SCOPE_CLS = 'inline-flex items-center gap-1.5 text-[13px]';

/** One cell of the matrix: allowed (all records), denied, or inherited from the role defaults. */
function Cell({ v, disabled, label, onClick, t }: { v: boolean | null; disabled: boolean; label: string; onClick: () => void; t: (k: string) => string }) {
  return (
    <button type="button" disabled={disabled} aria-label={label} onClick={onClick} className="flex h-[38px] w-full items-center px-3 text-left hover:bg-seg-track disabled:cursor-default disabled:hover:bg-transparent">
      {v === true && <span className={SCOPE_CLS}><span aria-hidden className="size-2 rounded-full bg-fg" />{t('cell.all')}</span>}
      {v === false && <span className={cn(SCOPE_CLS, 'text-text-disabled')}>—</span>}
      {v === null && <span className={cn(SCOPE_CLS, 'text-slate')}><span aria-hidden className="size-2 rounded-full shadow-[inset_0_0_0_1.5px_var(--k-slate)]" />{t('cell.inherit')}</span>}
    </button>
  );
}

function RoleEditor({ id, role, roles, objects, flagNames, onDeleted, register, openFields }: { id: string; role: Node | undefined; roles: Role[]; objects: ObjectMeta[]; flagNames: string[]; onDeleted: () => void; register: (s: Saver | null) => void; openFields: (o: OpenFields, value?: FieldPerm[], set?: (n: FieldPerm[]) => void, disabled?: boolean) => void }) {
  const t = useTranslations('access');
  const tw = useTranslations('wsettings.roles');
  const detail = useData<RoleDetail>(`/roles/${id}`);
  const [draft, setDraft] = useState<RoleDetail | null>(null);
  const [tab, setTab] = useState<'permissions' | 'assignment' | 'settings'>('permissions');
  useEffect(() => { if (detail.data) setDraft(detail.data); }, [detail.data]);
  const save = useAction(async () => {
    if (!draft) return;
    const { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId } = draft;
    await api.patch(`/roles/${id}`, { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId });
    await api.put(`/roles/${id}/flags`, { flags: draft.flags });
    await api.put(`/roles/${id}/object-permissions`, draft.objectPermissions);
    await api.put(`/roles/${id}/field-permissions`, draft.fieldPermissions ?? []);
  }, () => notify.success(t('saved')));
  const saveRef = useRef(save);
  saveRef.current = save;
  const editable = draft?.isEditable ?? false;
  useEffect(() => {
    register(editable ? { run: () => saveRef.current.mutate(), pending: save.isPending } : null);
    return () => register(null);
  }, [editable, save.isPending, register]);
  const confirm = useConfirm();
  const remove = useAction(() => api.delete(`/roles/${id}`), onDeleted);
  if (!draft) return null;
  const patch = (p: Partial<RoleDetail>) => setDraft({ ...draft, ...p });
  const perm = (objectId: string): ObjPerm => draft.objectPermissions.find((p) => p.objectId === objectId) ?? { objectId, canRead: null, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null };
  const setPerm = (objectId: string, key: (typeof ACTIONS)[number], v: boolean | null) =>
    patch({ objectPermissions: [...draft.objectPermissions.filter((p) => p.objectId !== objectId), { ...perm(objectId), [key]: v }] });
  const setColumn = (key: (typeof ACTIONS)[number], v: boolean | null) => patch({ objectPermissions: objects.map((o) => ({ ...perm(o.id), [key]: v })) });
  const cycle = (v: boolean | null) => (v === null ? true : v ? false : null);
  const columnState = (key: (typeof ACTIONS)[number]) => objects.length > 0 && objects.every((o) => perm(o.id)[key] === true);
  const all = [['canReadAll', 'read'], ['canCreateAll', 'create'], ['canUpdateAll', 'update'], ['canSoftDeleteAll', 'delete'], ['canDestroyAll', 'destroy']] as const;
  const hasOverrides = (o: ObjectMeta) => (draft.fieldPermissions ?? []).some((f) => o.fields?.some((x) => x.id === f.fieldId));
  const tc = (k: string) => t(`roles.${k}`);
  const tabs = [['permissions', tw('permissions')], ['assignment', `${tw('assignment')}${role ? ` ${role.memberCount}` : ''}`], ['settings', tw('settings')]] as const;
  const cols = 'grid-cols-[minmax(130px,1.4fr)_repeat(5,minmax(78px,1fr))_36px]';

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="m-0 text-xl font-semibold">{draft.label}</h2>
        <span className="text-[13px] text-slate">{tw('summary', { count: role?.memberCount ?? 0 })}</span>
      </div>
      {!editable && <p className="m-0 text-sm text-slate">{t('roles.builtIn')}</p>}
      <div role="tablist" className="flex gap-[22px] border-b border-divider">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('inline-flex h-10 items-center text-sm whitespace-nowrap', tab === k ? 'font-semibold text-fg shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}>{label}</button>
        ))}
      </div>

      {tab === 'permissions' && (
        <div className="flex flex-col gap-3">
          <div role="grid" aria-label={t('roles.objects')} className="overflow-x-auto rounded-control shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <div role="row" className={`grid ${cols} items-center border-b border-ring bg-field text-xs font-medium tracking-[0.06em] text-slate`}>
              <span className="px-3 py-3">{t('roles.object').toUpperCase()}</span>
              {ACTIONS.map((a) => (
                <label key={a} className="flex items-center gap-1.5 px-3 py-3">
                  <input type="checkbox" disabled={!editable} checked={columnState(a)} onChange={(e) => setColumn(a, e.target.checked ? true : null)} aria-label={t('roles.setColumn', { action: t(`roles.actions.${a}`) })} className="size-3.5 accent-jade" />
                  {t(`roles.actions.${a}`).toUpperCase()}
                </label>
              ))}
              <span />
            </div>
            {objects.map((o) => (
              <div key={o.id} role="row" className={`grid ${cols} items-center border-b border-divider text-[13.5px] last:border-b-0`}>
                <span className="px-3 font-semibold">{o.labelPlural}</span>
                {ACTIONS.map((a) => (
                  <Cell key={a} v={perm(o.id)[a]} disabled={!editable} label={`${o.labelPlural} ${a}`} onClick={() => setPerm(o.id, a, cycle(perm(o.id)[a]))} t={tc} />
                ))}
                <button type="button" aria-label={t('roles.fieldOverrides', { object: o.labelPlural })} onClick={() => openFields({ objectId: o.id }, draft.fieldPermissions ?? [], (fieldPermissions) => patch({ fieldPermissions }), !editable)}
                  className={cn('flex h-[38px] items-center justify-center', hasOverrides(o) ? 'text-jade-text' : 'text-text-disabled hover:text-slate')}>
                  <LockIcon size={14} />
                </button>
              </div>
            ))}
          </div>
          <p className="m-0 text-[13px] text-slate-strong">{t('roles.legend')}</p>
          <p className="m-0 text-[13px] text-slate-strong">{t('roles.matrixHelp')}</p>
        </div>
      )}

      {tab === 'assignment' && <AssignmentTab roleId={id} />}

      {tab === 'settings' && (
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
                <Checkbox key={f} disabled={!editable} label={f} checked={draft.flags.includes(f)} onCheckedChange={(v) => patch({ flags: v === true ? [...draft.flags, f] : draft.flags.filter((x) => x !== f) })} />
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
  const [panel, setPanel] = useState<{ objectId: string; value: FieldPerm[]; set: (n: FieldPerm[]) => void; disabled: boolean } | null>(null);
  const create = useAction(async () => { const r = await api.post<{ data: Role }>('/roles', { label: name }); setSelected(r.data.id); }, () => { setName(''); setAdding(false); });
  const list = flatten(tree.data ?? []);
  const current = list.find((n) => n.id === selected);
  useEffect(() => { if (!selected && list[0]) setSelected(list[0].id); }, [selected, list]);
  const panelObject = panel ? (objects.data ?? []).find((o) => o.id === panel.objectId) : undefined;

  return (
    <SettingsPage
      wide
      title={t('roles.title')}
      description={tw('subtitle')}
      actions={
        <Button variant="primary" disabled={!saver} loading={saver?.pending} onClick={() => saver?.run()} className="!h-10 !rounded-control">
          {tw('saveChanges')}
          <span aria-hidden className="font-mono text-[11px] font-medium text-fg-on-primary/70">⌘S</span>
        </Button>
      }
    >
      <div className="flex gap-6 max-lg:flex-col">
        <nav aria-label={t('roles.hierarchy')} className="flex w-[160px] shrink-0 flex-col gap-0.5 max-lg:w-full">
          <span className="px-2.5 pb-2 pt-1 text-[11px] font-semibold tracking-[0.08em] text-slate">{tw('rolesCount', { count: list.length })}</span>
          {list.map((n) => (
            <button
              key={n.id}
              type="button"
              aria-current={selected === n.id ? 'true' : undefined}
              onClick={() => setSelected(n.id)}
              style={{ paddingLeft: 10 + n.depth * 14 }}
              className={cn('flex h-[38px] items-center pr-2.5 text-left text-sm', selected === n.id ? 'bg-jade-tint font-semibold text-fg shadow-[inset_2px_0_0_var(--k-jade)]' : 'text-slate-strong hover:bg-seg-track')}
            >
              <span className="flex-1 truncate">{n.label}</span>
              <span className="text-[13px] font-normal tabular-nums text-slate">{n.memberCount}</span>
            </button>
          ))}
          {adding ? (
            <div className="flex gap-1 pt-2">
              <Input autoFocus aria-label={t('roles.newRole')} placeholder={t('roles.newRole')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name) create.mutate(); if (e.key === 'Escape') setAdding(false); }} />
              <Button disabled={!name} onClick={() => create.mutate()}>{t('roles.add')}</Button>
            </div>
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="px-2.5 pt-3 text-left text-sm font-semibold text-jade-text">+ {tw('newRole')}</button>
          )}
        </nav>
        {selected && roles.data && objects.data && flags.data
          ? <RoleEditor key={selected} id={selected} role={current} roles={roles.data} objects={objects.data} flagNames={flags.data} onDeleted={() => setSelected(null)} register={setSaver}
              openFields={(o, value, set, disabled) => setPanel(o ? { objectId: o.objectId, value: value ?? [], set: set ?? (() => undefined), disabled: !!disabled } : null)} />
          : <p className="text-slate">{t('roles.pick')}</p>}
        {panel && panelObject && (
          <aside aria-label={tw('fieldOverrides')} className="flex w-[360px] shrink-0 flex-col gap-3 border-l border-divider pl-6 max-lg:w-full max-lg:border-l-0 max-lg:pl-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{tw('fieldOverrides')}</span>
                <h3 className="m-0 text-lg font-semibold">{panelObject.labelPlural}{current ? ` · ${current.label}` : ''}</h3>
              </div>
              <Button variant="ghost" size="sm" aria-label={tw('closePanel')} onClick={() => setPanel(null)} className="!size-7 !px-0"><CloseIcon size={14} /></Button>
            </div>
            <FieldPermissionsEditor objects={[panelObject]} value={panel.value} disabled={panel.disabled} onChange={(n) => { panel.set(n); setPanel({ ...panel, value: n }); }} />
          </aside>
        )}
      </div>
    </SettingsPage>
  );
}

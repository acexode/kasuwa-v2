'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Checkbox, Field, Input, Select, Tabs } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useAction, useData, type Role } from '../security/use-s1';
import { AssignmentTab } from './assignment-tab';
import { FieldPermissionsEditor, type FieldPerm } from './field-permissions';
import { RuleBuilder, type RuleObject } from './rule-builder';

type ObjectMeta = RuleObject;
type ObjPerm = { objectId: string; canRead: boolean | null; canCreate: boolean | null; canUpdate: boolean | null; canSoftDelete: boolean | null; canDestroy: boolean | null };
type RoleDetail = Role & { objectPermissions: ObjPerm[]; fieldPermissions?: FieldPerm[] };
type Node = { id: string; label: string; memberCount: number; children: Node[] };
const ACTIONS = ['canRead', 'canCreate', 'canUpdate', 'canSoftDelete', 'canDestroy'] as const;

function RoleEditor({ id, roles, objects, flagNames, onDeleted }: { id: string; roles: Role[]; objects: ObjectMeta[]; flagNames: string[]; onDeleted: () => void }) {
  const t = useTranslations('access');
  const tw = useTranslations('wsettings.roles');
  const detail = useData<RoleDetail>(`/roles/${id}`);
  const [draft, setDraft] = useState<RoleDetail | null>(null);
  useEffect(() => { if (detail.data) setDraft(detail.data); }, [detail.data]);
  const save = useAction(async () => {
    if (!draft) return;
    const { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId } = draft;
    await api.patch(`/roles/${id}`, { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId });
    await api.put(`/roles/${id}/flags`, { flags: draft.flags });
    await api.put(`/roles/${id}/object-permissions`, draft.objectPermissions);
    await api.put(`/roles/${id}/field-permissions`, draft.fieldPermissions ?? []);
  }, () => notify.success(t('saved')));
  const confirm = useConfirm();
  const remove = useAction(() => api.delete(`/roles/${id}`), onDeleted);
  if (!draft) return null;
  const editable = draft.isEditable;
  const patch = (p: Partial<RoleDetail>) => setDraft({ ...draft, ...p });
  const perm = (objectId: string): ObjPerm => draft.objectPermissions.find((p) => p.objectId === objectId) ?? { objectId, canRead: null, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null };
  const setPerm = (objectId: string, key: (typeof ACTIONS)[number], v: boolean | null) =>
    patch({ objectPermissions: [...draft.objectPermissions.filter((p) => p.objectId !== objectId), { ...perm(objectId), [key]: v }] });
  const cycle = (v: boolean | null) => (v === null ? true : v ? false : null);
  const all = [['canReadAll', 'read'], ['canCreateAll', 'create'], ['canUpdateAll', 'update'], ['canSoftDeleteAll', 'delete'], ['canDestroyAll', 'destroy']] as const;

  return (
    <Card className="flex flex-col gap-4">
      {!editable && <p className="text-sm text-fg-muted">{t('roles.builtIn')}</p>}
      <Tabs defaultValue="general" items={[
        { value: 'general', label: t('roles.general'), content: (
          <div className="flex flex-col gap-3 pt-3">
            <Field label={t('roles.label')}>{(i) => <Input id={i} disabled={!editable} value={draft.label} onChange={(e) => patch({ label: e.target.value })} />}</Field>
            <Field label={t('roles.parent')} hint={t('roles.parentHint')}>
              {(i) => <Select id={i} value={draft.parentRoleId ?? ''} placeholder={t('roles.none')} options={roles.filter((r) => r.id !== id).map((r) => ({ value: r.id, label: r.label }))} onValueChange={(v) => patch({ parentRoleId: v || null })} />}
            </Field>
            <div className="grid grid-cols-2 gap-2">
              {all.map(([k, l]) => <Checkbox key={k} disabled={!editable} checked={draft[k]} onCheckedChange={(v) => patch({ [k]: v === true })} label={t(`roles.all.${l}`)} />)}
              <Checkbox disabled={!editable} checked={draft.accessAllProgrammes} onCheckedChange={(v) => patch({ accessAllProgrammes: v === true })} label={t('roles.allProgrammes')} />
              <Checkbox disabled={!editable} checked={draft.canUpdateSettings} onCheckedChange={(v) => patch({ canUpdateSettings: v === true })} label={t('roles.updateSettings')} />
            </div>
          </div>) },
        { value: 'flags', label: t('roles.flags'), content: (
          <div className="grid grid-cols-2 gap-2 pt-3">
            {flagNames.map((f) => (
              <Checkbox key={f} disabled={!editable} label={f} checked={draft.flags.includes(f)}
                onCheckedChange={(v) => patch({ flags: v === true ? [...draft.flags, f] : draft.flags.filter((x) => x !== f) })} />
            ))}
          </div>) },
        { value: 'objects', label: t('roles.objects'), content: (
          <div className="overflow-x-auto pt-3">
            <p className="mb-2 text-sm text-fg-muted">{t('roles.matrixHelp')}</p>
            <table className="w-full text-sm">
              <thead><tr><th className="text-left">{t('roles.object')}</th>{ACTIONS.map((a) => <th key={a}>{t(`roles.actions.${a}`)}</th>)}</tr></thead>
              <tbody>
                {objects.map((o) => (
                  <tr key={o.id}>
                    <td className="py-1">{o.labelPlural}</td>
                    {ACTIONS.map((a) => {
                      const v = perm(o.id)[a];
                      return (
                        <td key={a} className="text-center">
                          <button type="button" disabled={!editable} aria-label={`${o.labelPlural} ${a}`} className="h-6 w-8 rounded border border-border"
                            onClick={() => setPerm(o.id, a, cycle(v))}>{v === null ? '·' : v ? '✓' : '✕'}</button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>) },
        { value: 'fields', label: t('roles.fields'), content: <FieldPermissionsEditor objects={objects} value={draft.fieldPermissions ?? []} disabled={!editable} onChange={(fieldPermissions) => patch({ fieldPermissions })} /> },
        { value: 'rules', label: t('roles.rules'), content: <div className="pt-3"><RuleBuilder role={draft} objects={objects} /></div> },
        { value: 'assignment', label: tw('assignment'), content: <AssignmentTab roleId={id} /> },
        { value: 'settings', label: tw('settings'), content: (
          <div className="flex flex-col gap-2 pt-3">
            <p className="text-sm text-fg-muted">{tw('deleteHelp')}</p>
            <div><Button variant="danger" disabled={!editable || draft.isDefault} onClick={async () => { if (await confirm({ title: tw('deleteConfirm', { name: draft.label }), danger: true })) remove.mutate(); }}>{tw('delete')}</Button></div>
          </div>) },
      ]} />
      {editable && <div><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{t('save')}</Button></div>}
    </Card>
  );
}

function Tree({ nodes, selected, onSelect, depth = 0 }: { nodes: Node[]; selected: string | null; onSelect: (id: string) => void; depth?: number }) {
  return (
    <ul>
      {nodes.map((n) => (
        <li key={n.id}>
          <button type="button" onClick={() => onSelect(n.id)} style={{ paddingLeft: depth * 16 + 8 }}
            className={`w-full rounded px-2 py-1 text-left ${selected === n.id ? 'bg-primary/10 font-medium' : 'hover:bg-surface-sunken'}`}>
            {n.label} <span className="text-xs text-fg-muted">({n.memberCount})</span>
          </button>
          {n.children.length > 0 && <Tree nodes={n.children} selected={selected} onSelect={onSelect} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

export function RolesPage({ initialId = null }: { initialId?: string | null }) {
  const t = useTranslations('access');
  const roles = useData<Role[]>('/roles');
  const tree = useData<Node[]>('/roles/hierarchy');
  const flags = useData<string[]>('/roles/flags');
  const objects = useData<ObjectMeta[]>('/metadata/objects');
  const [selected, setSelected] = useState<string | null>(initialId);
  const [name, setName] = useState('');
  const create = useAction(async () => { const r = await api.post<{ data: Role }>('/roles', { label: name }); setSelected(r.data.id); }, () => setName(''));
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('roles.title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('roles.title')}</h1>
      <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
        <Card className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-fg-muted">{t('roles.hierarchy')}</h2>
          <Tree nodes={tree.data ?? []} selected={selected} onSelect={setSelected} />
          <div className="flex gap-1">
            <Input placeholder={t('roles.newRole')} value={name} onChange={(e) => setName(e.target.value)} />
            <Button disabled={!name} onClick={() => create.mutate()}>{t('roles.add')}</Button>
          </div>
        </Card>
        {selected && roles.data && objects.data && flags.data
          ? <RoleEditor key={selected} id={selected} roles={roles.data} objects={objects.data} flagNames={flags.data} onDeleted={() => setSelected(null)} />
          : <Card className="text-fg-muted">{t('roles.pick')}</Card>}
      </div>
    </div>
  );
}

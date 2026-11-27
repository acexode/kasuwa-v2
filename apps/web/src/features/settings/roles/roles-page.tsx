'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Checkbox, Field, Input, Select, Tabs } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useAction, useData, type Role } from '../security/use-s1';

type ObjectMeta = { id: string; apiName: string; labelPlural: string; fields?: { id: string; apiName: string; label: string }[] };
type ObjPerm = { objectId: string; canRead: boolean | null; canCreate: boolean | null; canUpdate: boolean | null; canSoftDelete: boolean | null; canDestroy: boolean | null };
type RoleDetail = Role & { objectPermissions: ObjPerm[] };
type Node = { id: string; label: string; memberCount: number; children: Node[] };
const ACTIONS = ['canRead', 'canCreate', 'canUpdate', 'canSoftDelete', 'canDestroy'] as const;

// A rule row: field op value|ref. Rows are combined with AND or OR (one level; deeper trees are API-only for now).
type Row = { field: string; op: string; kind: 'value' | 'ref'; value: string };
const OPS = ['eq', 'neq', 'in', 'gt', 'lt', 'contains', 'isNull', 'isNotNull'];
const REFS = ['currentMember.id', 'currentMember.userId', 'currentMember.teamIds', 'currentMember.programmeIds'];

function toPredicate(rows: Row[], join: 'and' | 'or') {
  const leaves = rows.filter((r) => r.field).map((r) => {
    if (r.op === 'isNull' || r.op === 'isNotNull') return { field: r.field, op: r.op };
    if (r.kind === 'ref') return { field: r.field, op: r.op, ref: r.value };
    return { field: r.field, op: r.op, value: r.op === 'in' ? r.value.split(',').map((s) => s.trim()) : Number.isNaN(Number(r.value)) || r.value === '' ? r.value : Number(r.value) };
  });
  return leaves.length === 1 ? leaves[0] : { [join]: leaves };
}

function RuleBuilder({ role, objects }: { role: Role; objects: ObjectMeta[] }) {
  const t = useTranslations('access');
  const [objectId, setObjectId] = useState(objects[0]?.id ?? '');
  const [rows, setRows] = useState<Row[]>([{ field: 'ownerId', op: 'eq', kind: 'ref', value: 'currentMember.id' }]);
  const [join, setJoin] = useState<'and' | 'or'>('and');
  const rules = useData<{ id: string; roleId: string; objectId: string }[]>('/access/rules');
  const obj = objects.find((o) => o.id === objectId);
  const fieldOptions = (obj?.fields ?? []).map((f) => ({ value: f.apiName, label: f.label }));
  const save = useAction(() => api.put('/access/rules', { roleId: role.id, objectId, predicate: toPredicate(rows, join) }), () => notify.success(t('saved')));
  const del = useAction((id: string) => api.delete(`/access/rules/${id}`));
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const mine = (rules.data ?? []).filter((r) => r.roleId === role.id);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{t('roles.rulesHelp')}</p>
      {mine.map((r) => (
        <div key={r.id} className="flex items-center justify-between rounded-md bg-surface-sunken p-2 text-sm">
          <span>{objects.find((o) => o.id === r.objectId)?.labelPlural ?? r.objectId}</span>
          <Button size="sm" variant="ghost" onClick={() => del.mutate(r.id)}>{t('roles.removeRule')}</Button>
        </div>
      ))}
      <Field label={t('roles.object')}>{(id) => <Select id={id} value={objectId} options={objects.map((o) => ({ value: o.id, label: o.labelPlural }))} onValueChange={setObjectId} />}</Field>
      <Select value={join} options={[{ value: 'and', label: t('roles.matchAll') }, { value: 'or', label: t('roles.matchAny') }]} onValueChange={(v) => setJoin(v as 'and' | 'or')} />
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <Select className="w-40" value={r.field} placeholder={t('roles.field')} options={fieldOptions} onValueChange={(v) => set(i, { field: v })} />
          <Select className="w-32" value={r.op} options={OPS.map((o) => ({ value: o, label: t(`roles.ops.${o}`) }))} onValueChange={(v) => set(i, { op: v })} />
          <Select className="w-32" value={r.kind} options={[{ value: 'value', label: t('roles.literal') }, { value: 'ref', label: t('roles.currentMember') }]} onValueChange={(v) => set(i, { kind: v as Row['kind'], value: v === 'ref' ? REFS[0]! : '' })} />
          {r.kind === 'ref'
            ? <Select className="w-48" value={r.value} options={REFS.map((x) => ({ value: x, label: x }))} onValueChange={(v) => set(i, { value: v })} />
            : <Input className="w-48" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />}
          <Button size="sm" variant="ghost" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>×</Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setRows((rs) => [...rs, { field: '', op: 'eq', kind: 'value', value: '' }])}>{t('roles.addCondition')}</Button>
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} disabled={!objectId || rows.every((r) => !r.field)}>{t('roles.saveRule')}</Button>
      </div>
    </div>
  );
}

function RoleEditor({ id, roles, objects, flagNames }: { id: string; roles: Role[]; objects: ObjectMeta[]; flagNames: string[] }) {
  const t = useTranslations('access');
  const detail = useData<RoleDetail>(`/roles/${id}`);
  const [draft, setDraft] = useState<RoleDetail | null>(null);
  useEffect(() => { if (detail.data) setDraft(detail.data); }, [detail.data]);
  const save = useAction(async () => {
    if (!draft) return;
    const { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId } = draft;
    await api.patch(`/roles/${id}`, { label, description, canReadAll, canCreateAll, canUpdateAll, canSoftDeleteAll, canDestroyAll, canUpdateSettings, accessAllProgrammes, isDefault, parentRoleId });
    await api.put(`/roles/${id}/flags`, { flags: draft.flags });
    await api.put(`/roles/${id}/object-permissions`, draft.objectPermissions);
  }, () => notify.success(t('saved')));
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
        { value: 'rules', label: t('roles.rules'), content: <div className="pt-3"><RuleBuilder role={draft} objects={objects} /></div> },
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

export function RolesPage() {
  const t = useTranslations('access');
  const roles = useData<Role[]>('/roles');
  const tree = useData<Node[]>('/roles/hierarchy');
  const flags = useData<string[]>('/roles/flags');
  const objects = useData<ObjectMeta[]>('/metadata/objects');
  const [selected, setSelected] = useState<string | null>(null);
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
          ? <RoleEditor key={selected} id={selected} roles={roles.data} objects={objects.data} flagNames={flags.data} />
          : <Card className="text-fg-muted">{t('roles.pick')}</Card>}
      </div>
    </div>
  );
}

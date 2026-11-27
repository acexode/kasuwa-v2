'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, Checkbox, Field, Input, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useAction, useData, type Role } from '../security/use-s1';
import {
  fromPredicate, mapItem, MAX_RULE_DEPTH, newGroup, newLeaf, predicateDepth, RULE_OPS, RULE_REFS, toPredicate,
  type Predicate, type RuleGroup, type RuleItem, type RuleLeaf,
} from './rule-tree';

export type RuleObject = { id: string; apiName: string; labelPlural: string; fields?: { id: string; apiName: string; label: string }[] };
type SavedRule = { id: string; roleId: string; objectId: string; predicate: Predicate };
type FieldOption = { value: string; label: string };
type Update = (fn: (root: RuleGroup) => RuleGroup) => void;

function LeafRow({ leaf, fields, onPatch, onRemove }: { leaf: RuleLeaf; fields: FieldOption[]; onPatch: (p: Partial<RuleLeaf>) => void; onRemove: () => void }) {
  const t = useTranslations('access.roles');
  const noValue = leaf.op === 'isNull' || leaf.op === 'isNotNull';
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="rule-leaf">
      <Select className="w-40" aria-label={t('field')} value={leaf.field} placeholder={t('field')} options={fields} onValueChange={(v) => onPatch({ field: v })} />
      <Select className="w-36" aria-label={t('operator')} value={leaf.op} options={RULE_OPS.map((o) => ({ value: o, label: t(`ops.${o}`) }))} onValueChange={(v) => onPatch({ op: v })} />
      {!noValue && (
        <>
          <Select className="w-32" aria-label={t('compareTo')} value={leaf.source} options={[{ value: 'value', label: t('literal') }, { value: 'ref', label: t('currentMember') }]}
            onValueChange={(v) => onPatch({ source: v as RuleLeaf['source'], value: v === 'ref' ? RULE_REFS[0] : '' })} />
          {leaf.source === 'ref'
            ? <Select className="w-48" aria-label={t('currentMember')} value={leaf.value} options={RULE_REFS.map((x) => ({ value: x, label: x }))} onValueChange={(v) => onPatch({ value: v })} />
            : <Input className="w-48" aria-label={t('literal')} value={leaf.value} onChange={(e) => onPatch({ value: e.target.value })} />}
        </>
      )}
      <Button size="sm" variant="ghost" aria-label={t('removeCondition')} onClick={onRemove}>×</Button>
    </div>
  );
}

function GroupBox({ group, fields, depth, isRoot, onChange }: { group: RuleGroup; fields: FieldOption[]; depth: number; isRoot: boolean; onChange: Update }) {
  const t = useTranslations('access.roles');
  const update = (id: string, fn: (i: RuleItem) => RuleItem | null) => onChange((root) => mapItem(root, id, fn));
  const asGroup = (g: RuleItem) => g as RuleGroup;
  // A nested group adds up to two levels (a negated group is `not` + `and/or`).
  const canNest = depth < MAX_RULE_DEPTH - 2;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2" data-testid="rule-group">
      <div className="flex flex-wrap items-center gap-3">
        <Select className="w-52" aria-label={t('groupJoin')} value={group.join} options={[{ value: 'and', label: t('matchAll') }, { value: 'or', label: t('matchAny') }]}
          onValueChange={(v) => update(group.id, (g) => ({ ...asGroup(g), join: v as 'and' | 'or' }))} />
        <Checkbox checked={group.negate} label={t('negate')} onCheckedChange={(v) => update(group.id, (g) => ({ ...asGroup(g), negate: v === true }))} />
        {!isRoot && <Button size="sm" variant="ghost" onClick={() => update(group.id, () => null)}>{t('removeGroup')}</Button>}
      </div>
      <div className="flex flex-col gap-2 border-l-2 border-border pl-3">
        {group.children.map((c) =>
          c.kind === 'leaf'
            ? <LeafRow key={c.id} leaf={c} fields={fields} onPatch={(p) => update(c.id, (l) => ({ ...(l as RuleLeaf), ...p }))} onRemove={() => update(c.id, () => null)} />
            : <GroupBox key={c.id} group={c} fields={fields} depth={depth + 1} isRoot={false} onChange={onChange} />)}
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => update(group.id, (g) => ({ ...asGroup(g), children: [...asGroup(g).children, newLeaf()] }))}>{t('addCondition')}</Button>
        {canNest && (
          <Button size="sm" variant="secondary"
            onClick={() => update(group.id, (g) => ({ ...asGroup(g), children: [...asGroup(g).children, newGroup([newLeaf()], { join: asGroup(g).join === 'and' ? 'or' : 'and' })] }))}>
            {t('addGroup')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Nested AND / OR / NOT editor for one rule's predicate. */
export function RuleTreeEditor({ root, fields, onChange }: { root: RuleGroup; fields: FieldOption[]; onChange: (next: RuleGroup) => void }) {
  return <GroupBox group={root} fields={fields} depth={0} isRoot onChange={(fn) => onChange(fn(root))} />;
}

export function RuleBuilder({ role, objects }: { role: Role; objects: RuleObject[] }) {
  const t = useTranslations('access');
  const [objectId, setObjectId] = useState(objects[0]?.id ?? '');
  const [root, setRoot] = useState<RuleGroup>(() => newGroup([newLeaf({ field: 'ownerId', op: 'eq', source: 'ref', value: 'currentMember.id' })]));
  const rules = useData<SavedRule[]>('/access/rules');
  const obj = objects.find((o) => o.id === objectId);
  const fieldOptions = (obj?.fields ?? []).map((f) => ({ value: f.apiName, label: f.label }));
  const predicate = toPredicate(root);
  const tooDeep = predicateDepth(predicate) > MAX_RULE_DEPTH;
  const save = useAction(() => api.put('/access/rules', { roleId: role.id, objectId, predicate }), () => notify.success(t('saved')));
  const del = useAction((id: string) => api.delete(`/access/rules/${id}`));
  const mine = (rules.data ?? []).filter((r) => r.roleId === role.id);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{t('roles.rulesHelp')}</p>
      {mine.map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-2 rounded-md bg-surface-sunken p-2 text-sm">
          <span className="flex-1">{objects.find((o) => o.id === r.objectId)?.labelPlural ?? r.objectId}</span>
          <Button size="sm" variant="ghost" onClick={() => { setObjectId(r.objectId); setRoot(fromPredicate(r.predicate)); }}>{t('roles.editRule')}</Button>
          <Button size="sm" variant="ghost" onClick={() => del.mutate(r.id)}>{t('roles.removeRule')}</Button>
        </div>
      ))}
      <Field label={t('roles.object')}>{(id) => <Select id={id} value={objectId} options={objects.map((o) => ({ value: o.id, label: o.labelPlural }))} onValueChange={setObjectId} />}</Field>
      <RuleTreeEditor root={root} fields={fieldOptions} onChange={setRoot} />
      {tooDeep && <Banner tone="danger">{t('roles.tooDeep', { max: MAX_RULE_DEPTH })}</Banner>}
      <div>
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} disabled={!objectId || !predicate || tooDeep}>{t('roles.saveRule')}</Button>
      </div>
    </div>
  );
}

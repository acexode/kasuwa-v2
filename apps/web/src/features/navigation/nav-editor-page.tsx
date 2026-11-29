'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Field, IconButton, Input, Select, Skeleton, ArrowDownIcon, ArrowUpIcon, PlusIcon, TrashIcon } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import type { ApiNavNode } from './nav-model';
import { useCreateNavItem, useDeleteNavItem, useNavigationTree, useReorderNav, useUpdateNavItem } from './use-navigation';
import { LoadError } from '@/shell/load-error';

const TYPES = ['OBJECT', 'VIEW', 'RECORD', 'DASHBOARD', 'LINK', 'FOLDER', 'SECTION'] as const;
/** Which target key each item type needs. */
const TARGET_KEY: Record<(typeof TYPES)[number], string | null> = {
  OBJECT: 'objectApiName', VIEW: 'viewId', RECORD: 'recordId', DASHBOARD: 'dashboardId', LINK: 'url', FOLDER: null, SECTION: null,
};

/** Settings > Navigation: edit the workspace menu (tenant items). Personal favourites are managed from record pages. */
export function NavEditorPage() {
  const t = useTranslations('recordPage.nav');
  const tree = useNavigationTree();
  const create = useCreateNavItem();
  const update = useUpdateNavItem();
  const del = useDeleteNavItem();
  const reorder = useReorderNav();
  const [type, setType] = useState<(typeof TYPES)[number]>('LINK');
  const [label, setLabel] = useState('');
  const [target, setTarget] = useState('');
  const [parentId, setParentId] = useState<string>('');

  if (tree.error) return <LoadError error={tree.error} onRetry={() => void tree.refetch()} />;
  if (!tree.data) return <Skeleton className="h-40 w-full" />;

  const containers = tree.data.tenant.filter((n) => n.type === 'FOLDER' || n.type === 'SECTION');
  const move = (siblings: ApiNavNode[], i: number, dir: -1 | 1) => {
    const ids = siblings.map((s) => s.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    reorder.mutate(ids);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const key = TARGET_KEY[type];
    if (!label.trim()) return;
    create.mutate(
      { type, label: label.trim(), scope: 'tenant', parentId: parentId || null, target: key ? { [key]: target.trim() } : {} },
      { onSuccess: () => { setLabel(''); setTarget(''); }, onError: (err) => notify.error(err) },
    );
  };

  const renderLevel = (nodes: ApiNavNode[], depth = 0) => (
    <ul className="flex flex-col gap-1" style={{ paddingLeft: depth * 16 }}>
      {nodes.map((n, i) => (
        <li key={n.id}>
          <div className="flex items-center gap-2 rounded border border-border px-2 py-1">
            <span className="w-20 text-xs uppercase text-fg-subtle">{t(`types.${n.type}`)}</span>
            <Input
              aria-label={t('labelOf', { label: n.label })}
              defaultValue={n.label}
              className="h-7 flex-1"
              onBlur={(e) => e.target.value !== n.label && update.mutate({ id: n.id, patch: { label: e.target.value } })}
            />
            <IconButton size="sm" variant="ghost" label={t('moveUp', { label: n.label })} icon={<ArrowUpIcon size={12} />} disabled={i === 0} onClick={() => move(nodes, i, -1)} />
            <IconButton size="sm" variant="ghost" label={t('moveDown', { label: n.label })} icon={<ArrowDownIcon size={12} />} disabled={i === nodes.length - 1} onClick={() => move(nodes, i, 1)} />
            <IconButton size="sm" variant="ghost" label={t('delete', { label: n.label })} icon={<TrashIcon size={12} />} onClick={() => del.mutate(n.id, { onError: (err) => notify.error(err) })} />
          </div>
          {n.children.length > 0 && renderLevel(n.children, depth + 1)}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-2">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-fg-muted">{t('hint')}</p>
      {tree.data.tenant.length ? renderLevel(tree.data.tenant) : <p className="text-sm text-fg-muted">{t('empty')}</p>}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2 rounded border border-border p-3" aria-label={t('add')}>
        <Field label={t('type')}>
          {(id) => <Select id={id} value={type} onValueChange={(v) => setType(v as (typeof TYPES)[number])} options={TYPES.map((x) => ({ value: x, label: t(`types.${x}`) }))} />}
        </Field>
        <Field label={t('label')}>{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} />}</Field>
        {TARGET_KEY[type] && <Field label={t(`target.${TARGET_KEY[type]}`)}>{(id) => <Input id={id} value={target} onChange={(e) => setTarget(e.target.value)} />}</Field>}
        {containers.length > 0 && (
          <Field label={t('parent')}>
            {(id) => <Select id={id} value={parentId || '_none'} onValueChange={(v) => setParentId(v === '_none' ? '' : v)} options={[{ value: '_none', label: t('topLevel') }, ...containers.map((c) => ({ value: c.id, label: c.label }))]} />}
          </Field>
        )}
        <Button type="submit" leftIcon={<PlusIcon size={14} />} disabled={create.isPending}>{t('add')}</Button>
      </form>
    </div>
  );
}

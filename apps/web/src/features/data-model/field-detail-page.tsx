'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, Card, Skeleton, Tag } from '@kasuwa/ui';
import { SettingsPage } from '@/features/settings/chrome';
import { FieldEditDialog } from './fields-tab';
import { useAdminObjects } from './objects-admin-page';

/** One field of an object: its identity and flags, with the existing edit dialog for changes. */
export function FieldDetailPage({ objectId, fieldId }: { objectId: string; fieldId: string }) {
  const t = useTranslations('dataModel.fieldDetail');
  const objects = useAdminObjects();
  const [editing, setEditing] = useState(false);
  const object = objects.data?.find((o) => o.id === objectId);
  const field = object?.fields.find((f) => f.id === fieldId);
  if (objects.isLoading) return <SettingsPage title={t('title')}><Skeleton className="h-40 w-full" /></SettingsPage>;
  if (!object || !field) return <SettingsPage title={t('title')}><Banner tone="danger">{t('notFound')}</Banner></SettingsPage>;
  const rows: [string, string][] = [
    [t('apiName'), field.apiName], [t('type'), field.type], [t('required'), field.isNullable === false ? t('yes') : t('no')],
    [t('description'), field.description || '-'],
  ];
  if (field.relation?.targetObject) rows.push([t('target'), field.relation.targetObject]);
  return (
    <SettingsPage title={field.label} crumbs={[{ label: t('dataModel'), href: '' }, { label: object.labelPlural, href: `../${object.id}` }]}
      actions={<Button variant="primary" onClick={() => setEditing(true)}>{t('edit')}</Button>}>
      <div className="flex gap-1.5">
        <Tag color={field.isCustom ? 'purple' : 'gray'}>{field.isCustom ? t('custom') : t('standard')}</Tag>
        {field.isSystem ? <Tag color="amber">{t('system')}</Tag> : null}
        {!field.isActive ? <Tag color="red">{t('inactive')}</Tag> : null}
      </div>
      <Card className="divide-y divide-border p-0">
        {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4 p-3"><span className="text-fg-muted">{k}</span><span className="min-w-0 truncate">{v}</span></div>)}
      </Card>
      {(field.options ?? []).length > 0 ? (
        <Card className="flex flex-wrap gap-1.5">{(field.options ?? []).map((o) => <Tag key={o.value}>{o.label}</Tag>)}</Card>
      ) : null}
      {editing ? <FieldEditDialog field={field} objectApiName={object.apiName} onClose={() => setEditing(false)} /> : null}
    </SettingsPage>
  );
}

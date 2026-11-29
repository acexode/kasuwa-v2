'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Select, SkeletonRows, Tabs, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '../chrome';
import { useAction, useData } from '../security/use-s1';

type Layout = { id: string; name: string; type: string; objectId: string | null; roleIds: string[]; programmeIds: string[]; isDefault: boolean; tabs: { id: string; widgets?: unknown[] }[] };
type Obj = { id: string; apiName: string; labelPlural: string };
type View = { id: string; name: string; type: string; visibility?: string; isDefault?: boolean };

function LayoutsPanel({ objects }: { objects: Obj[] }) {
  const t = useTranslations('wsettings.layout');
  const confirm = useConfirm();
  const { tenant } = useParams<{ tenant: string }>();
  const layouts = useData<Layout[]>('/layouts');
  const remove = useAction((id: string) => api.delete(`/layouts/${id}`));
  const byId = new Map(objects.map((o) => [o.id, o]));
  return (
    <div className="flex flex-col gap-3 pt-3">
      <p className="text-sm text-fg-muted">{t('layoutsHelp')}</p>
      <Card className="divide-y divide-border p-0">
        {layouts.isPending && <SkeletonRows count={3} />}
        {(layouts.data ?? []).map((l) => {
          const o = l.objectId ? byId.get(l.objectId) : undefined;
          const targeted = l.roleIds.length + l.programmeIds.length > 0;
          return (
            <div key={l.id} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{l.name}</div>
                <div className="text-sm text-fg-muted">{o?.labelPlural ?? t('noObject')} · {t('tabCount', { n: l.tabs.length })}</div>
              </div>
              <Tag color="gray">{t(`type.${l.type}`)}</Tag>
              {l.isDefault ? <Tag color="green">{t('default')}</Tag> : null}
              <Tag color={targeted ? 'purple' : 'blue'}>{targeted ? t('targeted') : t('everyone')}</Tag>
              {o ? <Link className="text-sm text-accent underline" href={`/${tenant}/objects/${o.apiName}`}>{t('open')}</Link> : null}
              <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: t('deleteLayout', { name: l.name }), danger: true })) remove.mutate(l.id); }}>{t('delete')}</Button>
            </div>
          );
        })}
        {layouts.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('noLayouts')}</div> : null}
      </Card>
    </div>
  );
}

function ViewsPanel({ objects }: { objects: Obj[] }) {
  const t = useTranslations('wsettings.layout');
  const { tenant } = useParams<{ tenant: string }>();
  const [obj, setObj] = useState('');
  const chosen = obj || objects[0]?.apiName || '';
  const views = useData<View[]>(`/views?object=${chosen}`, !!chosen);
  return (
    <div className="flex flex-col gap-3 pt-3">
      <p className="text-sm text-fg-muted">{t('viewsHelp')}</p>
      <Select className="w-64" value={chosen} options={objects.map((o) => ({ value: o.apiName, label: o.labelPlural }))} onValueChange={setObj} aria-label={t('object')} />
      <Card className="divide-y divide-border p-0">
        {(views.data ?? []).map((v) => (
          <div key={v.id} className="flex items-center gap-3 p-3">
            <span className="flex-1 truncate font-medium">{v.name}</span>
            <Tag color="gray">{v.type}</Tag>
            {v.visibility ? <Tag color="blue">{v.visibility}</Tag> : null}
            <Link className="text-sm text-accent underline" href={`/${tenant}/objects/${chosen}?view=${v.id}`}>{t('open')}</Link>
          </div>
        ))}
        {views.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('noViews')}</div> : null}
      </Card>
    </div>
  );
}

/** Layout settings: page layouts, saved views and the navigation editor in one place. */
export function LayoutSettingsPage() {
  const t = useTranslations('wsettings.layout');
  const { tenant } = useParams<{ tenant: string }>();
  const objects = useData<Obj[]>('/metadata/objects');
  const objs = objects.data ?? [];
  return (
    <SettingsPage title={t('title')} description={t('description')} wide>
      <Tabs defaultValue="layouts" items={[
        { value: 'layouts', label: t('tabs.layouts'), content: <LayoutsPanel objects={objs} /> },
        { value: 'views', label: t('tabs.views'), content: <ViewsPanel objects={objs} /> },
        { value: 'navigation', label: t('tabs.navigation'), content: (
          <div className="flex flex-col gap-2 pt-3 text-sm">
            <p className="text-fg-muted">{t('navigationHelp')}</p>
            <div><Link className="text-accent underline" href={`/${tenant}/settings/navigation`}>{t('openNavigation')}</Link></div>
          </div>
        ) },
      ]} />
    </SettingsPage>
  );
}

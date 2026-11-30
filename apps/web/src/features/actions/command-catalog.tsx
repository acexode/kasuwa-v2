'use client';

import { useQuery } from '@tanstack/react-query';
import { FolderOpen, LayoutList, Moon, Undo2 } from 'lucide-react';
import { BarChartIcon, CallHistoryIcon, DownloadIcon, PlayIcon, PlusIcon, SettingsIcon, TrashIcon, UploadIcon } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useMemo } from 'react';
import { recordLabel } from '@/features/record-page/record-label';
import type { WorkflowSummary } from '@/features/workflows/api';
import type { ViewDto } from '@/features/views/model';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { useTheme } from '@/lib/theme';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useCommands, type Command } from '@/shell/registry/commands';
import { openSidePanel, useSidePanelStack } from '@/shell/registry/side-panels';
import { useSettingsPages } from '@/features/settings/nav/registry';
import { useAccess, type ObjectAccess } from './access';
import { addRecent, useRecent, type RecentRecord } from './recent';

export type CatalogInput = {
  t: (key: string, values?: Record<string, unknown>) => string;
  has: (flag: string) => boolean;
  can: (object: string, action: keyof ObjectAccess) => boolean;
  objects: ObjectMetadata[];
  dashboards: { id: string; name: string }[];
  views: { id: string; name: string; object: string }[];
  /** Pages from the settings registry (labels resolved, hrefs tenant-relative); gated by `flag` here. */
  settingsPages: { id: string; label: string; href: string; flag?: string; hidden?: boolean }[];
  recent: (RecentRecord & { objectLabel?: string })[];
  route: { object?: string; id?: string };
  trashView: boolean;
  theme: string;
  setTheme: (t: 'light' | 'dark') => void;
};

const go = (path: string): Command['run'] => ({ push, close, tenant }) => {
  close();
  push(`/${tenant}/${path}`);
};

/** Pure: every dynamic command (create per object, context commands, views, dashboards, recent, settings...). Exported for tests. */
export function buildCatalog(i: CatalogInput): Command[] {
  const { t } = i;
  const out: Command[] = [];
  const createGroup = t('groupCreate');
  const navGroup = t('groupNavigate');

  for (const o of i.objects) {
    // Junction-like objects (no label field) have no create UI of their own.
    if (!o.isActive || !o.labelIdentifierField || !i.can(o.apiName, 'create')) continue;
    out.push({
      id: `actions.create.${o.apiName}`,
      label: t('createObject', { object: o.labelSingular }),
      keywords: ['new', 'add', o.labelPlural],
      icon: PlusIcon,
      scope: 'global',
      group: createGroup,
      run: ({ close }) => {
        close();
        openSidePanel('actions.create', { object: o.apiName });
      },
    });
  }

  const cur = i.route.object ? i.objects.find((o) => o.apiName === i.route.object) : undefined;
  if (cur && !i.route.id) {
    const ctxGroup = t('groupObject', { object: cur.labelPlural });
    if (i.has('IMPORT_CSV') && i.can(cur.apiName, 'create')) out.push({ id: 'actions.ctx.import', label: t('importInto', { object: cur.labelPlural }), icon: UploadIcon, keywords: ['csv', 'upload'], scope: 'global', group: ctxGroup, run: go(`objects/${cur.apiName}/import`) });
    if (i.has('EXPORT_CSV')) out.push({ id: 'actions.ctx.export', label: t('exportFrom', { object: cur.labelPlural }), icon: DownloadIcon, keywords: ['csv', 'download'], scope: 'global', group: ctxGroup, run: go(`objects/${cur.apiName}?export=1`) });
    out.push(
      i.trashView
        ? { id: 'actions.ctx.hideDeleted', label: t('hideDeleted'), icon: Undo2, scope: 'global', group: ctxGroup, run: go(`objects/${cur.apiName}`) }
        : { id: 'actions.ctx.seeDeleted', label: t('seeDeleted'), icon: TrashIcon, keywords: ['trash', 'restore', 'bin'], scope: 'global', group: ctxGroup, run: go(`objects/${cur.apiName}?deleted=1`) },
    );
  }

  for (const d of i.dashboards) out.push({ id: `actions.nav.dashboard.${d.id}`, label: t('goToDashboard', { name: d.name }), icon: BarChartIcon, keywords: ['dashboard'], scope: 'global', group: navGroup, run: go(`dashboards/${d.id}`) });
  for (const v of i.views) out.push({ id: `actions.nav.view.${v.id}`, label: t('goToView', { object: v.object, name: v.name }), icon: LayoutList, keywords: ['view'], scope: 'global', group: navGroup, run: go(`objects/${v.object}?view=${v.id}`) });

  for (const s of i.settingsPages) {
    if (s.hidden || (s.flag && !i.has(s.flag))) continue;
    out.push({ id: `actions.settings.${s.id}`, label: t('settingsPage', { name: s.label }), icon: SettingsIcon, keywords: ['settings', 'preferences'], scope: 'global', group: t('groupSettings'), run: go(s.href) });
  }

  i.recent.forEach((r) =>
    out.push({
      id: `actions.recent.${r.object}.${r.id}`,
      label: r.label,
      keywords: [r.objectLabel ?? r.object, 'recent'],
      icon: CallHistoryIcon,
      scope: 'global',
      group: t('groupRecent'),
      run: ({ close, tenant, push }) => {
        close();
        push(`/${tenant}/objects/${r.object}/${r.id}`);
      },
    }),
  );

  out.push({
    id: 'actions.theme.toggle',
    label: t('toggleTheme'),
    icon: Moon,
    keywords: ['dark', 'light', 'appearance'],
    scope: 'global',
    group: t('groupGeneral'),
    run: ({ close }) => {
      close();
      i.setTheme(i.theme === 'dark' ? 'light' : 'dark');
    },
  });

  if (i.has('WORKFLOWS')) {
    out.push({
      id: 'actions.runWorkflow',
      label: t('runWorkflow'),
      icon: PlayIcon,
      keywords: ['automation', 'trigger', 'manual'],
      scope: 'global',
      group: t('groupAutomation'),
      run: () => ({
        id: 'actions.runWorkflow.pick',
        title: t('runWorkflow'),
        placeholder: t('chooseWorkflow'),
        commands: async (): Promise<Command[]> => {
          const wfs = (await api.get<ListResponse<WorkflowSummary>>('/workflows')).data.filter((w) => w.triggerType === 'manual' && w.activeVersionId);
          return wfs.map<Command>((w) => ({
            id: `actions.runWorkflow.${w.id}`,
            label: w.name,
            icon: FolderOpen,
            scope: 'global',
            run: async ({ close }) => {
              close();
              try {
                await api.post(`/workflows/${w.id}/trigger`, { recordIds: [] });
                notify.success(t('workflowStarted', { count: 1 }));
              } catch (e) {
                notify.error(e);
              }
            },
          }));
        },
      }),
    });
  }
  return out;
}

/** Splits `/{tenant}/objects/{object}[/{id}]`. */
export function parseRoute(pathname: string): { object?: string; id?: string } {
  const m = /\/objects\/([^/]+)(?:\/([0-9a-f-]{36}))?(?:\/|$)/i.exec(pathname);
  return m ? { object: m[1], id: m[2] } : {};
}

/** Adds the record to the recent list once it has loaded (label from the object's label field). */
function useTrackRecent(object: string | undefined, id: string | undefined, objects: ObjectMetadata[] | undefined) {
  const tenant = getTenant();
  const rec = useQuery({
    queryKey: qk(tenant, 'records', object, id),
    enabled: !!tenant && !!object && !!id,
    queryFn: async () => (await api.get<ItemResponse<RecordRow>>(`/records/${object}/${id}`)).data,
  });
  const meta = objects?.find((o) => o.apiName === object);
  useEffect(() => {
    if (object && id && rec.data && meta) addRecent({ object, id, label: recordLabel(meta, rec.data, id.slice(0, 8)) });
  }, [object, id, rec.data, meta]);
}

/** Mounted once by the command menu: registers the commands that depend on metadata, permissions and the current route. */
export function CommandCatalog() {
  const t = useTranslations('actions');
  const tr = useTranslations();
  const pathname = usePathname() ?? '';
  const search = useSearchParams();
  const { has, can } = useAccess();
  const { theme, setTheme } = useTheme();
  const recent = useRecent();
  const route = useMemo(() => parseRoute(pathname), [pathname]);
  const tenant = getTenant();
  const registered = useSettingsPages(tenant ?? '');
  const settingsPages = useMemo(
    () => registered.map((p) => ({ id: p.id, label: p.labelKey ? tr(p.labelKey as never) : (p.label ?? p.id), href: p.href(tenant ?? '').replace(`/${tenant}/`, ''), flag: p.flag, hidden: p.hidden })),
    [registered, tr, tenant],
  );

  const objects = useQuery({
    queryKey: qk(tenant, 'metadata', 'objects-list'),
    enabled: !!tenant,
    queryFn: async () => (await api.get<ListResponse<ObjectMetadata>>('/metadata/objects')).data,
    staleTime: 5 * 60_000,
  });
  const dashboards = useQuery({
    queryKey: qk(tenant, 'dashboards', 'list'),
    enabled: !!tenant,
    queryFn: async () => (await api.get<ListResponse<{ id: string; name: string }>>('/dashboards')).data,
    staleTime: 60_000,
  });
  const views = useQuery({
    queryKey: qk(tenant, 'views', 'all'),
    enabled: !!tenant,
    queryFn: async () => (await api.get<ListResponse<ViewDto>>('/views')).data,
    staleTime: 60_000,
  });

  const stack = useSidePanelStack();
  const top = stack.at(-1);
  const panel = top && (top.pageId === 'record' || top.pageId === 'record.preview') ? (top.props as { object?: string; id?: string }) : {};
  useTrackRecent(route.object, route.id, objects.data);
  useTrackRecent(panel.object, panel.id, objects.data);

  const list = useMemo(() => {
    const objs = objects.data ?? [];
    const byId = new Map(objs.map((o) => [o.id, o.apiName]));
    return buildCatalog({
      t: (k, v) => t(k, v as never),
      has,
      can,
      objects: objs,
      settingsPages,
      dashboards: dashboards.data ?? [],
      views: (views.data ?? []).slice(0, 60).flatMap((v) => (byId.get(v.objectId) ? [{ id: v.id, name: v.name, object: byId.get(v.objectId)! }] : [])),
      recent: recent.map((r) => ({ ...r, objectLabel: objs.find((o) => o.apiName === r.object)?.labelSingular })),
      route,
      trashView: search?.get('deleted') === '1',
      theme,
      setTheme,
    });
  }, [t, has, can, settingsPages, objects.data, dashboards.data, views.data, recent, route, search, theme, setTheme]);
  useCommands(list);
  return null;
}

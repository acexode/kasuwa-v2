'use client';

import { useRouter, useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Banner, Breadcrumb, Button, Card, Field, Input, Skeleton, Tabs } from '@kasuwa/ui';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { BillingLabel, PermissionSummary } from './permission-summary';
import type { VariableView } from './types';
import { useAppJobs, useAppLogs, useHealthCheck, useInstalledApp, useSetVariable, useUninstallApp, useUpgradeApp } from './use-apps';

function VariableRow({ id, v }: { id: string; v: VariableView }) {
  const t = useTranslations('apps.variables');
  const set = useSetVariable(id);
  const [value, setValue] = useState(v.isSecret ? '' : (v.value ?? ''));
  const dirty = v.isSecret ? value !== '' : value !== (v.value ?? '');
  return (
    <div className="flex flex-col gap-1">
      <Field label={`${v.key}${v.isRequired ? ' *' : ''}`} hint={v.description}>
        {(fid) => (
          <div className="flex gap-2">
            <Input
              id={fid} type={v.isSecret ? 'password' : 'text'} value={value} autoComplete="off"
              placeholder={v.isSecret && v.hasValue ? t('secretSet') : undefined} onChange={(e) => setValue(e.target.value)}
            />
            <Button
              variant="primary" size="md" disabled={!dirty || set.isPending}
              onClick={() => set.mutate({ key: v.key, value }, { onSuccess: () => { notify.success(t('saved')); if (v.isSecret) setValue(''); }, onError: (e) => notify.error(e) })}
            >
              {t('save')}
            </Button>
            {v.hasValue ? <Button variant="ghost" size="md" disabled={set.isPending} onClick={() => set.mutate({ key: v.key, value: null }, { onSuccess: () => setValue(''), onError: (e) => notify.error(e) })}>{t('clear')}</Button> : null}
          </div>
        )}
      </Field>
      <div className="flex gap-1 text-sm text-fg-muted">
        {v.isSecret ? <Badge>{t('secret')}</Badge> : null}
        <Badge>{t(`scope.${v.scope}` as never)}</Badge>
      </div>
    </div>
  );
}

function Logs({ id }: { id: string }) {
  const t = useTranslations('apps.logs');
  const logs = useAppLogs(id);
  if (logs.isPending) return <Skeleton className="h-24 w-full" />;
  if (!logs.data?.length) return <p className="text-fg-muted">{t('empty')}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {logs.data.map((l) => (
        <li key={l.id} className="rounded border border-border p-2 text-sm">
          <div className="flex items-center gap-2">
            <Badge tone={l.status === 'ok' ? 'neutral' : 'danger'}>{l.status}</Badge>
            <span className="font-mono">{l.functionName}</span>
            <span className="text-fg-muted">{l.trigger} · {l.durationMs}ms · {new Date(l.createdAt).toLocaleString()}</span>
          </div>
          {l.error ? <p className="mt-1 text-danger">{l.error}</p> : null}
          {l.logs.map((line, i) => <pre key={i} className="mt-1 whitespace-pre-wrap font-mono text-xs text-fg-muted">[{line.level}] {line.message}</pre>)}
        </li>
      ))}
    </ul>
  );
}

function Jobs({ id }: { id: string }) {
  const t = useTranslations('apps.jobs');
  const jobs = useAppJobs(id);
  if (jobs.isPending) return <Skeleton className="h-16 w-full" />;
  return (
    <ul className="flex flex-col gap-2">
      {jobs.data?.map((j) => (
        <li key={j.id} className="flex items-center gap-2 text-sm">
          <Badge tone={j.status === 'failed' ? 'danger' : j.status === 'succeeded' ? 'neutral' : 'accent'}>{j.status}</Badge>
          <span>{t(j.kind as never)}</span>
          <span className="text-fg-muted">{j.fromVersion ? `${j.fromVersion} → ` : ''}{j.toVersion ?? ''} · {new Date(j.createdAt).toLocaleString()}</span>
          {j.error ? <span className="text-danger">{j.error}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** One installed app: variables, permissions, logs, upgrade and uninstall. */
export function AppDetailPage({ id }: { id: string }) {
  const t = useTranslations('apps');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const confirm = useConfirm();
  const app = useInstalledApp(id);
  const health = useHealthCheck(id);
  const upgrade = useUpgradeApp(id);
  const uninstall = useUninstallApp(id);

  if (app.isPending) return <div className="p-6"><Skeleton className="h-32 w-full" /></div>;
  if (app.error || !app.data) return <div className="p-6"><Banner tone="danger" title={t('loadError')}>{app.error?.message}</Banner></div>;
  const a = app.data;

  const onUninstall = async () => {
    const ok = await confirm({ title: t('uninstall.title', { name: a.name }), description: t('uninstall.description'), confirmLabel: t('uninstall.confirm'), danger: true });
    if (!ok) return;
    uninstall.mutate(undefined, { onSuccess: () => { notify.success(t('uninstall.done')); router.push(`/${tenant}/settings/apps`); }, onError: (e) => notify.error(e) });
  };

  const onUpgrade = () => upgrade.mutate(false, { onSuccess: () => notify.success(t('upgrade.done')), onError: (e) => notify.error(e) });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><Breadcrumb items={[{ label: t('title'), href: `/${tenant}/settings/apps` }, { label: a.name }]} navLabel={t('title')} /></BreadcrumbSlot>
      <div>
        <h1 className="text-xl font-semibold">{a.name} <span className="text-base font-normal text-fg-muted">v{a.version}</span></h1>
        <p className="text-fg-muted">{a.description}</p>
      </div>
      <Tabs
        defaultValue="overview"
        items={[
          {
            value: 'overview', label: t('tabs.overview'), content: (
              <div className="flex flex-col gap-4 pt-3">
                <Card className="flex flex-col gap-2 p-4">
                  <h3 className="font-medium">{t('pricing')}</h3>
                  <p><BillingLabel billing={a.billing} /></p>
                </Card>
                <Card className="flex flex-col gap-2 p-4">
                  <h3 className="font-medium">{t('permissions.title')}</h3>
                  <PermissionSummary permissions={a.permissions} />
                </Card>
                <Card className="flex flex-col gap-2 p-4">
                  <h3 className="font-medium">{t('functions')}</h3>
                  {a.functions?.length ? a.functions.map((f) => <div key={f.universalId} className="flex gap-2 text-sm"><span className="font-mono">{f.name}</span>{f.triggers.map((x) => <Badge key={x}>{x}</Badge>)}</div>) : <p className="text-fg-muted">{t('noFunctions')}</p>}
                </Card>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={health.isPending} onClick={() => health.mutate(undefined, { onSuccess: () => notify.success(t('healthChecked')), onError: (e) => notify.error(e) })}>{t('checkHealth')}</Button>
                  <Button variant="secondary" disabled={upgrade.isPending} onClick={onUpgrade}>{t('upgrade.action')}</Button>
                </div>
              </div>
            ),
          },
          {
            value: 'variables', label: t('tabs.variables'), content: (
              <div className="flex flex-col gap-4 pt-3">
                {a.variables.length === 0 ? <p className="text-fg-muted">{t('variables.none')}</p> : a.variables.map((v) => <VariableRow key={v.key} id={id} v={v} />)}
              </div>
            ),
          },
          { value: 'logs', label: t('tabs.logs'), content: <div className="pt-3"><Logs id={id} /></div> },
          { value: 'jobs', label: t('tabs.history'), content: <div className="pt-3"><Jobs id={id} /></div> },
          {
            value: 'danger', label: t('tabs.danger'), content: (
              <div className="pt-3">
                <Banner tone="danger" title={t('uninstall.heading')} action={<Button variant="danger" disabled={uninstall.isPending} onClick={() => void onUninstall()}>{t('uninstall.action')}</Button>}>
                  {t('uninstall.description')}
                </Banner>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

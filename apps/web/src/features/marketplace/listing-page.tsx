'use client';

import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Banner, Breadcrumb, Button, Card, Checkbox, Dialog, Field, Input, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { BillingLabel, PermissionSummary } from '@/features/settings/apps/permission-summary';
import { useInstalledApps, useInstallApp, useInstallPreview, useListing } from '@/features/settings/apps/use-apps';
import { LoadError } from '@/shell/load-error';

/** Install flow: the admin reviews exactly what the app can do before accepting. */
function InstallDialog({ slug, open, onOpenChange }: { slug: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('marketplace.install');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const preview = useInstallPreview(slug, open);
  const install = useInstallApp();
  const [values, setValues] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState(false);
  const [billingOk, setBillingOk] = useState(false);
  const p = preview.data;
  const needsBilling = p?.app.billing.model === 'recurring';
  const missing = p?.variables.filter((v) => v.isRequired && v.scope === 'workspace' && !values[v.key]) ?? [];
  const canInstall = Boolean(p) && accepted && (!needsBilling || billingOk) && missing.length === 0 && !install.isPending;

  const submit = () =>
    install.mutate(
      { slug, version: p?.app.version, variables: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')), acceptBilling: billingOk },
      { onSuccess: () => { notify.success(t('done')); onOpenChange(false); router.push(`/${tenant}/settings/apps`); }, onError: (e) => notify.error(e) },
    );

  return (
    <Dialog
      open={open} onOpenChange={onOpenChange} title={t('title', { name: p?.app.name ?? slug })} description={t('description')} size="lg"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!canInstall} onClick={submit}>{install.isPending ? t('installing') : t('confirm')}</Button></>}
    >
      {preview.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {preview.error ? <LoadError error={preview.error} onRetry={() => void preview.refetch()} /> : null}
      {p ? (
        <div className="flex flex-col gap-4">
          <section><h3 className="mb-2 font-medium">{t('permissions')}</h3><PermissionSummary permissions={p.permissions} /></section>
          {p.diff.changes.length ? (
            <section>
              <h3 className="mb-1 font-medium">{t('creates')}</h3>
              <ul className="flex flex-wrap gap-1">{p.diff.changes.filter((c) => c.collection === 'objects' || c.collection === 'fieldExtensions').map((c) => <li key={c.label}><Badge tone="accent">{c.label}</Badge></li>)}</ul>
            </section>
          ) : null}
          {p.variables.length ? (
            <section className="flex flex-col gap-3">
              <h3 className="font-medium">{t('settings')}</h3>
              {p.variables.filter((v) => v.scope === 'workspace').map((v) => (
                <Field key={v.key} label={`${v.key}${v.isRequired ? ' *' : ''}`} hint={v.description}>
                  {(id) => <Input id={id} type={v.isSecret ? 'password' : 'text'} autoComplete="off" value={values[v.key] ?? ''} onChange={(e) => setValues({ ...values, [v.key]: e.target.value })} />}
                </Field>
              ))}
            </section>
          ) : null}
          {needsBilling ? <Checkbox checked={billingOk} onCheckedChange={(c) => setBillingOk(c === true)} label={<>{t('acceptBilling')} (<BillingLabel billing={p.app.billing} />)</>} /> : null}
          <Checkbox checked={accepted} onCheckedChange={(c) => setAccepted(c === true)} label={t('accept')} />
        </div>
      ) : null}
    </Dialog>
  );
}

export function ListingPage({ slug }: { slug: string }) {
  const t = useTranslations('marketplace');
  const { tenant } = useParams<{ tenant: string }>();
  const listing = useListing(slug);
  const installed = useInstalledApps();
  const [open, setOpen] = useState(false);
  if (listing.isPending) return <div className="p-6"><Skeleton className="h-32 w-full" /></div>;
  if (listing.error || !listing.data) return <div className="p-6"><Banner tone="danger" title={t('loadError')}>{listing.error?.message}</Banner></div>;
  const l = listing.data;
  const isInstalled = installed.data?.some((a) => a.slug === l.slug) ?? false;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><Breadcrumb items={[{ label: t('title'), href: `/${tenant}/marketplace` }, { label: l.name }]} navLabel={t('title')} /></BreadcrumbSlot>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{l.name}</h1>
          <p className="text-fg-muted">{[l.author, l.version ? `v${l.version}` : null, l.category].filter(Boolean).join(' · ')}</p>
        </div>
        {isInstalled ? <Badge tone="primary">{t('installed')}</Badge> : <Button variant="primary" disabled={!l.installable} onClick={() => setOpen(true)}>{t('install.action')}</Button>}
      </div>
      <p>{l.description}</p>
      {!l.installable ? <Banner tone="info">{t('notInstallable')}</Banner> : null}
      <Card className="flex flex-col gap-2 p-4"><h3 className="font-medium">{t('pricing')}</h3><p><BillingLabel billing={l.billing} /></p></Card>
      {l.contents ? (
        <Card className="flex flex-col gap-2 p-4">
          <h3 className="font-medium">{t('contents')}</h3>
          {l.contents.objects.length ? <p className="text-base">{t('addsObjects')}: {l.contents.objects.join(', ')}</p> : null}
          {l.contents.functions.length ? <p className="text-base">{t('functions')}: {l.contents.functions.join(', ')}</p> : null}
        </Card>
      ) : null}
      {l.permissions ? <Card className="flex flex-col gap-2 p-4"><h3 className="font-medium">{t('install.permissions')}</h3><PermissionSummary permissions={l.permissions} /></Card> : null}
      {open ? <InstallDialog slug={l.slug} open={open} onOpenChange={setOpen} /> : null}
    </div>
  );
}

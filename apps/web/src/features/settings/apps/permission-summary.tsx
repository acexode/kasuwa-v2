'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@kasuwa/ui';
import type { Billing, RequestedPermissions } from './types';

/** What an app can do, in plain words. Shown on the install screen and on the installed app. */
export function PermissionSummary({ permissions }: { permissions: RequestedPermissions | null }) {
  const t = useTranslations('apps.permissions');
  if (!permissions) return null;
  const nothing = !permissions.flags.length && !permissions.objectAccess.length && !permissions.broad.length && !permissions.network.length && !permissions.secrets.length;
  return (
    <div className="flex flex-col gap-3 text-base">
      {nothing ? <p className="text-fg-muted">{t('none')}</p> : null}
      {permissions.broad.length ? (
        <section>
          <h4 className="mb-1 font-medium">{t('broad')}</h4>
          <ul className="flex flex-wrap gap-1">{permissions.broad.map((b) => <li key={b}><Badge tone="danger">{b}</Badge></li>)}</ul>
        </section>
      ) : null}
      {permissions.objectAccess.length ? (
        <section>
          <h4 className="mb-1 font-medium">{t('objects')}</h4>
          <ul className="flex flex-col gap-1">
            {permissions.objectAccess.map((o) => (
              <li key={o.object} className="flex items-center gap-2">
                <span className="font-mono text-sm">{o.object}</span>
                {o.actions.map((a) => <Badge key={a} tone={a === 'read' ? 'neutral' : 'accent'}>{a}</Badge>)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {permissions.flags.length ? (
        <section>
          <h4 className="mb-1 font-medium">{t('flags')}</h4>
          <ul className="flex flex-wrap gap-1">{permissions.flags.map((f) => <li key={f}><Badge>{f}</Badge></li>)}</ul>
        </section>
      ) : null}
      {permissions.network.length ? (
        <section>
          <h4 className="mb-1 font-medium">{t('network')}</h4>
          <ul className="flex flex-wrap gap-1">{permissions.network.map((n) => <li key={n}><span className="font-mono text-sm">{n}</span></li>)}</ul>
        </section>
      ) : null}
      {permissions.secrets.length ? (
        <section>
          <h4 className="mb-1 font-medium">{t('secrets')}</h4>
          <ul className="flex flex-wrap gap-1">{permissions.secrets.map((s) => <li key={s}><span className="font-mono text-sm">{s}</span></li>)}</ul>
        </section>
      ) : null}
    </div>
  );
}

export function BillingLabel({ billing }: { billing: Billing }) {
  const t = useTranslations('apps.billing');
  if (billing.model === 'free') return <>{t('free')}</>;
  if (billing.model === 'recurring') {
    const major = (billing.amountMinor / 100).toLocaleString(undefined, { style: 'currency', currency: billing.currencyCode });
    return <>{t('recurring', { price: major, interval: t(billing.interval) })}</>;
  }
  return <>{t('metered', { credits: billing.creditsPerUnit, unit: billing.unit })}</>;
}

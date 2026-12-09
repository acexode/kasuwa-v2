'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { outlineBtn } from '@/features/settings/layouts-portals/lp-ui';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { useAdminAction, useAdminList } from './admin-hooks';

export type Sso = { issuer?: string; clientId?: string; label?: string; clientSecretSet?: boolean; jwksUri?: string } | null;
type PortalRef = { id: string; slug: string; authSettings: { sso?: Sso } };

/** Single sign-on with any OpenID Connect provider: issuer, client ID and secret. The secret is write-only. */
export function SsoDialog({ portal, open, onOpenChange }: { portal: PortalRef; open: boolean; onOpenChange: (v: boolean) => void }) {
  const t = useTranslations('settingsLayouts.portals');
  const cur = portal.authSettings.sso;
  const [f, setF] = useState({ issuer: cur?.issuer ?? '', clientId: cur?.clientId ?? '', clientSecret: '', label: cur?.label ?? '' });
  const redirect = typeof window === 'undefined' ? '' : `${window.location.origin}/portal/${getTenant()}/${portal.slug}/sso/callback`;
  const save = useAdminAction(
    'portals',
    () => api.patch(`/portals/${portal.id}`, { authSettings: { sso: { issuer: f.issuer.trim(), clientId: f.clientId.trim(), ...(f.clientSecret ? { clientSecret: f.clientSecret } : {}), ...(f.label ? { label: f.label.trim() } : {}) } } }),
    { success: t('sso.saved'), onDone: () => onOpenChange(false) },
  );
  const off = useAdminAction('portals', () => api.patch(`/portals/${portal.id}`, { authSettings: { sso: null } }), { success: t('sso.removed'), onDone: () => onOpenChange(false) });
  const test = useAdminAction('portals', () => api.post(`/portals/${portal.id}/sso/test`), { success: t('sso.testOk') });
  const ready = f.issuer.startsWith('https://') && !!f.clientId.trim() && (!!f.clientSecret || !!cur?.clientSecretSet);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('sso.title')}
      footer={
        <>
          {cur ? <Button variant="danger" loading={off.isPending} onClick={() => off.mutate(undefined)}>{t('sso.remove')}</Button> : null}
          {cur ? <Button variant="secondary" loading={test.isPending} onClick={() => test.mutate(undefined)}>{t('sso.test')}</Button> : null}
          <Button variant="primary" loading={save.isPending} disabled={!ready} onClick={() => save.mutate(undefined)}>{t('sso.save')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate">{t('sso.help')}</p>
        <Labelled label={t('sso.redirect')} hint={t('sso.redirectHint')}>{(id) => <YouInput id={id} value={redirect} readOnly className="!font-mono" />}</Labelled>
        <Labelled label={t('sso.issuer')} hint={t('sso.issuerHint')}>{(id) => <YouInput id={id} value={f.issuer} placeholder="https://accounts.example.com" onChange={(e) => setF({ ...f, issuer: e.target.value })} />}</Labelled>
        <Labelled label={t('sso.clientId')}>{(id) => <YouInput id={id} value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} />}</Labelled>
        <Labelled label={t('sso.clientSecret')} hint={cur?.clientSecretSet ? t('sso.secretKept') : undefined}>{(id) => <YouInput id={id} type="password" autoComplete="new-password" value={f.clientSecret} onChange={(e) => setF({ ...f, clientSecret: e.target.value })} />}</Labelled>
        <Labelled label={t('sso.label')} hint={t('sso.labelHint')}>{(id) => <YouInput id={id} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />}</Labelled>
      </div>
    </Dialog>
  );
}

type Callback = { id: string; phone: string; preferredAt: string | null; topic: string | null; status: string; createdAt: string; name: string; email: string };

/** Callback requests customers made from the portal, open ones first. */
export function Callbacks({ portalId }: { portalId: string }) {
  const t = useTranslations('settingsLayouts.portals');
  const list = useAdminList<Callback[]>('portals', `/portals/${portalId}/callbacks`);
  const mark = useAdminAction('portals', (v: { id: string; status: string }) => api.patch(`/portals/${portalId}/callbacks/${v.id}`, { status: v.status }));
  if (!list.data?.length) return <p className="m-0 text-[13px] text-slate">{t('callbacks.empty')}</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {list.data.map((c) => (
        <li key={c.id} className="flex items-start gap-3 rounded-nav p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[14px] font-semibold">{c.name} <span className="font-normal text-slate">· {c.phone}</span></span>
            <span className="text-[13px] text-slate">{[c.preferredAt ? new Date(c.preferredAt).toLocaleString() : null, c.topic].filter(Boolean).join(' · ') || c.email}</span>
          </span>
          <button type="button" className={outlineBtn} onClick={() => mark.mutate({ id: c.id, status: c.status === 'open' ? 'done' : 'open' })}>{c.status === 'open' ? t('callbacks.markDone') : t('callbacks.reopen')}</button>
        </li>
      ))}
    </ul>
  );
}

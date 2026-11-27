'use client';

import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { ItemResponse } from '@/lib/contracts';

/**
 * Consent page for MCP OAuth: `/api/mcp/oauth/authorize` redirects here. The signed-in user picks a workspace and
 * allows or denies; the API returns the redirect (with a one-time code) back to the MCP client.
 */
export function McpAuthorize() {
  const t = useTranslations('mcpConsent');
  const q = useSearchParams();
  const auth = useAuth();
  // The API nests the tenant (`{ tenant: { slug, name }, memberId }`); the web contract type is still the flat draft. Accept both.
  type Membership = { slug?: string; name?: string; tenant?: { slug: string; name: string } };
  const memberships = (auth.state.status === 'authenticated' ? (auth.state.me.memberships as unknown as Membership[]) : []).map((m) => ({ slug: m.tenant?.slug ?? m.slug ?? '', name: m.tenant?.name ?? m.name ?? '' }));
  const [slug, setSlug] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = slug || memberships[0]?.slug || '';

  const decide = async (deny: boolean) => {
    setBusy(true);
    try {
      const r = await api.post<ItemResponse<{ redirectUrl: string }>>(
        '/mcp/oauth/approve',
        { clientId: q.get('client_id'), redirectUri: q.get('redirect_uri'), codeChallenge: q.get('code_challenge'), state: q.get('state') ?? undefined, scope: q.get('scope') || undefined, deny },
        { tenant: chosen },
      );
      window.location.assign(r.data.redirectUrl);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (auth.state.status === 'anonymous') {
    return <div className="mx-auto max-w-md p-6"><Banner tone="info">{t('signIn')}</Banner></div>;
  }
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <Card className="flex flex-col gap-3">
        <h1 className="text-lg font-semibold">{t('title', { client: q.get('client_name') || 'an app' })}</h1>
        <p className="text-base text-fg-muted">{t('body')}</p>
        <Field label={t('workspace')}>{(id) => <Select id={id} value={chosen} onValueChange={setSlug} options={memberships.map((m) => ({ value: m.slug, label: m.name }))} />}</Field>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="flex gap-2">
          <Button variant="primary" loading={busy} disabled={!chosen} onClick={() => void decide(false)}>{t('allow')}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void decide(true)}>{t('deny')}</Button>
        </div>
      </Card>
    </div>
  );
}

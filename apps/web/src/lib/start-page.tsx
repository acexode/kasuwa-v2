'use client';

import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { startPagePath } from './personal-behaviour';
import { usePreferences } from './preferences';

const DONE_KEY = 'kasuwa.startPage.done';

/**
 * App preferences > "Start page": the first time a tab lands on the workspace root it moves on to the chosen page.
 * Once per browser session, so choosing Home from the menu later is never overridden.
 */
export function StartPageRedirect() {
  const { ready, startPage } = usePreferences();
  const { tenant } = useParams<{ tenant: string }>();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (!ready || !tenant) return;
    let done = false;
    try { done = sessionStorage.getItem(DONE_KEY) === '1'; sessionStorage.setItem(DONE_KEY, '1'); } catch { /* storage blocked: redirect at most once per mount */ }
    if (done) return;
    const atRoot = pathname === `/${tenant}` || pathname === `/${tenant}/`;
    const path = startPagePath(startPage);
    if (atRoot && path) router.replace(`/${tenant}${path}`);
    // Only the first ready render decides; later preference edits must not move the user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tenant]);
  return null;
}

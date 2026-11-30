'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { setTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/** Chrome-less host for wall displays: same sign-in and workspace checks as the app shell, but no rail, top bar or overlays. */
export function TvShell({ tenant, children }: { tenant: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { state } = useAuth();
  // Set during render so the display's queries carry the right workspace header.
  setTenant(tenant);
  const member = state.status === 'authenticated' && state.me.memberships.some((m) => m.slug === tenant);

  useEffect(() => {
    if (state.status === 'anonymous') router.replace(`/sign-in?next=${encodeURIComponent(pathname)}`);
    if (state.status === 'authenticated' && !member) {
      const first = state.me.memberships[0];
      router.replace(first ? `/${first.slug}` : '/create-workspace');
    }
  }, [state, member, router, pathname]);

  return <div data-theme="dark" className="min-h-dvh bg-canvas">{member ? children : null}</div>;
}

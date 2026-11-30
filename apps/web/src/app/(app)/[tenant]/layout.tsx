import type { ReactNode } from 'react';
import { ScreenPopMount } from '@/features/telephony/screen-pop-mount';
import { StartPageRedirect } from '@/lib/start-page';
import { AppShell } from '@/shell/app-shell';

export default async function TenantLayout({ children, params }: { children: ReactNode; params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  return (
    <AppShell tenant={tenant}>
      {children}
      <StartPageRedirect />
      <ScreenPopMount />
    </AppShell>
  );
}

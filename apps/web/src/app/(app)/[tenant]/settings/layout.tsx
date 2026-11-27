import type { ReactNode } from 'react';
import { SettingsShell } from '@/features/settings/nav/settings-shell';

export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  return <SettingsShell tenant={tenant}>{children}</SettingsShell>;
}

import type { ReactNode } from 'react';
import { TvShell } from '@/shell/tv-shell';

export default async function TvLayout({ children, params }: { children: ReactNode; params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  return <TvShell tenant={tenant}>{children}</TvShell>;
}

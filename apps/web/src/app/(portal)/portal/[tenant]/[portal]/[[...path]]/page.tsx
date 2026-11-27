import { PortalApp } from '@/features/portal/portal-app';

export default async function Page({ params }: { params: Promise<{ tenant: string; portal: string; path?: string[] }> }) {
  const { tenant, portal, path } = await params;
  return <PortalApp tenant={tenant} portal={portal} path={path ?? []} />;
}

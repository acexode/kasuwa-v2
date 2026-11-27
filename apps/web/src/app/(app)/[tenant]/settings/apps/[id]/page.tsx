import { AppDetailPage } from '@/features/settings/apps/app-detail-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <AppDetailPage id={id} />;
}

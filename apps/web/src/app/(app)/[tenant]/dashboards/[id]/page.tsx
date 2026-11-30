import { DashboardPage } from '@/features/dashboards/dashboard-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <DashboardPage id={(await params).id} />;
}

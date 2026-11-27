import { ReportBuilderPage } from '@/features/dashboards/reports-pages';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ReportBuilderPage id={(await params).id} />;
}

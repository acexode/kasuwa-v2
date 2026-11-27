import { RunsPage } from '@/features/workflows/runs-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <RunsPage workflowId={id} />;
}

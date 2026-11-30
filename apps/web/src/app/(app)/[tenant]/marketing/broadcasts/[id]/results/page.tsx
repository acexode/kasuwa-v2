import { BroadcastResultsPage } from '@/features/marketing/broadcast-results-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BroadcastResultsPage id={id} />;
}

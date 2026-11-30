import { UnsubscribePage } from '@/features/campaigns/unsubscribe-page';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <UnsubscribePage token={token} />;
}

import { BroadcastComposerPage } from '@/features/marketing/broadcast-composer-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BroadcastComposerPage id={id} />;
}

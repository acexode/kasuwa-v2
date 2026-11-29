import { SequencePage } from '@/features/sequences/sequence-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SequencePage id={id} />;
}

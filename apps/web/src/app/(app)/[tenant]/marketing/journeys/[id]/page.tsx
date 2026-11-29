import { JourneyBuilderPage } from '@/features/marketing/journey-builder-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JourneyBuilderPage id={id} />;
}

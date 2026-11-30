import { ObjectIndexPage } from '@/features/views/object-index-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; object: string }> }) {
  const { object } = await params;
  return <ObjectIndexPage object={object} />;
}

import { ObjectListPage } from '@/features/objects/object-list-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; object: string }> }) {
  const { object } = await params;
  return <ObjectListPage object={object} />;
}

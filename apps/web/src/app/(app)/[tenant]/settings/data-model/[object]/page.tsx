import { ObjectAdminPage } from '@/features/data-model/object-admin-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; object: string }> }) {
  const { object } = await params;
  return <ObjectAdminPage objectId={object} />;
}

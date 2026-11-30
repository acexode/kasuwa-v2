import { RolesPage } from '@/features/settings/roles/roles-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RolesPage initialId={id} />;
}

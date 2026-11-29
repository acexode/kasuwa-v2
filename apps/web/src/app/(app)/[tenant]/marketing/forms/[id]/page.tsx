import { FormBuilderPage } from '@/features/forms/form-builder-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormBuilderPage id={id} />;
}

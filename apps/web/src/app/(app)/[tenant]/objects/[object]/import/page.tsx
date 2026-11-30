import { ImportWizard } from '@/features/import/import-wizard';

export default async function Page({ params }: { params: Promise<{ object: string }> }) {
  return <ImportWizard object={(await params).object} />;
}

import { RecordPage } from '@/features/record-page/record-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; object: string; id: string }> }) {
  const { object, id } = await params;
  return <RecordPage object={object} id={id} />;
}

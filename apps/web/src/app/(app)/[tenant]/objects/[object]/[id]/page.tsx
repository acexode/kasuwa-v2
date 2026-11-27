import { RecordDetailPage } from '@/features/objects/record-detail-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; object: string; id: string }> }) {
  const { object, id } = await params;
  return <RecordDetailPage object={object} id={id} />;
}

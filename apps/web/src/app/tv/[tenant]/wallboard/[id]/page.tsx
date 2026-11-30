import { WallboardDisplayPage } from '@/features/wallboards/wallboard-display';

export default async function Page({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { id } = await params;
  return <WallboardDisplayPage id={id} />;
}

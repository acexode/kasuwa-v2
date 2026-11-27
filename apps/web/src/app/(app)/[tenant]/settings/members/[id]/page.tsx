import { MemberDetailPage } from '@/features/settings/members/member-detail-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MemberDetailPage memberId={id} />;
}

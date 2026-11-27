import { AcceptInvite } from '@/shell/auth/accept-invite';

export const metadata = { title: 'Join workspace' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <AcceptInvite kind="join" token={token} />;
}

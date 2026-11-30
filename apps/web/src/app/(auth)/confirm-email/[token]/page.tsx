import { ConfirmEmail } from '@/features/settings/profile/confirm-email';

export const metadata = { title: 'Confirm email' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ConfirmEmail token={token} />;
}

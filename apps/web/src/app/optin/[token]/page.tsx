import { OptinConfirmPage } from '@/features/compliance/optin-confirm-page';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <OptinConfirmPage token={token} />;
}

import { redirect } from 'next/navigation';

// The sales board is a view of the Leaderboard now; keep old links working.
export default async function Page({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  redirect(`/${tenant}/revenue/gamification?view=sales`);
}

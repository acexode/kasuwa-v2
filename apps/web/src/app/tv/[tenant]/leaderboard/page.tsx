import { CallCentreTvPage } from '@/features/gamification/call-centre-tv-page';
import { TvPage } from '@/features/gamification/tv-page';

/** The call centre board by default; `?board=sales` keeps the sales metrics display. */
export default async function Page({ searchParams }: { searchParams: Promise<{ board?: string; period?: string }> }) {
  const sp = await searchParams;
  if (sp.board === 'sales') return <TvPage />;
  return <CallCentreTvPage period={sp.period === 'week' || sp.period === 'quarter' ? sp.period : 'month'} />;
}

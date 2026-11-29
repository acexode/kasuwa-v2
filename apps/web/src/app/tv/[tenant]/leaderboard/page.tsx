import { CallCentreTvPage } from '@/features/gamification/call-centre-tv-page';
import { SalesTvPage } from '@/features/gamification/sales-tv-page';

/** The call centre board by default; `?board=sales` shows the sales board in the same layout. */
export default async function Page({ searchParams }: { searchParams: Promise<{ board?: string; period?: string }> }) {
  const sp = await searchParams;
  const period = sp.period === 'week' || sp.period === 'quarter' ? sp.period : 'month';
  return sp.board === 'sales' ? <SalesTvPage period={period} /> : <CallCentreTvPage period={period} />;
}

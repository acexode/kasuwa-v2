import { PublicBooking } from '@/features/calendar/public-booking';

export default async function Page({ params }: { params: Promise<{ tenant: string; slug: string }> }) {
  const { tenant, slug } = await params;
  return <PublicBooking tenant={tenant} slug={slug} />;
}

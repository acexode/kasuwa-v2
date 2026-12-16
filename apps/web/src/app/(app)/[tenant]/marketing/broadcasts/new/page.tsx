import { redirect } from 'next/navigation';
import { emailCampaignUrl } from '@/features/campaigns/urls';
import { BroadcastComposerPage } from '@/features/marketing/broadcast-composer-page';

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** WhatsApp and SMS broadcasts are written here; email has one flow, under Campaigns, so the old email link lands there. */
export default async function Page({ params, searchParams }: { params: Promise<{ tenant: string }>; searchParams: Promise<SP> }) {
  const [{ tenant }, sp] = await Promise.all([params, searchParams]);
  if (one(sp.channel) === 'email') redirect(emailCampaignUrl(tenant, { segment: one(sp.segment), event: one(sp.event), status: one(sp.status) }));
  return <BroadcastComposerPage />;
}

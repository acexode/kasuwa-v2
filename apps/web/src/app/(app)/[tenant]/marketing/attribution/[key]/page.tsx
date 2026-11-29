import { AttributionCampaignPage } from '@/features/marketing/attribution-campaign-page';

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <AttributionCampaignPage keyParam={key} />;
}

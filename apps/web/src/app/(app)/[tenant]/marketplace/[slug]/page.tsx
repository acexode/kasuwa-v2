import { ListingPage } from '@/features/marketplace/listing-page';

export default async function Page({ params }: { params: Promise<{ tenant: string; slug: string }> }) {
  const { slug } = await params;
  return <ListingPage slug={slug} />;
}

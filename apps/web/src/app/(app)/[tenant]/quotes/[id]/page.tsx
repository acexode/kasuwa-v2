import { QuoteRoute } from '@/features/quotes/quote-route';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <QuoteRoute quoteId={id} />;
}

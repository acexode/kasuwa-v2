import { QuoteBuilder } from '@/features/quotes/quote-builder';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <QuoteBuilder quoteId={id} />;
}

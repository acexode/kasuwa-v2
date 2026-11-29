'use client';

import { useSearchParams } from 'next/navigation';
import { Skeleton } from '@kasuwa/ui';
import { useCommerceGet, type Row } from '@/features/catalog/commerce';
import { QuoteBuilder } from './quote-builder';
import { QuoteDetail } from './quote-detail';

/** Drafts open in the builder (that is where lines are edited); every later stage opens on the record page. `?edit=1` forces the builder. */
export function QuoteRoute({ quoteId }: { quoteId: string }) {
  const search = useSearchParams();
  const quote = useCommerceGet<Row & { status: string }>(`/records/quote/${quoteId}`);
  if (quote.isLoading || !quote.data) return <Skeleton className="m-6 h-64" />;
  const builder = quote.data.status === 'DRAFT' || search?.has('edit') || search?.has('view');
  return builder ? <QuoteBuilder quoteId={quoteId} /> : <QuoteDetail quoteId={quoteId} />;
}

'use client';

import { OpportunityLineItems } from './opportunity-line-items';

/** Side-panel page and record-page widget wrapper. */
export default function LineItemsPanel({ id }: { id: string }) {
  return <div className="p-4"><OpportunityLineItems opportunityId={id} /></div>;
}

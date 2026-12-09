import { useFixtureQuery } from '@/features/settings/fixture-data';
import { ageingFixture } from './ageing.fixtures';

/** Phase 2: GET /invoices/ageing?asOf=YYYY-MM-DD (invoice read access). */
export function useAgeing(asOf: string) {
  return useFixtureQuery(['invoice-ageing', asOf], (v) => ageingFixture(v, asOf));
}

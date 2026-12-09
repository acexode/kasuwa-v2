import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../fixture-data';
import { usageRatesFixture, type GrantInput, type OverrideInput, type RatesInput, type UsageRates } from './usage-admin.fixtures';

const KEY = ['usage-rates'];

/** Phase 2: a new GET /usage/rates (additive). */
export function useUsageRates() {
  return useFixtureQuery(KEY, usageRatesFixture);
}

export function useUsageAdmin() {
  const writeRates = useFixtureWriter<UsageRates>(KEY);
  /** Phase 2: POST /usage/grants. Admin only (BILLING). */
  const grant = useMutation({ mutationFn: async (i: GrantInput) => ({ id: `grant-${i.kind}-${Date.now()}` }), onError: (e) => notify.error(e) });
  /** Phase 2: PUT /usage/rates. */
  const setRates = useMutation({
    mutationFn: async (i: RatesInput) => i,
    onSuccess: (i) => writeRates(() => ({ rateTable: i.rateTable, currency: i.currency, creditPriceMinor: i.creditPriceMinor, rolloverCap: i.rolloverCap })),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: POST /usage/limits/:id/override. */
  const override = useMutation({ mutationFn: async (i: OverrideInput) => i, onError: (e) => notify.error(e) });
  return { grant, setRates, override };
}

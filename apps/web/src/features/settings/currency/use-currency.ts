import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../fixture-data';
import { currencyFixture, type CurrencyData } from './currency.fixtures';

const KEY = ['currency'];

/** Phase 2: GET /fx/settings and GET /fx/rates. */
export function useCurrency() {
  return useFixtureQuery(KEY, currencyFixture);
}

export function useCurrencyActions() {
  const write = useFixtureWriter<CurrencyData>(KEY);
  /** Phase 2: PUT /fx/settings { corporateCurrency } (DATA_MODEL). */
  const setCorporate = useMutation({
    mutationFn: async (corporateCurrency: string) => corporateCurrency,
    onSuccess: (c) => write((d) => ({ ...d, settings: { ...d.settings, corporateCurrency: c } })),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: POST /fx/sync { date, base, quotes } (DATA_MODEL); answers { upserted }. */
  const sync = useMutation({
    mutationFn: async () => {
      const date = new Date().toISOString().slice(0, 10);
      return { date, upserted: 3 };
    },
    onSuccess: ({ date }) => write((d) => ({ ...d, rates: [{ date, base: 'USD', quote: d.settings.corporateCurrency, rate: 1541.2, source: 'stub' }, ...d.rates] })),
    onError: (e) => notify.error(e),
  });
  return { setCorporate, sync };
}

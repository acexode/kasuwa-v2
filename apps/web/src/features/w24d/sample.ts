import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * W24-D phase 1 helper: hooks read typed sample data through react-query so screens already have real loading, empty and
 * error states. Phase 2 replaces each hook body with the API call; screens and their tests keep the same hook signature.
 */
export type SampleMode = 'populated' | 'empty' | 'error';
let mode: SampleMode = 'populated';
export const setSampleMode = (m: SampleMode) => { mode = m; };
export const getSampleMode = () => mode;

const delay = () => new Promise<void>((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : 350));
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export type Variants<T> = { populated: T; empty: T };

/** Sample-backed read. The mode is part of the key so tests can switch it between renders. */
export function useSampleQuery<T>(key: QueryKey, variants: () => Variants<T>, enabled = true) {
  return useQuery({
    queryKey: ['w24d', ...key, mode],
    enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<T> => {
      await delay();
      if (mode === 'error') throw new Error('Sample data failed to load');
      return copy(variants()[mode]);
    },
  });
}

/** Sample-backed write: `apply` maps the cached value to its next state, then `result` is returned to the caller. */
export function useSampleMutation<T, I, R = void>(key: QueryKey, apply: (current: T | undefined, input: I) => { next: T; result: R }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: I): Promise<R> => {
      await delay();
      const full = ['w24d', ...key, mode];
      const out = apply(qc.getQueryData<T>(full), input);
      qc.setQueryData(full, out.next);
      return out.result;
    },
  });
}

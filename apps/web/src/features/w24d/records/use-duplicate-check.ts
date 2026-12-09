import { useEffect, useState } from 'react';
import { getSampleMode, useSampleQuery } from '../sample';
import { SAMPLE_MATCHES } from './duplicate-check.fixtures';

/**
 * Mirrors POST /records/:object/duplicates/check { record } -> { data: { hasDuplicates, matches: { id, score, matchedOn }[] } }
 * (matches are strong ones only, score >= 0.85). `label` is the matched record's title, which phase 2 reads from the records API.
 */
export type DuplicateMatchView = { id: string; label: string; score: number; matchedOn: string[] };
export type DuplicateCheck = { hasDuplicates: boolean; matches: DuplicateMatchView[] };

const text = (record: Record<string, unknown>) => JSON.stringify(record).toLowerCase();

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const h = setTimeout(() => setV(value), process.env.NODE_ENV === 'test' ? 0 : ms); return () => clearTimeout(h); }, [value, ms]);
  return v;
}

/** Checks the draft while it is typed; nothing is asked until there is something to compare (3+ characters of text). */
export function useDuplicateCheck(object: string, record: Record<string, unknown>) {
  const key = useDebounced(text(record), 500);
  const enabled = key.replace(/[^a-z0-9]/g, '').length >= 3;
  return useSampleQuery<DuplicateCheck>(['duplicate-check', object, key], () => {
    const matches = getSampleMode() === 'empty' ? [] : SAMPLE_MATCHES.filter((m) => key.includes(m.stem)).map((m) => m.match);
    return { populated: { hasDuplicates: matches.length > 0, matches }, empty: { hasDuplicates: false, matches: [] } };
  }, enabled);
}

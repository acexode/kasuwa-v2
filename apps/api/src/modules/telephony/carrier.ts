/** Mobile network from an E.164 number, for calls whose provider event does not name one. Prefix lists are public numbering plans. */
const NG: Record<string, string[]> = {
  MTN: ['703', '704', '706', '803', '806', '810', '813', '814', '816', '903', '906', '913', '916'],
  Airtel: ['701', '708', '802', '808', '812', '901', '902', '904', '907', '912'],
  Glo: ['705', '805', '807', '811', '815', '905', '915'],
  '9mobile': ['809', '817', '818', '908', '909'],
};
const GH: Record<string, string[]> = {
  MTN: ['24', '25', '53', '54', '55', '59'],
  Telecel: ['20', '50'],
  AT: ['26', '27', '56', '57'],
};

const invert = (t: Record<string, string[]>): Map<string, string> => new Map(Object.entries(t).flatMap(([name, ps]) => ps.map((p) => [p, name] as const)));
const NG_BY_PREFIX = invert(NG);
const GH_BY_PREFIX = invert(GH);

/** Pure: the network name, or null for landlines, other countries and unknown prefixes. */
export function carrierOf(e164: string | null | undefined): string | null {
  const n = (e164 ?? '').trim();
  if (/^\+234\d{10}$/.test(n)) return NG_BY_PREFIX.get(n.slice(4, 7)) ?? null;
  if (/^\+233\d{9}$/.test(n)) return GH_BY_PREFIX.get(n.slice(4, 6)) ?? null;
  return null;
}

/** Pure: groups a Nigerian or Ghanaian E.164 number the way people read it ("+234 806 555 0190"); anything else is returned as is. */
export function prettyNumber(n: string | null): string | null {
  const ng = /^\+234(\d{3})(\d{3})(\d{3,4})$/.exec(n ?? '');
  if (ng) return `+234 ${ng[1]} ${ng[2]} ${ng[3]}`;
  const gh = /^\+233(\d{2})(\d{3})(\d{4})$/.exec(n ?? ''); // Ghana: +233 24 555 0102
  return gh ? `+233 ${gh[1]} ${gh[2]} ${gh[3]}` : n;
}

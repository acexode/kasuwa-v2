/** Shared form checks. Empty input is "valid" here; callers decide whether the field is required. */
export const isHttpUrl = (v: string): boolean => {
  const s = v.trim();
  if (!s) return true;
  try { const u = new URL(s); return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname; } catch { return false; }
};

/** Registrable-looking hostname such as mail.example.com (no scheme, path, port or underscores). */
export const isDomainName = (v: string): boolean => {
  const s = v.trim().toLowerCase();
  return s.length <= 253 && /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s);
};

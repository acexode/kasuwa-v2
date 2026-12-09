/** Which web-hosted public pages the workspace's embed allowlist covers, and the CSP value that enforces it. */
export type FrameKey = { kind: 'tenant' | 'survey'; key: string };

/** `/book/<tenant>/...` and `/portal/<tenant>/...` name the workspace slug; `/survey/<token>` carries a signed link. */
export function frameKeyFor(pathname: string): FrameKey | null {
  const parts = pathname.split('/').filter(Boolean);
  const [first, second] = parts;
  if (!second) return null;
  if (first === 'book' || first === 'portal') return { kind: 'tenant', key: decodeURIComponent(second) };
  if (first === 'survey') return { kind: 'survey', key: decodeURIComponent(second) };
  return null;
}

const PLAIN_ORIGIN = /^https?:\/\/[^/\s;,']+$/;

/** Always the app itself, plus each allowlisted plain origin. Anything that is not a plain origin is dropped, so a value can never add directives. */
export function frameAncestorsValue(origins: string[]): string {
  return ["'self'", ...origins.filter((o) => PLAIN_ORIGIN.test(o))].join(' ');
}

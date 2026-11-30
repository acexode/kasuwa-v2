import { evaluate, parseExpression } from '@kasuwa/shared';

const dig = (o: unknown, path: string[]): unknown => path.reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), o);

export type ButtonUser = { id: string; memberId: string | null; name: string };

/**
 * Visibility is the platform expression language evaluated against the record, plus `user.id|memberId|name`.
 * An empty expression means always visible. A broken expression or a runtime error hides the button (fail closed).
 */
export function isVisible(expression: string | null | undefined, record: Record<string, unknown> | null, user: ButtonUser, now = new Date()): boolean {
  const src = expression?.trim();
  if (!src) return true;
  try {
    const ast = parseExpression(src);
    const scope = { ...(record ?? {}), user };
    return evaluate(ast, { get: (path) => dig(scope, path) as never, now }) === true;
  } catch {
    return false;
  }
}

export function validateExpression(src: string | null | undefined): string | null {
  if (!src?.trim()) return null;
  try {
    parseExpression(src);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid expression';
  }
}

const SAFE_SCHEME = /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i;

/** Only http(s), mailto, tel and same-origin paths may be opened: `javascript:` and `data:` links are never allowed. */
export const isSafeUrl = (url: string): boolean => SAFE_SCHEME.test(url.trim());

/** A template may start with a merge field (`{{record.website}}`), so the check runs on the merged result. */
export function mergeUrl(template: string, scope: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_m, path: string) => {
    const v = dig(scope, path.split('.'));
    if (v === null || v === undefined) return '';
    // composite values (name, address) flatten to something readable rather than "[object Object]"
    const text = typeof v === 'object' ? flatten(v as Record<string, unknown>) : String(v);
    return encodeURIComponent(text);
  });
}

function flatten(o: Record<string, unknown>): string {
  if ('primaryEmail' in o) return String(o.primaryEmail ?? '');
  if ('primaryPhoneNumber' in o) return String(o.primaryPhoneNumber ?? '');
  if ('primaryLinkUrl' in o) return String(o.primaryLinkUrl ?? '');
  if ('firstName' in o || 'lastName' in o) return [o.firstName, o.lastName].filter(Boolean).join(' ');
  if ('lat' in o && 'lng' in o) return `${o.lat},${o.lng}`;
  return Object.values(o).filter((x) => typeof x === 'string' || typeof x === 'number').join(' ');
}

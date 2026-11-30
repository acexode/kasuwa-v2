export type MergeContext = Record<string, unknown>;

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function lookup(ctx: MergeContext, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined), ctx);
}

/**
 * Replaces `{{person.name.firstName}}` and `{{ person.name.firstName | there }}` (fallback after a pipe).
 * Values are HTML-escaped when `html` is true. Unknown fields without a fallback render empty.
 */
export function renderMergeFields(template: string, ctx: MergeContext, opts: { html?: boolean } = {}): string {
  return template.replace(/\{\{\s*([\w.]+)\s*(?:\|\s*([^}]*?))?\s*\}\}/g, (_m, path: string, fallback?: string) => {
    const v = lookup(ctx, path);
    const s = v === undefined || v === null || v === '' ? (fallback ?? '') : String(v);
    return opts.html ? esc(s) : s;
  });
}

/** Lists every field referenced by a template (for the merge-field picker and validation). */
export function mergeFieldsIn(template: string): string[] {
  return [...new Set([...template.matchAll(/\{\{\s*([\w.]+)/g)].map((m) => m[1]!))];
}

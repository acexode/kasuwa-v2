/**
 * Command menu query syntax. A leading prefix narrows the menu:
 *   `>` commands only   `#` records only   `/` go to (navigation)   `?` help
 * Pure, so it can be tested without rendering.
 */
export type Mode = 'all' | 'commands' | 'records' | 'goto' | 'help';

const PREFIX: Record<string, Mode> = { '>': 'commands', '#': 'records', '/': 'goto', '?': 'help' };

export function parseQuery(input: string): { mode: Mode; text: string } {
  const first = input.charAt(0);
  const mode = PREFIX[first];
  return mode ? { mode, text: input.slice(1) } : { mode: 'all', text: input };
}

const QUESTION_WORDS = /^(who|whom|whose|which|what|when|where|why|how|how many|how much|is|are|do|does|can|show me|list)\b/i;

/** "which deals in lagos close this month?" or any question word / trailing "?": Ask AI is preselected. */
export function looksLikeQuestion(q: string): boolean {
  const s = q.trim();
  return s.length > 3 && (s.endsWith('?') || (QUESTION_WORDS.test(s) && s.split(/\s+/).length >= 3));
}

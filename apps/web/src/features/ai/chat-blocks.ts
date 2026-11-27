import type { ChatItem } from './chat-state';

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;
export type RenderBlock = { kind: 'item'; item: ChatItem } | { kind: 'steps'; id: string; tools: ToolItem[] };

/** Tool calls that need a person (approvals, questions) or render their own card stay out of the collapsible step list. */
const standalone = (it: ToolItem) => it.state === 'pending_approval' || it.name === 'suggest_filter';

/** Consecutive plain tool calls fold into one "N steps" block; everything else renders as is. */
export function groupItems(items: ChatItem[]): RenderBlock[] {
  const out: RenderBlock[] = [];
  for (const it of items) {
    if (it.kind === 'tool' && !standalone(it)) {
      const last = out[out.length - 1];
      if (last?.kind === 'steps') last.tools.push(it);
      else out.push({ kind: 'steps', id: it.id, tools: [it] });
    } else out.push({ kind: 'item', item: it });
  }
  return out;
}

/** The latest step's summary, or its tool name. */
export function stepsSummary(tools: ToolItem[]): string {
  const last = tools[tools.length - 1];
  return last ? (last.summary ?? last.name) : '';
}

/** Rough share of the model's window the thread uses (4 characters per token). The API reports no token counts. */
export function contextPercent(items: ChatItem[], windowTokens: number): number {
  let chars = 0;
  for (const it of items) {
    if (it.kind === 'user' || it.kind === 'assistant') chars += it.text.length;
    else if (it.kind === 'tool') chars += JSON.stringify(it.args).length + (it.result?.length ?? 0);
  }
  return Math.min(100, Math.round(chars / 4 / windowTokens * 100));
}

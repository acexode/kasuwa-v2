import type { JourneyStep } from '@kasuwa/shared';

export type LayoutNode = { id: string; x: number; y: number; step: JourneyStep };
export type LayoutEdge = { from: string; to: string; label?: 'yes' | 'no' | 'timeout' | 'event' };
export const NODE_W = 240;
export const NODE_H = 66;
const GAP_X = 104;
const GAP_Y = 44;

const successors = (s: JourneyStep): { to: string; label?: LayoutEdge['label'] }[] => {
  const out: { to: string; label?: LayoutEdge['label'] }[] = [];
  if (s.type === 'branch') {
    if (s.yes) out.push({ to: s.yes, label: 'yes' });
    if (s.no) out.push({ to: s.no, label: 'no' });
  } else {
    if (s.next) out.push({ to: s.next, label: s.type === 'wait_until_event' ? 'event' : undefined });
    if (s.type === 'wait_until_event' && s.timeoutNext) out.push({ to: s.timeoutNext, label: 'timeout' });
  }
  return out;
};

/** Layers the graph by distance from the start step (a step reached by several paths sits at its longest distance, so arrows point down). Unreachable steps go in a last row. */
export function layoutJourney(start: string | null, steps: JourneyStep[]): { nodes: LayoutNode[]; edges: LayoutEdge[]; width: number; height: number } {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const depth = new Map<string, number>();
  if (start && byId.has(start)) {
    const queue: [string, number][] = [[start, 0]];
    while (queue.length) {
      const [id, d] = queue.shift()!;
      // The cap stops cycles (which are only valid through a wait step) from growing the depth forever.
      if ((depth.get(id) ?? -1) >= d || d > steps.length) continue;
      depth.set(id, d);
      for (const n of successors(byId.get(id)!)) if (byId.has(n.to)) queue.push([n.to, d + 1]);
    }
  }
  const last = Math.max(-1, ...depth.values());
  for (const s of steps) if (!depth.has(s.id)) depth.set(s.id, last + 1);
  const rows = new Map<number, string[]>();
  for (const s of steps) rows.set(depth.get(s.id)!, [...(rows.get(depth.get(s.id)!) ?? []), s.id]);
  const widest = Math.max(1, ...[...rows.values()].map((r) => r.length));
  const width = widest * NODE_W + (widest - 1) * GAP_X;
  const nodes: LayoutNode[] = [];
  for (const [d, ids] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
    const rowW = ids.length * NODE_W + (ids.length - 1) * GAP_X;
    ids.forEach((id, i) => nodes.push({ id, step: byId.get(id)!, x: (width - rowW) / 2 + i * (NODE_W + GAP_X), y: d * (NODE_H + GAP_Y) }));
  }
  const edges: LayoutEdge[] = steps.flatMap((s) => successors(s).filter((n) => byId.has(n.to)).map((n) => ({ from: s.id, to: n.to, label: n.label })));
  const height = (Math.max(0, ...rows.keys()) + 1) * (NODE_H + GAP_Y);
  return { nodes, edges, width, height };
}

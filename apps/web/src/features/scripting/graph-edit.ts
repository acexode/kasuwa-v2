/** Pure helpers behind the script editor: node factories, the layout the canvas draws, issues, and the save shape. */

export const NODE_TYPES = ['say', 'question', 'branch', 'form', 'compliance', 'consent', 'callback', 'transfer', 'end'] as const;
export type NodeType = (typeof NODE_TYPES)[number];
/** Steps that end the script: they have no "then go to". */
export const TERMINAL: readonly NodeType[] = ['end', 'transfer'];
export const isTerminal = (t: NodeType): boolean => TERMINAL.includes(t);

export type BranchCase = { label?: string; equals?: string; in?: string[]; contains?: string; gt?: number; lt?: number; next: string };
export type FieldKind = 'text' | 'number' | 'date' | 'money';
export type FormField = { object: string; field: string; label: string; kind?: FieldKind; required: boolean };
export type EditNode = {
  id: string; type: NodeType; name?: string; verbatim?: boolean; text?: string; next?: string; variable?: string; answerType?: 'text' | 'choice' | 'yesno'; options?: string[]; required?: boolean;
  cases?: BranchCase[]; default?: string; defaultLabel?: string; title?: string; fields?: FormField[]; target?: string;
};
export type Graph = { start: string; nodes: EditNode[]; translations?: Record<string, Record<string, string>> };

export function newNode(type: NodeType, id: string): EditNode {
  switch (type) {
    case 'say': return { id, type, text: '' };
    case 'question': return { id, type, text: '', variable: id, answerType: 'text', required: true };
    case 'branch': return { id, type, variable: '', cases: [] };
    case 'form': return { id, type, title: '', text: '', fields: [] };
    case 'compliance': return { id, type, text: '', verbatim: true };
    case 'consent': return { id, type, text: '', verbatim: true };
    case 'callback': return { id, type, text: '' };
    case 'transfer': return { id, type, target: '' };
    case 'end': return { id, type, text: '' };
  }
}

/** A unique node id like `say2`. */
export function nextId(nodes: EditNode[], type: NodeType): string {
  const used = new Set(nodes.map((n) => n.id));
  for (let i = 1; ; i++) if (!used.has(`${type}${i}`)) return `${type}${i}`;
}

/** `equals:yes=>q2` per line (also `in:a|b`, `contains:x`, `gt:5`, `lt:5`). */
export function casesToText(cases: BranchCase[]): string {
  return cases.map((c) => {
    const [k, v] = c.equals !== undefined ? ['equals', c.equals] : c.in ? ['in', c.in.join('|')] : c.contains !== undefined ? ['contains', c.contains] : c.gt !== undefined ? ['gt', String(c.gt)] : ['lt', String(c.lt ?? 0)];
    return `${k}:${v}=>${c.next}`;
  }).join('\n');
}

export function parseCases(text: string): BranchCase[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).flatMap((line) => {
    const m = /^(equals|in|contains|gt|lt):(.*)=>(.*)$/.exec(line);
    if (!m) return [];
    const [, k, v, next] = m as unknown as [string, string, string, string];
    const next2 = next.trim();
    if (k === 'equals') return [{ equals: v, next: next2 }];
    if (k === 'in') return [{ in: v.split('|'), next: next2 }];
    if (k === 'contains') return [{ contains: v, next: next2 }];
    return Number.isFinite(Number(v)) ? [{ [k]: Number(v), next: next2 } as BranchCase] : [];
  });
}

/** `person.city|City|required` per line. */
export const fieldsToText = (fields: FormField[]): string => fields.map((f) => `${f.object}.${f.field}|${f.label}${f.required ? '|required' : ''}`).join('\n');

export function parseFields(text: string): FormField[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).flatMap((line) => {
    const [path = '', label = '', flag] = line.split('|');
    const [object, field] = path.split('.');
    return object && field ? [{ object, field, label: label || field, required: flag?.trim() === 'required' }] : [];
  });
}

/** The save shape: drops empty optional values and half-filled rows so the API schema accepts a draft that is still being written. */
export function toGraph(g: Graph): Graph {
  const nodes = g.nodes.map((n) => {
    const out: Record<string, unknown> = { ...n };
    for (const k of Object.keys(out)) if (out[k] === '' || out[k] === undefined) delete out[k];
    if (n.type !== 'question') { delete out.answerType; delete out.options; delete out.required; if (n.type !== 'branch') delete out.variable; }
    if (isTerminal(n.type)) delete out.next;
    if (n.type === 'branch') {
      out.cases = (n.cases ?? []).filter((c) => c.next).map((c) => { const k: Record<string, unknown> = { ...c }; if (!k.label) delete k.label; return k; });
      if (!out.variable) out.variable = 'value';
    }
    if (n.type === 'form') {
      out.title = n.title ?? '';
      out.fields = (n.fields ?? []).filter((f) => f.field).map((f) => ({ ...f }));
    }
    if (n.type === 'transfer') out.target = n.target ?? '';
    if (n.type === 'say' || n.type === 'question' || n.type === 'compliance' || n.type === 'consent') out.text = n.text ?? '';
    return out as EditNode;
  });
  const tr = Object.fromEntries(Object.entries(g.translations ?? {}).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).filter(([, v]) => v.trim()))]));
  return { start: g.start, nodes, ...(Object.keys(tr).length ? { translations: tr } : {}) };
}

// ---- layout ----------------------------------------------------------------------------------------------------------

export type Column = { label: string; items: LayoutItem[] };
/** One step on the canvas. A branch also carries the columns drawn under it. */
export type LayoutItem = { id: string; columns?: Column[] };

const byId = (g: Graph) => new Map(g.nodes.map((n) => [n.id, n]));

export const caseLabel = (c: BranchCase): string =>
  c.label ?? (c.equals !== undefined ? c.equals : c.in ? c.in.join(', ') : c.contains !== undefined ? c.contains : c.gt !== undefined ? `> ${c.gt}` : c.lt !== undefined ? `< ${c.lt}` : '');

/** Where a step leads, in the order the canvas draws them. */
export function targetsOf(n: EditNode): string[] {
  if (n.type === 'branch') return [...(n.cases ?? []).map((c) => c.next), ...(n.default ? [n.default] : [])].filter(Boolean);
  return isTerminal(n.type) || !n.next ? [] : [n.next];
}

/**
 * The canvas layout: a trunk of steps, with a column per branch outcome. Outcomes that rejoin (two columns reaching the same step)
 * stop at the join and the trunk carries on from there; steps that cannot be reached from the start are appended last.
 */
export function layoutGraph(g: Graph, otherwise: string): LayoutItem[] {
  const map = byId(g);
  const reach = (from: string): string[] => {
    const seen: string[] = [];
    const stack = [from];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.includes(id) || !map.has(id)) continue;
      seen.push(id);
      stack.push(...[...targetsOf(map.get(id)!)].reverse());
    }
    return seen;
  };
  const placed = new Set<string>();
  const walk = (from: string | undefined, stop: Set<string>): LayoutItem[] => {
    const items: LayoutItem[] = [];
    let cur = from;
    while (cur && map.has(cur) && !placed.has(cur) && !stop.has(cur)) {
      const n = map.get(cur)!;
      placed.add(cur);
      if (n.type === 'branch') {
        const outs = [
          ...(n.cases ?? []).filter((c) => c.next).map((c) => ({ label: caseLabel(c), to: c.next })),
          ...(n.default ? [{ label: n.defaultLabel ?? otherwise, to: n.default }] : []),
        ];
        const sets = outs.map((o) => reach(o.to));
        const joins = new Set(sets.flatMap((s, i) => s.filter((id) => sets.some((t, j) => j !== i && t.includes(id)))));
        const inner = new Set([...stop, ...joins]);
        const columns = outs.map((o) => ({ label: o.label, items: walk(o.to, inner) }));
        items.push({ id: cur, columns });
        cur = sets[0]?.find((id) => joins.has(id));
        continue;
      }
      items.push({ id: cur });
      cur = isTerminal(n.type) ? undefined : n.next;
    }
    return items;
  };
  const trunk = walk(g.start, new Set());
  for (const n of g.nodes) if (!placed.has(n.id)) trunk.push(...walk(n.id, new Set()));
  return trunk;
}

/** Step ids in the order the canvas numbers them: down the trunk, left to right through each branch. */
export function stepOrder(items: LayoutItem[]): string[] {
  return items.flatMap((it) => [it.id, ...(it.columns ?? []).flatMap((c) => stepOrder(c.items))]);
}

/** What stops a step working, keyed by step id. Mirrors the server's publish checks so the canvas can flag them early. */
export function nodeIssues(g: Graph): Record<string, string> {
  const map = byId(g);
  const out: Record<string, string> = {};
  const set = (id: string, msg: string) => { out[id] ??= msg; };
  const reachable = new Set<string>();
  const stack = map.has(g.start) ? [g.start] : [];
  while (stack.length) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    stack.push(...targetsOf(map.get(id)!).filter((t) => map.has(t)));
  }
  for (const n of g.nodes) {
    if ((n.type === 'say' || n.type === 'question' || n.type === 'compliance' || n.type === 'consent') && !(n.text ?? '').trim()) set(n.id, 'empty');
    if (n.type === 'form' && !(n.fields ?? []).some((f) => f.field)) set(n.id, 'noFields');
    if (n.type === 'branch' && !(n.cases ?? []).some((c) => c.next)) set(n.id, 'noCases');
    if (n.type === 'transfer' && !(n.target ?? '').trim()) set(n.id, 'noTarget');
    if (n.type === 'question' && n.answerType === 'choice' && !(n.options ?? []).length) set(n.id, 'noOptions');
    if (!isTerminal(n.type) && n.type !== 'branch' && !n.next) set(n.id, 'noNext');
    if (targetsOf(n).some((t) => !map.has(t))) set(n.id, 'missing');
    if (!reachable.has(n.id)) set(n.id, 'unreachable');
  }
  return out;
}

/** Puts `node` after `afterId`: a branch takes it on its otherwise path; a terminal step takes it just before itself. */
export function insertAfter(g: Graph, afterId: string | undefined, node: EditNode): Graph {
  const nodes = [...g.nodes];
  const sel = nodes.find((n) => n.id === afterId);
  if (!sel) {
    const tail = nodes.find((n) => !isTerminal(n.type) && n.type !== 'branch' && !n.next);
    if (tail) nodes[nodes.indexOf(tail)] = { ...tail, next: node.id };
    return { ...g, nodes: [...nodes, node], start: g.nodes.length ? g.start : node.id };
  }
  const idx = nodes.indexOf(sel);
  if (isTerminal(sel.type)) {
    // Before the terminal: whoever pointed at it now points at the new step.
    const repoint = (id: string | undefined) => (id === sel.id ? node.id : id);
    const clean = nodes.map((n) => {
      const o: EditNode = { ...n, next: repoint(n.next), default: repoint(n.default) };
      if (n.cases) o.cases = n.cases.map((c) => ({ ...c, next: repoint(c.next) ?? c.next }));
      if (o.next === undefined) delete o.next;
      if (o.default === undefined) delete o.default;
      return o;
    });
    const added = isTerminal(node.type) || node.type === 'branch' ? node : { ...node, next: sel.id };
    return { start: g.start === sel.id ? node.id : g.start, nodes: [...clean.slice(0, idx), added, ...clean.slice(idx)], ...(g.translations ? { translations: g.translations } : {}) };
  }
  if (sel.type === 'branch') {
    const added = isTerminal(node.type) || node.type === 'branch' || !sel.default ? node : { ...node, next: sel.default };
    nodes[idx] = { ...sel, default: node.id };
    return { ...g, nodes: [...nodes.slice(0, idx + 1), added, ...nodes.slice(idx + 1)] };
  }
  const added = isTerminal(node.type) || node.type === 'branch' || !sel.next ? node : { ...node, next: sel.next };
  nodes[idx] = { ...sel, next: node.id };
  return { ...g, nodes: [...nodes.slice(0, idx + 1), added, ...nodes.slice(idx + 1)] };
}

/** Removes a step and joins the gap: anything that led to it now leads to what it led to. */
export function removeNode(g: Graph, id: string): Graph {
  const gone = g.nodes.find((n) => n.id === id);
  if (!gone) return g;
  const onward = gone.type === 'branch' ? gone.default : gone.next;
  const repoint = (v: string | undefined) => (v === id ? onward : v);
  const nodes = g.nodes.filter((n) => n.id !== id).map((n) => {
    const o: EditNode = { ...n, next: repoint(n.next), default: repoint(n.default) };
    if (n.cases) o.cases = n.cases.map((c) => ({ ...c, next: repoint(c.next) ?? '' }));
    if (o.next === undefined) delete o.next;
    if (o.default === undefined) delete o.default;
    return o;
  });
  const translations = g.translations && Object.fromEntries(Object.entries(g.translations).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).filter(([nid]) => nid !== id))]));
  return { start: g.start === id ? (onward ?? nodes[0]?.id ?? '') : g.start, nodes, ...(translations ? { translations } : {}) };
}

/** Language coverage: the base language is whole; a translation counts the steps that carry text. */
export function languageCoverage(g: Graph): { code: string; pct: number }[] {
  const texty = g.nodes.filter((n) => n.type === 'form' || (typeof n.text === 'string' && n.text.length > 0));
  return [{ code: 'en', pct: 100 }, ...Object.entries(g.translations ?? {}).map(([code, m]) => ({ code, pct: texty.length ? Math.round((texty.filter((n) => (m[n.id] ?? '').trim()).length / texty.length) * 100) : 0 }))];
}

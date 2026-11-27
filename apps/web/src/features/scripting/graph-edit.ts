/** Pure helpers behind the script builder: node factories and the text forms of branch cases and form fields. */

export const NODE_TYPES = ['say', 'question', 'branch', 'form', 'compliance', 'end'] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export type BranchCase = { equals?: string; in?: string[]; contains?: string; gt?: number; lt?: number; next: string };
export type FormField = { object: string; field: string; label: string; required: boolean };
export type EditNode = {
  id: string; type: NodeType; text?: string; next?: string; variable?: string; answerType?: 'text' | 'choice' | 'yesno'; options?: string[]; required?: boolean;
  cases?: BranchCase[]; default?: string; title?: string; fields?: FormField[];
};
export type Graph = { start: string; nodes: EditNode[] };

export function newNode(type: NodeType, id: string): EditNode {
  switch (type) {
    case 'say': return { id, type, text: '' };
    case 'question': return { id, type, text: '', variable: id, answerType: 'text', required: true };
    case 'branch': return { id, type, variable: '', cases: [{ equals: '', next: '' }] };
    case 'form': return { id, type, title: '', fields: [{ object: 'person', field: '', label: '', required: false }] };
    case 'compliance': return { id, type, text: '' };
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

/** Drops empty optional values so the API schema accepts the graph. */
export function toGraph(g: Graph): Graph {
  return {
    start: g.start,
    nodes: g.nodes.map((n) => {
      const out: Record<string, unknown> = { ...n };
      for (const k of Object.keys(out)) if (out[k] === '' || out[k] === undefined) delete out[k];
      if (n.type !== 'question') { delete out.answerType; delete out.options; delete out.required; if (n.type !== 'branch') delete out.variable; }
      return out as EditNode;
    }),
  };
}

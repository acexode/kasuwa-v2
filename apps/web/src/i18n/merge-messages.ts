type Tree = Record<string, unknown>;

const isTree = (v: unknown): v is Tree => !!v && typeof v === 'object' && !Array.isArray(v);

/** Deep-merge `add` into `base` without mutating either; used to grow the browser's message set as routes load. */
export function mergeMessages(base: Tree, add: Tree): Tree {
  const out: Tree = { ...base };
  for (const [k, v] of Object.entries(add)) out[k] = isTree(v) && isTree(out[k]) ? mergeMessages(out[k] as Tree, v) : v;
  return out;
}

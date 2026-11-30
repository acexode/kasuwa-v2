/** Minimal tiptap/ProseMirror JSON helpers: plain text (search), markdown (export) and mention extraction. */
export type RichNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: RichNode[];
};

const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'bulletList', 'orderedList', 'taskList', 'taskItem']);

export function isRichDoc(v: unknown): v is RichNode {
  return !!v && typeof v === 'object' && (v as RichNode).type === 'doc';
}

function walk(node: RichNode, visit: (n: RichNode) => void): void {
  visit(node);
  for (const c of node.content ?? []) walk(c, visit);
}

/** Member ids mentioned anywhere in the document (`mention` nodes carry `attrs.id` = tenant_member id). */
export function extractMentions(doc: unknown): string[] {
  if (!isRichDoc(doc)) return [];
  const ids = new Set<string>();
  walk(doc, (n) => {
    if (n.type === 'mention' && typeof n.attrs?.id === 'string') ids.add(n.attrs.id);
  });
  return [...ids];
}

export function toPlainText(doc: unknown): string {
  if (!isRichDoc(doc)) return '';
  const parts: string[] = [];
  const render = (n: RichNode): void => {
    if (n.type === 'text') parts.push(n.text ?? '');
    else if (n.type === 'mention') parts.push(`@${(n.attrs?.label as string) ?? ''}`);
    else if (n.type === 'hardBreak') parts.push('\n');
    for (const c of n.content ?? []) render(c);
    if (n.type && BLOCKS.has(n.type) && n.type !== 'bulletList' && n.type !== 'orderedList') parts.push('\n');
  };
  render(doc);
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function inline(n: RichNode): string {
  if (n.type === 'mention') return `@${(n.attrs?.label as string) ?? ''}`;
  if (n.type === 'hardBreak') return '  \n';
  if (n.type === 'image') return `![${(n.attrs?.alt as string) ?? ''}](${(n.attrs?.src as string) ?? ''})`;
  let t = n.type === 'text' ? (n.text ?? '') : (n.content ?? []).map(inline).join('');
  for (const m of n.marks ?? []) {
    if (m.type === 'bold') t = `**${t}**`;
    else if (m.type === 'italic') t = `_${t}_`;
    else if (m.type === 'code') t = `\`${t}\``;
    else if (m.type === 'strike') t = `~~${t}~~`;
    else if (m.type === 'link') t = `[${t}](${(m.attrs?.href as string) ?? ''})`;
  }
  return t;
}

export function toMarkdown(doc: unknown): string {
  if (!isRichDoc(doc)) return '';
  const block = (n: RichNode, prefix = ''): string => {
    switch (n.type) {
      case 'heading': return `${'#'.repeat(Number(n.attrs?.level ?? 1))} ${(n.content ?? []).map(inline).join('')}`;
      case 'paragraph': return (n.content ?? []).map(inline).join('');
      case 'codeBlock': return '```\n' + (n.content ?? []).map((c) => c.text ?? '').join('') + '\n```';
      case 'blockquote': return (n.content ?? []).map((c) => block(c)).join('\n\n').split('\n').map((l) => `> ${l}`).join('\n');
      case 'bulletList': return (n.content ?? []).map((li) => `${prefix}- ${(li.content ?? []).map((c) => block(c, prefix + '  ')).join('\n')}`).join('\n');
      case 'orderedList': return (n.content ?? []).map((li, i) => `${prefix}${i + 1}. ${(li.content ?? []).map((c) => block(c, prefix + '   ')).join('\n')}`).join('\n');
      case 'taskList': return (n.content ?? []).map((li) => `${prefix}- [${li.attrs?.checked ? 'x' : ' '}] ${(li.content ?? []).map((c) => block(c, prefix + '  ')).join('\n')}`).join('\n');
      case 'horizontalRule': return '---';
      default: return inline(n);
    }
  };
  return (doc.content ?? []).map((n) => block(n)).join('\n\n').trim();
}

export function emptyDoc(): RichNode {
  return { type: 'doc', content: [{ type: 'paragraph' }] };
}

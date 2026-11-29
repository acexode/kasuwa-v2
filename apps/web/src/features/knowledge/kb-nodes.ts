import { mergeAttributes, Node, type JSONContent, type MarkdownParseHelpers, type MarkdownRendererHelpers, type MarkdownToken } from '@tiptap/react';

/**
 * Callout and video blocks. Both stay markdown-compatible:
 *   > [!WARNING] text      (also NOTE)        a callout
 *   [video: Caption](https://...)             a video on its own line
 * Other markdown readers see a quote and a link, so nothing is lost outside the help centre.
 */

export const CALLOUT_KINDS = ['warning', 'note'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const CALLOUT_RE = /^[ ]{0,3}>[ \t]*\[!(WARNING|NOTE|INFO)\][ \t]*([^\n]*)(?:\n|$)((?:[ ]{0,3}>(?!\s*\[!)[^\n]*(?:\n|$))*)/i;

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return { kind: { default: 'warning', parseHTML: (el) => (el.getAttribute('data-callout') === 'note' ? 'note' : 'warning'), renderHTML: (a) => ({ 'data-callout': a.kind as string }) } };
  },
  parseHTML() { return [{ tag: 'div[data-callout]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { class: 'kb-callout' }), 0]; },
  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start: (src: string) => src.search(/^[ ]{0,3}>[ \t]*\[!(?:WARNING|NOTE|INFO)\]/im),
    tokenize(src: string, _tokens: MarkdownToken[], lexer: { inlineTokens: (s: string) => MarkdownToken[] }): MarkdownToken | undefined {
      const m = CALLOUT_RE.exec(src);
      if (!m) return undefined;
      const rest = (m[3] ?? '').split('\n').map((l) => l.replace(/^[ ]{0,3}>[ ]?/, '')).filter((l, i, a) => l.length || i < a.length - 1).join('\n').trim();
      const text = [m[2]!.trim(), rest].filter(Boolean).join('\n');
      return { type: 'callout', raw: m[0], kind: m[1]!.toUpperCase() === 'WARNING' ? 'warning' : 'note', text, tokens: lexer.inlineTokens(text) };
    },
  },
  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    return helpers.createNode('callout', { kind: token.kind === 'note' ? 'note' : 'warning' }, helpers.parseInline(token.tokens ?? []));
  },
  renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
    const text = helpers.renderChildren(node.content ?? []).split('\n').join('\n> ');
    return `> [!${node.attrs?.kind === 'note' ? 'NOTE' : 'WARNING'}] ${text}`.trimEnd();
  },
});

const VIDEO_RE = /^\[video:[ \t]*([^\]\n]*)\]\((https:\/\/[^)\s]+)\)[ \t]*(?:\n|$)/i;

export const Video = Node.create({
  name: 'video',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { src: { default: '' }, title: { default: '' } }; },
  parseHTML() { return [{ tag: 'div[data-video]', getAttrs: (el) => ({ src: (el as HTMLElement).getAttribute('data-video') ?? '', title: (el as HTMLElement).getAttribute('data-title') ?? '' }) }]; },
  renderHTML({ node }) {
    return ['div', { 'data-video': node.attrs.src as string, 'data-title': node.attrs.title as string, class: 'kb-video' }, ['span', { class: 'kb-video-play', 'aria-hidden': 'true' }], ['span', { class: 'kb-video-title' }, (node.attrs.title as string) || (node.attrs.src as string)]];
  },
  markdownTokenizer: {
    name: 'video',
    level: 'block',
    start: (src: string) => src.search(/^\[video:/im),
    tokenize(src: string): MarkdownToken | undefined {
      const m = VIDEO_RE.exec(src);
      return m ? { type: 'video', raw: m[0], title: m[1]!.trim(), src: m[2]! } : undefined;
    },
  },
  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    return helpers.createNode('video', { src: token.src ?? '', title: token.title ?? '' });
  },
  renderMarkdown(node: JSONContent) {
    return `[video: ${(node.attrs?.title ?? '').replace(/[\][\n]/g, ' ')}](${node.attrs?.src ?? ''})`;
  },
});

'use client';

import { Markdown } from '@tiptap/markdown';
import Placeholder from '@tiptap/extension-placeholder';
import { Editor, EditorContent, Extension, useEditor, useEditorState, type AnyExtension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { LinkIcon, cn } from '@kasuwa/ui';

/** Only http(s), mailto and relative links are kept, matching what the article view renders as clickable. */
const SAFE_LINK = /^(https?:\/\/|mailto:|\/)/i;

/** Node set mirrors what `MarkdownView` understands, so what you see here is what readers get. */
function bodyExtensions(extra: AnyExtension[] = []): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      // Not representable in the stored markdown or the article view.
      underline: false,
      strike: false,
      link: { openOnClick: false, autolink: false, protocols: ['mailto'], isAllowedUri: (url) => SAFE_LINK.test(url) },
    }),
    Markdown,
    ...extra,
  ];
}

/** Pure markdown round trip through a headless editor; exported for tests and for normalising stored text. */
export function roundTripMarkdown(md: string): string {
  const editor = new Editor({ extensions: bodyExtensions(), content: md, contentType: 'markdown' });
  const out = editor.getMarkdown();
  editor.destroy();
  return out;
}

const tool = 'inline-flex h-8 min-w-8 items-center justify-center rounded-[8px] px-2 text-[13px] font-semibold text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40 aria-pressed:bg-surface-sunken aria-pressed:text-ink aria-pressed:shadow-[inset_0_0_0_1px_var(--k-ring-control)]';

// Same type scale as the rendered article (markdown.tsx).
const surface = cn(
  'px-4 py-3 text-[15px] leading-[1.65]',
  '[&_.ProseMirror]:flex [&_.ProseMirror]:min-h-[260px] [&_.ProseMirror]:flex-col [&_.ProseMirror]:gap-3 [&_.ProseMirror]:outline-none',
  '[&_.ProseMirror_p]:m-0',
  '[&_.ProseMirror_h1]:m-0 [&_.ProseMirror_h1]:mt-2 [&_.ProseMirror_h1]:text-2xl [&_.ProseMirror_h1]:font-semibold [&_.ProseMirror_h1]:tracking-[-0.02em]',
  '[&_.ProseMirror_h2]:m-0 [&_.ProseMirror_h2]:mt-2 [&_.ProseMirror_h2]:text-xl [&_.ProseMirror_h2]:font-semibold [&_.ProseMirror_h2]:tracking-[-0.01em]',
  '[&_.ProseMirror_h3]:m-0 [&_.ProseMirror_h3]:mt-2 [&_.ProseMirror_h3]:text-lg [&_.ProseMirror_h3]:font-semibold',
  '[&_.ProseMirror_ul]:m-0 [&_.ProseMirror_ul]:flex [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:flex-col [&_.ProseMirror_ul]:gap-1 [&_.ProseMirror_ul]:pl-6',
  '[&_.ProseMirror_ol]:m-0 [&_.ProseMirror_ol]:flex [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:flex-col [&_.ProseMirror_ol]:gap-1 [&_.ProseMirror_ol]:pl-6',
  '[&_.ProseMirror_li_p]:m-0',
  '[&_.ProseMirror_blockquote]:m-0 [&_.ProseMirror_blockquote]:border-l-2 [&_.ProseMirror_blockquote]:border-ring-control [&_.ProseMirror_blockquote]:pl-3 [&_.ProseMirror_blockquote]:text-slate-strong',
  '[&_.ProseMirror_pre]:m-0 [&_.ProseMirror_pre]:overflow-x-auto [&_.ProseMirror_pre]:rounded-[8px] [&_.ProseMirror_pre]:bg-surface-sunken [&_.ProseMirror_pre]:p-3 [&_.ProseMirror_pre]:font-mono [&_.ProseMirror_pre]:text-[13px] [&_.ProseMirror_pre]:leading-normal',
  '[&_.ProseMirror_code]:rounded-[4px] [&_.ProseMirror_code]:bg-surface-sunken [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:py-px [&_.ProseMirror_code]:font-mono [&_.ProseMirror_code]:text-[0.9em]',
  '[&_.ProseMirror_pre_code]:bg-transparent [&_.ProseMirror_pre_code]:p-0 [&_.ProseMirror_pre_code]:text-[13px]',
  '[&_.ProseMirror_a]:text-jade-link [&_.ProseMirror_a]:underline',
  '[&_.ProseMirror_hr]:my-2 [&_.ProseMirror_hr]:border-divider',
  '[&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-text-disabled [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]',
);

export type BodyEditorProps = { value: string; onChange: (markdown: string) => void; disabled?: boolean; ariaLabel: string; placeholder: string };

/** Formatted (WYSIWYG) editor for article bodies. Markdown in, markdown out, so storage and readers are unchanged. */
export function BodyEditor({ value, onChange, disabled = false, ariaLabel, placeholder }: BodyEditorProps) {
  const t = useTranslations('knowledge.editor');
  const [link, setLink] = useState<string | null>(null);
  const openLink = useRef<() => void>(() => undefined);
  const linkInput = useRef<HTMLInputElement>(null);

  const editor = useEditor({
    extensions: bodyExtensions([
      Placeholder.configure({ placeholder }),
      Extension.create({ name: 'linkShortcut', addKeyboardShortcuts: () => ({ 'Mod-k': () => { openLink.current(); return true; } }) }),
    ]),
    content: value,
    contentType: 'markdown',
    editable: !disabled,
    immediatelyRender: false,
    editorProps: { attributes: { 'aria-label': ariaLabel, role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor: e }) => onChange(e.getMarkdown()),
  });

  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h2: !!e?.isActive('heading', { level: 2 }), h3: !!e?.isActive('heading', { level: 3 }), bold: !!e?.isActive('bold'), italic: !!e?.isActive('italic'),
      ul: !!e?.isActive('bulletList'), ol: !!e?.isActive('orderedList'), quote: !!e?.isActive('blockquote'), code: !!e?.isActive('codeBlock'), link: !!e?.isActive('link'),
    }),
  });

  openLink.current = () => {
    if (!editor || disabled) return;
    setLink((editor.getAttributes('link').href as string | undefined) ?? 'https://');
    requestAnimationFrame(() => linkInput.current?.select());
  };
  const applyLink = (href: string) => {
    if (!editor) return;
    const chain = editor.chain().focus().extendMarkRange('link');
    const url = href.trim();
    if (!url || url === 'https://') chain.unsetLink().run();
    else if (SAFE_LINK.test(url)) chain.setLink({ href: url }).run();
    setLink(null);
  };

  const run = (fn: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () => { if (editor && !disabled) fn(editor.chain().focus()).run(); };
  const buttons: [string, string, string, boolean, () => void, string?][] = [
    ['h2', 'H2', t('tool.h2'), active?.h2 ?? false, run((c) => c.toggleHeading({ level: 2 }))],
    ['h3', 'H3', t('tool.h3'), active?.h3 ?? false, run((c) => c.toggleHeading({ level: 3 }))],
    ['bold', 'B', t('tool.bold'), active?.bold ?? false, run((c) => c.toggleBold())],
    ['italic', 'I', t('tool.italic'), active?.italic ?? false, run((c) => c.toggleItalic()), 'italic'],
    ['ul', '•', t('tool.ul'), active?.ul ?? false, run((c) => c.toggleBulletList())],
    ['ol', '1.', t('tool.ol'), active?.ol ?? false, run((c) => c.toggleOrderedList())],
    ['quote', '❝', t('tool.quote'), active?.quote ?? false, run((c) => c.toggleBlockquote())],
    ['code', '</>', t('tool.code'), active?.code ?? false, run((c) => c.toggleCodeBlock()), 'font-mono text-[12px]'],
  ];

  return (
    <div className="flex flex-col overflow-hidden rounded-[10px] bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
      <div role="toolbar" aria-label={t('toolbar')} className="flex flex-wrap items-center gap-0.5 border-b border-divider bg-surface-sunken px-1.5 py-1">
        {buttons.map(([key, glyph, label, on, onClick, extra]) => (
          // Keep the editor selection when a toolbar button is pressed.
          <button key={key} type="button" aria-label={label} title={label} aria-pressed={on} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className={cn(tool, extra)}>{glyph}</button>
        ))}
        <button type="button" aria-label={t('tool.link')} title={`${t('tool.link')} · ⌘K`} aria-pressed={active?.link ?? false} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => openLink.current()} className={tool}><LinkIcon size={14} strokeWidth={2} aria-hidden /></button>
      </div>
      {link !== null && (
        <form className="flex items-center gap-2 border-b border-divider px-3 py-1.5" onSubmit={(e) => { e.preventDefault(); applyLink(link); }}>
          <input ref={linkInput} autoFocus aria-label={t('linkAddress')} value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setLink(null); editor?.commands.focus(); } }} className="h-8 min-w-0 flex-1 rounded-[8px] bg-transparent px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none" />
          <button type="submit" className={tool}>{t('linkApply')}</button>
          {active?.link && <button type="button" className={tool} onClick={() => applyLink('')}>{t('linkRemove')}</button>}
        </form>
      )}
      <EditorContent editor={editor} className={surface} />
    </div>
  );
}

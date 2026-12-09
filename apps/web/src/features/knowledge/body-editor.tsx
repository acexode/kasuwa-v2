'use client';

import { Markdown } from '@tiptap/markdown';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Editor, EditorContent, Extension, useEditor, useEditorState, type AnyExtension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ApiIcon, BoldIcon, ChevronDownIcon, DropdownMenu, ImageIcon, ItalicIcon, LinkIcon, MeetIcon, NoteIcon, NumberedListIcon, QueuesIcon, SparklesIcon, TableIcon, cn } from '@kasuwa/ui';
import { Callout, Video } from './kb-nodes';
import { videoEmbed } from './video-embed';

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
    Callout,
    Video,
    Image.configure({ allowBase64: false }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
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

const tool = 'inline-flex h-8 min-w-8 flex-none items-center justify-center gap-1 rounded-[6px] px-0 text-[13px] font-semibold text-slate-strong outline-none hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40 aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-[inset_0_0_0_1px_var(--k-ring-control)]';
const sep = <span aria-hidden className="h-5 w-px flex-none bg-ring" />;
const miniBtn = 'inline-flex h-8 items-center justify-center rounded-[6px] px-2 text-[13px] font-semibold text-slate-strong outline-none hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40';
const textField = 'h-8 min-w-0 rounded-[8px] bg-transparent px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled';

// The article body type scale from the design: 16px text on a 1.65 line, 16px semibold headings.
const surface = cn(
  'py-1 pb-6 text-[16px] leading-[1.65] text-ink',
  '[&_.ProseMirror]:flex [&_.ProseMirror]:min-h-[260px] [&_.ProseMirror]:flex-col [&_.ProseMirror]:gap-4 [&_.ProseMirror]:outline-none',
  '[&_.ProseMirror_p]:m-0',
  '[&_.ProseMirror_h1]:m-0 [&_.ProseMirror_h1]:mt-2 [&_.ProseMirror_h1]:text-[20px] [&_.ProseMirror_h1]:leading-[1.3] [&_.ProseMirror_h1]:font-semibold',
  '[&_.ProseMirror_h2]:m-0 [&_.ProseMirror_h2]:mt-2 [&_.ProseMirror_h2]:text-[16px] [&_.ProseMirror_h2]:leading-[1.3] [&_.ProseMirror_h2]:font-semibold',
  '[&_.ProseMirror_h3]:m-0 [&_.ProseMirror_h3]:mt-2 [&_.ProseMirror_h3]:text-[14px] [&_.ProseMirror_h3]:leading-[1.3] [&_.ProseMirror_h3]:font-semibold',
  '[&_.ProseMirror_ul]:m-0 [&_.ProseMirror_ul]:flex [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:flex-col [&_.ProseMirror_ul]:gap-2 [&_.ProseMirror_ul]:pl-6 [&_.ProseMirror_ul]:leading-[1.6]',
  '[&_.ProseMirror_ol]:m-0 [&_.ProseMirror_ol]:flex [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:flex-col [&_.ProseMirror_ol]:gap-2 [&_.ProseMirror_ol]:pl-6 [&_.ProseMirror_ol]:leading-[1.6]',
  '[&_.ProseMirror_li_p]:m-0',
  '[&_.ProseMirror_blockquote]:m-0 [&_.ProseMirror_blockquote]:border-l-2 [&_.ProseMirror_blockquote]:border-ring-control [&_.ProseMirror_blockquote]:pl-3 [&_.ProseMirror_blockquote]:text-slate-strong',
  '[&_.ProseMirror_pre]:m-0 [&_.ProseMirror_pre]:overflow-x-auto [&_.ProseMirror_pre]:rounded-[8px] [&_.ProseMirror_pre]:bg-divider [&_.ProseMirror_pre]:p-3 [&_.ProseMirror_pre]:font-mono [&_.ProseMirror_pre]:text-[13px] [&_.ProseMirror_pre]:leading-normal',
  '[&_.ProseMirror_code]:rounded-[3px] [&_.ProseMirror_code]:bg-divider [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:font-mono [&_.ProseMirror_code]:text-[14px]',
  '[&_.ProseMirror_pre_code]:bg-transparent [&_.ProseMirror_pre_code]:p-0 [&_.ProseMirror_pre_code]:text-[13px]',
  '[&_.ProseMirror_a]:text-jade-link [&_.ProseMirror_a]:underline',
  '[&_.ProseMirror_hr]:my-2 [&_.ProseMirror_hr]:border-divider',
  '[&_.ProseMirror_img]:h-auto [&_.ProseMirror_img]:max-w-full [&_.ProseMirror_img]:rounded-[10px] [&_.ProseMirror_img.ProseMirror-selectednode]:outline-2 [&_.ProseMirror_img.ProseMirror-selectednode]:outline-focus',
  // Callouts: a tinted block with the design's icon drawn by a mask, so it follows the token colour.
  '[&_.kb-callout]:relative [&_.kb-callout]:rounded-[10px] [&_.kb-callout]:py-3 [&_.kb-callout]:pr-4 [&_.kb-callout]:pl-11 [&_.kb-callout]:text-[14px] [&_.kb-callout]:leading-[1.6]',
  '[&_.kb-callout]:before:absolute [&_.kb-callout]:before:top-[15px] [&_.kb-callout]:before:left-4 [&_.kb-callout]:before:size-4 [&_.kb-callout]:before:bg-current [&_.kb-callout]:before:content-[""]',
  '[&_.kb-callout[data-callout=warning]]:bg-champagne-tint [&_.kb-callout[data-callout=warning]]:text-ink [&_.kb-callout[data-callout=warning]]:before:text-champagne-text [&_.kb-callout[data-callout=warning]]:before:[mask:var(--kb-icon-warning)_center/16px_no-repeat]',
  '[&_.kb-callout[data-callout=note]]:bg-jade-tint [&_.kb-callout[data-callout=note]]:text-ink [&_.kb-callout[data-callout=note]]:before:text-jade-text [&_.kb-callout[data-callout=note]]:before:[mask:var(--kb-icon-info)_center/16px_no-repeat]',
  '[&_.kb-video]:flex [&_.kb-video]:items-center [&_.kb-video]:gap-3 [&_.kb-video]:rounded-[10px] [&_.kb-video]:bg-surface-sunken [&_.kb-video]:px-4 [&_.kb-video]:py-3 [&_.kb-video]:text-[14px] [&_.kb-video]:shadow-[inset_0_0_0_1px_var(--k-ring)]',
  '[&_.kb-video-play]:size-4 [&_.kb-video-play]:flex-none [&_.kb-video-play]:bg-slate-strong [&_.kb-video-play]:[mask:var(--kb-icon-video)_center/16px_no-repeat]',
  '[&_.ProseMirror-selectednode.kb-video]:shadow-[inset_0_0_0_2px_var(--k-focus)]',
  '[&_.ProseMirror_table]:w-full [&_.ProseMirror_table]:border-collapse [&_.ProseMirror_table]:text-[14px] [&_.ProseMirror_table]:leading-[1.5]',
  '[&_.ProseMirror_th]:border [&_.ProseMirror_th]:border-ring-control [&_.ProseMirror_th]:bg-surface-sunken [&_.ProseMirror_th]:p-2 [&_.ProseMirror_th]:text-left [&_.ProseMirror_th]:font-semibold',
  '[&_.ProseMirror_td]:border [&_.ProseMirror_td]:border-ring-control [&_.ProseMirror_td]:p-2 [&_.ProseMirror_td]:align-top',
  '[&_.ProseMirror_td_p]:m-0 [&_.ProseMirror_th_p]:m-0 [&_.ProseMirror_.selectedCell]:bg-jade-tint',
  '[&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-text-disabled [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]',
);

// Icons for the masks above (the same paths as the toolbar icons).
const svgUrl = (inner: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`)}")`;
const maskVars = {
  '--kb-icon-warning': svgUrl('<path d="M12 4 2.5 20h19zM12 10v4M12 17h.01"/>'),
  '--kb-icon-info': svgUrl('<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8h.01M11 12h1v4h1"/>'),
  '--kb-icon-video': svgUrl('<path d="M3 7h12v10H3zM15 10l6-3v10l-6-3"/>'),
} as CSSProperties;

export type AssistMode = 'improve' | 'extend' | 'shorten' | 'simplify';

export type BodyEditorProps = {
  value: string;
  onChange: (markdown: string) => void;
  disabled?: boolean;
  ariaLabel: string;
  placeholder: string;
  /** Uploads an image and returns the URL to store in the body. Without it the image button is hidden. */
  onUploadImage?: (file: File) => Promise<string>;
  /** Rewrites or extends a passage. Without it, Ask AI is disabled. */
  onAssist?: (mode: AssistMode, text: string) => Promise<string>;
  /** Hint shown on a disabled Ask AI. */
  assistHint?: string;
  onError?: (message: string) => void;
  /** Gives an image that the public route refuses (a draft, or an Agents-only article) a signed URL, shown in the editor only. */
  resolveImage?: (src: string) => Promise<string | null>;
};

type Panel = null | { kind: 'link'; value: string } | { kind: 'video'; url: string; title: string };

/** Formatted (WYSIWYG) editor for article bodies. Markdown in, markdown out, so storage and readers are unchanged. */
export function BodyEditor({ value, onChange, disabled = false, ariaLabel, placeholder, onUploadImage, onAssist, assistHint, onError, resolveImage }: BodyEditorProps) {
  const t = useTranslations('knowledge.editor');
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const openLink = useRef<() => void>(() => undefined);
  const panelInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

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

  // The stored URL stays the stable public one; only the displayed element is swapped, once.
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el || !resolveImage) return;
    const onErr = (e: Event) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || img.dataset.resolved) return;
      img.dataset.resolved = '1';
      void resolveImage(img.getAttribute('src') ?? '').then((u) => { if (u) img.src = u; }).catch(() => undefined);
    };
    el.addEventListener('error', onErr, true);
    return () => el.removeEventListener('error', onErr, true);
  }, [resolveImage]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: !!e?.isActive('heading', { level: 1 }), h2: !!e?.isActive('heading', { level: 2 }), h3: !!e?.isActive('heading', { level: 3 }), bold: !!e?.isActive('bold'), italic: !!e?.isActive('italic'),
      ul: !!e?.isActive('bulletList'), ol: !!e?.isActive('orderedList'), callout: !!e?.isActive('callout'), code: !!e?.isActive('codeBlock') || !!e?.isActive('code'), link: !!e?.isActive('link'),
      table: !!e?.isActive('table'),
    }),
  });

  openLink.current = () => {
    if (!editor || disabled) return;
    setPanel({ kind: 'link', value: (editor.getAttributes('link').href as string | undefined) ?? 'https://' });
    requestAnimationFrame(() => panelInput.current?.select());
  };
  const applyLink = (href: string) => {
    if (!editor) return;
    const chain = editor.chain().focus().extendMarkRange('link');
    const url = href.trim();
    if (!url || url === 'https://') chain.unsetLink().run();
    else if (SAFE_LINK.test(url)) chain.setLink({ href: url }).run();
    setPanel(null);
  };
  const applyVideo = (url: string, title: string) => {
    if (!editor || !videoEmbed(url)) return;
    editor.chain().focus().insertContent({ type: 'video', attrs: { src: url.trim(), title: title.trim() } }).run();
    setPanel(null);
  };

  const run = (fn: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () => { if (editor && !disabled) fn(editor.chain().focus()).run(); };
  const toggleCallout = () => {
    if (!editor || disabled) return;
    if (editor.isActive('callout')) editor.chain().focus().setParagraph().run();
    else editor.chain().focus().setNode('callout', { kind: 'warning' }).run();
  };
  const toggleCode = () => {
    if (!editor || disabled) return;
    if (editor.isActive('codeBlock')) editor.chain().focus().toggleCodeBlock().run();
    else if (editor.isActive('code') || !editor.state.selection.empty) editor.chain().focus().toggleCode().run();
    else editor.chain().focus().toggleCodeBlock().run();
  };

  const upload = async (file: File) => {
    if (!editor || !onUploadImage) return;
    setBusy(true);
    try {
      const src = await onUploadImage(file);
      editor.chain().focus().setImage({ src, alt: file.name.replace(/\.[^.]+$/, '') }).run();
    } catch (e) {
      onError?.((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const assist = async (mode: AssistMode) => {
    if (!editor || !onAssist || disabled) return;
    const { from, to, empty, $from } = editor.state.selection;
    // No selection: work on the paragraph the cursor is in.
    const range = empty ? { from: $from.start(), to: $from.end() } : { from, to };
    const text = editor.state.doc.textBetween(range.from, range.to, '\n');
    if (!text.trim()) return;
    setBusy(true);
    try {
      const out = await onAssist(mode, text);
      if (mode === 'extend') editor.chain().focus().insertContentAt(range.to, ` ${out}`).run();
      else editor.chain().focus().insertContentAt(range, out).run();
    } catch (e) {
      onError?.((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const block = active?.h1 || active?.h2 ? t('tool.heading') : active?.h3 ? t('tool.subheading') : t('tool.paragraph');
  const paragraphMenu = [
    { label: t('tool.paragraph'), onSelect: run((c) => c.setParagraph()) },
    { label: t('tool.heading'), onSelect: run((c) => c.setHeading({ level: 2 })) },
    { label: t('tool.subheading'), onSelect: run((c) => c.setHeading({ level: 3 })) },
  ];
  const aiOn = !!onAssist && !disabled;
  const btn = (key: string, label: string, icon: ReactNode, on: boolean, onClick: () => void, extra?: { title?: string; off?: boolean }) => (
    // Keep the editor selection when a toolbar button is pressed.
    <button key={key} type="button" aria-label={label} title={extra?.title ?? label} aria-pressed={on} disabled={disabled || extra?.off} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className={tool}>{icon}</button>
  );
  const ic = { size: 16, strokeWidth: 2, 'aria-hidden': true } as const;
  const keepSelection = (e: { preventDefault: () => void }) => e.preventDefault();

  return (
    <div className="flex flex-col gap-5" style={maskVars}>
      <div role="toolbar" aria-label={t('toolbar')} className="flex flex-wrap items-center gap-0.5 rounded-[10px] bg-surface-sunken p-1 shadow-[inset_0_0_0_1px_var(--k-ring)]">
        <DropdownMenu
          trigger={<button type="button" disabled={disabled} aria-label={t('tool.blockType')} className="inline-flex h-8 flex-none items-center gap-1.5 rounded-[6px] px-2 text-[13px] font-medium text-ink outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40">{block}<ChevronDownIcon size={12} strokeWidth={2.2} className="text-slate" aria-hidden /></button>}
          items={paragraphMenu}
        />
        {sep}
        {btn('bold', t('tool.bold'), <BoldIcon {...ic} />, active?.bold ?? false, run((c) => c.toggleBold()))}
        {btn('italic', t('tool.italic'), <ItalicIcon {...ic} />, active?.italic ?? false, run((c) => c.toggleItalic()))}
        {btn('link', t('tool.link'), <LinkIcon {...ic} />, active?.link ?? false, () => openLink.current(), { title: `${t('tool.link')} · ⌘K` })}
        {sep}
        {btn('ul', t('tool.ul'), <QueuesIcon {...ic} />, active?.ul ?? false, run((c) => c.toggleBulletList()))}
        {btn('ol', t('tool.ol'), <NumberedListIcon {...ic} />, active?.ol ?? false, run((c) => c.toggleOrderedList()))}
        {btn('callout', t('tool.callout'), <NoteIcon {...ic} />, active?.callout ?? false, toggleCallout)}
        {btn('code', t('tool.code'), <ApiIcon {...ic} />, active?.code ?? false, toggleCode)}
        {sep}
        {onUploadImage && btn('image', t('tool.image'), <ImageIcon {...ic} />, false, () => fileInput.current?.click(), { off: busy })}
        {btn('video', t('tool.video'), <MeetIcon {...ic} />, false, () => { setPanel({ kind: 'video', url: 'https://', title: '' }); requestAnimationFrame(() => panelInput.current?.select()); })}
        {btn('table', t('tool.table'), <TableIcon {...ic} />, active?.table ?? false, run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })))}
        <span className="flex-1" />
        <DropdownMenu
          trigger={<button type="button" aria-label={t('tool.askAi')} title={aiOn ? t('tool.askAi') : (assistHint ?? t('tool.askAiOff'))} disabled={!aiOn || busy} onMouseDown={keepSelection} className={cn(tool, 'px-2')}><SparklesIcon {...ic} />{t('tool.askAi')}</button>}
          align="end"
          items={(['improve', 'extend', 'shorten', 'simplify'] as AssistMode[]).map((m) => ({ label: t(`ai.${m}`), onSelect: () => void assist(m) }))}
        />
      </div>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" tabIndex={-1} aria-label={t('tool.image')}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
      {panel?.kind === 'link' && (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); applyLink(panel.value); }}>
          <input ref={panelInput} autoFocus aria-label={t('linkAddress')} value={panel.value} onChange={(e) => setPanel({ kind: 'link', value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setPanel(null); editor?.commands.focus(); } }} className={cn(textField, 'flex-1')} />
          <button type="submit" className={miniBtn}>{t('linkApply')}</button>
          {active?.link && <button type="button" className={miniBtn} onClick={() => applyLink('')}>{t('linkRemove')}</button>}
        </form>
      )}
      {panel?.kind === 'video' && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); applyVideo(panel.url, panel.title); }}>
          <input ref={panelInput} autoFocus aria-label={t('videoAddress')} value={panel.url} onChange={(e) => setPanel({ ...panel, url: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setPanel(null); editor?.commands.focus(); } }} className={cn(textField, 'min-w-[200px] flex-1')} />
          <input aria-label={t('videoCaption')} placeholder={t('videoCaption')} value={panel.title} onChange={(e) => setPanel({ ...panel, title: e.target.value })} className={cn(textField, 'min-w-[140px] flex-1')} />
          <button type="submit" disabled={!videoEmbed(panel.url)} className={miniBtn}>{t('videoInsert')}</button>
          <button type="button" className={miniBtn} onClick={() => setPanel(null)}>{t('cancel')}</button>
        </form>
      )}
      {active?.table && !disabled && (
        <div role="group" aria-label={t('tableTools')} className="flex flex-wrap items-center gap-1">
          <button type="button" className={miniBtn} onMouseDown={keepSelection} onClick={run((c) => c.addRowAfter())}>{t('table.addRow')}</button>
          <button type="button" className={miniBtn} onMouseDown={keepSelection} onClick={run((c) => c.addColumnAfter())}>{t('table.addColumn')}</button>
          <button type="button" className={miniBtn} onMouseDown={keepSelection} onClick={run((c) => c.deleteRow())}>{t('table.deleteRow')}</button>
          <button type="button" className={miniBtn} onMouseDown={keepSelection} onClick={run((c) => c.deleteColumn())}>{t('table.deleteColumn')}</button>
          <button type="button" className={miniBtn} onMouseDown={keepSelection} onClick={run((c) => c.deleteTable())}>{t('table.deleteTable')}</button>
        </div>
      )}
      <div ref={wrap}><EditorContent editor={editor} className={surface} /></div>
    </div>
  );
}

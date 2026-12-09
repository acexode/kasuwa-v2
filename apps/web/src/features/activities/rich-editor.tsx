'use client';

import Image from '@tiptap/extension-image';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, Extension, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { ImagePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn, IconButton, ApiIcon, BoldIcon, HeadingIcon, ItalicIcon, ListIcon, NumberedListIcon } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { fileDownloadUrl, searchMembers, type Member, type RichDoc } from './api';
import { uploadFile } from './upload';

import { EMPTY_DOC } from './rich-doc';

export { EMPTY_DOC };

/** Image node that remembers which stored file it points at, so expired signed URLs can be re-signed on load. */
const FileImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), fileId: { default: null, parseHTML: (el) => el.getAttribute('data-file-id'), renderHTML: (a) => (a.fileId ? { 'data-file-id': a.fileId } : {}) } };
  },
});

type Item = { key: string; label: string; hint?: string; run: () => void };
type PopupState = { items: Item[]; index: number; rect: DOMRect | null } | null;

/** Wires a tiptap Suggestion's lifecycle to React state (rendered as a small listbox by `SuggestionPopup`). */
function suggestionRender(setPopup: (s: PopupState) => void, toItems: (props: SuggestionProps<unknown, unknown>) => Item[]) {
  return () => {
    let index = 0;
    let latest: SuggestionProps<unknown, unknown> | null = null;
    const sync = () => latest && setPopup({ items: toItems(latest), index, rect: latest.clientRect?.() ?? null });
    return {
      onStart: (p: SuggestionProps<unknown, unknown>) => { latest = p; index = 0; sync(); },
      onUpdate: (p: SuggestionProps<unknown, unknown>) => { latest = p; index = 0; sync(); },
      onKeyDown: ({ event }: { event: KeyboardEvent }) => {
        if (!latest) return false;
        const items = toItems(latest);
        if (!items.length) return false;
        if (event.key === 'ArrowDown') { index = (index + 1) % items.length; sync(); return true; }
        if (event.key === 'ArrowUp') { index = (index - 1 + items.length) % items.length; sync(); return true; }
        if (event.key === 'Enter' || event.key === 'Tab') { items[index]!.run(); return true; }
        return false;
      },
      onExit: () => { latest = null; setPopup(null); },
    };
  };
}

function SuggestionPopup({ state }: { state: PopupState }) {
  if (!state || !state.items.length) return null;
  const top = (state.rect?.bottom ?? 0) + 4;
  const left = state.rect?.left ?? 0;
  return (
    <ul role="listbox" style={{ position: 'fixed', top, left }} className="z-popover max-h-60 w-56 overflow-y-auto rounded border border-border bg-surface p-1 shadow-lg">
      {state.items.map((it, i) => (
        <li
          key={it.key}
          role="option"
          aria-selected={i === state.index}
          onMouseDown={(e) => { e.preventDefault(); it.run(); }}
          className={cn('flex cursor-pointer items-center justify-between rounded px-2 py-1 text-left text-sm', i === state.index && 'bg-surface-active')}
        >
          <span>{it.label}</span>
          {it.hint && <span className="text-xs text-fg-subtle">{it.hint}</span>}
        </li>
      ))}
    </ul>
  );
}

export type SlashCommand = { id: string; label: string; keywords: string; run: (editor: Editor) => void };

/** Pure: which slash commands match the typed query. Exported for tests. */
export function filterSlash(commands: Pick<SlashCommand, 'id' | 'label' | 'keywords'>[], query: string) {
  const q = query.trim().toLowerCase();
  return commands.filter((c) => !q || c.label.toLowerCase().includes(q) || c.keywords.includes(q));
}

export type RichEditorProps = {
  value: RichDoc | null;
  onChange?: (doc: RichDoc) => void;
  editable?: boolean;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  /** Allow inserting images from the toolbar and slash menu. */
  allowImages?: boolean;
  /** Gives the host the tiptap instance (e.g. to drive it from tests or insert content programmatically). */
  onEditorReady?: (editor: Editor) => void;
  /** Override member lookup (tests). */
  searchMembersFn?: (q: string) => Promise<Member[]>;
};

/** Re-signs `fileId` images (signed URLs expire after minutes) before they are rendered. */
export async function resolveImageUrls(doc: RichDoc | null, sign: (fileId: string) => Promise<string> = fileDownloadUrl): Promise<RichDoc | null> {
  if (!doc) return doc;
  const next = structuredClone(doc) as JSONContent;
  const jobs: Promise<void>[] = [];
  const walk = (n: JSONContent) => {
    if (n.type === 'image' && n.attrs?.fileId) jobs.push(sign(String(n.attrs.fileId)).then((u) => void (n.attrs!.src = u), () => undefined));
    n.content?.forEach(walk);
  };
  walk(next);
  await Promise.all(jobs);
  return next as RichDoc;
}

/** Tiptap editor: rich text, `/` commands, `@` mentions (stored as `mention` nodes with the member id) and images. */
export function RichEditor({ value, onChange, editable = true, placeholder, ariaLabel, className, allowImages = true, searchMembersFn = searchMembers, onEditorReady }: RichEditorProps) {
  const t = useTranslations('recordPage.editor');
  const [popup, setPopup] = useState<PopupState>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);

  const slash = useMemo<SlashCommand[]>(() => [
    { id: 'h1', label: t('h1'), keywords: 'heading title h1', run: (e) => void e.chain().focus().toggleHeading({ level: 1 }).run() },
    { id: 'h2', label: t('h2'), keywords: 'heading subtitle h2', run: (e) => void e.chain().focus().toggleHeading({ level: 2 }).run() },
    { id: 'ul', label: t('bulletList'), keywords: 'list bullets unordered', run: (e) => void e.chain().focus().toggleBulletList().run() },
    { id: 'ol', label: t('orderedList'), keywords: 'list numbered ordered', run: (e) => void e.chain().focus().toggleOrderedList().run() },
    { id: 'quote', label: t('quote'), keywords: 'blockquote quote', run: (e) => void e.chain().focus().toggleBlockquote().run() },
    { id: 'code', label: t('codeBlock'), keywords: 'code snippet', run: (e) => void e.chain().focus().toggleCodeBlock().run() },
    { id: 'hr', label: t('divider'), keywords: 'divider rule line', run: (e) => void e.chain().focus().setHorizontalRule().run() },
    ...(allowImages ? [{ id: 'image', label: t('image'), keywords: 'image picture photo upload', run: () => fileInput.current?.click() }] : []),
  ], [t, allowImages]);

  const extensions = useMemo(() => [
    StarterKit,
    FileImage.configure({ inline: false }),
    Placeholder.configure({ placeholder: placeholder ?? t('placeholder') }),
    Mention.configure({
      HTMLAttributes: { class: 'rounded bg-primary-subtle px-1 text-primary-fg' },
      renderText: ({ node }) => `@${node.attrs.label ?? ''}`,
      suggestion: {
        char: '@',
        pluginKey: new PluginKey('kasuwa-mention'),
        // Configuring `suggestion` replaces the extension's default object, so the insert command must be supplied here.
        command: ({ editor, range, props }: { editor: Editor; range: { from: number; to: number }; props: { id: string | null; label?: string | null } }) => {
          const after = editor.view.state.selection.$to.nodeAfter;
          const end = after?.text?.startsWith(' ') ? range.to + 1 : range.to;
          editor.chain().focus().insertContentAt({ from: range.from, to: end }, [{ type: 'mention', attrs: { id: props.id, label: props.label ?? '' } }, { type: 'text', text: ' ' }]).run();
        },
        items: async ({ query }: { query: string }) => (await searchMembersFn(query).catch(() => [])) as unknown[],
        // The suggestion lifecycle is generic over item type; ours is driven through `toItems`, so the loose cast is safe.
        render: suggestionRender(setPopup, (p) =>
          (p.items as Member[]).map((m) => ({ key: m.id, label: m.name, hint: [m.jobTitle, m.email].filter(Boolean).join(' · '), run: () => p.command({ id: m.id, label: m.name }) }))) as never,
      },
    }),
    Extension.create({
      name: 'slashCommands',
      addProseMirrorPlugins() {
        return [
          Suggestion({
            editor: this.editor,
            char: '/',
            pluginKey: new PluginKey('kasuwa-slash'),
            startOfLine: false,
            items: ({ query }: { query: string }) => filterSlash(slash, query),
            command: ({ editor, range, props }: { editor: Editor; range: { from: number; to: number }; props: SlashCommand }) => {
              editor.chain().focus().deleteRange(range).run();
              props.run(editor);
            },
            render: suggestionRender(setPopup, (p) => (p.items as SlashCommand[]).map((c) => ({ key: c.id, label: c.label, run: () => p.command(c) }))) as never,
          }),
        ];
      },
    }),
  ], [slash]);

  const editor = useEditor({
    extensions,
    content: value ?? EMPTY_DOC,
    editable,
    immediatelyRender: false,
    editorProps: { attributes: { 'aria-label': ariaLabel, role: 'textbox', 'aria-multiline': 'true', class: 'min-h-20 outline-none prose-sm' } },
    onUpdate: ({ editor: e }) => onChange?.(e.getJSON() as RichDoc),
  });
  editorRef.current = editor;
  useEffect(() => {
    if (editor) onEditorReady?.(editor);
  }, [editor, onEditorReady]);

  // Read-only views re-sign embedded images; editors keep the content the user is typing.
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable);
    if (!editable) {
      let cancelled = false;
      void resolveImageUrls(value).then((doc) => !cancelled && doc && editor.commands.setContent(doc as JSONContent, { emitUpdate: false }));
      return () => { cancelled = true; };
    }
  }, [editor, editable, value]);

  const onPickImage = async (file: File | undefined) => {
    if (!file || !editor) return;
    try {
      const { fileId } = await uploadFile(file);
      const url = await fileDownloadUrl(fileId);
      editor.chain().focus().setImage({ src: url, alt: file.name }).updateAttributes('image', { fileId }).run();
    } catch (e) {
      notify.error(e, t('imageFailed'));
    }
  };

  return (
    <div className={cn('rounded border border-border bg-bg', className)}>
      {editable && editor && (
        <div className="flex items-center gap-1 border-b border-border p-1" role="toolbar" aria-label={t('toolbar')}>
          <IconButton size="sm" variant="ghost" label={t('bold')} aria-pressed={editor.isActive('bold')} icon={<BoldIcon size={14} />} onClick={() => editor.chain().focus().toggleBold().run()} />
          <IconButton size="sm" variant="ghost" label={t('italic')} aria-pressed={editor.isActive('italic')} icon={<ItalicIcon size={14} />} onClick={() => editor.chain().focus().toggleItalic().run()} />
          <IconButton size="sm" variant="ghost" label={t('h2')} aria-pressed={editor.isActive('heading')} icon={<HeadingIcon size={14} />} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
          <IconButton size="sm" variant="ghost" label={t('bulletList')} aria-pressed={editor.isActive('bulletList')} icon={<ListIcon size={14} />} onClick={() => editor.chain().focus().toggleBulletList().run()} />
          <IconButton size="sm" variant="ghost" label={t('orderedList')} aria-pressed={editor.isActive('orderedList')} icon={<NumberedListIcon size={14} />} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
          <IconButton size="sm" variant="ghost" label={t('codeBlock')} aria-pressed={editor.isActive('codeBlock')} icon={<ApiIcon size={14} />} onClick={() => editor.chain().focus().toggleCodeBlock().run()} />
          {allowImages && <IconButton size="sm" variant="ghost" label={t('image')} icon={<ImagePlus size={14} />} onClick={() => fileInput.current?.click()} />}
        </div>
      )}
      <EditorContent editor={editor} className="px-3 py-2 text-base [&_.ProseMirror]:min-h-16 [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-fg-subtle [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]" />
      <SuggestionPopup state={popup} />
      <input ref={fileInput} type="file" accept="image/*" className="hidden" aria-label={t('image')} onChange={(e) => { void onPickImage(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

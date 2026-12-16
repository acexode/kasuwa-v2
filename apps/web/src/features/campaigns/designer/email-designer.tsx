'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import { renderBlockFragment, newBlock, type Block, type BlockType, type Design } from '@kasuwa/shared';
import { ArrowDownIcon, ArrowUpIcon, Button, CloseIcon, cn, CopyIcon, DragHandleIcon, IconButton, StarIcon, Tag, TrashIcon } from '@kasuwa/ui';
import { BlockInspector, type SegmentOption } from './block-inspector';
import { appendIndex, duplicateBlock, findBlock, insertBlock, moveBlock, nudgeBlock, removeBlock, withNewIds, type Loc } from './model';

export type SavedBlock = { id: string; name: string; block: Block };

const PALETTE: BlockType[] = ['text', 'image', 'button', 'columns', 'divider', 'spacer', 'social', 'footer', 'html'];
const MIME = 'application/x-kasuwa-email-block';
type Payload = { kind: 'new'; type: BlockType } | { kind: 'move'; id: string } | { kind: 'saved'; block: Block };

type Props = {
  design: Design;
  onChange: (d: Design) => void;
  savedBlocks: SavedBlock[];
  segments: SegmentOption[];
  onSaveBlock: (block: Block) => void;
  onDeleteSavedBlock: (id: string) => void;
};

/**
 * Drag-and-drop email designer. Blocks are dragged from the palette (or a saved block) onto the canvas, or reordered by their handle.
 * Everything a drag can do also has a button, so the designer works from the keyboard. The canvas shows each block as the sender will
 * render it, so what you see is the email's own markup (stored and sent HTML is always re-rendered on the server).
 */
export function EmailDesigner({ design, onChange, savedBlocks, segments, onSaveBlock, onDeleteSavedBlock }: Props) {
  const t = useTranslations('emailComposer.designer');
  const [selected, setSelected] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragging = useRef(false);

  const apply = useCallback((next: Design | null) => { if (next) onChange(next); }, [onChange]);

  const drop = (e: DragEvent, loc: Loc, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    dragging.current = false;
    let p: Payload;
    try { p = JSON.parse(e.dataTransfer.getData(MIME)) as Payload; } catch { return; }
    if (p.kind === 'move') apply(moveBlock(design, p.id, loc, adjust(design, p.id, loc, index)));
    else {
      const block = p.kind === 'new' ? newBlock(p.type) : withNewIds(p.block);
      const next = insertBlock(design, block, loc, index);
      apply(next);
      if (next) setSelected(block.id);
    }
  };

  const add = (type: BlockType) => {
    const b = newBlock(type);
    apply(insertBlock(design, b, { parent: null, col: 0 }, appendIndex(design)));
    setSelected(b.id);
  };
  const addSaved = (b: Block) => {
    const copy = withNewIds(b);
    apply(insertBlock(design, copy, { parent: null, col: 0 }, appendIndex(design)));
    setSelected(copy.id);
  };

  const sel = selected ? findBlock(design, selected) : null;

  const zone = (loc: Loc, index: number, key: string, tall = false) => (
    <div
      key={key}
      data-testid="drop-zone"
      onDragOver={(e) => { e.preventDefault(); setOver(key); }}
      onDragLeave={() => setOver((o) => (o === key ? null : o))}
      onDrop={(e) => drop(e, loc, index)}
      className={cn('transition-all', tall ? 'min-h-10' : 'h-2', dragging.current && 'h-4', over === key && 'h-8 rounded bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]')}
    />
  );

  const card = (b: Block, loc: Loc, index: number, list: Block[]) => (
    <div key={b.id}>
      <BlockCard
        block={b}
        design={design}
        selected={selected === b.id}
        first={index === 0}
        last={index === list.length - 1}
        onSelect={() => setSelected(b.id)}
        onDragStart={(e) => { e.dataTransfer.setData(MIME, JSON.stringify({ kind: 'move', id: b.id } satisfies Payload)); e.dataTransfer.effectAllowed = 'move'; dragging.current = true; }}
        onDragEnd={() => { dragging.current = false; setOver(null); }}
        onUp={() => apply(nudgeBlock(design, b.id, -1))}
        onDown={() => apply(nudgeBlock(design, b.id, 1))}
        onDuplicate={() => { const r = duplicateBlock(design, b.id); if (r) { onChange(r.design); setSelected(r.newId); } }}
        onDelete={() => { onChange(removeBlock(design, b.id)); setSelected(null); }}
        onSaveBlock={() => onSaveBlock(b)}
        renderColumns={b.type === 'columns' ? () => (
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${b.columns.length}, minmax(0, 1fr))` }}>
            {b.columns.map((col, ci) => (
              <div key={ci} className="rounded border border-dashed border-border p-1" aria-label={t('column', { n: ci + 1 })}>
                {zone({ parent: b.id, col: ci }, 0, `${b.id}:${ci}:0`, col.length === 0)}
                {col.map((x, xi) => (
                  <div key={x.id}>
                    <BlockCard
                      block={x}
                      design={design}
                      selected={selected === x.id}
                      first={xi === 0}
                      last={xi === col.length - 1}
                      onSelect={() => setSelected(x.id)}
                      onDragStart={(e) => { e.dataTransfer.setData(MIME, JSON.stringify({ kind: 'move', id: x.id } satisfies Payload)); dragging.current = true; }}
                      onDragEnd={() => { dragging.current = false; setOver(null); }}
                      onUp={() => apply(nudgeBlock(design, x.id, -1))}
                      onDown={() => apply(nudgeBlock(design, x.id, 1))}
                      onDuplicate={() => { const r = duplicateBlock(design, x.id); if (r) { onChange(r.design); setSelected(r.newId); } }}
                      onDelete={() => { onChange(removeBlock(design, x.id)); setSelected(null); }}
                      onSaveBlock={() => onSaveBlock(x)}
                    />
                    {zone({ parent: b.id, col: ci }, xi + 1, `${b.id}:${ci}:${xi + 1}`)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : undefined}
      />
      {zone(loc, index + 1, `top:${index + 1}`)}
    </div>
  );

  const palette = useMemo(() => PALETTE, []);

  return (
    <div className="grid min-h-[34rem] gap-3 lg:grid-cols-[11rem_minmax(0,1fr)_18rem]">
      <aside aria-label={t('palette')} className="flex flex-col gap-2">
        <p className="text-sm font-medium text-slate-strong">{t('palette')}</p>
        <ul className="flex flex-col gap-1">
          {palette.map((type) => (
            <li key={type}>
              <button
                type="button"
                draggable
                onDragStart={(e) => { e.dataTransfer.setData(MIME, JSON.stringify({ kind: 'new', type } satisfies Payload)); e.dataTransfer.effectAllowed = 'copy'; dragging.current = true; }}
                onDragEnd={() => { dragging.current = false; setOver(null); }}
                onClick={() => add(type)}
                className="flex w-full cursor-grab items-center gap-2 rounded-[10px] bg-surface px-2 py-2 text-left text-sm shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-active focus-visible:outline-2 focus-visible:outline-focus"
              >
                <DragHandleIcon aria-hidden className="size-4 text-fg-muted" />
                {t(`blocks.${type}`)}
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm font-medium text-slate-strong">{t('saved')}</p>
        {savedBlocks.length === 0 ? <p className="text-xs text-fg-muted">{t('savedEmpty')}</p> : (
          <ul className="flex flex-col gap-1">
            {savedBlocks.map((s) => (
              <li key={s.id} className="flex items-center gap-1">
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData(MIME, JSON.stringify({ kind: 'saved', block: s.block } satisfies Payload)); dragging.current = true; }}
                  onDragEnd={() => { dragging.current = false; setOver(null); }}
                  onClick={() => addSaved(s.block)}
                  className="min-w-0 flex-1 truncate rounded-[10px] bg-surface px-2 py-2 text-left text-sm shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-active focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {s.name}
                </button>
                <IconButton label={t('deleteSaved', { name: s.name })} icon={<CloseIcon aria-hidden className="size-4" />} size="sm" onClick={() => onDeleteSavedBlock(s.id)} />
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section aria-label={t('canvas')} className="rounded-card p-3 shadow-[0_0_0_1px_var(--k-ring)]" style={{ background: design.settings.background }} onClick={() => setSelected(null)}>
        <div className="mx-auto" style={{ maxWidth: design.settings.width, background: design.settings.contentBackground }}>
          {design.blocks.length === 0 ? (
            <div
              onDragOver={(e) => { e.preventDefault(); setOver('empty'); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => drop(e, { parent: null, col: 0 }, 0)}
              className={cn('flex min-h-40 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-fg-muted', over === 'empty' && 'bg-jade-tint')}
            >
              <p>{t('empty')}</p>
              <Button size="sm" onClick={() => add('text')}>{t('addText')}</Button>
            </div>
          ) : (
            <>
              {zone({ parent: null, col: 0 }, 0, 'top:0')}
              {design.blocks.map((b, i) => card(b, { parent: null, col: 0 }, i, design.blocks))}
            </>
          )}
        </div>
      </section>

      <aside aria-label={t('inspector')} className="flex flex-col gap-3">
        <BlockInspector design={design} onChange={onChange} block={sel?.block ?? null} segments={segments} />
      </aside>
    </div>
  );
}

/** Dropping below a block's own old position shifts the target by one once it is lifted out. */
function adjust(d: Design, id: string, loc: Loc, index: number): number {
  const f = findBlock(d, id);
  return f && f.loc.parent === loc.parent && f.loc.col === loc.col && f.index < index ? index - 1 : index;
}

type CardProps = {
  block: Block; design: Design; selected: boolean; first: boolean; last: boolean;
  onSelect: () => void; onDragStart: (e: DragEvent) => void; onDragEnd: () => void; onUp: () => void; onDown: () => void; onDuplicate: () => void; onDelete: () => void; onSaveBlock: () => void;
  renderColumns?: () => React.ReactNode;
};

function BlockCard({ block, design, selected, first, last, onSelect, onDragStart, onDragEnd, onUp, onDown, onDuplicate, onDelete, onSaveBlock, renderColumns }: CardProps) {
  const t = useTranslations('emailComposer.designer');
  const html = useMemo(() => (block.type === 'columns' ? '' : renderBlockFragment(block, design.settings)), [block, design.settings]);
  return (
    <div
      role="group"
      aria-label={t(`blocks.${block.type}`)}
      aria-current={selected || undefined}
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
      className={cn('group relative rounded', selected ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'hover:shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}
    >
      <div className={cn('absolute right-1 top-1 z-10 flex items-center gap-0.5 rounded bg-surface p-0.5 shadow', selected ? 'flex' : 'hidden group-hover:flex group-focus-within:flex')}>
        <span draggable onDragStart={onDragStart} onDragEnd={onDragEnd} className="cursor-grab px-1" title={t('drag')}><DragHandleIcon aria-label={t('drag')} className="size-4" /></span>
        <IconButton label={t('moveUp')} icon={<ArrowUpIcon aria-hidden className="size-4" />} size="sm" disabled={first} onClick={(e) => { e.stopPropagation(); onUp(); }} />
        <IconButton label={t('moveDown')} icon={<ArrowDownIcon aria-hidden className="size-4" />} size="sm" disabled={last} onClick={(e) => { e.stopPropagation(); onDown(); }} />
        <IconButton label={t('duplicate')} icon={<CopyIcon aria-hidden className="size-4" />} size="sm" onClick={(e) => { e.stopPropagation(); onDuplicate(); }} />
        <IconButton label={t('saveBlock')} icon={<StarIcon aria-hidden className="size-4" />} size="sm" onClick={(e) => { e.stopPropagation(); onSaveBlock(); }} />
        <IconButton label={t('delete')} icon={<TrashIcon aria-hidden className="size-4" />} size="sm" onClick={(e) => { e.stopPropagation(); onDelete(); }} />
      </div>
      {block.rule ? <Tag className="absolute left-1 top-1 z-10">{t('conditional')}</Tag> : null}
      {block.type === 'columns' ? renderColumns?.() : (
        // The markup comes from our own renderer, which sanitises text and HTML blocks.
        // A link in the canvas selects the block; it must never take the editor to the link's address.
        <div onClickCapture={(e) => { if ((e.target as HTMLElement).closest('a')) e.preventDefault(); }} dangerouslySetInnerHTML={{ __html: html || `<div style="padding:16px;color:#6B7280;font:14px Arial">${t(`blocks.${block.type}`)}</div>` }} />
      )}
    </div>
  );
}

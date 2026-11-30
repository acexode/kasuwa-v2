'use client';

import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Button, cn, DropdownMenu, IconButton, Input, Select, AdminIcon, ArrowRightIcon, DragHandleIcon, PlusIcon, TrashIcon } from '@kasuwa/ui';
import { openSidePanel } from '@/shell/registry/side-panels';
import {
  addTab, addWidget, moveTab, moveWidget, removeTab, removeWidget, renameTab, resizeWidget, selectWidget, setActiveTab,
  snapWidth, useEditorState,
} from './editor-state';
import { GRID_COLUMNS, WIDGET_TYPES, WIDTH_STEPS, type LayoutWidget, type WidgetType } from './types';
import { getWidgetMeta } from './widget-registry';
import { WidgetBody, type WidgetContext } from './widget-grid';
import { LayoutAssignment } from './layout-assignment';

/**
 * Layout customisation mode. Widgets are reordered with HTML drag and drop (or the move buttons for keyboard users),
 * resized by dragging the right-edge handle (snaps to column steps) or the width select, and configured in a side panel.
 */
export function LayoutEditor({ ctx, onSave, onCancel, saving }: { ctx: WidgetContext; onSave: () => void; onCancel: () => void; saving?: boolean }) {
  const t = useTranslations('recordPage.layout');
  const { draft, activeTabId, selectedWidgetId } = useEditorState();
  const [newTab, setNewTab] = useState('');
  const dragging = useRef<string | null>(null);
  if (!draft) return null;
  const tab = draft.tabs.find((x) => x.id === activeTabId) ?? draft.tabs[0];

  const widgetLabel = (type: WidgetType) => getWidgetMeta(type)?.label ?? t(`widgetTypes.${type}`);

  return (
    <div className="flex flex-col gap-3" data-testid="layout-editor">
      <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-bg-subtle p-2">
        <strong className="text-sm">{t('editing', { name: draft.name })}</strong>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
        <Button size="sm" onClick={onSave} disabled={saving}>{t('save')}</Button>
      </div>

      <LayoutAssignment layout={draft} />

      <div role="tablist" aria-label={t('tabs')} className="flex flex-wrap items-center gap-1">
        {draft.tabs.map((x) => (
          <span key={x.id} className={cn('flex items-center gap-1 rounded border px-1', x.id === tab?.id ? 'border-primary bg-primary-subtle' : 'border-border')}>
            <button role="tab" aria-selected={x.id === tab?.id} className="px-1 text-sm" onClick={() => setActiveTab(x.id)}>{x.title}</button>
            <IconButton size="sm" variant="ghost" label={t('moveTabLeft', { name: x.title })} icon={<ArrowLeft size={12} />} onClick={() => moveTab(x.id, -1)} />
            <IconButton size="sm" variant="ghost" label={t('moveTabRight', { name: x.title })} icon={<ArrowRightIcon size={12} />} onClick={() => moveTab(x.id, 1)} />
            <IconButton size="sm" variant="ghost" label={t('removeTab', { name: x.title })} icon={<TrashIcon size={12} />} onClick={() => removeTab(x.id)} />
          </span>
        ))}
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (newTab.trim()) addTab(newTab.trim());
            setNewTab('');
          }}
        >
          <Input aria-label={t('newTabName')} placeholder={t('newTabName')} value={newTab} onChange={(e) => setNewTab(e.target.value)} className="h-7 w-32" />
          <Button size="sm" variant="secondary" type="submit" leftIcon={<PlusIcon size={12} />}>{t('addTab')}</Button>
        </form>
      </div>

      {tab && (
        <>
          <div className="flex items-center gap-2">
            <Input aria-label={t('tabTitle')} value={tab.title} onChange={(e) => renameTab(tab.id, e.target.value)} className="h-7 w-48" />
            <DropdownMenu
              trigger={<Button size="sm" variant="secondary" leftIcon={<PlusIcon size={12} />}>{t('addWidget')}</Button>}
              items={WIDGET_TYPES.map((type) => ({ type: 'item' as const, label: widgetLabel(type), onSelect: () => addWidget(tab.id, type, widgetLabel(type)) }))}
            />
          </div>

          <div className="grid grid-cols-12 gap-3" data-testid="editor-grid">
            {tab.widgets.map((w, i) => (
              <EditableWidget
                key={w.id}
                widget={w}
                selected={selectedWidgetId === w.id}
                ctx={ctx}
                label={widgetLabel(w.type)}
                onDragStart={() => (dragging.current = w.id)}
                onDropOn={() => dragging.current && moveWidget(tab.id, dragging.current, i)}
                onMove={(dir) => moveWidget(tab.id, w.id, i + dir)}
                onRemove={() => removeWidget(tab.id, w.id)}
                onConfigure={() => {
                  selectWidget(w.id);
                  openSidePanel('layouts.widget-config', { widgetId: w.id });
                }}
              />
            ))}
            {!tab.widgets.length && <p className="col-span-12 py-8 text-center text-sm text-fg-muted">{t('emptyTab')}</p>}
          </div>
        </>
      )}
    </div>
  );
}

function EditableWidget({
  widget, selected, ctx, label, onDragStart, onDropOn, onMove, onRemove, onConfigure,
}: {
  widget: LayoutWidget; selected: boolean; ctx: WidgetContext; label: string;
  onDragStart: () => void; onDropOn: () => void; onMove: (dir: -1 | 1) => void; onRemove: () => void; onConfigure: () => void;
}) {
  const t = useTranslations('recordPage.layout');
  const ref = useRef<HTMLDivElement>(null);

  // Right-edge drag: width follows the pointer, snapped to column steps.
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const colWidth = parent.getBoundingClientRect().width / GRID_COLUMNS || 1;
    const left = el.getBoundingClientRect().left;
    const move = (ev: PointerEvent) => resizeWidget(widget.id, { w: (ev.clientX - left) / colWidth });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div
      ref={ref}
      data-testid={`editable-widget-${widget.id}`}
      draggable
      onDragStart={onDragStart}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDropOn();
      }}
      style={{ gridColumn: `span ${Math.min(12, Math.max(1, widget.grid.w))}` }}
      className={cn('relative min-w-0 rounded border bg-surface', selected ? 'border-primary' : 'border-border')}
    >
      <div className="flex items-center gap-1 border-b border-border px-2 py-1">
        <DragHandleIcon size={14} aria-hidden className="cursor-grab text-fg-subtle" />
        <span className="flex-1 truncate text-sm font-medium">{widget.title || label}</span>
        <Select
          aria-label={t('widthOf', { name: widget.title || label })}
          value={String(snapWidth(widget.grid.w))}
          onValueChange={(v) => resizeWidget(widget.id, { w: Number(v) })}
          options={WIDTH_STEPS.map((s) => ({ value: String(s), label: t('columns', { count: s }) }))}
          className="h-6 w-24"
        />
        <IconButton size="sm" variant="ghost" label={t('moveUp', { name: widget.title || label })} icon={<ArrowLeft size={12} />} onClick={() => onMove(-1)} />
        <IconButton size="sm" variant="ghost" label={t('moveDown', { name: widget.title || label })} icon={<ArrowRightIcon size={12} />} onClick={() => onMove(1)} />
        <IconButton size="sm" variant="ghost" label={t('configure', { name: widget.title || label })} icon={<AdminIcon size={12} />} onClick={onConfigure} />
        <IconButton size="sm" variant="ghost" label={t('removeWidget', { name: widget.title || label })} icon={<TrashIcon size={12} />} onClick={onRemove} />
      </div>
      <div className="pointer-events-none max-h-48 overflow-hidden p-3 opacity-80">
        <WidgetBody widget={widget} ctx={ctx} editing />
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resizeHandle', { name: widget.title || label })}
        onPointerDown={startResize}
        className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize hover:bg-primary"
      />
    </div>
  );
}

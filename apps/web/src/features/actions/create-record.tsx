'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { KbdChip, Button, DropdownMenu, Input, Select, ChevronDownIcon, PlusIcon } from '@kasuwa/ui';
import { api, ApiError, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useOpenRecord } from './open-created';
import { titleValue } from './action-model';
import { DuplicateWarning } from '@/features/w24d/records/duplicate-warning';

/** Create a record, refresh the lists and open the new record where "Records open in" says. */
export function useCreateRecord(object: string, opts: { open?: boolean } = {}) {
  const qc = useQueryClient();
  const openRecord = useOpenRecord();
  return useMutation({
    mutationFn: async (values: Record<string, unknown>) => (await api.post<ItemResponse<RecordRow>>(`/records/${object}`, values)).data,
    onSuccess: (rec) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object) });
      // The pipeline board and forecasts read their own 'sales' cache, not the generic record lists.
      if (object === 'opportunity') void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales') });
      if (opts.open !== false) openRecord(object, rec.id);
    },
  });
}

export type CreateMode = 'inline' | 'form';

/** "+ Create": primary action creates inline (new row / card), the caret offers the full form. */
export function CreateButton({ label, onInline, onForm }: { label: string; onInline: () => void; onForm: () => void }) {
  const t = useTranslations('actions');
  // record-index 000: one 40px pill, "New opportunity" with a quiet C hint, and a caret for the full form.
  return (
    <span className="inline-flex h-10 items-stretch overflow-hidden rounded-[12px] bg-jade text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]">
      <button type="button" onClick={onInline} title={t('createShortcut')} className="inline-flex items-center gap-2 pr-3 pl-3.5 text-md font-semibold outline-none max-md:min-w-11 max-md:justify-center max-md:px-0 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white">
        <PlusIcon size={14} aria-hidden />
        <span className="max-md:sr-only">{t('create', { object: label.toLowerCase() })}</span>
        <KbdChip tone="onPrimary" className="max-md:hidden">C</KbdChip>
      </button>
      <span aria-hidden className="my-[9px] w-px bg-white/30 max-md:hidden" />
      <DropdownMenu
        align="end"
        trigger={<button type="button" aria-label={t('createOptions')} className="flex w-[34px] items-center justify-center outline-none max-md:hidden hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"><ChevronDownIcon size={14} aria-hidden /></button>}
        items={[{ label: t('createWithForm'), icon: <PlusIcon size={14} aria-hidden />, onSelect: onForm }]}
      />
    </span>
  );
}

export type InlineNewRowProps = {
  object: string;
  singular: string;
  titleField: Pick<FieldMetadata, 'apiName' | 'type'> | undefined;
  /** Kanban: choose the column the new card lands in. */
  column?: { field: string; options: { value: string; label: string }[]; initial?: string };
  onClose: () => void;
  /** Validation failed (other required fields): hand over to the full form with what was typed. */
  onNeedsForm: (defaults: Record<string, unknown>) => void;
};

/** A new row (table / list) or card (board) at the top of the grid, focused on the title. Enter creates, Esc cancels. */
export function InlineNewRow({ object, singular, titleField, column, onClose, onNeedsForm }: InlineNewRowProps) {
  const t = useTranslations('actions');
  const [text, setText] = useState('');
  const [col, setCol] = useState(column?.initial ?? column?.options[0]?.value);
  const ref = useRef<HTMLInputElement>(null);
  const create = useCreateRecord(object);
  useEffect(() => ref.current?.focus(), []);

  const submit = async () => {
    const values: Record<string, unknown> = {};
    if (titleField && text.trim()) values[titleField.apiName] = titleValue(titleField.type, text);
    if (column && col) values[column.field] = col;
    if (!text.trim()) return onNeedsForm(values);
    try {
      await create.mutateAsync(values);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.isValidation) onNeedsForm(values);
      else notify.error(e);
    }
  };

  const draft = titleField && text.trim() ? { [titleField.apiName]: titleValue(titleField.type, text) } : {};
  return (
    <>
    <div className="flex items-center gap-2 border-b border-border bg-surface-active/40 px-3 py-1.5" role="group" aria-label={t('newRow', { object: singular })} data-testid="inline-new-row">
      <Input
        ref={ref}
        aria-label={t('newRowName', { object: singular })}
        placeholder={t('newRowPlaceholder', { object: singular })}
        className="h-8 max-w-sm flex-1"
        value={text}
        disabled={create.isPending}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void submit(); }
          else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        }}
      />
      {column && <Select aria-label={t('column')} value={col} onValueChange={setCol} options={column.options} className="w-40" />}
      <Button size="sm" variant="primary" disabled={create.isPending} onClick={() => void submit()}>{t('save')}</Button>
      <Button size="sm" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
    </div>
    <DuplicateWarning object={object} record={draft} compact />
    </>
  );
}

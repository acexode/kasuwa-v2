'use client';

import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, ColorPicker, Dialog, Field, IconButton, Input, Popover, Select, Tag, TAG_COLORS, type TagColor } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { errText, reorderValues, toOptionValue, useInvalidate, type AdminOption } from './admin-model';

const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');
const enc = encodeURIComponent;

/**
 * Select-option editor for a custom SELECT / MULTI_SELECT field: add, rename, recolour, reorder, and delete with a remap
 * of the records that still use the option. Each action is saved immediately (the API remaps stored values atomically).
 */
export function OptionEditor({ fieldId, options, isNullable = true }: { fieldId: string; options: AdminOption[]; isNullable?: boolean }) {
  const t = useTranslations('dataModel.options');
  const invalidate = useInvalidate();
  const base = `/metadata/fields/${fieldId}`;
  const [newLabel, setNewLabel] = useState('');
  const [removing, setRemoving] = useState<{ option: AdminOption; usage: number } | null>(null);
  const [remapTo, setRemapTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ordered = [...options].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await invalidate('metadata');
    } catch (e) {
      setError(errText(e) ?? t('failed'));
    }
  };

  const add = () => run(async () => {
    await api.post(`${base}/options`, { value: toOptionValue(newLabel, options.map((o) => o.value)), label: newLabel.trim(), color: TAG_COLORS[options.length % TAG_COLORS.length] });
    setNewLabel('');
  });

  const askRemove = async (o: AdminOption) => {
    setError(null);
    try {
      const usage = (await api.get<{ data: { records: number } }>(`${base}/options/${enc(o.value)}/usage`)).data.records;
      setRemapTo('');
      setRemoving({ option: o, usage });
    } catch (e) {
      setError(errText(e) ?? t('failed'));
    }
  };

  const remove = () => run(async () => {
    if (!removing) return;
    await api.delete(`${base}/options/${enc(removing.option.value)}`, remapTo && remapTo !== '_clear' ? { query: { remapTo } } : undefined);
    notify.success(t('removed', { label: removing.option.label }));
    setRemoving(null);
  });

  const others = ordered.filter((o) => o.value !== removing?.option.value);
  // Records in use need somewhere to go: another option, or (for optional fields) an empty value.
  const needsTarget = !!removing && removing.usage > 0 && !isNullable && !remapTo;

  return (
    <div className="flex flex-col gap-2" data-testid="option-editor">
      {error && <Banner tone="danger">{error}</Banner>}
      <ul className="flex flex-col gap-1.5">
        {ordered.map((o, i) => (
          <li key={o.value} className="flex items-center gap-2">
            <Popover
              trigger={<button type="button" aria-label={t('colourOf', { label: o.label })}><Tag color={asColor(o.color)}>{'  '}</Tag></button>}
            >
              <ColorPicker label={t('colour')} value={asColor(o.color)} onValueChange={(c) => void run(() => api.patch(`${base}/options/${enc(o.value)}`, { color: c }))} />
            </Popover>
            <Input
              aria-label={t('labelOf', { value: o.value })}
              defaultValue={o.label}
              key={`${o.value}:${o.label}`}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== o.label) void run(() => api.patch(`${base}/options/${enc(o.value)}`, { label: v }));
                else e.target.value = o.label;
              }}
            />
            <IconButton size="sm" variant="ghost" label={t('moveUp', { label: o.label })} icon={<ArrowUp size={14} />} disabled={i === 0} onClick={() => void run(() => api.put(`${base}/options-order`, { values: reorderValues(ordered.map((x) => x.value), o.value, -1) }))} />
            <IconButton size="sm" variant="ghost" label={t('moveDown', { label: o.label })} icon={<ArrowDown size={14} />} disabled={i === ordered.length - 1} onClick={() => void run(() => api.put(`${base}/options-order`, { values: reorderValues(ordered.map((x) => x.value), o.value, 1) }))} />
            <IconButton size="sm" variant="ghost" label={t('remove', { label: o.label })} icon={<Trash2 size={14} />} disabled={ordered.length <= 1} onClick={() => void askRemove(o)} />
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input aria-label={t('newLabel')} placeholder={t('newLabel')} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && newLabel.trim() && void add()} />
        <Button variant="secondary" disabled={!newLabel.trim()} onClick={() => void add()}>{t('add')}</Button>
      </div>

      <Dialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('removeTitle', { label: removing?.option.label ?? '' })}
        footer={<><Button variant="ghost" onClick={() => setRemoving(null)}>{t('cancel')}</Button><Button variant="danger" disabled={needsTarget} onClick={() => void remove()}>{t('removeConfirm')}</Button></>}
      >
        {removing && removing.usage === 0 ? (
          <p>{t('unused')}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <p>{t('inUse', { count: removing?.usage ?? 0 })}</p>
            <Field label={t('remapTo')}>
              {(id) => (
                <Select
                  id={id}
                  value={remapTo || undefined}
                  onValueChange={setRemapTo}
                  placeholder={t('chooseOption')}
                  options={[...others.map((o) => ({ value: o.value, label: o.label })), ...(isNullable ? [{ value: '_clear', label: t('clearValue') }] : [])]}
                />
              )}
            </Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}

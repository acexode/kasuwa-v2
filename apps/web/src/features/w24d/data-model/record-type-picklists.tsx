'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Button, Checkbox, Skeleton, Tag, TAG_COLORS, type TagColor } from '@kasuwa/ui';
import type { AdminObject } from '@/features/data-model/admin-model';
import { Pill, Surface } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { selectFieldsOf, useRecordTypes, useSavePicklists } from './use-record-type-picklists';

const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');

/** Record types of an object, and for the chosen one which options of each picklist it offers. A field with every option ticked is unrestricted. */
export function RecordTypePicklists({ object, canEdit }: { object: AdminObject; canEdit: boolean }) {
  const t = useTranslations('w24d.picklists');
  const types = useRecordTypes(object);
  const save = useSavePicklists(object.id);
  const fields = selectFieldsOf(object);
  const [pick, setPick] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const current = types.data?.find((x) => x.id === (pick ?? types.data?.[0]?.id));

  useEffect(() => {
    if (!current) return;
    setDraft(Object.fromEntries(fields.map((f) => [f.apiName, current.picklistValues[f.apiName] ?? (f.options ?? []).map((o) => o.value)])));
  }, [current?.id, types.data]);

  if (types.isLoading) return <Skeleton className="h-48 w-full" />;
  if (types.error) return <Banner tone="danger">{t('loadError')}</Banner>;
  if (!types.data?.length) return <Surface><p className="m-0 px-5 py-8 text-center text-[13px] text-slate">{t('empty')}</p></Surface>;
  if (!fields.length) return <Banner tone="info">{t('noPicklists')}</Banner>;

  const dirty = !!current && fields.some((f) => {
    const saved = current.picklistValues[f.apiName] ?? (f.options ?? []).map((o) => o.value);
    return [...saved].sort().join() !== [...(draft[f.apiName] ?? [])].sort().join();
  });
  const toggle = (field: string, value: string, on: boolean) => setDraft((d) => ({ ...d, [field]: on ? [...(d[field] ?? []), value] : (d[field] ?? []).filter((v) => v !== value) }));
  const submit = () => current && save.mutate({
    id: current.id,
    // Every option ticked means "no restriction", which the API stores as a missing key.
    picklistValues: Object.fromEntries(fields.flatMap((f) => (draft[f.apiName]!.length < (f.options ?? []).length ? [[f.apiName, draft[f.apiName]!]] : []))),
  }, { onSuccess: () => notify.success(t('saved')), onError: (e) => notify.error(e, t('failed')) });

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <Surface>
        <div role="listbox" aria-label={t('types')}>
          {types.data.map((x) => (
            <button key={x.id} type="button" role="option" aria-selected={x.id === current?.id} onClick={() => setPick(x.id)}
              className="flex w-full items-center justify-between gap-2 border-b border-divider px-4 py-3 text-left outline-none last:border-b-0 hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus aria-selected:bg-jade-tint">
              <span className="min-w-0"><span className="block truncate text-[14px] font-semibold">{x.label}</span><span className="block truncate font-mono text-[12px] text-slate">{x.apiName}</span></span>
              <Pill tone={Object.keys(x.picklistValues).length ? 'champagne' : 'neutral'}>{Object.keys(x.picklistValues).length ? t('restricted', { n: Object.keys(x.picklistValues).length }) : t('allOptions')}</Pill>
            </button>
          ))}
        </div>
      </Surface>
      <Surface className="flex flex-col gap-4 p-5">
        <div>
          <h3 className="m-0 text-lg font-semibold">{t('heading', { type: current?.label ?? '' })}</h3>
          <p className="m-0 mt-1 text-[13px] text-slate">{t('lead')}</p>
        </div>
        {fields.map((f) => (
          <fieldset key={f.id} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={!canEdit}>
            <legend className="mb-1 text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{f.label}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(f.options ?? []).map((o) => (
                <Checkbox key={o.value} checked={(draft[f.apiName] ?? []).includes(o.value)} disabled={!canEdit} onCheckedChange={(v) => toggle(f.apiName, o.value, v === true)} label={<Tag color={asColor(o.color)}>{o.label}</Tag>} />
              ))}
            </div>
          </fieldset>
        ))}
        {canEdit ? (
          <div className="flex gap-2 border-t border-divider pt-4">
            <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={submit}>{t('save')}</Button>
            <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(Object.fromEntries(fields.map((f) => [f.apiName, current?.picklistValues[f.apiName] ?? (f.options ?? []).map((o) => o.value)])))}>{t('discard')}</Button>
          </div>
        ) : <Banner tone="info">{t('readOnly')}</Banner>}
      </Surface>
    </div>
  );
}

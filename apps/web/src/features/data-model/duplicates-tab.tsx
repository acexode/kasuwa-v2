'use client';

import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, IconButton, MultiSelect, toast } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { errText, useInvalidate, type AdminObject } from './admin-model';

/** Paths a criterion can match on: compound fields expose their searchable sub-path. */
export function criterionPaths(object: AdminObject): { value: string; label: string }[] {
  return object.fields.filter((f) => f.isActive).flatMap((f) => {
    if (f.type === 'EMAILS') return [{ value: `${f.apiName}.primaryEmail`, label: `${f.label} (primary)` }];
    if (f.type === 'PHONES') return [{ value: `${f.apiName}.primaryPhoneNumber`, label: `${f.label} (primary)` }];
    if (f.type === 'LINKS') return [{ value: `${f.apiName}.primaryLinkUrl`, label: `${f.label} (primary)` }];
    if (f.type === 'FULL_NAME') return [{ value: `${f.apiName}.firstName`, label: `${f.label} (first)` }, { value: `${f.apiName}.lastName`, label: `${f.label} (last)` }];
    if (['RICH_TEXT', 'RAW_JSON', 'FILES', 'MORPH_RELATION', 'ARRAY', 'ADDRESS', 'ACTOR', 'POSITION'].includes(f.type)) return [];
    return [{ value: f.apiName, label: f.label }];
  });
}

/** Drops empty criteria and exact repeats (order inside a criterion does not matter). */
export function cleanCriteria(criteria: string[][]): string[][] {
  const seen = new Set<string>();
  return criteria
    .map((c) => [...new Set(c)])
    .filter((c) => c.length > 0)
    .filter((c) => {
      const key = [...c].sort().join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * Duplicate detection criteria: each criterion is a set of fields that must all match for two records to be flagged
 * as likely duplicates. With none configured the object's built-in defaults apply.
 */
export function DuplicatesTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const invalidate = useInvalidate();
  const [criteria, setCriteria] = useState<string[][]>(object.duplicateCriteria ?? []);
  const options = criterionPaths(object);
  const save = useMutation({
    mutationFn: () => api.patch(`/metadata/objects/${object.id}`, { duplicateCriteria: cleanCriteria(criteria) }),
    onSuccess: async () => { await invalidate('metadata'); setCriteria(cleanCriteria(criteria)); toast({ title: t('saved'), variant: 'success' }); },
  });
  const set = (i: number, v: string[]) => setCriteria((c) => c.map((x, k) => (k === i ? v : x)));

  return (
    <Card className="flex flex-col gap-3">
      <p className="text-fg-muted">{t('criteriaHint')}</p>
      {criteria.length === 0 ? <Banner tone="info">{t('criteriaDefault')}</Banner> : null}
      {criteria.map((c, i) => (
        <div key={i} className="flex items-start gap-2" role="group" aria-label={t('criterionN', { n: i + 1 })}>
          <MultiSelect aria-label={t('criterionFields', { n: i + 1 })} className="flex-1" options={options} value={c} onValueChange={(v) => set(i, v)} placeholder={t('criterionPlaceholder')} />
          <IconButton variant="ghost" label={t('removeCriterion', { n: i + 1 })} icon={<Trash2 size={14} />} onClick={() => setCriteria((all) => all.filter((_, k) => k !== i))} />
        </div>
      ))}
      {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
      <div className="flex gap-2">
        <Button variant="secondary" leftIcon={<Plus size={14} />} onClick={() => setCriteria((c) => [...c, []])}>{t('addCriterion')}</Button>
        <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
      </div>
    </Card>
  );
}

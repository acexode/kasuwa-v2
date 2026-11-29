import type { Stage } from './api';

export type StageDraft = { key: string; name: string; probability: string; type: 'OPEN' | 'WON' | 'LOST'; rotAfterDays: string; tips: string; checklist: string; requiredFields: string[] };

export const toDraft = (s: Stage): StageDraft => ({
  key: s.key, name: s.name, probability: String(s.probability), type: s.type, rotAfterDays: s.rotAfterDays ? String(s.rotAfterDays) : '',
  tips: s.tips ?? '', checklist: s.checklist.map((c) => c.label).join('; '), requiredFields: [...(s.requiredFields ?? [])],
});

/** Deal fields an admin may require: not the stage itself, system columns or values the pipeline derives. */
const NOT_REQUIRABLE = new Set(['id', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt', 'deletedAt', 'stage', 'position', 'programmeId', 'pipelineId', 'probability', 'weightedAmount', 'stageEnteredAt', 'isRotting', 'rottingSince']);
export const requirableFields = <F extends { apiName: string; type: string; isActive?: boolean }>(fields: F[]): F[] =>
  fields.filter((f) => f.isActive !== false && !NOT_REQUIRABLE.has(f.apiName) && f.type !== 'POSITION' && f.type !== 'FORMULA');

/** "Send proposal" -> "SEND_PROPOSAL" (the key format the API requires). */
export const keyFromName = (name: string): string => name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'S_$1').slice(0, 40);

export type DraftProblem = { index: number; field: 'key' | 'name' | 'probability' | 'stages'; code: 'required' | 'duplicate' | 'range' | 'open' | 'count' };

export function validateDraft(drafts: StageDraft[]): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (drafts.length < 2) out.push({ index: -1, field: 'stages', code: 'count' });
  if (!drafts.some((d) => d.type === 'OPEN')) out.push({ index: -1, field: 'stages', code: 'open' });
  const seen = new Set<string>();
  drafts.forEach((d, i) => {
    if (!d.name.trim()) out.push({ index: i, field: 'name', code: 'required' });
    if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(d.key)) out.push({ index: i, field: 'key', code: 'required' });
    else if (seen.has(d.key)) out.push({ index: i, field: 'key', code: 'duplicate' });
    seen.add(d.key);
    const p = Number(d.probability);
    if (d.type === 'OPEN' && !(p >= 0 && p <= 100)) out.push({ index: i, field: 'probability', code: 'range' });
  });
  return out;
}

/** Stable checklist item ids: reuse the old id when the label is unchanged so ticks survive an edit. */
export function toPayload(drafts: StageDraft[], previous: Stage[] = []) {
  return drafts.map((d) => {
    const old = previous.find((s) => s.key === d.key);
    const labels = d.checklist.split(';').map((x) => x.trim()).filter(Boolean);
    return {
      key: d.key, name: d.name.trim(), type: d.type, probability: d.type === 'OPEN' ? Number(d.probability) : d.type === 'WON' ? 100 : 0,
      rotAfterDays: d.type === 'OPEN' && d.rotAfterDays ? Number(d.rotAfterDays) : null, tips: d.tips.trim() || null, requiredFields: d.type === 'LOST' ? [] : d.requiredFields,
      checklist: labels.map((label, i) => ({ id: old?.checklist.find((c) => c.label === label)?.id ?? `${d.key.toLowerCase()}_${i + 1}_${label.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12)}`, label })),
    };
  });
}

export const moveItem = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]!);
  return next;
};

// W24-C phase 1 sample data, replaced by the API in phase 2.

/** A tag record (object `tag`). */
export type TagOption = { id: string; name: string };
/** POST /sales/tags/apply body: add and remove tag ids on up to 200 records of person, company, lead or opportunity. */
export type TagApplyBody = { object: 'person' | 'company' | 'lead' | 'opportunity'; ids: string[]; add: string[]; remove: string[] };
/** Response: how many records changed. */
export type TagApplyResult = { updated: number };

export const TAGGABLE = ['person', 'company', 'lead', 'opportunity'] as const;

export const SAMPLE_TAGS: TagOption[] = [
  { id: 'tag-vip', name: 'VIP' },
  { id: 'tag-lagos', name: 'Lagos' },
  { id: 'tag-follow-up', name: 'Follow up this week' },
  { id: 'tag-wholesale', name: 'Wholesale' },
];

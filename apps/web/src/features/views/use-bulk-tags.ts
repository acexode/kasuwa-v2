import { useMutation } from '@tanstack/react-query';
import { useFixtureQuery } from '@/features/w24c/fixture-data';
import { notify } from '@/shell/notify';
import { SAMPLE_TAGS, type TagApplyBody, type TagApplyResult, type TagOption } from './bulk-tags.fixtures';

export type { TagApplyBody, TagApplyResult, TagOption };

/** Phase 2: GET /records/tag?limit=200 (the workspace's tag records). */
export function useTagOptions(enabled: boolean) {
  return useFixtureQuery<TagOption[]>(['tags'], (v) => (v === 'empty' ? [] : SAMPLE_TAGS), enabled);
}

/** Phase 2: POST /sales/tags/apply (update on the object). Refetch the record list afterwards. */
export function useApplyTags() {
  return useMutation({ mutationFn: async (b: TagApplyBody): Promise<TagApplyResult> => ({ updated: b.ids.length }), onError: (e) => notify.error(e) });
}

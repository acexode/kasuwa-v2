import { useSampleQuery } from '../sample';
import { sampleLocalized } from './localized-objects.fixtures';

/**
 * Mirrors GET /metadata/localized-objects?locale= -> { data: ObjectMetadata[] (labels already translated), locale }.
 * `source` is the untranslated label pair; phase 2 reads it from GET /metadata/objects.
 */
export type LocalizedObject = { id: string; apiName: string; labelSingular: string; labelPlural: string; source: { labelSingular: string; labelPlural: string } };

export function useLocalizedObjects(locale: string) {
  return useSampleQuery<LocalizedObject[]>(['localized-objects', locale], () => ({ populated: sampleLocalized(locale), empty: [] }));
}

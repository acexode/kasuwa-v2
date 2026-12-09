import { useSampleQuery } from '../sample';
import { SAMPLE_TIMELINE_TYPES } from './timeline-types.fixtures';

/** Mirrors GET /timeline/types -> { data: { name, label, icon }[] } (every event name the timeline can hold, custom ones included). */
export type TimelineType = { name: string; label: string; icon: string | null };

export const useTimelineTypes = () => useSampleQuery<TimelineType[]>(['timeline-types'], () => ({ populated: SAMPLE_TIMELINE_TYPES, empty: [] }));

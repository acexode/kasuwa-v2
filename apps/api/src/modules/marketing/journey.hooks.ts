import { Injectable, OnModuleInit } from '@nestjs/common';
import { conflict } from '../../core/http/problem';
import { RecordWriteHookRegistry, type RecordWriteHookInput } from '../../core/records/write-hooks';

/** What a journey version is made of. On a live journey these change only through its draft and "Publish changes". */
export const VERSIONED_JOURNEY_FIELDS = ['name', 'entry', 'definition', 'goal', 'exitCriteria'] as const;

const LIVE = new Set(['active', 'paused']);

/** Pure: the versioned fields a generic record update would change on a live journey (empty when the write is allowed). */
export function blockedJourneyFields(before: Record<string, unknown> | null, patch: Record<string, unknown>): string[] {
  if (!before || !LIVE.has(String(before.status))) return [];
  return VERSIONED_JOURNEY_FIELDS.filter((f) => f in patch && JSON.stringify(patch[f] ?? null) !== JSON.stringify(before[f] ?? null));
}

/**
 * People in a live journey are pinned to the version they entered, so editing its steps in place through the generic
 * records API would bypass that. Status, description and re-enrolment stay editable there.
 */
@Injectable()
export class JourneyHooks implements OnModuleInit {
  constructor(private readonly hooks: RecordWriteHookRegistry) {}

  onModuleInit(): void {
    this.hooks.register({ id: 'marketing.journey-versioned', objects: ['journey'], ops: ['update'], order: 40, run: (i) => this.guard(i) });
  }

  private async guard({ before, patch }: RecordWriteHookInput): Promise<void> {
    const blocked = blockedJourneyFields(before, patch);
    if (blocked.length) {
      throw conflict(
        'This journey is live: edit it as a draft and publish the changes as a new version',
        blocked.map((field) => ({ field, message: 'Use the journey draft (PUT /marketing/journeys/:id/draft), then publish changes' })),
      );
    }
  }
}

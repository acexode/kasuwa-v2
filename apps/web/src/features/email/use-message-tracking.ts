'use client';

import { ready, type FixtureQuery } from '@/lib/fixture-hook';
import { TRACKING_FIXTURE } from './email-tools.fixtures';

/** `GET /messages/:id/tracking` (tracking.service.ts `stats`). Bot events (mail scanners, link checkers) are counted apart from real opens and clicks. */
export type MessageTracking = { opens: number; clicks: number; botEvents: number };

export function useMessageTracking(messageId: string): FixtureQuery<MessageTracking> {
  return ready(TRACKING_FIXTURE[messageId] ?? TRACKING_FIXTURE.default!);
}

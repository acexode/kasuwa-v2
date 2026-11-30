import { Injectable, Logger } from '@nestjs/common';
import type { KasuwaEvent } from '../../core/events/events.types';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import { FOLLOW_EVENT_TYPES, FollowService } from './follow.service';

/** Fans activity events out to the people following the record. Best effort: a failure is logged and dropped. */
@Injectable()
export class FollowEvents {
  private readonly log = new Logger('FollowEvents');
  constructor(private readonly follows: FollowService) {}

  @OnKasuwaEvent(FOLLOW_EVENT_TYPES)
  async onActivity(event: KasuwaEvent): Promise<void> {
    try {
      await this.follows.notifyFollowers(event);
    } catch (e) {
      this.log.warn(`follower notification failed for ${event.type}: ${(e as Error).message}`);
    }
  }
}

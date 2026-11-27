import 'reflect-metadata';
import type { KasuwaEventType } from './events.types';

export const KASUWA_EVENT_METADATA = 'kasuwa:on-event';

export type EventFilter = { object?: string };
export type EventSubscription = { types: string[]; filter: EventFilter };

/**
 * Subscribes a provider method to outbox events:
 *
 * ```ts
 * @OnKasuwaEvent('record.created', { object: 'company' })
 * async onCompany(event: KasuwaEvent<RecordCreatedPayload>) { ... }
 * ```
 *
 * `type` may be one type, a list, a prefix wildcard (`'record.*'`) or `'*'`. Handlers run in the worker process,
 * at least once per event: make them idempotent (key on `event.id`).
 */
export function OnKasuwaEvent(type: KasuwaEventType | KasuwaEventType[], filter: EventFilter = {}): MethodDecorator {
  return (target, key) => {
    const existing: EventSubscription[] = Reflect.getMetadata(KASUWA_EVENT_METADATA, target, key) ?? [];
    Reflect.defineMetadata(KASUWA_EVENT_METADATA, [...existing, { types: Array.isArray(type) ? type : [type], filter }], target, key);
  };
}

export function typeMatches(pattern: string, type: string): boolean {
  if (pattern === '*' || pattern === type) return true;
  return pattern.endsWith('.*') && type.startsWith(pattern.slice(0, -1));
}

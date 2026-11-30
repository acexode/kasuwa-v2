import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { KasuwaEvent } from './events.types';
import { EventSubscription, KASUWA_EVENT_METADATA, typeMatches } from './on-event.decorator';

type Handler = { name: string; invoke: (e: KasuwaEvent) => unknown; sub: EventSubscription };

/** Finds every `@OnKasuwaEvent` method in the app and routes events to them. */
@Injectable()
export class EventRegistry implements OnApplicationBootstrap {
  private readonly log = new Logger(EventRegistry.name);
  private handlers: Handler[] = [];

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
  ) {}

  onApplicationBootstrap(): void {
    this.handlers = [];
    for (const wrapper of this.discovery.getProviders()) {
      const instance = wrapper.instance as Record<string, unknown> | null | undefined;
      if (!instance || typeof instance !== 'object') continue;
      const proto = Object.getPrototypeOf(instance) as object;
      for (const method of this.scanner.getAllMethodNames(proto)) {
        const subs: EventSubscription[] | undefined = Reflect.getMetadata(KASUWA_EVENT_METADATA, proto, method);
        if (!subs) continue;
        for (const sub of subs) {
          this.handlers.push({
            name: `${proto.constructor.name}.${method}`,
            invoke: (e) => (instance[method] as (e: KasuwaEvent) => unknown).call(instance, e),
            sub,
          });
        }
      }
    }
    this.log.log(`${this.handlers.length} event handler(s) registered`);
  }

  handlersFor(event: KasuwaEvent): Handler[] {
    return this.handlers.filter((h) => h.sub.types.some((t) => typeMatches(t, event.type)) && (!h.sub.filter.object || h.sub.filter.object === event.object));
  }

  /** Runs all matching handlers; a failing handler does not stop the others, but the error is rethrown so the job retries. */
  async dispatch(event: KasuwaEvent): Promise<void> {
    const errors: Error[] = [];
    for (const h of this.handlersFor(event)) {
      try {
        await h.invoke(event);
      } catch (e) {
        this.log.error(`handler ${h.name} failed for ${event.type} ${event.id}: ${(e as Error).message}`);
        errors.push(e as Error);
      }
    }
    if (errors.length) throw new AggregateError(errors, `${errors.length} event handler(s) failed`);
  }
}

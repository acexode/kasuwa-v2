import IORedis from 'ioredis';
import webpush from 'web-push';
import type { PresenceStore, PushPayload, PushSender, PushSubscriptionRow } from './notifications.service';

export class InMemoryPresence implements PresenceStore {
  private seen = new Map<string, number>();
  constructor(private readonly ttlMs = 30_000, private readonly now: () => number = Date.now) {}
  async isActive(tenantId: string, memberId: string): Promise<boolean> {
    return (this.seen.get(`${tenantId}:${memberId}`) ?? 0) + this.ttlMs > this.now();
  }
  async heartbeat(tenantId: string, memberId: string): Promise<void> {
    this.seen.set(`${tenantId}:${memberId}`, this.now());
  }
}

/** Tab presence in Redis: the web app heartbeats every ~20s while visible; the key expires after 35s. */
export class RedisPresence implements PresenceStore {
  private readonly redis: IORedis;
  constructor(url: string, private readonly ttlSeconds = 35) {
    this.redis = new IORedis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
    this.redis.on('error', () => undefined);
  }
  async isActive(tenantId: string, memberId: string): Promise<boolean> {
    try {
      return (await this.redis.exists(`presence:${tenantId}:${memberId}`)) === 1;
    } catch {
      return false; // when unsure, push
    }
  }
  async heartbeat(tenantId: string, memberId: string): Promise<void> {
    await this.redis.set(`presence:${tenantId}:${memberId}`, '1', 'EX', this.ttlSeconds).catch(() => undefined);
  }
  async close(): Promise<void> {
    this.redis.disconnect();
  }
}

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

export function vapidFromEnv(env: NodeJS.ProcessEnv = process.env): VapidConfig | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: env.VAPID_SUBJECT ?? 'mailto:admin@kasuwa.local' };
}

export class WebPushSender implements PushSender {
  constructor(private readonly vapid: VapidConfig) {}
  async send(subs: PushSubscriptionRow[], payload: PushPayload): Promise<string[]> {
    const dead: string[] = [];
    const body = JSON.stringify(payload);
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
          vapidDetails: { subject: this.vapid.subject, publicKey: this.vapid.publicKey, privateKey: this.vapid.privateKey },
          TTL: 3600,
        });
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) dead.push(s.id); // subscription expired
      }
    }));
    return dead;
  }
}

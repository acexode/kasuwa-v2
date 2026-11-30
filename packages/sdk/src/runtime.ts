/** Runtime API handed to logic functions as the second handler argument. JSON in, JSON out. */

export type RecordData = Record<string, unknown> & { id?: string };
export type FindOptions = { filter?: unknown; sort?: string; limit?: number; cursor?: string };

export type RecordsClient = {
  find(object: string, options?: FindOptions): Promise<{ data: RecordData[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }>;
  get(object: string, id: string): Promise<RecordData | null>;
  create(object: string, data: RecordData): Promise<RecordData>;
  update(object: string, id: string, data: RecordData): Promise<RecordData>;
  delete(object: string, id: string): Promise<void>;
};

/** Per-app, per-tenant key-value store. Values are JSON. */
export type KeyValueStore = {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown, options?: { ttlSeconds?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<{ key: string; value: unknown }[]>;
};

export type JobQueue = {
  /** Runs the app's logic function `functionName` later with `payload` as the event. */
  enqueue(functionName: string, payload?: unknown, options?: { delayMs?: number }): Promise<{ jobId: string }>;
};

export type AiClient = {
  complete(input: { prompt: string; system?: string; tier?: 'fast' | 'balanced' | 'best'; maxTokens?: number }): Promise<{ text: string; creditsUsed: number }>;
};

export type MessagingIngest = {
  ingest(message: {
    provider: string;
    channel: 'email' | 'sms' | 'whatsapp' | 'chat' | 'voice' | 'social';
    direction?: 'inbound' | 'outbound';
    from: string;
    to: string;
    body: string;
    externalId?: string;
    sentAt?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ messageId: string }>;
};

export type TimelineWriter = {
  write(entry: { object: string; recordId: string; type: string; summary: string; payload?: Record<string, unknown>; occurredAt?: string }): Promise<{ id: string }>;
};

export type SandboxFetchInit = { method?: string; headers?: Record<string, string>; body?: string };
export type SandboxFetchResponse = { status: number; ok: boolean; headers: Record<string, string>; text: string; json(): unknown };

export type LogicFunctionContext = {
  tenantId: string;
  appSlug: string;
  invocationId: string;
  /** Workspace variables (secrets are included, decrypted, for this app only). */
  variables: Record<string, string>;
  records: RecordsClient;
  kv: KeyValueStore;
  jobs: JobQueue;
  ai: AiClient;
  messaging: MessagingIngest;
  timeline: TimelineWriter;
  /** Bills the tenant's credits for metered apps. */
  chargeCredits(units: number, meta?: { reason?: string }): Promise<{ balance: number }>;
  /** Only hosts in the function's `networkAllowlist` resolve; everything else rejects. */
  fetch(url: string, init?: SandboxFetchInit): Promise<SandboxFetchResponse>;
  log: { info(...args: unknown[]): void; warn(...args: unknown[]): void; error(...args: unknown[]): void };
};

export type RecordEventPayload = {
  event: string;
  object: string;
  recordId: string;
  before?: RecordData;
  after?: RecordData;
  changedFields?: string[];
};
export type HttpEventPayload = { method: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: unknown };

/** What the platform passes as the first handler argument; shape depends on the trigger. */
export type FunctionEvent<T = unknown> = { trigger: 'http' | 'cron' | 'recordEvent' | 'workflowAction' | 'aiTool' | 'command' | 'job' | 'hook'; payload: T };

/** Names of the host methods behind the context, used by the sandbox bridge. Keep in sync with LogicFunctionContext. */
export const HOST_METHODS = [
  'records.find', 'records.get', 'records.create', 'records.update', 'records.delete',
  'kv.get', 'kv.set', 'kv.delete', 'kv.list',
  'jobs.enqueue', 'ai.complete', 'messaging.ingest', 'timeline.write', 'chargeCredits', 'fetch',
] as const;
export type HostMethod = (typeof HOST_METHODS)[number];

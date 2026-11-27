import type { RequestContext } from '../../core/request-context/request-context';
import type { Filter } from './shared';

/** Everything the engine needs from the outside world. Real adapters bind to S0/S4/S6/S7 services. */

export type RecordsPort = {
  create(object: string, data: Record<string, unknown>): Promise<Record<string, unknown>>;
  update(object: string, id: string, data: Record<string, unknown>): Promise<Record<string, unknown>>;
  delete(object: string, id: string, hard?: boolean): Promise<void>;
  find(object: string, filter: Filter | undefined, limit: number): Promise<Record<string, unknown>[]>;
  count(object: string, filter: Filter | undefined): Promise<number>;
};

/** Ports that reach other streams' services get the acting scope as a second argument (the engine always passes it). */
export type PortScope = { tenantId: string; ctx?: RequestContext };

export type MailerPort = {
  send(msg: { to: string[]; subject: string; body: string; from?: string }, scope?: PortScope): Promise<{ messageId: string }>;
};

export type NotificationPort = {
  notify(input: { memberId: string; title: string; body?: string; link?: string }, scope?: PortScope): Promise<void>;
};

export type HttpPort = {
  request(input: { method: string; url: string; headers?: Record<string, string>; body?: unknown; timeoutMs: number }): Promise<{ status: number; headers: Record<string, string>; body: unknown }>;
};

export type SandboxLimits = { timeoutMs: number; memoryMb: number };
export type SandboxResult = { ok: true; value: unknown; logs: string[] } | { ok: false; error: string; logs: string[] };
/** Implemented by the isolated-vm runner (logic-functions/sandbox.ts). */
export type SandboxPort = {
  run(input: { code: string; input: unknown; env?: Record<string, string>; limits?: Partial<SandboxLimits>; sdk?: Record<string, (...args: unknown[]) => Promise<unknown>> }): Promise<SandboxResult>;
};

export type LogicFunctionPort = { invoke(name: string, input: unknown): Promise<unknown> };

/** S7 implements these. The default stub fails loudly instead of pretending. */
export type AiPort = {
  runAgent(input: { prompt: string; context: unknown; agentId?: string }, scope?: PortScope): Promise<unknown>;
  classify(input: { text: string; labels: string[] }, scope?: PortScope): Promise<{ label: string; confidence?: number }>;
};

export type ApprovalsPort = {
  submit(input: { object: string; recordId: string; processId: string; runId?: string; stepId?: string }): Promise<{ requestId: string }>;
};

export type EngineClock = { now(): Date };

export type EnginePorts = {
  records: RecordsPort;
  mailer: MailerPort;
  notifications: NotificationPort;
  http: HttpPort;
  sandbox: SandboxPort;
  logicFunctions: LogicFunctionPort;
  ai: AiPort;
  approvals: ApprovalsPort;
  clock: EngineClock;
  /** Per-tenant counter state for round-robin picking. */
  counters: { next(key: string, modulo: number): Promise<number> };
};

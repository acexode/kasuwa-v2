import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { RequestContext } from '../../../core/request-context/request-context';
import type { LlmToolSpec } from '../llm/types';

export type ToolKind = 'read' | 'write' | 'pause' | 'meta';
export type ApprovalMode = 'default' | 'always' | 'never';

/** What the user is looking at in the web app, sent with each chat message. Already validated by the controller. */
export type ChatContext = {
  view?: { object: string; viewId?: string; name?: string; filter?: Record<string, unknown>; sort?: unknown; search?: string; count?: number };
  selection?: { object: string; ids: string[] };
};

export type ToolEnv = {
  ctx: RequestContext;
  threadId?: string;
  runId?: string;
  /** Set by the approval flow when a human already approved this exact call. */
  approved?: boolean;
  /** Human answer for pausing tools (ask_question, request_form, propose_action). */
  answer?: unknown;
  /** The view / selection the user was looking at when they sent the message. */
  viewContext?: ChatContext;
};

export type ToolDef<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  schema: S;
  kind: ToolKind;
  /** Permission flag the actor needs, on top of the AI flag. */
  flag?: string;
  /** Tools synced from a tenant's external MCP servers are only visible to that tenant. */
  tenantId?: string;
  /** Use instead of deriving JSON schema from `schema` (external tools bring their own). */
  jsonSchema?: Record<string, unknown>;
  /** Hints for MCP clients. */
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  /** Write tools pause for a human decision unless this returns false. */
  needsApproval?: boolean | ((args: z.infer<S>) => boolean);
  /** Short text for the approval card, e.g. "Update person 123". */
  describe?: (args: z.infer<S>) => string;
  execute(args: z.infer<S>, env: ToolEnv): Promise<unknown>;
};

export type ToolOutcome =
  | { status: 'ok'; result: unknown }
  | { status: 'error'; error: string }
  | { status: 'approval_required'; kind: ToolKind; args: Record<string, unknown>; summary: string };

export class ToolPermissionError extends Error {}

/** Tools the model needs in order to ask a human or discover other tools; switching them off would break every run. */
export const LOCKED_TOOLS = new Set(['search_tools', 'ask_question', 'request_form', 'propose_action', 'list_skills', 'load_skill']);
const DISABLED_TTL_MS = 5_000;

/** Above this many visible tools the chat switches to a lazy catalogue (search, then load). */
export const LAZY_THRESHOLD = 40;

@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef>();
  /** Per-tenant switches (ai_tool_setting). `visible` is synchronous, so callers `await refreshDisabled` first; entries expire after a few seconds so other instances catch up. */
  private readonly disabled = new Map<string, { names: Set<string>; at: number }>();
  private loadDisabled: ((tenantId: string) => Promise<string[]>) | undefined;
  /** Per-tenant approval overrides (ai_tool_setting.approval): always asks every time, never skips the ask for write tools. */
  private readonly approvals = new Map<string, Record<string, ApprovalMode>>();
  private loadApprovals: ((tenantId: string) => Promise<Record<string, ApprovalMode>>) | undefined;

  setApprovalLoader(fn: (tenantId: string) => Promise<Record<string, ApprovalMode>>): void {
    this.loadApprovals = fn;
  }

  /** How this workspace overrides the tool's own approval rule. Needs a prior refreshDisabled. */
  approvalMode(tenantId: string, name: string): ApprovalMode {
    return LOCKED_TOOLS.has(name) ? 'default' : this.approvals.get(tenantId)?.[name] ?? 'default';
  }

  /** Whether a call would pause for a human, with the workspace override applied. Pause tools always do. */
  needsApprovalFor(tenantId: string, t: ToolDef, args: unknown): boolean {
    if (t.kind === 'pause') return true;
    const mode = this.approvalMode(tenantId, t.name);
    return mode === 'always' ? true : mode === 'never' ? false : this.requiresApproval(t, args);
  }

  setDisabledLoader(fn: (tenantId: string) => Promise<string[]>): void {
    this.loadDisabled = fn;
  }

  async refreshDisabled(tenantId: string, force = false): Promise<void> {
    const hit = this.disabled.get(tenantId);
    if (!this.loadDisabled || (!force && hit && Date.now() - hit.at < DISABLED_TTL_MS)) return;
    this.disabled.set(tenantId, { names: new Set(await this.loadDisabled(tenantId)), at: Date.now() });
    if (this.loadApprovals) this.approvals.set(tenantId, await this.loadApprovals(tenantId));
  }

  isDisabled(tenantId: string, name: string): boolean {
    return !LOCKED_TOOLS.has(name) && !!this.disabled.get(tenantId)?.names.has(name);
  }

  register<S extends z.ZodType>(def: ToolDef<S>): void {
    if (this.tools.has(def.name)) throw new Error(`Tool ${def.name} is already registered`);
    this.tools.set(def.name, def as unknown as ToolDef);
  }

  /** Registers or replaces (MCP client tools re-sync). */
  upsert<S extends z.ZodType>(def: ToolDef<S>): void {
    this.tools.set(def.name, def as unknown as ToolDef);
  }

  unregisterPrefix(prefix: string): void {
    for (const k of [...this.tools.keys()]) if (k.startsWith(prefix)) this.tools.delete(k);
  }

  get(name: string): ToolDef | undefined {
    return this.tools.get(name);
  }

  all(): ToolDef[] {
    return [...this.tools.values()];
  }

  /** Tools this actor is allowed to see. `allow` narrows to an agent's allowlist. */
  visible(ctx: RequestContext, allow?: string[] | null): ToolDef[] {
    return this.all().filter((t) => {
      if (t.tenantId && t.tenantId !== ctx.tenantId) return false;
      if (this.isDisabled(ctx.tenantId, t.name)) return false;
      if (allow && !allow.includes(t.name)) return false;
      if (t.flag && !ctx.permissionFlags.has(t.flag)) return false;
      return true;
    });
  }

  spec(t: ToolDef): LlmToolSpec {
    return { name: t.name, description: t.description, parameters: t.jsonSchema ?? (z.toJSONSchema(t.schema) as Record<string, unknown>) };
  }

  /** Lazy catalogue: lightweight listing for tool discovery. */
  catalogue(ctx: RequestContext, query: string, allow?: string[] | null): Array<{ name: string; description: string }> {
    const q = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.visible(ctx, allow)
      .filter((t) => !q.length || q.some((w) => t.name.toLowerCase().includes(w) || t.description.toLowerCase().includes(w)))
      .map((t) => ({ name: t.name, description: t.description }));
  }

  requiresApproval(t: ToolDef, args: unknown): boolean {
    if (typeof t.needsApproval === 'function') return t.needsApproval(args as never);
    return t.needsApproval ?? false;
  }

  /**
   * Validates and runs a tool. Write tools return `approval_required` instead of running, unless
   * `env.approved` is set. Permission flags are re-checked here, not just when listing.
   */
  async run(name: string, rawArgs: unknown, env: ToolEnv, opts: { skipApproval?: boolean } = {}): Promise<ToolOutcome> {
    const t = this.tools.get(name);
    if (!t || (t.tenantId && t.tenantId !== env.ctx.tenantId)) return { status: 'error', error: `Unknown tool ${name}` };
    await this.refreshDisabled(env.ctx.tenantId);
    if (this.isDisabled(env.ctx.tenantId, name)) return { status: 'error', error: `Tool ${name} is disabled for this workspace` };
    if (t.flag && !env.ctx.permissionFlags.has(t.flag)) return { status: 'error', error: `Permission ${t.flag} is required for ${name}` };
    const parsed = t.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) return { status: 'error', error: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` };
    const args = parsed.data as Record<string, unknown>;
    const gate = this.needsApprovalFor(env.ctx.tenantId, t, args);
    if (gate && !env.approved && !(opts.skipApproval && t.kind !== 'pause')) {
      return { status: 'approval_required', kind: t.kind, args, summary: t.describe?.(args as never) ?? `${name} ${JSON.stringify(args).slice(0, 200)}` };
    }
    try {
      return { status: 'ok', result: await t.execute(args as never, env) };
    } catch (e) {
      return { status: 'error', error: e instanceof Error ? e.message : String(e) };
    }
  }
}

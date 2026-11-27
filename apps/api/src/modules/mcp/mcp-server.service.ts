import { Injectable, Optional } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext } from '../../core/request-context/request-context';
import { ToolRegistry } from '../ai/tools/registry';
import { AuditService } from '../audit/audit.service';
import { UsageService } from '../usage/usage.service';

/** Tools exposed over MCP: records, metadata and skills. Chat-only helpers (pausing tools, tool discovery) are not. */
export const MCP_TOOLS = ['list_objects', 'search_records', 'get_record', 'create_record', 'update_record', 'delete_record', 'create_task', 'create_view', 'summarise_record', 'draft_email', 'list_skills', 'load_skill'];

@Injectable()
export class McpServerService {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly usage: UsageService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** A fresh MCP server bound to one caller. Tool calls run with that caller's permissions, never more. */
  build(ctx: RequestContext): Server {
    const server = new Server({ name: 'kasuwa', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: 'Kasuwa CRM. Tools act with the permissions of the signed-in user.' });

    server.setRequestHandler(ListToolsRequestSchema, async () => {
      await this.registry.refreshDisabled(ctx.tenantId);
      return {
      tools: this.registry.visible(ctx, MCP_TOOLS).map((t) => {
        const spec = this.registry.spec(t);
        return {
          name: spec.name,
          description: spec.description,
          inputSchema: { type: 'object' as const, ...(spec.parameters as object) },
          annotations: { readOnlyHint: t.kind === 'read', destructiveHint: t.name.startsWith('delete_') },
        };
      }),
      };
    });

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const name = req.params.name;
      if (!MCP_TOOLS.includes(name)) return { isError: true, content: [{ type: 'text' as const, text: `Unknown tool ${name}` }] };
      const check = await this.usage.check({ tenantId: ctx.tenantId, metric: 'api_request', memberId: ctx.memberId, subjects: [{ type: 'api_key', id: ctx.actor.id }] });
      if (!check.allowed) return { isError: true, content: [{ type: 'text' as const, text: `Rate limit: ${check.reason}` }] };
      // MCP clients confirm with their own user, so write tools run directly; permissions are still enforced inside.
      const out = await this.registry.run(name, req.params.arguments ?? {}, { ctx }, { skipApproval: true });
      await this.usage.record({ tenantId: ctx.tenantId, kind: 'api_request', quantity: 1, memberId: ctx.memberId, subjects: [{ type: 'api_key', id: ctx.actor.id }], meta: { via: 'mcp', tool: name } });
      const t = this.registry.get(name);
      if (t?.kind === 'write') await this.audit?.log(ctx, 'mcp.tool_call', { payload: { tool: name, ok: out.status === 'ok' } }).catch(() => undefined);
      if (out.status === 'ok') return { content: [{ type: 'text' as const, text: JSON.stringify(out.result ?? null) }] };
      return { isError: true, content: [{ type: 'text' as const, text: out.status === 'error' ? out.error : 'Approval required' }] };
    });
    return server;
  }
}

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { type Express, type Request, type Response } from 'express';
import { McpAuthService, OAuthError } from './mcp-auth.service';
import { McpServerService } from './mcp-server.service';

/** Public base URL of the API (what clients see). Defaults to the request host. */
function baseUrl(req: Request): string {
  return (process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

const webUrl = (): string => (process.env.PUBLIC_WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '');

/**
 * The MCP endpoint and its OAuth authorisation server are plain Express routes, mounted outside the versioned
 * API prefix so the public URL is `/api/mcp` as clients expect:
 *   POST|GET|DELETE /api/mcp                         Streamable HTTP (stateless)
 *   GET /.well-known/oauth-protected-resource        RFC 9728 metadata
 *   GET /.well-known/oauth-authorization-server      RFC 8414 metadata
 *   POST /api/mcp/oauth/register                     RFC 7591 dynamic client registration
 *   GET  /api/mcp/oauth/authorize                    redirects to the web consent page (the user signs in there)
 *   POST /api/mcp/oauth/token                        code + PKCE and refresh grants
 * The consent page calls `POST /api/v1/mcp/oauth/approve` (authenticated) to obtain the code.
 */
@Injectable()
export class McpRoutes implements OnModuleInit {
  private readonly log = new Logger(McpRoutes.name);

  constructor(
    private readonly host: HttpAdapterHost,
    private readonly auth: McpAuthService,
    private readonly servers: McpServerService,
  ) {}

  onModuleInit(): void {
    const app = this.host.httpAdapter?.getInstance() as Express | undefined;
    if (!app?.post) return;
    const json = express.json({ limit: '1mb' });
    const urlencoded = express.urlencoded({ extended: false });

    const protectedResource = (req: Request, res: Response) => {
      res.json({ resource: `${baseUrl(req)}/api/mcp`, authorization_servers: [baseUrl(req)], bearer_methods_supported: ['header'], resource_name: 'Kasuwa CRM' });
    };
    app.get('/.well-known/oauth-protected-resource', protectedResource);
    app.get('/.well-known/oauth-protected-resource/api/mcp', protectedResource);
    app.get('/.well-known/oauth-authorization-server', (req, res) => {
      const b = baseUrl(req);
      res.json({
        issuer: b,
        authorization_endpoint: `${b}/api/mcp/oauth/authorize`,
        token_endpoint: `${b}/api/mcp/oauth/token`,
        registration_endpoint: `${b}/api/mcp/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    });

    app.post('/api/mcp/oauth/register', json, async (req, res) => {
      try {
        res.status(201).json(await this.auth.registerClient((req.body ?? {}) as { client_name?: string; redirect_uris?: string[] }));
      } catch (e) {
        oauthError(res, e);
      }
    });

    app.get('/api/mcp/oauth/authorize', async (req, res) => {
      const q = req.query as Record<string, string | undefined>;
      const client = q.client_id ? await this.auth.getClient(q.client_id) : undefined;
      // Never redirect to an unvalidated URI: bad client or redirect is shown, not followed.
      if (!client || !q.redirect_uri || !client.redirect_uris.includes(q.redirect_uri)) {
        res.status(400).json({ error: 'invalid_request', error_description: 'Unknown client or redirect_uri' });
        return;
      }
      if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !q.code_challenge) {
        res.redirect(302, `${q.redirect_uri}${q.redirect_uri.includes('?') ? '&' : '?'}error=invalid_request&state=${encodeURIComponent(q.state ?? '')}`);
        return;
      }
      const params = new URLSearchParams({ client_id: q.client_id!, client_name: client.client_name ?? '', redirect_uri: q.redirect_uri, code_challenge: q.code_challenge, state: q.state ?? '', scope: q.scope ?? '' });
      res.redirect(302, `${webUrl()}/mcp/authorize?${params.toString()}`);
    });

    app.post('/api/mcp/oauth/token', json, urlencoded, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        res.json(await this.auth.token((req.body ?? {}) as Record<string, string | undefined>));
      } catch (e) {
        oauthError(res, e);
      }
    });

    const mcp = async (req: Request, res: Response) => {
      const header = req.get('authorization') ?? '';
      const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
      const principal = bearer ? await this.auth.authenticate(bearer).catch(() => null) : null;
      if (!principal) {
        res
          .status(401)
          .set('WWW-Authenticate', `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource/api/mcp"`)
          .json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' }, id: null });
        return;
      }
      if (req.method !== 'POST') {
        // Stateless server: no server-initiated streams and no sessions to delete.
        res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
        return;
      }
      const server = this.servers.build(principal.ctx);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (e) {
        this.log.error(e instanceof Error ? e.message : String(e));
        if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      }
    };
    app.post('/api/mcp', json, mcp);
    app.get('/api/mcp', mcp);
    app.delete('/api/mcp', mcp);
  }
}

function oauthError(res: Response, e: unknown): void {
  if (e instanceof OAuthError) {
    res.status(e.code === 'invalid_client' ? 401 : 400).json({ error: e.code, error_description: e.message });
    return;
  }
  res.status(500).json({ error: 'server_error' });
}

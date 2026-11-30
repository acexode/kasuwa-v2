import { createHmac, timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { slackBlocks, teamsCard, type ChatHttp, type ChatMessage, type ChatOpsProvider, type ChatTarget, type ParsedAction, type ParsedCommand, type PostResult, type ResolvedInstall } from './types';

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const SLACK_MAX_SKEW_SECONDS = 300;

/** Slack request signing: `v0=` + HMAC-SHA256(signingSecret, `v0:<timestamp>:<raw body>`), timestamp within five minutes. */
export function verifySlackSignature(secret: string | undefined, timestamp: string | undefined, signature: string | undefined, rawBody: string, now = Date.now()): boolean {
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > SLACK_MAX_SKEW_SECONDS) return false;
  const expected = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${rawBody}`).digest('hex')}`;
  return safeEqual(expected, signature);
}

export class SlackProvider implements ChatOpsProvider {
  readonly id = 'slack' as const;
  constructor(private readonly http: () => ChatHttp, private readonly envSigningSecret: () => string | undefined) {}

  private async api(install: ResolvedInstall, method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!install.secrets.botToken) throw new Error('Slack install has no bot token');
    const res = await this.http()(`https://slack.com/api/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${install.secrets.botToken}` }, body: JSON.stringify(body),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (res.status >= 400 || json.ok !== true) throw new Error(`Slack ${method} failed: ${String(json.error ?? res.status)}`);
    return json;
  }

  async postMessage(install: ResolvedInstall, target: ChatTarget, msg: ChatMessage): Promise<PostResult> {
    const channel = target.userId ?? target.channel ?? install.defaultChannel;
    if (!channel) throw new Error('No Slack channel to post to');
    const json = await this.api(install, 'chat.postMessage', { channel, text: `${msg.title}: ${msg.text}`, blocks: slackBlocks(msg), unfurl_links: false });
    return { ref: typeof json.ts === 'string' ? `${String(json.channel ?? channel)}:${json.ts}` : null };
  }

  async updateMessage(install: ResolvedInstall, channel: string, ref: string, msg: ChatMessage): Promise<void> {
    await this.api(install, 'chat.update', { channel, ts: ref, text: `${msg.title}: ${msg.text}`, blocks: slackBlocks(msg) });
  }

  verifyRequest(headers: Record<string, string | undefined>, rawBody: string, install: ResolvedInstall): boolean {
    return verifySlackSignature(install.secrets.signingSecret ?? this.envSigningSecret(), headers['x-slack-request-timestamp'], headers['x-slack-signature'], rawBody);
  }

  parseCommand(rawBody: string): ParsedCommand | null {
    const p = new URLSearchParams(rawBody);
    const team = p.get('team_id');
    const user = p.get('user_id');
    if (!team || !user) return null;
    return { externalTeamId: team, externalUserId: user, text: (p.get('text') ?? '').trim(), channelId: p.get('channel_id') ?? undefined };
  }

  parseAction(rawBody: string): ParsedAction | null {
    const raw = new URLSearchParams(rawBody).get('payload');
    if (!raw) return null;
    try {
      const j = JSON.parse(raw) as { type?: string; team?: { id?: string }; user?: { id?: string }; actions?: { action_id?: string }[]; channel?: { id?: string }; message?: { ts?: string } };
      const action = j.actions?.[0]?.action_id;
      if (j.type !== 'block_actions' || !j.team?.id || !j.user?.id || !action) return null;
      return { externalTeamId: j.team.id, externalUserId: j.user.id, actionId: action, channelId: j.channel?.id, messageRef: j.message?.ts };
    } catch {
      return null;
    }
  }

  reply(text: string, opts: { ephemeral?: boolean } = {}): Record<string, unknown> {
    return { response_type: opts.ephemeral === false ? 'in_channel' : 'ephemeral', text };
  }
}

/** Teams: Adaptive Cards through a channel workflow/incoming webhook; commands arrive from an outgoing webhook signed with its security token. */
export class TeamsProvider implements ChatOpsProvider {
  readonly id = 'teams' as const;
  constructor(private readonly http: () => ChatHttp) {}

  async postMessage(install: ResolvedInstall, _target: ChatTarget, msg: ChatMessage): Promise<PostResult> {
    const url = install.secrets.webhookUrl;
    if (!url || !/^https:\/\//.test(url)) throw new Error('Teams install has no https webhook URL');
    const res = await this.http()(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(teamsCard(msg)) });
    if (res.status >= 400) throw new Error(`Teams webhook failed with ${res.status}`);
    return { ref: null };
  }

  /** `Authorization: HMAC <base64>` over the raw body, keyed with the base64-decoded security token. */
  verifyRequest(headers: Record<string, string | undefined>, rawBody: string, install: ResolvedInstall): boolean {
    const token = install.secrets.securityToken;
    const auth = headers.authorization;
    if (!token || !auth?.startsWith('HMAC ')) return false;
    const expected = createHmac('sha256', Buffer.from(token, 'base64')).update(rawBody, 'utf8').digest('base64');
    return safeEqual(expected, auth.slice(5).trim());
  }

  parseCommand(rawBody: string): ParsedCommand | null {
    try {
      const j = JSON.parse(rawBody) as { type?: string; text?: string; from?: { id?: string; aadObjectId?: string }; channelData?: { tenant?: { id?: string }; team?: { id?: string } } };
      const team = j.channelData?.tenant?.id;
      const user = j.from?.aadObjectId ?? j.from?.id;
      if (j.type !== 'message' || !team || !user) return null;
      // "<at>Kasuwa</at> search acme" -> "search acme"
      return { externalTeamId: team, externalUserId: user, text: (j.text ?? '').replace(/<at>.*?<\/at>/gi, '').replace(/&nbsp;/g, ' ').trim() };
    } catch {
      return null;
    }
  }

  parseAction(): ParsedAction | null {
    return null; // cards carry links only; approvals by text command ("approve <id>")
  }

  reply(text: string): Record<string, unknown> {
    return { type: 'message', text };
  }
}

/** Dev and test driver: records everything, delivers nothing. */
export class LogProvider implements ChatOpsProvider {
  readonly id = 'log' as const;
  static readonly sent: { install: string; target: ChatTarget; msg: ChatMessage }[] = [];
  private readonly log = new Logger('ChatOps');

  async postMessage(install: ResolvedInstall, target: ChatTarget, msg: ChatMessage): Promise<PostResult> {
    LogProvider.sent.push({ install: install.id, target, msg });
    if (LogProvider.sent.length > 200) LogProvider.sent.shift();
    this.log.log(`chat message "${msg.title}" -> ${target.userId ?? target.channel ?? 'default'}`);
    return { ref: `log-${LogProvider.sent.length}` };
  }

  /** Same scheme as Slack so tests exercise real verification: secret in `signingSecret`. */
  verifyRequest(headers: Record<string, string | undefined>, rawBody: string, install: ResolvedInstall): boolean {
    return verifySlackSignature(install.secrets.signingSecret, headers['x-slack-request-timestamp'], headers['x-slack-signature'], rawBody);
  }

  parseCommand(rawBody: string): ParsedCommand | null {
    return new SlackProvider(() => { throw new Error('no http'); }, () => undefined).parseCommand(rawBody);
  }

  parseAction(rawBody: string): ParsedAction | null {
    return new SlackProvider(() => { throw new Error('no http'); }, () => undefined).parseAction(rawBody);
  }

  reply(text: string): Record<string, unknown> {
    return { text };
  }
}

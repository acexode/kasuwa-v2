/** A message the platform wants to show in chat, independent of Slack or Teams. */
export type ChatAction = { id: string; label: string; style?: 'primary' | 'danger'; /** Teams (and anything without callbacks) opens this link instead. */ url?: string };
export type ChatMessage = { title: string; text: string; link?: string; fields?: { label: string; value: string }[]; actions?: ChatAction[] };

/** Decrypted install secrets. */
export type InstallSecrets = { botToken?: string; webhookUrl?: string; signingSecret?: string; securityToken?: string };
export type ResolvedInstall = { id: string; tenantId: string; provider: ProviderId; externalTeamId: string; teamName: string | null; defaultChannel: string | null; secrets: InstallSecrets };
export type ProviderId = 'slack' | 'teams' | 'log';

export type ChatTarget = { channel?: string; userId?: string };
export type PostResult = { ref: string | null };

/** Minimal fetch used for every outbound call; replaceable in tests. */
export type ChatHttp = (url: string, init: { method: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown> }>;

export type ParsedCommand = { externalTeamId: string; externalUserId: string; text: string; channelId?: string };
export type ParsedAction = { externalTeamId: string; externalUserId: string; actionId: string; channelId?: string; messageRef?: string };

export type ChatOpsProvider = {
  readonly id: ProviderId;
  /** Sends a message; throws on delivery failure. */
  postMessage(install: ResolvedInstall, target: ChatTarget, msg: ChatMessage): Promise<PostResult>;
  /** Replaces a previously sent message (used to resolve an approval card). Optional. */
  updateMessage?(install: ResolvedInstall, channel: string, ref: string, msg: ChatMessage): Promise<void>;
  /** True only for a correctly signed, fresh request. Anything else must be rejected. */
  verifyRequest(headers: Record<string, string | undefined>, rawBody: string, install: ResolvedInstall): boolean;
  parseCommand(rawBody: string): ParsedCommand | null;
  parseAction(rawBody: string): ParsedAction | null;
  /** The synchronous reply body for a slash command or action. */
  reply(text: string, opts?: { ephemeral?: boolean }): Record<string, unknown>;
};

/** Shapes a message for Slack Block Kit. Exported for tests. */
export function slackBlocks(msg: ChatMessage): unknown[] {
  const blocks: unknown[] = [{ type: 'section', text: { type: 'mrkdwn', text: `*${escapeMrkdwn(msg.title)}*\n${escapeMrkdwn(msg.text)}` } }];
  if (msg.fields?.length) blocks.push({ type: 'section', fields: msg.fields.map((f) => ({ type: 'mrkdwn', text: `*${escapeMrkdwn(f.label)}*\n${escapeMrkdwn(f.value)}` })) });
  const actions = msg.actions ?? [];
  if (msg.link || actions.length) {
    blocks.push({
      type: 'actions',
      elements: [
        ...actions.map((a) => (a.url
          ? { type: 'button', text: { type: 'plain_text', text: a.label }, url: a.url, action_id: `open:${a.id}` }
          : { type: 'button', text: { type: 'plain_text', text: a.label }, action_id: a.id, value: a.id, ...(a.style ? { style: a.style } : {}) })),
        ...(msg.link ? [{ type: 'button', text: { type: 'plain_text', text: 'Open in Kasuwa' }, url: msg.link, action_id: 'open:record' }] : []),
      ],
    });
  }
  return blocks;
}

export function escapeMrkdwn(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Adaptive Card for Teams. Buttons are links: Teams incoming webhooks cannot call back. */
export function teamsCard(msg: ChatMessage): Record<string, unknown> {
  const actions = [
    ...(msg.actions ?? []).filter((a) => a.url).map((a) => ({ type: 'Action.OpenUrl', title: a.label, url: a.url })),
    ...(msg.link ? [{ type: 'Action.OpenUrl', title: 'Open in Kasuwa', url: msg.link }] : []),
  ];
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
        body: [
          { type: 'TextBlock', text: msg.title, weight: 'Bolder', size: 'Medium', wrap: true },
          { type: 'TextBlock', text: msg.text, wrap: true },
          ...(msg.fields?.length ? [{ type: 'FactSet', facts: msg.fields.map((f) => ({ title: f.label, value: f.value })) }] : []),
        ],
        actions,
      },
    }],
  };
}

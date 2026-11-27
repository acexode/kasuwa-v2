import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LogProvider, SlackProvider, TeamsProvider, verifySlackSignature } from './providers';
import { slackBlocks, teamsCard, type ResolvedInstall } from './types';

const sign = (secret: string, ts: string, body: string): string => `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`;
const install = (secrets: ResolvedInstall['secrets']): ResolvedInstall => ({ id: 'i', tenantId: 't', provider: 'slack', externalTeamId: 'T1', teamName: null, defaultChannel: null, secrets });

describe('Slack signature', () => {
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const body = 'team_id=T1&user_id=U1&text=help';
  it('accepts a correct, fresh signature', () => {
    expect(verifySlackSignature('s3cret-value', ts, sign('s3cret-value', ts, body), body, now)).toBe(true);
  });
  it('rejects wrong secrets, tampered bodies, stale timestamps and missing parts', () => {
    expect(verifySlackSignature('s3cret-value', ts, sign('other-secret', ts, body), body, now)).toBe(false);
    expect(verifySlackSignature('s3cret-value', ts, sign('s3cret-value', ts, body), `${body}&x=1`, now)).toBe(false);
    const old = String(now / 1000 - 301);
    expect(verifySlackSignature('s3cret-value', old, sign('s3cret-value', old, body), body, now)).toBe(false);
    expect(verifySlackSignature(undefined, ts, sign('s3cret-value', ts, body), body, now)).toBe(false);
    expect(verifySlackSignature('s3cret-value', undefined, 'v0=abc', body, now)).toBe(false);
    expect(verifySlackSignature('s3cret-value', ts, undefined, body, now)).toBe(false);
    expect(verifySlackSignature('s3cret-value', 'not-a-number', 'v0=abc', body, now)).toBe(false);
    expect(verifySlackSignature('s3cret-value', ts, 'v0=short', body, now)).toBe(false);
  });
  it('provider falls back to the app-level secret, and denies when none is configured', () => {
    const p = new SlackProvider(() => { throw new Error('no http'); }, () => 'env-secret-value');
    const t = String(Math.floor(Date.now() / 1000));
    expect(p.verifyRequest({ 'x-slack-request-timestamp': t, 'x-slack-signature': sign('env-secret-value', t, body) }, body, install({}))).toBe(true);
    const none = new SlackProvider(() => { throw new Error('no http'); }, () => undefined);
    expect(none.verifyRequest({ 'x-slack-request-timestamp': t, 'x-slack-signature': sign('', t, body) }, body, install({}))).toBe(false);
  });
});

describe('payload parsing and rendering', () => {
  const slack = new SlackProvider(() => { throw new Error('no http'); }, () => undefined);
  it('parses slash commands and block actions', () => {
    expect(slack.parseCommand('team_id=T1&user_id=U9&text=search+acme&channel_id=C1')).toEqual({ externalTeamId: 'T1', externalUserId: 'U9', text: 'search acme', channelId: 'C1' });
    expect(slack.parseCommand('text=hi')).toBeNull();
    const payload = JSON.stringify({ type: 'block_actions', team: { id: 'T1' }, user: { id: 'U9' }, actions: [{ action_id: 'approve:abc' }], channel: { id: 'C1' }, message: { ts: '1.2' } });
    expect(slack.parseAction(`payload=${encodeURIComponent(payload)}`)).toEqual({ externalTeamId: 'T1', externalUserId: 'U9', actionId: 'approve:abc', channelId: 'C1', messageRef: '1.2' });
    expect(slack.parseAction('payload=%7Bbroken')).toBeNull();
    expect(slack.parseAction(`payload=${encodeURIComponent(JSON.stringify({ type: 'view_submission' }))}`)).toBeNull();
  });
  it('escapes user text in Slack blocks and keeps callbacks for buttons', () => {
    const blocks = slackBlocks({ title: 'Hi <!channel>', text: 'a & b', actions: [{ id: 'approve:1', label: 'Approve', style: 'primary' }], link: 'https://x.test/r' }) as { type: string; text?: { text: string }; elements?: { action_id: string }[] }[];
    expect(blocks[0]!.text!.text).toContain('&lt;!channel&gt;');
    expect(blocks[0]!.text!.text).toContain('a &amp; b');
    expect(blocks[1]!.elements!.map((e) => e.action_id)).toEqual(['approve:1', 'open:record']);
  });
  it('renders an Adaptive Card with link buttons only', () => {
    const card = teamsCard({ title: 'T', text: 'x', fields: [{ label: 'A', value: 'B' }], actions: [{ id: 'approve:1', label: 'Approve' }, { id: 'open', label: 'Open', url: 'https://x.test' }], link: 'https://x.test/r' }) as { attachments: { content: { actions: { title: string }[] } }[] };
    expect(card.attachments[0]!.content.actions.map((a) => a.title)).toEqual(['Open', 'Open in Kasuwa']);
  });
  it('Teams outgoing webhook: HMAC check and mention stripping', () => {
    const teams = new TeamsProvider(() => { throw new Error('no http'); });
    const token = Buffer.from('teams-security-token').toString('base64');
    const body = JSON.stringify({ type: 'message', text: '<at>Kasuwa</at> search acme', from: { aadObjectId: 'U1' }, channelData: { tenant: { id: 'az-tenant' } } });
    const mac = createHmac('sha256', Buffer.from(token, 'base64')).update(body, 'utf8').digest('base64');
    const inst = { ...install({ securityToken: token }), provider: 'teams' as const };
    expect(teams.verifyRequest({ authorization: `HMAC ${mac}` }, body, inst)).toBe(true);
    expect(teams.verifyRequest({ authorization: `HMAC ${mac}x` }, body, inst)).toBe(false);
    expect(teams.verifyRequest({}, body, inst)).toBe(false);
    expect(teams.parseCommand(body)).toEqual({ externalTeamId: 'az-tenant', externalUserId: 'U1', text: 'search acme' });
  });
  it('log driver verifies like Slack so tests exercise the real check', () => {
    const log = new LogProvider();
    expect(log.verifyRequest({}, 'x', install({ signingSecret: 'abcdefgh' }))).toBe(false);
  });
});

import { uuidv7 } from '@kasuwa/shared';
import type { AgentSnapshot, CampaignAction, ProviderConnection, ProviderEvent, RecordingStream, TelephonyProvider, WaitingCall } from '../provider';

/** In-memory driver for tests and demos. Events are posted already normalised: `{ events: ProviderEvent[] }`. */
export class FakeTelephonyDriver implements TelephonyProvider {
  readonly id = 'fake';
  readonly dialled: { to: string; from?: string; campaign?: string; externalAgentId?: string; externalCallId: string }[] = [];
  readonly hangups: string[] = [];
  readonly dispositions: { externalCallId: string; code: string; notes?: string }[] = [];
  readonly campaignActions: { campaign: string; action: CampaignAction }[] = [];
  agents: AgentSnapshot[] = [];
  waiting: WaitingCall[] = [];
  details = new Map<string, { direction?: 'INBOUND' | 'OUTBOUND'; from?: string; to?: string }>();
  recordings = new Map<string, Buffer>();

  async clickToCall(_c: ProviderConnection, req: { to: string; from?: string; campaign?: string; externalAgentId?: string }) {
    const externalCallId = `fake-${uuidv7()}`;
    this.dialled.push({ ...req, externalCallId });
    return { externalCallId, status: 'dialing' };
  }
  async hangup(_c: ProviderConnection, id: string): Promise<void> { this.hangups.push(id); }
  async submitDisposition(_c: ProviderConnection, externalCallId: string, code: string, notes?: string): Promise<void> { this.dispositions.push({ externalCallId, code, notes }); }
  async campaignControl(_c: ProviderConnection, campaign: string, action: CampaignAction): Promise<void> { this.campaignActions.push({ campaign, action }); }
  async callDetail(_c: ProviderConnection, id: string) { return this.details.get(id) ?? null; }
  async listAgents(): Promise<AgentSnapshot[]> { return this.agents; }
  async listWaiting(): Promise<WaitingCall[]> { return this.waiting; }
  async fetchRecording(_c: ProviderConnection, id: string): Promise<RecordingStream | null> {
    const buf = this.recordings.get(id);
    if (!buf) return null;
    return { status: 200, headers: { 'content-type': 'audio/wav', 'content-length': String(buf.length) }, body: new Blob([new Uint8Array(buf)]).stream() };
  }
  consoleUrl(c: ProviderConnection): string | null { return typeof c.config.consoleUrl === 'string' ? c.config.consoleUrl : null; }
  normalizeEvents(raw: unknown): ProviderEvent[] {
    const events = (raw as { events?: unknown })?.events;
    return Array.isArray(events) ? (events as ProviderEvent[]) : [];
  }
}

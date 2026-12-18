/** `TelephonyProvider` SPI: what Kasuwa needs from a telephony platform. Drivers: `dialler`, `fake`. */

export const TELEPHONY_PROVIDERS = Symbol('TELEPHONY_PROVIDERS');

export type AgentState = 'OFFLINE' | 'AVAILABLE' | 'DIALING' | 'ON_CALL' | 'WRAP_UP';
export const AGENT_STATES: AgentState[] = ['OFFLINE', 'AVAILABLE', 'DIALING', 'ON_CALL', 'WRAP_UP'];

export type ProviderConnection = {
  tenantId: string;
  connectionId: string;
  provider: string;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
};

type EventBase = { eventId: string; at: string };

export type CallProviderEvent = EventBase & {
  kind: 'call.ringing' | 'call.answered' | 'call.ended' | 'call.dispositioned';
  externalCallId: string;
  direction?: 'INBOUND' | 'OUTBOUND';
  from?: string;
  to?: string;
  campaign?: string;
  /** Routing queue that handled the call, when the platform names it. */
  queue?: string;
  /** Mobile network, when the platform knows it. */
  carrier?: string;
  /** After-call work in seconds, when the platform reports it. */
  wrapSeconds?: number;
  externalAgentId?: string;
  /** Kasuwa person id the platform echoed from the dial request, when the call was placed from a record. */
  personId?: string;
  /** Record the call was placed from (`ticket`, `lead` or `opportunity`), echoed from the dial request. */
  externalRef?: { type: string; id: string };
  recordingRef?: string;
  dispositionCode?: string;
  notes?: string;
  hangupCause?: string;
  durationSeconds?: number;
};

export type AgentProviderEvent = EventBase & {
  kind: 'agent.state';
  externalAgentId: string;
  state: AgentState;
  campaign?: string;
  callExternalId?: string;
};

export type ProviderEvent = CallProviderEvent | AgentProviderEvent;

export type AgentSnapshot = { externalAgentId: string; name?: string; state: AgentState; campaign?: string | null; callExternalId?: string | null; since?: string };
export type WaitingCall = { externalCallId: string; from?: string; campaign?: string; waitingSeconds: number };
export type CampaignAction = 'start' | 'pause' | 'resume' | 'stop';

export type RecordingStream = { status: number; headers: Record<string, string>; body: ReadableStream<Uint8Array> | null };

export type TelephonyProvider = {
  id: string;
  /**
   * Places a call. `externalAgentId` names the agent whose phone rings first, `callerId` the outbound number shown to the
   * customer, and `personId` / `externalRef` are opaque ids the platform must echo on every event for the call.
   */
  clickToCall(c: ProviderConnection, req: { to: string; from?: string; campaign?: string; externalAgentId?: string; callerId?: string; personId?: string; externalRef?: { type: string; id: string } }): Promise<{ externalCallId: string; status: string }>;
  hangup(c: ProviderConnection, externalCallId: string): Promise<void>;
  submitDisposition?(c: ProviderConnection, externalCallId: string, code: string, notes?: string): Promise<void>;
  campaignControl?(c: ProviderConnection, campaign: string, action: CampaignAction): Promise<void>;
  /** Direction and numbers for a call the platform announced without them. */
  callDetail?(c: ProviderConnection, externalCallId: string): Promise<{ direction?: 'INBOUND' | 'OUTBOUND'; from?: string; to?: string } | null>;
  listAgents?(c: ProviderConnection): Promise<AgentSnapshot[]>;
  listWaiting?(c: ProviderConnection): Promise<WaitingCall[]>;
  /** Streams a recording through Kasuwa so the platform credential never reaches the browser. */
  fetchRecording?(c: ProviderConnection, externalCallId: string, range?: string): Promise<RecordingStream | null>;
  consoleUrl?(c: ProviderConnection): string | null;
  /** Turns a platform event payload into Kasuwa events. Unknown shapes yield an empty list. */
  normalizeEvents(raw: unknown): ProviderEvent[];
};

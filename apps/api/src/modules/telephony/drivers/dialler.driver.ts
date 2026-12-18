import type {
  AgentSnapshot, AgentState, CallProviderEvent, CampaignAction, ProviderConnection, ProviderEvent, RecordingStream, TelephonyProvider, WaitingCall,
} from '../provider';

/**
 * Driver for the in-house dialler (`Dialler/services/api`). REST endpoints used (all under `<baseUrl>/v1`, bearer token
 * plus `X-Tenant-ID`): POST /calls/dial, POST /calls/:id/hangup, GET /calls/:id, POST /calls/:id/disposition,
 * POST /campaigns/:id/{pause,resume}, GET /agents, GET /calls/waiting, GET /calls/:id/recordings/CUSTOMER/audio.
 * Events: the dialler publishes them on its WebSocket (`calls`, `agents` streams) and has no outbound webhook, so a relay
 * posts each frame, unchanged, to Kasuwa's signed webhook. `normalizeEvents` reads that frame shape.
 */
export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(k: string): string | null; forEach(cb: (v: string, k: string) => void): void };
  json(): Promise<unknown>;
  text(): Promise<string>;
  body: ReadableStream<Uint8Array> | null;
}>;

const STATE_MAP: Record<string, AgentState> = { offline: 'OFFLINE', available: 'AVAILABLE', dialing: 'DIALING', on_call: 'ON_CALL', wrap_up: 'WRAP_UP' };
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

export class DiallerError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

/** Maps one dialler WebSocket frame (see `Dialler/services/api/events.md`) to Kasuwa events. */
export function mapDiallerFrame(frame: unknown): ProviderEvent[] {
  const f = frame as { type?: string; event_id?: string; occurred_at?: string; name?: string; payload?: Record<string, unknown> } | null;
  if (!f || f.type !== 'event' || !f.payload || !f.name) return [];
  const p = f.payload;
  const at = str(f.occurred_at) ?? new Date().toISOString();
  const eventId = str(f.event_id) ?? `${f.name}:${str(p.call_id) ?? str(p.agent_id) ?? ''}:${at}`;
  if (f.name === 'agent.state_changed') {
    const state = STATE_MAP[String(p.new_status)];
    const id = str(p.agent_id);
    if (!state || !id) return [];
    return [{ kind: 'agent.state', eventId, at, externalAgentId: id, state, campaign: str(p.campaign_id), callExternalId: str(p.current_call_id) }];
  }
  const callId = str(p.call_id);
  if (!callId) return [];
  const ref = p.external_ref as { type?: unknown; id?: unknown } | null | undefined;
  const base = {
    eventId, at, externalCallId: callId, campaign: str(p.campaign_id), externalAgentId: str(p.agent_id),
    // Echoed from the dial request: lets Kasuwa link the call to the right person without a number match.
    personId: str(p.external_person_id),
    ...(ref && str(ref.type) && str(ref.id) ? { externalRef: { type: str(ref.type)!, id: str(ref.id)! } } : {}),
  };
  const wrap = Number(p.wrap_seconds ?? p.wrap_up_seconds);
  const enrich = {
    direction: p.direction === 'inbound' ? ('INBOUND' as const) : p.direction === 'outbound' ? ('OUTBOUND' as const) : undefined,
    queue: str(p.queue_name) ?? str(p.queue),
    carrier: str(p.carrier),
    ...(p.wrap_seconds != null || p.wrap_up_seconds != null ? (Number.isFinite(wrap) && wrap >= 0 ? { wrapSeconds: Math.round(wrap) } : {}) : {}),
    from: str(p.caller_id_number) ?? str(p.from),
    to: str(p.destination_number) ?? str(p.to),
  };
  if (f.name === 'call.state_changed') {
    const s = String(p.new_state);
    const kind: CallProviderEvent['kind'] | null = s === 'originating' || s === 'ringing' ? 'call.ringing' : s === 'bridged' ? 'call.answered' : s === 'ended' ? 'call.ended' : null;
    return kind ? [{ kind, ...base, ...enrich }] : [];
  }
  if (f.name === 'call.esl_channel_hangup_complete') return [{ kind: 'call.ended', ...base, ...enrich, hangupCause: str(p.raw_hangup_cause) ?? str(p.hangup_cause) }];
  if (f.name === 'call.recording_available') return [{ kind: 'call.ended', ...base, ...enrich, recordingRef: str(p.storage_key) ?? callId }];
  if (f.name === 'call.dispositioned') return [{ kind: 'call.dispositioned', ...base, dispositionCode: str(p.disposition_code), notes: str(p.notes) }];
  return [];
}

export class DiallerDriver implements TelephonyProvider {
  readonly id = 'dialler';
  constructor(private readonly doFetch: FetchLike = fetch as unknown as FetchLike) {}

  private base(c: ProviderConnection): string {
    const u = c.config.baseUrl;
    if (typeof u !== 'string' || !/^https?:\/\//.test(u)) throw new DiallerError(503, 'Dialler connection has no baseUrl');
    return `${u.replace(/\/+$/, '')}/v1`;
  }

  private headers(c: ProviderConnection, json = false): Record<string, string> {
    const token = c.secrets.apiToken;
    if (!token) throw new DiallerError(503, 'Dialler connection has no API token');
    return { authorization: `Bearer ${token}`, 'x-tenant-id': String(c.config.externalTenantId ?? ''), ...(json ? { 'content-type': 'application/json' } : {}) };
  }

  private async call<T>(c: ProviderConnection, method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.doFetch(`${this.base(c)}${path}`, { method, headers: this.headers(c, body !== undefined), body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new DiallerError(res.status, `Dialler ${method} ${path} failed (${res.status}) ${msg.slice(0, 200)}`);
    }
    return (await res.json().catch(() => ({}))) as T;
  }

  async clickToCall(c: ProviderConnection, req: { to: string; campaign?: string; externalAgentId?: string; callerId?: string; personId?: string; externalRef?: { type: string; id: string } }) {
    // Extra fields are opt-in on the platform side; a platform that ignores them still places the call.
    const r = await this.call<{ call_id: string; status?: string }>(c, 'POST', '/calls/dial', {
      number: req.to,
      ...(req.campaign ? { campaign_id: req.campaign } : {}),
      ...(req.externalAgentId ? { agent_id: req.externalAgentId } : {}),
      ...(req.callerId ? { caller_id_number: req.callerId } : {}),
      ...(req.personId ? { external_person_id: req.personId } : {}),
      ...(req.externalRef ? { external_ref: req.externalRef } : {}),
    });
    return { externalCallId: r.call_id, status: r.status ?? 'dialing' };
  }
  async hangup(c: ProviderConnection, id: string): Promise<void> {
    await this.call(c, 'POST', `/calls/${encodeURIComponent(id)}/hangup`, {});
  }
  async submitDisposition(c: ProviderConnection, id: string, code: string, notes?: string): Promise<void> {
    await this.call(c, 'POST', `/calls/${encodeURIComponent(id)}/disposition`, { disposition_code: code, ...(notes ? { notes } : {}) });
  }
  async campaignControl(c: ProviderConnection, campaign: string, action: CampaignAction): Promise<void> {
    // The dialler has no stop; a paused campaign dials nothing.
    const verb = action === 'pause' || action === 'stop' ? 'pause' : 'resume';
    await this.call(c, 'POST', `/campaigns/${encodeURIComponent(campaign)}/${verb}`, {});
  }
  async callDetail(c: ProviderConnection, id: string) {
    try {
      const r = await this.call<{ direction?: string; caller_id_number?: string; destination_number?: string }>(c, 'GET', `/calls/${encodeURIComponent(id)}`);
      return { direction: r.direction === 'inbound' ? ('INBOUND' as const) : r.direction === 'outbound' ? ('OUTBOUND' as const) : undefined, from: r.caller_id_number, to: r.destination_number };
    } catch (e) {
      if (e instanceof DiallerError && e.status === 404) return null; // the snapshot expires once the call is over
      throw e;
    }
  }
  async listAgents(c: ProviderConnection): Promise<AgentSnapshot[]> {
    const r = await this.call<{ items?: { id: string; display_name?: string; status: string; campaign_id?: string | null; current_call_id?: string | null; updated_at?: string }[] }>(c, 'GET', '/agents?limit=200');
    return (r.items ?? []).map((a) => ({ externalAgentId: a.id, name: a.display_name, state: STATE_MAP[a.status] ?? 'OFFLINE', campaign: a.campaign_id, callExternalId: a.current_call_id, since: a.updated_at }));
  }
  async listWaiting(c: ProviderConnection): Promise<WaitingCall[]> {
    const r = await this.call<{ items?: { call_id: string; caller_id_number?: string; campaign_id?: string | null; waiting_seconds?: number; updated_at?: string }[] }>(c, 'GET', '/calls/waiting');
    return (r.items ?? []).map((w) => ({
      externalCallId: w.call_id,
      from: w.caller_id_number,
      campaign: w.campaign_id ?? undefined,
      waitingSeconds: w.waiting_seconds ?? (w.updated_at ? Math.max(0, Math.round((Date.now() - Date.parse(w.updated_at)) / 1000)) : 0),
    }));
  }
  async fetchRecording(c: ProviderConnection, id: string, range?: string): Promise<RecordingStream | null> {
    const res = await this.doFetch(`${this.base(c)}/calls/${encodeURIComponent(id)}/recordings/CUSTOMER/audio`, { method: 'GET', headers: { ...this.headers(c), ...(range ? { range } : {}) } });
    if (res.status === 404) return null;
    if (!res.ok) throw new DiallerError(res.status, `Dialler recording fetch failed (${res.status})`);
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      if (['content-type', 'content-length', 'content-range', 'accept-ranges'].includes(k.toLowerCase())) headers[k.toLowerCase()] = v;
    });
    return { status: res.status, headers, body: res.body };
  }
  consoleUrl(c: ProviderConnection): string | null {
    return typeof c.config.consoleUrl === 'string' ? c.config.consoleUrl : null;
  }
  normalizeEvents(raw: unknown): ProviderEvent[] {
    const frames = Array.isArray(raw) ? raw : Array.isArray((raw as { frames?: unknown })?.frames) ? (raw as { frames: unknown[] }).frames : [raw];
    return frames.flatMap(mapDiallerFrame);
  }
}

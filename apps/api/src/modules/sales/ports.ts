import type { RequestContext } from '../../core/request-context/request-context';

/**
 * Ports W4-1 consumes. Tokens are plain strings so every consumer module can declare the same name and wave 5 binds
 * one implementation to all of them. Fallbacks are safe: "not configured", never allow-all.
 */
export const SALES_TICKETS_PORT = 'SALES_TICKETS_PORT';
export const CONSENT_PORT = 'CONSENT_PORT';
export const SCORING_PORT = 'SCORING_PORT';
export const TERRITORY_PORT = 'TERRITORY_PORT';
export const TELEPHONY_PORT = 'TELEPHONY_PORT';

export type SalesTicketsPort = {
  /** Open (not solved/closed) tickets for a contact or an account. */
  openTickets(ctx: RequestContext, target: { object: 'person' | 'company'; id: string }): Promise<{ count: number; latest?: { id: string; subject: string }[] }>;
};

export type ConsentPort = {
  canContact(personId: string, channel: string, purpose: string, ctx: RequestContext): Promise<boolean>;
};

export type ScoringPort = {
  scoreOf(ctx: RequestContext, target: { object: string; id: string }): Promise<{ score: number; grade?: string } | null>;
};

export type TerritoryPort = {
  /** Territory and its member ids for an account or a lead. */
  resolve(ctx: RequestContext, target: { object: 'company' | 'lead'; id: string }): Promise<{ territoryId: string; memberIds: string[] } | null>;
};

export type TelephonyPort = {
  callHistory(ctx: RequestContext, target: { object: string; id: string }, limit?: number): Promise<{ id: string; at: string; direction: string; durationSec?: number }[]>;
};

import type { RequestContext } from '../../core/request-context/request-context';

export type TerritoryMember = { memberId: string; role: string };
export type TerritoryResolution = {
  territoryId: string;
  name: string;
  /** Names from the root territory down to this one. */
  path: string[];
  members: TerritoryMember[];
};

/** A record to place: either a stored one (by id) or a plain attribute bag (e.g. a lead that is not saved yet). */
export type TerritoryTarget = { object: string; id?: string; record?: Record<string, unknown> };

/**
 * Provided by W4-7. W4-1's territory assignment method injects this token. Until wave 5 binds consumers, they must
 * fall back to "no territory" (never to a wildcard owner).
 */
export type TerritoryPort = {
  /** Most specific matching territories of the ACTIVE model; empty when none matches or no model is active. */
  resolve(ctx: RequestContext, target: TerritoryTarget): Promise<TerritoryResolution[]>;
  /** Members of one territory (any model). */
  members(ctx: RequestContext, territoryId: string): Promise<TerritoryMember[]>;
};

export const TERRITORY_PORT = Symbol('TERRITORY_PORT');

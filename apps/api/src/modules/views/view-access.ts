import type { RequestContext } from '../../core/request-context/request-context';
import type { SharedWith } from './view.schemas';

export type ViewAccessInfo = { visibility: 'PRIVATE' | 'SHARED'; ownerMemberId: string | null; sharedWith: SharedWith };

const hasFlag = (ctx: RequestContext, flag: string) => ctx.permissionFlags.has(flag);

/**
 * PRIVATE views are visible to their owner only. SHARED views with empty audiences are visible to everyone;
 * otherwise the viewer needs a matching role or programme (team membership is resolved by the caller into `teamIds`).
 */
export function canSeeView(v: ViewAccessInfo, ctx: RequestContext, teamIds: string[] = []): boolean {
  if (v.ownerMemberId && v.ownerMemberId === ctx.memberId) return true;
  if (v.visibility === 'PRIVATE') return false;
  const { roles, teams, programmes } = v.sharedWith;
  if (!roles.length && !teams.length && !programmes.length) return true;
  if (roles.some((r) => ctx.roleIds.includes(r))) return true;
  if (teams.some((t) => teamIds.includes(t))) return true;
  if (programmes.length && (ctx.programmeIds === '*' ? false : programmes.some((p) => (ctx.programmeIds as string[]).includes(p)))) return true;
  return false;
}

/** Owners edit their views; the VIEWS permission flag edits shared ones. */
export function canEditView(v: ViewAccessInfo, ctx: RequestContext): boolean {
  if (v.ownerMemberId && v.ownerMemberId === ctx.memberId) return true;
  return v.visibility === 'SHARED' && hasFlag(ctx, 'VIEWS');
}

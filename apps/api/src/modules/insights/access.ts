import { forbidden } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';

/** Admin-style routes of W4-7 require a system permission flag; reads rely on record-level permissions. */
export function requireFlag(ctx: RequestContext, flag: string): void {
  if (!ctx.permissionFlags.has(flag)) throw forbidden(`${flag} permission required`);
}

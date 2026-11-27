import { ForbiddenException } from '@nestjs/common';
import type { RequestContext } from '../../core/request-context/request-context';

export { TenantRoute } from '../../core/auth/guards';

export function requireFlag(ctx: RequestContext, flag: string): void {
  if (!ctx.permissionFlags.has(flag)) throw new ForbiddenException(`Missing permission ${flag}`);
}

/** Postgres uuid[] literal from validated uuids. */
export function uuidArray(ids: string[]): string {
  for (const id of ids) if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid uuid');
  return `'{${ids.join(',')}}'::uuid[]`;
}

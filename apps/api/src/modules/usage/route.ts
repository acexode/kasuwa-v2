import { applyDecorators } from '@nestjs/common';

/**
 * Marks a controller as a tenant-scoped route. The foundation's `@TenantRoute()` (auth + tenant guard)
 * replaces this once wired; until then the global guard (or a test middleware) populates the RequestContext.
 */
export function tenantRoute(): ClassDecorator & MethodDecorator {
  return applyDecorators() as ClassDecorator & MethodDecorator;
}

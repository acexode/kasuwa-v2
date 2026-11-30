/** Short-lived per-process cache of tenant security settings (used on every request by the policy interceptor). */
export type Cached<T> = { at: number; value: T };
export const POLICY_TTL_MS = 15_000;
export const settingsCache = new Map<string, Cached<unknown>>();
export const invalidateTenantPolicy = (tenantId: string): void => void settingsCache.delete(tenantId);

/** When each user last changed their password (for password expiry); dropped on change so the lock lifts at once. */
export const passwordChangedCache = new Map<string, Cached<string | null>>();
export const invalidateUserPassword = (userId: string): void => void passwordChangedCache.delete(userId);

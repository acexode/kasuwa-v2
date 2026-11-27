export type PasswordPolicy = {
  minLength: number;
  requireUpper: boolean;
  requireLower: boolean;
  requireDigit: boolean;
  requireSymbol: boolean;
  historyCount: number;
  expiryDays: number | null;
};

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = { minLength: 10, requireUpper: false, requireLower: false, requireDigit: false, requireSymbol: false, historyCount: 5, expiryDays: null };

/** Returns human-readable violations (empty means acceptable). History reuse is checked separately by the caller. */
export function validatePassword(policy: PasswordPolicy, password: string): string[] {
  const out: string[] = [];
  if ([...password].length < policy.minLength) out.push(`Use at least ${policy.minLength} characters.`);
  if (password.length > 256) out.push('Use at most 256 characters.');
  if (policy.requireUpper && !/\p{Lu}/u.test(password)) out.push('Include an uppercase letter.');
  if (policy.requireLower && !/\p{Ll}/u.test(password)) out.push('Include a lowercase letter.');
  if (policy.requireDigit && !/\d/.test(password)) out.push('Include a digit.');
  if (policy.requireSymbol && !/[^\p{L}\p{N}\s]/u.test(password)) out.push('Include a symbol.');
  return out;
}

export function isPasswordExpired(policy: PasswordPolicy, changedAt: Date, now: Date = new Date()): boolean {
  if (!policy.expiryDays) return false;
  return now.getTime() - changedAt.getTime() > policy.expiryDays * 86_400_000;
}

import { describe, expect, it } from 'vitest';
import { auditPhrase } from './settings-home';

describe('auditPhrase', () => {
  it('puts the verb first and drops the area prefix', () => {
    expect(auditPhrase('admin.payment_settlement_changed')).toBe('changed payment settlement');
    expect(auditPhrase('marketing.settings_changed')).toBe('changed settings');
  });
  it('keeps codes that already start with a verb or have none', () => {
    expect(auditPhrase('member.invited')).toBe('invited member');
    expect(auditPhrase('role.updated')).toBe('updated role');
    expect(auditPhrase('security.login')).toBe('login');
  });
});

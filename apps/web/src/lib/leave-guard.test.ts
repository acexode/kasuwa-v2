import { describe, expect, it } from 'vitest';
import { hasLeaveGuards, isInAppNavigation, registerLeaveGuard } from './leave-guard';

const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const here = 'https://app.test/acme/objects/person?x=1';

describe('leave guard registry', () => {
  it('is active only while a screen holds a guard', () => {
    expect(hasLeaveGuards()).toBe(false);
    const a = registerLeaveGuard();
    const b = registerLeaveGuard();
    a();
    expect(hasLeaveGuards()).toBe(true);
    b();
    expect(hasLeaveGuards()).toBe(false);
  });
});

describe('isInAppNavigation', () => {
  it('flags same-origin link clicks to another page', () => {
    expect(isInAppNavigation({ href: 'https://app.test/acme/tasks' }, plain, 'https://app.test', here)).toBe(true);
    expect(isInAppNavigation({ href: '/acme/tasks' }, plain, 'https://app.test', here)).toBe(true);
  });
  it('ignores modified clicks, new tabs, downloads, other origins and the same page', () => {
    expect(isInAppNavigation({ href: '/acme/tasks' }, { ...plain, metaKey: true }, 'https://app.test', here)).toBe(false);
    expect(isInAppNavigation({ href: '/acme/tasks' }, { ...plain, button: 1 }, 'https://app.test', here)).toBe(false);
    expect(isInAppNavigation({ href: '/acme/tasks', target: '_blank' }, plain, 'https://app.test', here)).toBe(false);
    expect(isInAppNavigation({ href: '/f.pdf', hasAttribute: (n) => n === 'download' }, plain, 'https://app.test', here)).toBe(false);
    expect(isInAppNavigation({ href: 'https://other.test/x' }, plain, 'https://app.test', here)).toBe(false);
    expect(isInAppNavigation({ href: '/acme/objects/person?x=1#top' }, plain, 'https://app.test', here)).toBe(false);
  });
});

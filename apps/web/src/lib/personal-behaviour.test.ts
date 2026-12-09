import { describe, expect, it } from 'vitest';
import { callHref, inboxTabFor, pickDefaultView, startPagePath } from './personal-behaviour';

describe('personal behaviour helpers', () => {
  it('resolves click-to-call', () => {
    expect(callHref('softphone', '+234 803 000 0000')).toBeNull();
    expect(callHref('device', '+234 (803) 000-0000')).toBe('tel:+2348030000000');
    expect(callHref('whatsapp', '+234 803 000 0000')).toBe('https://wa.me/2348030000000');
  });
  it('maps start pages', () => {
    expect(startPagePath('home')).toBe('');
    expect(startPagePath('deals')).toBe('/objects/opportunity');
    expect(startPagePath('inbox')).toBe('/inbox');
    expect(startPagePath('contacts')).toBe('/objects/person');
    expect(startPagePath('tasks')).toBe('/tasks');
  });
  it('maps the inbox default', () => {
    expect(inboxTabFor('assigned')).toBe('mine');
    expect(inboxTabFor('all')).toBe('all');
    expect(inboxTabFor('unassigned')).toBe('unassigned');
  });
  it('picks the default deals view', () => {
    const views = [{ id: 'a', type: 'TABLE' }, { id: 'b', type: 'KANBAN' }];
    expect(pickDefaultView(views, 'opportunity', 'board')?.id).toBe('b');
    expect(pickDefaultView(views, 'opportunity', 'list')?.id).toBe('a');
    expect(pickDefaultView(views, 'company', 'board')?.id).toBe('a');
    expect(pickDefaultView([{ id: 'x', type: 'TABLE' }], 'opportunity', 'board')?.id).toBe('x');
    expect(pickDefaultView([], 'opportunity', 'board')).toBeUndefined();
  });
});

describe('workspace default language', () => {
  it('applies to people who never chose a language, and never overrides a choice', async () => {
    const { effectiveLocale } = await import('./preferences');
    expect(effectiveLocale({ locale: 'en', localeChosen: false }, 'fr')).toBe('fr');
    expect(effectiveLocale({ locale: 'en', localeChosen: true }, 'fr')).toBe('en');
    expect(effectiveLocale({ locale: 'en' }, 'fr')).toBe('en');
    expect(effectiveLocale({ locale: 'en', localeChosen: false }, 'xx')).toBe('en');
    expect(effectiveLocale({ locale: 'en', localeChosen: false }, undefined)).toBe('en');
  });
});

import { describe, expect, it } from 'vitest';
import { LogMailer } from '../mailer/mailer';
import { pickLocale, renderTransactional, t, TransactionalMail } from './transactional';
import { CATALOG } from './messages';

describe('transactional email', () => {
  it('renders all five templates with subject, html and text', async () => {
    const date = new Date('2026-11-27T10:00:00Z');
    const cases = [
      await renderTransactional('invite', 'en', { inviter: 'Ada', workspace: 'Acme', url: 'https://k/i/1', days: 7 }),
      await renderTransactional('passwordReset', 'en', { email: 'a@b.com', url: 'https://k/r/1', minutes: 30 }),
      await renderTransactional('twoFactor', 'en', { code: '482913', minutes: 1 }),
      await renderTransactional('digest', 'en', { workspace: 'Acme', url: 'https://k', items: [{ title: 'Lead assigned', body: 'Ada Lovelace' }] }),
      await renderTransactional('reportDelivery', 'en', { report: 'Weekly pipeline', workspace: 'Acme', url: 'https://k/r', date, attachments: [{ filename: 'r.csv', content: 'a' }] }),
    ];
    for (const r of cases) {
      expect(r.subject.length).toBeGreaterThan(3);
      expect(r.html).toContain('<html');
      expect(r.text.length).toBeGreaterThan(10);
    }
    expect(cases[0]!.subject).toBe('Ada invited you to Acme on Kasuwa');
    expect(cases[0]!.html).toContain('7 days');
    expect(cases[0]!.html).toContain('https://k/i/1');
    expect(cases[2]!.html).toContain('482913');
    expect(cases[2]!.text).toContain('1 minute.');
    expect(cases[3]!.subject).toBe('1 new notification in Acme');
    expect(cases[4]!.text).toContain('The report is attached.');
  });

  it('applies ICU plurals and locales, with English fallback', async () => {
    expect(t('en', 'digest.subject', { count: 0, workspace: 'X' })).toBe('No new notifications in X');
    expect(t('en', 'digest.subject', { count: 5, workspace: 'X' })).toBe('5 new notifications in X');
    const fr = await renderTransactional('digest', 'fr-CA', { workspace: 'Acme', url: 'https://k', items: [] });
    expect(fr.subject).toBe('Aucune nouvelle notification dans Acme');
    expect(fr.text).toContain('Vous êtes à jour.');
    expect(pickLocale('pt-BR')).toBe('pt');
    expect(pickLocale('ha')).toBe('en');
    expect(pickLocale(undefined)).toBe('en');
    expect(() => t('en', 'nope')).toThrow(/Missing/);
  });

  it('every locale defines every English key', () => {
    for (const loc of ['fr', 'pt'] as const) {
      expect(Object.keys(CATALOG[loc]).sort()).toEqual(Object.keys(CATALOG.en).sort());
    }
  });

  it('escapes user-controlled values in HTML', async () => {
    const r = await renderTransactional('invite', 'en', { inviter: '<script>alert(1)</script>', workspace: 'A&B', url: 'https://k', days: 1 });
    expect(r.html).not.toContain('<script>alert');
    expect(r.html).toContain('A&amp;B');
  });

  it('sends through the Mailer interface with attachments for report delivery', async () => {
    const mailer = new LogMailer();
    const svc = new TransactionalMail(mailer);
    await svc.send('reportDelivery', 'boss@acme.com', 'en', { report: 'R', workspace: 'W', url: 'https://k', date: new Date(), attachments: [{ filename: 'r.csv', content: 'x,y' }] });
    expect(mailer.sent[0]).toMatchObject({ to: 'boss@acme.com', subject: 'Report: R' });
    expect(mailer.sent[0]!.attachments).toHaveLength(1);
  });
});

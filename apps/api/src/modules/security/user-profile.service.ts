import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, notFound, unauthorized } from './errors';
import { LoginGuardService } from './login-guard.service';
import { verifyPassword } from './lib/tokens';
import { SettingsService } from './settings.service';
import { SessionsService } from './sessions.service';

const LOCALES = ['en', 'fr', 'pcm'] as const;
const validTz = (tz: string) => {
  if (tz === 'auto') return true;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};

/** Experience and app preferences. Every key is optional; `auto` means "follow the locale or device". */
export const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  // 'comfortable' before densityVersion 2 meant the 40px row (now 'default'); clients interpret it, the server stores what it is sent.
  density: z.enum(['compact', 'default', 'comfortable']),
  densityVersion: z.literal(2),
  dateFormat: z.enum(['auto', 'dmy', 'mdy', 'ymd']),
  timeFormat: z.enum(['auto', '12h', '24h']),
  numberFormat: z.enum(['auto', 'comma-dot', 'dot-comma', 'space-comma', 'apostrophe-dot']),
  firstDayOfWeek: z.enum(['auto', '0', '1', '6']),
  currency: z.string().regex(/^[A-Z]{3}$/),
  openRecordsIn: z.enum(['panel', 'page', 'split']),
  labs: z.record(z.string().regex(/^[a-z0-9._-]{1,60}$/), z.boolean()),
  // App preferences (W20-A). Plain values the web app reads; the server only validates and stores them.
  newTabOnModClick: z.boolean(),
  startPage: z.enum(['home', 'deals', 'inbox', 'contacts', 'tasks']),
  rowsPerPage: z.union([z.literal(25), z.literal(50), z.literal(100)]),
  dealsView: z.enum(['board', 'list']),
  inboxView: z.enum(['assigned', 'all', 'unassigned']),
  clickToCall: z.enum(['softphone', 'whatsapp', 'device']),
  openCallerRecord: z.boolean(),
  confirmTemplate: z.boolean(),
  confirmBulk: z.boolean(),
  confirmLeave: z.boolean(),
  reduceMotion: z.boolean(),
  largerText: z.boolean(),
  underlineLinks: z.boolean(),
  keyboardShortcuts: z.boolean(),
  // What teammates see on the profile card.
  profile: z.object({
    jobTitle: z.string().trim().max(120),
    pronunciation: z.string().trim().max(120),
    languages: z.array(z.enum(['en', 'fr', 'pcm', 'ha', 'yo', 'ig'])).max(6),
    workingHours: z.object({ days: z.enum(['weekdays', 'everyday', 'weekends']), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }).partial().strict(),
  }).partial().strict(),
  // Quiet hours are enforced when push and WhatsApp alerts go out (see notifications/quiet-hours.ts).
  notifications: z.object({
    quiet: z.object({ on: z.boolean(), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/), weekends: z.boolean(), urgent: z.boolean() }).partial().strict(),
    // Opt-in daily summary email, sent at `hour` in the member's own time zone (see wiring/daily-summary.service.ts).
    summary: z.object({ on: z.boolean(), hour: z.number().int().min(0).max(23) }).partial().strict(),
  }).partial().strict(),
}).partial().strict();
export type UserPreferences = z.infer<typeof preferencesSchema>;

const avatarRe = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const nameField = z.string().trim().max(120);

const updateSchema = z.object({
  name: nameField.min(1).optional(),
  givenNames: z.array(nameField.min(1)).max(6).optional(),
  familyName: nameField.nullable().optional(),
  avatarUrl: z.string().max(130_000).regex(avatarRe, 'Avatar must be a PNG, JPEG or WebP image').nullable().optional(),
  locale: z.enum(LOCALES).optional(),
  timeZone: z.string().max(64).refine(validTz, 'Unknown time zone').optional(),
  preferences: preferencesSchema.optional(),
  /** International format; also what WhatsApp notifications and the SMS sign-in code are sent to. */
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/, 'Use international format, e.g. +2348012345678').nullable().optional(),
}).strict();

const passwordSchema = z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(1).max(256), signOutOthers: z.boolean().optional() }).strict();

type UserRow = {
  id: string; email: string; name: string; given_names: string | null; family_name: string | null; avatar_url: string | null;
  locale: string; locale_chosen: boolean; time_zone: string; phone: string | null; preferences: UserPreferences; email_verified_at: string | null; password_changed_at: string; password_hash: string;
};

/** Flexible naming: a display name is always kept; given names (any number) and a family name are optional extras. */
export function composeDisplayName(givenNames: string[] | undefined, familyName: string | null | undefined): string {
  return [...(givenNames ?? []), familyName ?? ''].map((s) => s.trim()).filter(Boolean).join(' ');
}

const splitGiven = (s: string | null) => (s ? s.split('\n').filter(Boolean) : []);

@Injectable()
export class UserProfileService {
  constructor(
    private readonly db: DbService,
    private readonly settings: SettingsService,
    private readonly loginGuard: LoginGuardService,
    private readonly sessions: SessionsService,
  ) {}

  private async load(userId: string): Promise<UserRow> {
    const u = await this.db.withGlobalTx((tx) => row<UserRow>(tx, sql`select * from "user" where id = ${userId}`));
    if (!u) throw notFound('User');
    return u;
  }

  private view(u: UserRow, ctx: RequestContext) {
    return {
      id: u.id, email: u.email, emailVerifiedAt: u.email_verified_at, name: u.name,
      givenNames: splitGiven(u.given_names), familyName: u.family_name, avatarUrl: u.avatar_url,
      locale: u.locale, localeChosen: u.locale_chosen, timeZone: u.time_zone, phone: u.phone, preferences: u.preferences ?? {}, passwordChangedAt: u.password_changed_at,
      permissionFlags: [...ctx.permissionFlags].sort(),
    };
  }

  async get(ctx: RequestContext) { return this.view(await this.load(ctx.userId), ctx); }

  async update(ctx: RequestContext, body: unknown) {
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Invalid profile', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const p = parsed.data;
    const cur = await this.load(ctx.userId);
    const given = p.givenNames ?? splitGiven(cur.given_names);
    const family = p.familyName === undefined ? cur.family_name : p.familyName || null;
    // Editing the structured parts re-derives the display name unless the caller sent one explicitly.
    const structured = p.givenNames !== undefined || p.familyName !== undefined;
    const display = p.name ?? (structured ? composeDisplayName(given, family) || cur.name : cur.name);
    const before = cur.preferences ?? {};
    const prefs: UserPreferences = p.preferences ? {
      ...before, ...p.preferences,
      ...(p.preferences.labs ? { labs: { ...before.labs, ...p.preferences.labs } } : {}),
      ...(p.preferences.profile ? { profile: { ...before.profile, ...p.preferences.profile } } : {}),
      ...(p.preferences.notifications ? { notifications: { ...before.notifications, ...p.preferences.notifications, quiet: { ...before.notifications?.quiet, ...p.preferences.notifications.quiet }, summary: { ...before.notifications?.summary, ...p.preferences.notifications.summary } } } : {}),
    } : before;
    await this.db.withGlobalTx((tx) => tx.execute(sql`
      update "user" set name = ${display}, given_names = ${given.length ? given.join('\n') : null}, family_name = ${family},
        avatar_url = ${p.avatarUrl === undefined ? cur.avatar_url : p.avatarUrl}, locale = ${p.locale ?? cur.locale}, locale_chosen = ${cur.locale_chosen || p.locale !== undefined}, time_zone = ${p.timeZone ?? cur.time_zone}, phone = ${p.phone === undefined ? cur.phone : p.phone},
        preferences = ${JSON.stringify(prefs)}::jsonb, updated_at = now() where id = ${ctx.userId}`));
    return this.get(ctx);
  }

  async changePassword(ctx: RequestContext, sessionId: string | undefined, body: unknown): Promise<{ revoked: number }> {
    const parsed = passwordSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Invalid request', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const u = await this.load(ctx.userId);
    if (!(await verifyPassword(u.password_hash, parsed.data.currentPassword))) throw unauthorized('Current password is incorrect');
    if (parsed.data.currentPassword === parsed.data.newPassword) throw badRequest('Choose a different password');
    const s = await this.settings.get(ctx);
    await this.loginGuard.changePassword(ctx.userId, s.passwordPolicy, parsed.data.newPassword);
    const revoked = parsed.data.signOutOthers && sessionId ? await this.sessions.revokeOthers(ctx.userId, sessionId) : 0;
    return { revoked };
  }
}

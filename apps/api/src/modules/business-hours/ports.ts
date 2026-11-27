/**
 * BUSINESS_HOURS_PORT: provided by W4-3, consumed by W4-5 (chat/response timers), W4-6 (contact-centre SLAs) and W4-7.
 * Consumers keep their own copy of the interface; the token is `Symbol.for(...)` so every copy resolves to the same provider.
 * Every method takes the tenant explicitly because workers run without a request context.
 */
export type BusinessCalendarInfo = { id: string; name: string; timeZone: string; isDefault: boolean };

export type BusinessHoursPort = {
  /** Moves `start` forward by `minutes` of open time. A null/unknown calendar falls back to the tenant default, then to 24x7. */
  addBusinessTime(tenantId: string, start: Date, minutes: number, calendarId?: string | null): Promise<Date>;
  /** Whole open minutes between two instants (0 when `to <= from`). */
  businessMinutesBetween(tenantId: string, from: Date, to: Date, calendarId?: string | null): Promise<number>;
  isBusinessOpen(tenantId: string, at: Date, calendarId?: string | null): Promise<boolean>;
  /** `at` itself when open, otherwise the next opening instant. */
  nextOpenTime(tenantId: string, at: Date, calendarId?: string | null): Promise<Date>;
  listCalendars(tenantId: string): Promise<BusinessCalendarInfo[]>;
};

export const BUSINESS_HOURS_PORT = Symbol.for('BUSINESS_HOURS_PORT');

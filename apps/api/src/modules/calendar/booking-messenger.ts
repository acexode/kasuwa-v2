/** How booking messages reach a guest on WhatsApp. Bound in the wiring module to the channel layer; unbound means "not sent". */
export const BOOKING_MESSENGER = Symbol('BOOKING_MESSENGER');

export type BookingMessageResult = { ok: true } | { ok: false; error: string };

export type BookingMessenger = {
  /** Sends the approved `booking_confirmation` or `booking_reminder` template to a phone number. Variables, in order: guest first name, page title, time. */
  whatsapp(tenantId: string, m: { to: string; kind: 'confirmation' | 'reminder'; language: string; variables: string[] }): Promise<BookingMessageResult>;
};

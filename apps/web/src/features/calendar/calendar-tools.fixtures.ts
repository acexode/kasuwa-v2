import type { Booking } from './use-calendar-tools';

const at = (days: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d; };
const slot = (id: string, name: string, email: string, days: number, hour: number, status: Booking['status'] = 'confirmed'): Booking => ({
  id, guest_name: name, guest_email: email, starts_at: at(days, hour).toISOString(), ends_at: at(days, hour + 1).toISOString(), status,
});

export const BOOKINGS_FIXTURE: Booking[] = [
  slot('bk-1', 'Chiamaka Obi', 'chiamaka.obi@lagosfreshmarkets.ng', 2, 10),
  slot('bk-2', 'Ibrahim Danjuma', 'i.danjuma@kanotextiles.ng', 1, 14),
  slot('bk-3', 'Folake Adeniyi', 'folake@ibadanlogistics.ng', -1, 11),
  slot('bk-4', 'Segun Fashola', 'segun.fashola@abujahomes.ng', -3, 15, 'cancelled'),
  slot('bk-5', 'Blessing Udoh', 'blessing@uyoagro.ng', -6, 9),
];

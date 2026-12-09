import type { PersonHit, RoutingMe } from './use-inbox-tools';

export const PERSON_HITS_FIXTURE: PersonHit[] = [
  { id: 'p-1', name: 'Chiamaka Obi', email: 'chiamaka.obi@lagosfreshmarkets.ng', phone: '+234 803 555 0142', company: 'Lagos Fresh Markets' },
  { id: 'p-2', name: 'Chiamaka Eze', email: 'c.eze@kadunamills.ng', phone: '+234 806 555 0177', company: 'Kaduna Mills' },
  { id: 'p-3', name: 'Chidi Okeke', email: 'chidi@oyoagrobiz.ng', phone: null, company: 'Oyo Agrobiz' },
  { id: 'p-4', name: 'Hauwa Garba', email: 'procurement@arewafoods.com.ng', phone: '+234 809 555 0108', company: 'Arewa Foods' },
];

export const ROUTING_ME_ONLINE: RoutingMe = { memberId: 'm-me', presence: 'ONLINE', skills: ['billing', 'hausa', 'whatsapp'], capacity: { WHATSAPP: 5, SMS: 3, EMAIL: 5, WEBCHAT: 4 }, presenceAt: new Date(Date.now() - 42 * 60_000).toISOString() };
export const ROUTING_ME_OFFLINE: RoutingMe = { ...ROUTING_ME_ONLINE, presence: 'OFFLINE' };

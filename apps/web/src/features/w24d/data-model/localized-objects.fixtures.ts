// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { LocalizedObject } from './use-localized-objects';

const base = [
  { id: 'o-company', apiName: 'company', labelSingular: 'Account', labelPlural: 'Accounts' },
  { id: 'o-person', apiName: 'person', labelSingular: 'Contact', labelPlural: 'Contacts' },
  { id: 'o-opportunity', apiName: 'opportunity', labelSingular: 'Deal', labelPlural: 'Deals' },
  { id: 'o-lead', apiName: 'lead', labelSingular: 'Lead', labelPlural: 'Leads' },
  { id: 'o-ticket', apiName: 'ticket', labelSingular: 'Ticket', labelPlural: 'Tickets' },
];
const names: Record<string, Record<string, [string, string]>> = {
  fr: { company: ['Compte', 'Comptes'], person: ['Contact', 'Contacts'], opportunity: ['Affaire', 'Affaires'], lead: ['Prospect', 'Prospects'], ticket: ['Ticket', 'Tickets'] },
  pcm: { company: ['Kompani', 'Kompani dem'], person: ['Pesin', 'Pipul dem'], opportunity: ['Deal', 'Deal dem'], lead: ['Lead', 'Lead dem'], ticket: ['Wahala', 'Wahala dem'] },
};

export const sampleLocalized = (locale: string): LocalizedObject[] =>
  base.map((o) => ({ ...o, labelSingular: names[locale]?.[o.apiName]?.[0] ?? o.labelSingular, labelPlural: names[locale]?.[o.apiName]?.[1] ?? o.labelPlural, source: { labelSingular: o.labelSingular, labelPlural: o.labelPlural } }));

import type { AssignTargets, SurveyOption } from './use-ticket-actions';

export const ASSIGN_TARGETS_FIXTURE: AssignTargets = {
  queues: [
    { id: 'q-general', name: 'General support' },
    { id: 'q-billing', name: 'Billing and payments' },
    { id: 'q-field', name: 'Field service · Lagos' },
  ],
  members: [
    { memberId: 'm-amina', name: 'Amina Yusuf', openTickets: 4 },
    { memberId: 'm-tunde', name: 'Tunde Bakare', openTickets: 7 },
    { memberId: 'm-ngozi', name: 'Ngozi Okafor', openTickets: 2 },
    { memberId: 'm-emeka', name: 'Emeka Nwosu', openTickets: 0 },
  ],
};

export const SURVEYS_FIXTURE: SurveyOption[] = [
  { id: 'sv-csat', name: 'Customer satisfaction (CSAT)', kind: 'csat' },
  { id: 'sv-ces', name: 'Customer effort after a ticket', kind: 'ces' },
];

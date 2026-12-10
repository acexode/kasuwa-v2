'use client';

import { api } from '@/lib/api';
import type { QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import { useServiceQuery } from './hooks';

/** Who a ticket can be handed to: ticket queues (`/records/ticketQueue`) and members (`/ticket-queues/:id/members`, with their open load). */
export type AssignTargets = { queues: { id: string; name: string }[]; members: { memberId: string; name: string; openTickets: number }[] };
/** A survey an agent can send for a ticket (`GET /surveys`). */
export type SurveyOption = { id: string; name: string; kind: string };

/** `POST /tickets/:id/assign` body: set a member, a queue, or `auto` to pick the next agent from the queue. */
export type AssignInput = { memberId?: string | null; queueId?: string | null; auto?: boolean };
/** `POST /tickets/:id/split` body. The new ticket is returned. */
export type SplitInput = { messageIds: string[]; subject?: string };
export type SplitResult = { id: string; number: number; subject: string };

export type TicketActionsApi = {
  targets: QueryShape<AssignTargets>;
  surveys: QueryShape<SurveyOption[]>;
  assign: (input: AssignInput) => Promise<void>;
  split: (input: SplitInput) => Promise<SplitResult>;
  /** `POST /tickets/:id/survey/:surveyId/send`. */
  sendSurvey: (surveyId: string) => Promise<void>;
};

export function useTicketActions(ticketId: string): TicketActionsApi {
  const queues = useServiceQuery<{ id: string; name: string }[]>('/records/ticketQueue?limit=100');
  const assignees = useServiceQuery<AssignTargets['members']>('/service/assignees');
  const surveys = useServiceQuery<SurveyOption[]>('/surveys');
  const assign = useQuietAction((i: AssignInput) => api.post(`/tickets/${ticketId}/assign`, i), 'service');
  const split = useQuietAction((i: SplitInput) => api.post<{ data: SplitResult }>(`/tickets/${ticketId}/split`, i).then((r) => r.data), 'service');
  const send = useQuietAction((surveyId: string) => api.post(`/tickets/${ticketId}/survey/${surveyId}/send`), 'service');
  return {
    targets: {
      data: queues.data && assignees.data ? { queues: queues.data, members: assignees.data } : undefined,
      isLoading: queues.isLoading || assignees.isLoading,
      isError: queues.isError || assignees.isError,
    },
    surveys,
    assign: async (i) => { await assign.mutateAsync(i); },
    split: (i) => split.mutateAsync(i),
    sendSurvey: async (id) => { await send.mutateAsync(id); },
  };
}

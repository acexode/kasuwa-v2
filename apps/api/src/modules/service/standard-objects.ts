import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject } from '../../core/metadata/standard-objects';

const opts = (rows: [value: string, label: string, color: string][]): SelectOption[] => rows.map(([value, label, color], position) => ({ value, label, color, position }));

export const TICKET_STATUSES = ['new', 'open', 'pending', 'on_hold', 'solved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_TYPES = ['question', 'incident', 'problem', 'task'] as const;
export const TICKET_CHANNELS = ['web', 'email', 'phone', 'whatsapp', 'sms', 'chat', 'portal', 'api'] as const;

export const KB_STATUSES = ['draft', 'in_review', 'published', 'archived'] as const;
export type KbStatus = (typeof KB_STATUSES)[number];

let registered = false;

/** Idempotent so tests that import the module twice do not trip the registry. */
export function registerServiceObjects(): void {
  if (registered) return;
  registered = true;

  registerStandardObject({
    apiName: 'ticketQueue', labelSingular: 'Queue', labelPlural: 'Queues', icon: 'inbox', tableName: 'ticket_queue', labelIdentifierField: 'name',
    description: 'A work queue for tickets, with members, skills and an assignment mode.',
    fields: [
      { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'description', label: 'Description', type: 'TEXT' },
      { apiName: 'assignmentMode', label: 'Assignment', type: 'SELECT', isNullable: false, defaultValue: 'round_robin', options: opts([['manual', 'Manual', 'gray'], ['round_robin', 'Round robin', 'blue'], ['load_based', 'Load based', 'purple']]) },
      { apiName: 'requiredSkills', label: 'Required skills', type: 'RAW_JSON' },
      { apiName: 'isDefault', label: 'Default queue', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'businessCalendarId', label: 'Business calendar', type: 'UUID' },
    ],
  });

  registerStandardObject({
    apiName: 'ticket', labelSingular: 'Ticket', labelPlural: 'Tickets', icon: 'life-buoy', tableName: 'ticket', labelIdentifierField: 'subject',
    description: 'A customer service case.',
    fields: [
      { apiName: 'number', label: 'Number', type: 'NUMBER', settings: { kind: 'int' }, description: 'Assigned automatically per workspace.' },
      { apiName: 'subject', label: 'Subject', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'description', label: 'Description', type: 'TEXT' },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'new', options: opts([['new', 'New', 'sky'], ['open', 'Open', 'blue'], ['pending', 'Pending', 'orange'], ['on_hold', 'On hold', 'gray'], ['solved', 'Solved', 'green'], ['closed', 'Closed', 'gray']]) },
      { apiName: 'priority', label: 'Priority', type: 'SELECT', isNullable: false, defaultValue: 'normal', options: opts([['low', 'Low', 'gray'], ['normal', 'Normal', 'blue'], ['high', 'High', 'orange'], ['urgent', 'Urgent', 'red']]) },
      { apiName: 'ticketType', label: 'Type', type: 'SELECT', isNullable: false, defaultValue: 'question', options: opts([['question', 'Question', 'blue'], ['incident', 'Incident', 'red'], ['problem', 'Problem', 'orange'], ['task', 'Task', 'gray']]) },
      { apiName: 'channel', label: 'Channel', type: 'SELECT', isNullable: false, defaultValue: 'web', options: opts(TICKET_CHANNELS.map((c) => [c, c[0]!.toUpperCase() + c.slice(1), 'gray'] as [string, string, string])) },
      { apiName: 'requesterEmail', label: 'Requester email', type: 'TEXT' },
      { apiName: 'contactId', label: 'Contact', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      { apiName: 'accountId', label: 'Account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      { apiName: 'assigneeId', label: 'Assignee', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
      { apiName: 'queueId', label: 'Queue', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'ticketQueue' } },
      { apiName: 'parentTicketId', label: 'Parent ticket', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'ticket' } },
      { apiName: 'mergedIntoId', label: 'Merged into', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'ticket' } },
      { apiName: 'slaPolicyId', label: 'SLA policy', type: 'UUID' },
      { apiName: 'firstResponseDueAt', label: 'First response due', type: 'DATE_TIME' },
      { apiName: 'resolutionDueAt', label: 'Resolution due', type: 'DATE_TIME' },
      { apiName: 'firstResponseAt', label: 'First responded at', type: 'DATE_TIME' },
      { apiName: 'solvedAt', label: 'Solved at', type: 'DATE_TIME' },
      { apiName: 'closedAt', label: 'Closed at', type: 'DATE_TIME' },
      { apiName: 'slaBreached', label: 'SLA breached', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'csatScore', label: 'CSAT score', type: 'NUMBER', settings: { kind: 'int' } },
    ],
  });

  registerStandardObject({
    apiName: 'knowledgeArticle', labelSingular: 'Article', labelPlural: 'Articles', icon: 'book-open', tableName: 'knowledge_article', labelIdentifierField: 'title',
    description: 'A knowledge-base article with locale variants, versions and a review flow.',
    fields: [
      { apiName: 'title', label: 'Title', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'slug', label: 'Slug', type: 'TEXT' },
      { apiName: 'summary', label: 'Summary', type: 'TEXT' },
      { apiName: 'body', label: 'Body', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'categoryId', label: 'Category', type: 'UUID' },
      { apiName: 'locale', label: 'Locale', type: 'TEXT', isNullable: false, defaultValue: 'en' },
      { apiName: 'translationGroupId', label: 'Translation group', type: 'UUID' },
      { apiName: 'visibility', label: 'Visibility', type: 'SELECT', isNullable: false, defaultValue: 'internal', options: opts([['internal', 'Internal', 'gray'], ['public', 'Public', 'green']]) },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'draft', options: opts([['draft', 'Draft', 'gray'], ['in_review', 'In review', 'orange'], ['published', 'Published', 'green'], ['archived', 'Archived', 'gray']]) },
      { apiName: 'version', label: 'Version', type: 'NUMBER', isNullable: false, defaultValue: 1, settings: { kind: 'int' } },
      { apiName: 'reviewerId', label: 'Reviewer', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
      { apiName: 'reviewNote', label: 'Review note', type: 'TEXT' },
      { apiName: 'publishedAt', label: 'Published at', type: 'DATE_TIME' },
      { apiName: 'viewCount', label: 'Views', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
      { apiName: 'helpfulYes', label: 'Helpful (yes)', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
      { apiName: 'helpfulNo', label: 'Helpful (no)', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
    ],
  });

  registerStandardObject({
    apiName: 'surveyResponse', labelSingular: 'Survey response', labelPlural: 'Survey responses', icon: 'smile', tableName: 'survey_response', labelIdentifierField: null,
    description: 'A CSAT or NPS answer. Created by the public response page; available to reports.',
    fields: [
      { apiName: 'surveyId', label: 'Survey', type: 'UUID' },
      { apiName: 'inviteId', label: 'Invite', type: 'UUID' },
      { apiName: 'ticketId', label: 'Ticket', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'ticket' } },
      { apiName: 'personId', label: 'Contact', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      { apiName: 'kind', label: 'Kind', type: 'SELECT', options: opts([['csat', 'CSAT', 'blue'], ['nps', 'NPS', 'purple']]) },
      { apiName: 'channel', label: 'Channel', type: 'TEXT' },
      { apiName: 'score', label: 'Score', type: 'NUMBER', settings: { kind: 'int' } },
      { apiName: 'comment', label: 'Comment', type: 'TEXT' },
    ],
  });
}

registerServiceObjects();

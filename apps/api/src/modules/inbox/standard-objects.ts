import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject, type StdFieldDef } from '../../core/metadata/standard-objects';

const opts = (...pairs: [string, string, string?][]): SelectOption[] => pairs.map(([value, label, color], position) => ({ value, label, color: color ?? 'gray', position }));

export const CONVERSATION_STATUSES = opts(['OPEN', 'Open', 'green'], ['SNOOZED', 'Snoozed', 'orange'], ['DONE', 'Done', 'gray']);
export const CHANNEL_OPTIONS = opts(['WHATSAPP', 'WhatsApp', 'green'], ['SMS', 'SMS', 'blue'], ['WEBCHAT', 'Web chat', 'purple'], ['MESSENGER', 'Messenger', 'sky'], ['INSTAGRAM', 'Instagram', 'pink'], ['TELEGRAM', 'Telegram', 'blue']);


let done = false;

/** Registers `conversation` and `chatMessage` (idempotent: tests import this from several places). */
export function registerInboxObjects(): void {
  if (done) return;
  done = true;
  registerStandardObject({
    apiName: 'conversation', labelSingular: 'Conversation', labelPlural: 'Conversations', icon: 'messages-square', tableName: 'conversation', labelIdentifierField: 'subject',
    description: 'A thread with one contact on one channel.',
    fields: [
      { apiName: 'subject', label: 'Subject', type: 'TEXT', isNullable: false, defaultValue: '' },
      { apiName: 'channel', label: 'Channel', type: 'SELECT', isNullable: false, defaultValue: 'WEBCHAT', options: CHANNEL_OPTIONS },
      { apiName: 'channelAccountId', label: 'Channel account', type: 'UUID' },
      { apiName: 'contactAddress', label: 'Contact address', type: 'TEXT' },
      { apiName: 'personId', label: 'Contact', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'person' } },
      { apiName: 'leadId', label: 'Lead', type: 'UUID' },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'OPEN', options: CONVERSATION_STATUSES },
      { apiName: 'assigneeId', label: 'Assignee', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
      { apiName: 'queueId', label: 'Queue', type: 'UUID' },
      { apiName: 'handledBy', label: 'Handled by', type: 'SELECT', isNullable: false, defaultValue: 'UNASSIGNED', options: opts(['UNASSIGNED', 'Unassigned'], ['BOT', 'Bot', 'purple'], ['HUMAN', 'Agent', 'green']) },
      { apiName: 'priority', label: 'Priority', type: 'SELECT', isNullable: false, defaultValue: 'NORMAL', options: opts(['LOW', 'Low'], ['NORMAL', 'Normal', 'blue'], ['HIGH', 'High', 'orange'], ['URGENT', 'Urgent', 'red']) },
      { apiName: 'language', label: 'Language', type: 'TEXT' },
      { apiName: 'snoozedUntil', label: 'Snoozed until', type: 'DATE_TIME' },
      { apiName: 'lastMessageAt', label: 'Last message', type: 'DATE_TIME' },
      { apiName: 'lastInboundAt', label: 'Last inbound', type: 'DATE_TIME' },
      { apiName: 'lastMessagePreview', label: 'Preview', type: 'TEXT' },
      { apiName: 'unreadCount', label: 'Unread', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
      { apiName: 'firstResponseDueAt', label: 'First response due', type: 'DATE_TIME' },
      { apiName: 'firstRespondedAt', label: 'First responded', type: 'DATE_TIME' },
      { apiName: 'nextResponseDueAt', label: 'Next response due', type: 'DATE_TIME' },
      { apiName: 'slaBreached', label: 'SLA breached', type: 'BOOLEAN', isNullable: false, defaultValue: false },
      { apiName: 'queuedAt', label: 'Queued at', type: 'DATE_TIME' },
      { apiName: 'externalKey', label: 'External key', type: 'TEXT' },
    ],
  });
  registerStandardObject({
    apiName: 'chatMessage', labelSingular: 'Message', labelPlural: 'Messages', icon: 'message-square', tableName: 'chat_message', labelIdentifierField: 'body',
    description: 'One message in a conversation (inbound, outbound or an internal note).',
    fields: [
      { apiName: 'conversationId', label: 'Conversation', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'conversation', onDelete: 'RESTRICT' } },
      { apiName: 'direction', label: 'Direction', type: 'SELECT', isNullable: false, defaultValue: 'OUT', options: opts(['IN', 'Inbound', 'blue'], ['OUT', 'Outbound', 'green'], ['INTERNAL', 'Internal note', 'yellow']) },
      { apiName: 'senderType', label: 'Sender', type: 'SELECT', isNullable: false, defaultValue: 'AGENT', options: opts(['CONTACT', 'Contact'], ['AGENT', 'Agent'], ['BOT', 'Bot'], ['SYSTEM', 'System']) },
      { apiName: 'kind', label: 'Kind', type: 'SELECT', isNullable: false, defaultValue: 'TEXT', options: opts(['TEXT', 'Text'], ['TEMPLATE', 'Template'], ['MEDIA', 'Media'], ['INTERACTIVE', 'Interactive'], ['NOTE', 'Note']) },
      { apiName: 'body', label: 'Body', type: 'TEXT' },
      { apiName: 'channelAccountId', label: 'Channel account', type: 'UUID' },
      { apiName: 'externalId', label: 'Provider id', type: 'TEXT' },
      { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'QUEUED', options: opts(['QUEUED', 'Queued'], ['SENT', 'Sent', 'blue'], ['DELIVERED', 'Delivered', 'green'], ['READ', 'Read', 'green'], ['FAILED', 'Failed', 'red'], ['RECEIVED', 'Received', 'gray']) },
      { apiName: 'error', label: 'Error', type: 'TEXT' },
      { apiName: 'media', label: 'Media', type: 'RAW_JSON' },
      { apiName: 'interactive', label: 'Interactive', type: 'RAW_JSON' },
      { apiName: 'templateName', label: 'Template', type: 'TEXT' },
      { apiName: 'senderMemberId', label: 'Sent by', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } },
      { apiName: 'mentions', label: 'Mentions', type: 'RAW_JSON' },
      { apiName: 'cost', label: 'Cost', type: 'RAW_JSON' },
      { apiName: 'sentAt', label: 'Sent at', type: 'DATE_TIME' },
      { apiName: 'deliveredAt', label: 'Delivered at', type: 'DATE_TIME' },
      { apiName: 'readAt', label: 'Read at', type: 'DATE_TIME' },
    ],
  });
}

registerInboxObjects();

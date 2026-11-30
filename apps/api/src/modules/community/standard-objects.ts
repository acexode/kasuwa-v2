import type { SelectOption } from '@kasuwa/shared';
import { registerStandardObject } from '../../core/metadata/standard-objects';

const opts = (...items: [string, string, string?][]): SelectOption[] => items.map(([value, label, color], position) => ({ value, label, color, position }));

export const TOPIC_STATUSES = ['PENDING', 'OPEN', 'CLOSED', 'HIDDEN'] as const;
export const REPLY_STATUSES = ['PENDING', 'PUBLISHED', 'HIDDEN'] as const;

registerStandardObject({
  apiName: 'communityCategory', labelSingular: 'Community category', labelPlural: 'Community categories', icon: 'messages-square', tableName: 'community_category', labelIdentifierField: 'name',
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'slug', label: 'Slug', type: 'TEXT' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    { apiName: 'portalId', label: 'Portal', type: 'UUID' },
    { apiName: 'visibility', label: 'Visibility', type: 'SELECT', isNullable: false, defaultValue: 'members', options: opts(['members', 'Signed-in users', 'blue'], ['public', 'Public', 'green']) },
    { apiName: 'requiresModeration', label: 'Moderate new posts', type: 'BOOLEAN', isNullable: false, defaultValue: false },
  ],
});

registerStandardObject({
  apiName: 'communityTopic', labelSingular: 'Community topic', labelPlural: 'Community topics', icon: 'message-square', tableName: 'community_topic', labelIdentifierField: 'title',
  fields: [
    { apiName: 'title', label: 'Title', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'body', label: 'Body', type: 'TEXT' },
    { apiName: 'categoryId', label: 'Category', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'communityCategory', onDelete: 'RESTRICT' } },
    { apiName: 'portalId', label: 'Portal', type: 'UUID' },
    { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'OPEN', options: opts(['PENDING', 'Pending review', 'orange'], ['OPEN', 'Open', 'green'], ['CLOSED', 'Closed', 'gray'], ['HIDDEN', 'Hidden', 'red']) },
    { apiName: 'authorName', label: 'Author', type: 'TEXT' },
    { apiName: 'isPinned', label: 'Pinned', type: 'BOOLEAN', isNullable: false, defaultValue: false },
    { apiName: 'bestReplyId', label: 'Best reply', type: 'UUID' },
    { apiName: 'replyCount', label: 'Replies', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
    { apiName: 'upvotes', label: 'Upvotes', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
    { apiName: 'flagCount', label: 'Flags', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
    { apiName: 'ticketId', label: 'Escalated ticket', type: 'UUID' },
    { apiName: 'lastActivityAt', label: 'Last activity', type: 'DATE_TIME' },
  ],
});

registerStandardObject({
  apiName: 'communityReply', labelSingular: 'Community reply', labelPlural: 'Community replies', icon: 'message-circle', tableName: 'community_reply', labelIdentifierField: null,
  fields: [
    { apiName: 'body', label: 'Body', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'topicId', label: 'Topic', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'communityTopic', onDelete: 'RESTRICT' } },
    { apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'PUBLISHED', options: opts(['PENDING', 'Pending review', 'orange'], ['PUBLISHED', 'Published', 'green'], ['HIDDEN', 'Hidden', 'red']) },
    { apiName: 'authorName', label: 'Author', type: 'TEXT' },
    { apiName: 'upvotes', label: 'Upvotes', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
    { apiName: 'flagCount', label: 'Flags', type: 'NUMBER', isNullable: false, defaultValue: 0, settings: { kind: 'int' } },
    { apiName: 'isBest', label: 'Best answer', type: 'BOOLEAN', isNullable: false, defaultValue: false },
  ],
});

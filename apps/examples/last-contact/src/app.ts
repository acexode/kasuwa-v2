import { defineApp, defineField, defineFieldExtension, defineLogicFunction, defineRole, type RecordEventPayload } from '@kasuwa/sdk';

const ids = {
  app: 'c0de0001-0000-4000-8000-000000000001',
  extLastAt: 'c0de0001-0000-4000-8000-000000000002',
  fieldLastAt: 'c0de0001-0000-4000-8000-000000000003',
  extChannel: 'c0de0001-0000-4000-8000-000000000004',
  fieldChannel: 'c0de0001-0000-4000-8000-000000000005',
  extCount: 'c0de0001-0000-4000-8000-000000000006',
  fieldCount: 'c0de0001-0000-4000-8000-000000000007',
  onTimeline: 'c0de0001-0000-4000-8000-000000000008',
  onTimelineTrigger: 'c0de0001-0000-4000-8000-000000000009',
  role: 'c0de0001-0000-4000-8000-00000000000a',
};

/** Timeline activity names that count as contact with the person (email.sent, call.completed, ...). */
const CONTACT = /^(email|call|sms|whatsapp|meeting)\./;

type TimelineRow = { name?: string; targetObject?: string; targetId?: string; happenedAt?: string };

const onTimeline = defineLogicFunction({
  universalId: ids.onTimeline,
  name: 'updateLastContact',
  description: 'Keeps "last contacted" fields on a person in step with their timeline.',
  triggers: [{ type: 'recordEvent', universalId: ids.onTimelineTrigger, event: 'record.created', object: 'timeline_activity' }],
  handler: async (event, ctx) => {
    const e = event.payload as RecordEventPayload;
    const row = (e.after ?? {}) as TimelineRow;
    if (row.targetObject !== 'person' || !row.targetId || !row.name || !CONTACT.test(row.name)) return { skipped: true };

    const person = await ctx.records.get('person', row.targetId);
    if (!person) return { skipped: true };
    const at = row.happenedAt ?? new Date().toISOString();
    const previous = person.lastContactedAt as string | undefined;
    const isNewest = !previous || Date.parse(at) >= Date.parse(previous);
    await ctx.records.update('person', row.targetId, {
      ...(isNewest ? { lastContactedAt: at, lastContactChannel: row.name.split('.')[0] } : {}),
      contactCount: Number(person.contactCount ?? 0) + 1,
    });
    return { updated: row.targetId, newest: isNewest };
  },
});

export default defineApp({
  universalId: ids.app,
  slug: 'last-contact',
  name: 'Last Contact',
  description: 'Adds computed "last contacted" fields to people, driven by timeline events.',
  version: '1.0.0',
  icon: 'clock',
  category: 'examples',
  fieldExtensions: [
    defineFieldExtension({ universalId: ids.extLastAt, targetObject: 'person', field: defineField({ universalId: ids.fieldLastAt, apiName: 'lastContactedAt', label: 'Last contacted', type: 'DATE_TIME' }) }),
    defineFieldExtension({ universalId: ids.extChannel, targetObject: 'person', field: defineField({ universalId: ids.fieldChannel, apiName: 'lastContactChannel', label: 'Last contact channel', type: 'TEXT' }) }),
    defineFieldExtension({ universalId: ids.extCount, targetObject: 'person', field: defineField({ universalId: ids.fieldCount, apiName: 'contactCount', label: 'Contacts', type: 'NUMBER' }) }),
  ],
  logicFunctions: [onTimeline],
  role: defineRole({
    universalId: ids.role, label: 'Last Contact app',
    objectPermissions: [
      { object: 'timeline_activity', canRead: true, canCreate: false, canUpdate: false, canSoftDelete: false, canDestroy: false },
      { object: 'person', canRead: true, canCreate: false, canUpdate: true, canSoftDelete: false, canDestroy: false },
    ],
  }),
});

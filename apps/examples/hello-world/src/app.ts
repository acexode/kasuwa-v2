import { defineApp, defineCommandItem, defineField, defineLogicFunction, defineObject, defineVariable, defineView } from '@kasuwa/sdk';

const ids = {
  app: 'b6a1f3a0-0000-4000-8000-000000000001',
  object: 'b6a1f3a0-0000-4000-8000-000000000002',
  fieldMessage: 'b6a1f3a0-0000-4000-8000-000000000003',
  fieldCount: 'b6a1f3a0-0000-4000-8000-000000000004',
  view: 'b6a1f3a0-0000-4000-8000-000000000005',
  command: 'b6a1f3a0-0000-4000-8000-000000000006',
  sayHello: 'b6a1f3a0-0000-4000-8000-000000000007',
  sayHelloHttp: 'b6a1f3a0-0000-4000-8000-000000000008',
  health: 'b6a1f3a0-0000-4000-8000-000000000009',
  variable: 'b6a1f3a0-0000-4000-8000-00000000000a',
};

const sayHello = defineLogicFunction({
  universalId: ids.sayHello,
  name: 'sayHello',
  description: 'Greets someone and counts how many greetings this workspace has sent.',
  triggers: [{ type: 'http', universalId: ids.sayHelloHttp, path: '/hello', method: 'POST', isAuthRequired: true }],
  handler: async (event, ctx) => {
    // Works for commands ({ name }) and for the HTTP trigger ({ body: { name } }).
    const payload = (event.payload ?? {}) as { name?: string; body?: { name?: string } };
    const name = payload.body?.name ?? payload.name ?? 'world';
    const previous = (await ctx.kv.get<number>('greetings')) ?? 0;
    await ctx.kv.set('greetings', previous + 1);
    ctx.log.info('greeting', name);
    return { message: `${ctx.variables.GREETING ?? 'Hello'}, ${name}!`, greetingsSent: previous + 1 };
  },
});

const healthCheck = defineLogicFunction({
  universalId: ids.health,
  name: 'healthCheck',
  handler: async () => ({ ok: true, message: 'hello-world is healthy' }),
});

export default defineApp({
  universalId: ids.app,
  slug: 'hello-world',
  name: 'Hello World',
  description: 'The smallest useful app: an object, a view, a command and a function.',
  version: '1.0.0',
  icon: 'hand',
  category: 'examples',
  objects: [
    defineObject({
      universalId: ids.object, apiName: 'greeting', labelSingular: 'Greeting', labelPlural: 'Greetings', icon: 'hand', labelIdentifierField: 'message',
      fields: [
        defineField({ universalId: ids.fieldMessage, apiName: 'message', label: 'Message', type: 'TEXT' }),
        defineField({ universalId: ids.fieldCount, apiName: 'timesSent', label: 'Times sent', type: 'NUMBER' }),
      ],
    }),
  ],
  views: [defineView({ universalId: ids.view, name: 'All greetings', object: 'greeting', fields: [{ field: 'message', visible: true }, { field: 'timesSent', visible: true }] })],
  logicFunctions: [sayHello, healthCheck],
  commandItems: [defineCommandItem({ universalId: ids.command, label: 'Say hello', icon: 'hand', action: { kind: 'function', logicFunctionUniversalId: ids.sayHello } })],
  variables: [defineVariable({ universalId: ids.variable, key: 'GREETING', description: 'Word used to greet people', defaultValue: 'Hello' })],
  hooks: { healthCheck: ids.health },
});

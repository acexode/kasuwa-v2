import { defineApp, defineCommandItem, defineField, defineFrontComponent, defineLogicFunction, defineObject, definePageLayout, defineVariable, defineView, ui } from '@kasuwa/sdk';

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
  panel: 'b6a1f3a0-0000-4000-8000-00000000000b',
  layout: 'b6a1f3a0-0000-4000-8000-00000000000c',
  tab: 'b6a1f3a0-0000-4000-8000-00000000000d',
  widget: 'b6a1f3a0-0000-4000-8000-00000000000e',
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

/** Runs in the sandboxed worker; its tree is drawn by the host with the design system. */
const greetingPanel = defineFrontComponent({
  universalId: ids.panel,
  name: 'greetingPanel',
  description: 'Shows how many greetings exist and lets you add one.',
  slots: ['record_widget', 'settings_page'],
  render: async (props, api) => {
    const found = await api.records.find('greeting', { limit: 5 });
    const who = typeof props.name === 'string' ? props.name : 'world';
    return ui.card(
      ui.heading({ level: 3 }, 'Greetings'),
      ui.text({ tone: 'muted' }, `${found.data.length} greeting(s) so far`),
      ui.button({ variant: 'primary', onClick: async () => { await api.records.create('greeting', { message: `Hello, ${who}!`, timesSent: 1 }); api.toast('Greeting added'); } }, 'Add a greeting'),
    );
  },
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
  frontComponents: [greetingPanel],
  pageLayouts: [definePageLayout({ universalId: ids.layout, name: 'Greeting layout', object: 'greeting', tabs: [{ universalId: ids.tab, title: 'Overview', widgets: [{ universalId: ids.widget, title: 'Greetings', type: 'CUSTOM', frontComponentUniversalId: ids.panel }] }] })],
  commandItems: [defineCommandItem({ universalId: ids.command, label: 'Say hello', icon: 'hand', action: { kind: 'function', logicFunctionUniversalId: ids.sayHello } })],
  variables: [defineVariable({ universalId: ids.variable, key: 'GREETING', description: 'Word used to greet people', defaultValue: 'Hello' })],
  hooks: { healthCheck: ids.health },
});

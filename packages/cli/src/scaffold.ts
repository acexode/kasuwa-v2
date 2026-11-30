import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Files for `kasuwa app init`. UUIDs are generated once here and then live in the developer's source. */
export function scaffoldFiles(name: string): Record<string, string> {
  const slug = slugify(name);
  const [appId, fnId, trigId, objId, fieldId, viewId, cmdId] = Array.from({ length: 7 }, () => randomUUID());
  return {
    'package.json': JSON.stringify({
      name: slug, version: '0.1.0', private: true, keywords: ['kasuwa-app'],
      scripts: { dev: 'kasuwa app dev', build: 'kasuwa app build', apply: 'kasuwa app apply', logs: 'kasuwa app logs' },
      dependencies: { '@kasuwa/sdk': '^0.1.0' },
      devDependencies: { '@kasuwa/cli': '^0.1.0', typescript: '^5.0.0' },
    }, null, 2) + '\n',
    'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true }, include: ['src'] }, null, 2) + '\n',
    '.gitignore': 'node_modules\ndist\n',
    'src/app.ts': `import { defineApp, defineCommandItem, defineField, defineLogicFunction, defineObject, defineView } from '@kasuwa/sdk';

// Universal ids identify each item across installs and upgrades. Never change them once published.
const hello = defineLogicFunction({
  universalId: '${fnId}',
  name: 'sayHello',
  description: 'Greets whoever is in the payload.',
  triggers: [{ type: 'http', universalId: '${trigId}', path: '/hello', method: 'POST', isAuthRequired: true }],
  handler: async (event, ctx) => {
    const who = (event.payload as { name?: string } | null)?.name ?? 'world';
    ctx.log.info('saying hello to', who);
    return { message: \`Hello, \${who}!\` };
  },
});

export default defineApp({
  universalId: '${appId}',
  slug: '${slug}',
  name: ${JSON.stringify(name)},
  description: 'A Kasuwa app.',
  version: '0.1.0',
  objects: [
    defineObject({
      universalId: '${objId}', apiName: 'greeting', labelSingular: 'Greeting', labelPlural: 'Greetings', icon: 'hand',
      fields: [defineField({ universalId: '${fieldId}', apiName: 'message', label: 'Message', type: 'TEXT' })],
    }),
  ],
  views: [defineView({ universalId: '${viewId}', name: 'All greetings', object: 'greeting', fields: [{ field: 'message', visible: true }] })],
  logicFunctions: [hello],
  commandItems: [defineCommandItem({ universalId: '${cmdId}', label: 'Say hello', action: { kind: 'function', logicFunctionUniversalId: '${fnId}' } })],
});
`,
  };
}

export function initApp(dir: string, name: string): string[] {
  const root = resolve(dir);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`${root} is not empty`);
  const files = scaffoldFiles(name);
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  return Object.keys(files);
}

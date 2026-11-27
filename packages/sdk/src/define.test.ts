import { describe, expect, it } from 'vitest';
import { parseAppManifest } from '@kasuwa/shared/app-manifest';
import { defineApp, defineField, defineLogicFunction, defineObject, toManifestInput } from './index';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('sdk define helpers', () => {
  it('produces a manifest the parser accepts, without handlers', () => {
    const hello = defineLogicFunction({
      universalId: id(4), name: 'hello', triggers: [{ type: 'http', universalId: id(5), path: '/hello', method: 'GET', isAuthRequired: true }],
      handler: async () => ({ ok: true }),
    });
    const app = defineApp({
      universalId: id(1), slug: 'demo', name: 'Demo', version: '1.0.0',
      objects: [defineObject({ universalId: id(2), apiName: 'ticket', labelSingular: 'Ticket', labelPlural: 'Tickets', fields: [defineField({ universalId: id(3), apiName: 'title', label: 'Title', type: 'TEXT' })] })],
      logicFunctions: [hello],
    });
    const input = toManifestInput(app);
    expect(JSON.stringify(input)).not.toContain('handler');
    expect(parseAppManifest(input).logicFunctions[0]?.name).toBe('hello');
  });
});

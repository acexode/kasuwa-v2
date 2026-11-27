import { registerCommand } from '@/shell/registry/commands';

registerCommand({ id: 'scripting.scripts', label: 'Call scripts', keywords: ['script', 'agent'], scope: 'global', group: 'Navigate', run: ({ push, tenant, close }) => { if (tenant) push(`/${tenant}/settings/scripts`); close(); } });

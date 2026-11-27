import { api } from '@/lib/api';
import { registerCommand, registerSearchProvider } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

type Hit = { object: string; id: string; title: string; snippet: string };

// Global record search in the command menu (⌘K).
registerSearchProvider({
  id: 'records',
  label: 'Records',
  search: async (q, { signal, tenant }) => {
    const res = await api.get<{ data: Hit[] }>('/search', { query: { q, limit: 8 }, signal });
    return res.data.map((h) => ({
      id: `${h.object}:${h.id}`,
      label: h.title || h.id,
      description: h.object,
      href: `/${tenant}/objects/${h.object}/${h.id}`,
    }));
  },
});

registerNavItem({ id: 'settings-data-model', labelKey: 'dataModel.title', icon: 'database', href: (t) => `/${t}/settings/data-model`, section: 'workspace', order: 40 });
registerCommand({ id: 'settings.dataModel', label: 'Data model settings', keywords: ['objects', 'fields', 'schema'], scope: 'global', group: 'Settings', run: ({ push }) => push('settings/data-model') });

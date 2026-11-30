import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useCommands, type Command, type CommandScope } from '@/shell/registry/commands';
import { getCommandTarget } from '@/features/actions/command-target';
import { notify } from '@/shell/notify';
import { openSidePanel } from '@/shell/registry/side-panels';

export type ApiCommand = {
  id: string;
  label: string;
  icon?: string | null;
  actionType: 'RUN_WORKFLOW' | 'OPEN_LINK' | 'CREATE_RECORD';
  actionConfig: Record<string, unknown>;
  availability: 'GLOBAL' | 'OBJECT' | 'SINGLE_RECORD' | 'SELECTION';
  isActive: boolean;
};

const SCOPE: Record<ApiCommand['availability'], CommandScope> = { GLOBAL: 'global', OBJECT: 'global', SINGLE_RECORD: 'record', SELECTION: 'selection' };

/** Starts the manual-trigger workflow for the live record/selection (one run per record), or once with no records. */
export async function runWorkflowCommand(workflowId: string, availability: ApiCommand['availability'], started: (count: number) => string = String) {
  const target = availability === 'SINGLE_RECORD' ? getCommandTarget('record') : availability === 'SELECTION' ? getCommandTarget('selection') : undefined;
  try {
    const r = await api.post<{ data: unknown[] }>(`/workflows/${workflowId}/trigger`, { recordIds: target?.ids.slice(0, 500) ?? [], ...(target ? { object: target.object } : {}) });
    notify.success(started(r.data.length));
  } catch (e) {
    notify.error(e);
  }
}

/** Pure: tenant-configured command -> registry command. Exported for tests. */
export function toRegistryCommand(c: ApiCommand, tenant: string | null, started?: (count: number) => string): Command {
  const cfg = c.actionConfig;
  return {
    id: `custom.${c.id}`,
    label: c.label,
    group: 'Custom',
    scope: SCOPE[c.availability],
    run: ({ close, push }) => {
      close();
      if (c.actionType === 'OPEN_LINK' && typeof cfg.url === 'string') {
        if (cfg.url.startsWith('/') && tenant) push(`/${tenant}${cfg.url}`);
        else window.open(cfg.url, '_blank', 'noopener,noreferrer');
      } else if (c.actionType === 'CREATE_RECORD' && typeof cfg.object === 'string') {
        openSidePanel('actions.create', { object: cfg.object, defaults: cfg.defaults });
      } else if (c.actionType === 'RUN_WORKFLOW' && typeof cfg.workflowId === 'string') {
        void runWorkflowCommand(cfg.workflowId, c.availability, started);
      }
    },
  };
}

/** Mount once in the shell: serves the tenant's configured commands to the command registry. */
export function useCommandSync(enabled: boolean) {
  const tenant = getTenant();
  const t = useTranslations('actions');
  const q = useQuery({
    queryKey: qk(tenant, 'command-menu-items'),
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<ItemResponse<ApiCommand[]>>('/command-menu-items')).data,
  });
  const list = useMemo(() => (q.data ?? []).filter((c) => c.isActive).map((c) => toRegistryCommand(c, tenant, (count) => t('workflowStarted', { count }))), [q.data, tenant, t]);
  useCommands(list);
}

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Card, Input, Switch } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type ToolRow = {
  name: string; description: string; kind: 'read' | 'write' | 'pause' | 'meta'; flag: string | null; source: 'builtin' | 'mcp';
  needsApproval: boolean; locked: boolean; enabled: boolean;
};

/** Pure: case-insensitive filter over name and description. */
export const filterTools = (tools: ToolRow[], q: string): ToolRow[] => {
  const s = q.trim().toLowerCase();
  return s ? tools.filter((x) => x.name.toLowerCase().includes(s) || x.description.toLowerCase().includes(s)) : tools;
};

/** Every tool agents and chat can call, with a per-workspace switch. Core tools stay on. */
export function ToolsTab() {
  const t = useTranslations('aiSettings.tools');
  const qc = useQueryClient();
  const key = [...qk(getTenant(), 'ai-admin'), 'tools'];
  const tools = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: ToolRow[] }>('/ai/tools')).data });
  const [q, setQ] = useState('');
  const toggle = useMutation({
    mutationFn: (v: { name: string; enabled: boolean }) => api.put(`/ai/tools/${v.name}`, { enabled: v.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e) => notify.error(e),
  });
  const all = tools.data ?? [];
  const shown = filterTools(all, q);
  return (
    <div className="flex flex-col gap-4 py-4">
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('heading')}</h2>
        <p className="text-base text-fg-muted">{t('hint')}</p>
        <Input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <p className="text-sm text-fg-muted">{t('summary', { on: all.filter((x) => x.enabled).length, total: all.length })}</p>
        <ul className="flex flex-col divide-y divide-border">
          {shown.map((x) => (
            <li key={x.name} className="flex items-start gap-3 py-2">
              <Switch checked={x.enabled} disabled={x.locked || toggle.isPending} onCheckedChange={(enabled) => toggle.mutate({ name: x.name, enabled })} aria-label={x.name} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="text-base font-medium">{x.name}</code>
                  <Badge>{t(`kind.${x.kind}`)}</Badge>
                  {x.source === 'mcp' ? <Badge>{t('external')}</Badge> : null}
                  {x.needsApproval ? <Badge tone="primary">{t('approval')}</Badge> : null}
                  {x.locked ? <Badge>{t('core')}</Badge> : null}
                </div>
                <p className="text-sm text-fg-muted">{x.description}</p>
              </div>
            </li>
          ))}
          {tools.isSuccess && shown.length === 0 ? <li className="py-2 text-fg-muted">{t('none')}</li> : null}
        </ul>
      </Card>
    </div>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import { Banner, Card, EmptyState, Switch, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { useData, useDo } from './hooks';

type Row = { object: string; objectLabel: string; field: string; label: string; type: string; encrypted: boolean };

/** Field-level encryption: every TEXT, EMAILS and PHONES field with its on/off switch. */
export function EncryptionTab() {
  const t = useTranslations('compliance');
  const confirm = useConfirm();
  const q = useData<Row[]>('/compliance/encrypted-fields');
  const toggle = useDo((v: { row: Row; encrypted: boolean }) => api.put(`/compliance/encrypted-fields/${v.row.object}/${v.row.field}`, { encrypted: v.encrypted }), { success: t('saved') });
  const rows = q.data ?? [];
  const objects = [...new Set(rows.map((r) => r.object))];
  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">{t('encryptionHint')}</Banner>
      {q.data && rows.length === 0 ? <EmptyState title={t('encryptionEmpty')} /> : null}
      {objects.map((o) => (
        <Card key={o} className="divide-y divide-border p-0">
          <div className="px-4 py-2 font-medium">{rows.find((r) => r.object === o)?.objectLabel}</div>
          {rows.filter((r) => r.object === o).map((r) => (
            <div key={r.field} className="flex items-center gap-3 px-4 py-2">
              <span>{r.label} <span className="text-fg-muted">({r.field})</span></span>
              <Tag color="gray">{r.type}</Tag>
              <span className="ml-auto">
                <Switch
                  checked={r.encrypted} label={t('encrypted')}
                  onCheckedChange={async (v) => {
                    if (await confirm({ title: t(v ? 'encryptOnTitle' : 'encryptOffTitle', { label: r.label }), description: t(v ? 'encryptOnBody' : 'encryptOffBody'), confirmLabel: t('confirm'), danger: !v })) toggle.mutate({ row: r, encrypted: v });
                  }}
                />
              </span>
            </div>
          ))}
        </Card>
      ))}
    </div>
  );
}

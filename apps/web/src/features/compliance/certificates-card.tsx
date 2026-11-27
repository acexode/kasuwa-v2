'use client';

import { Chip } from './chip';
import { useTranslations } from 'next-intl';
import { Button, Card, EmptyState } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { useData } from './hooks';

type Cert = { id: string; kind: string; subject: string; hash: string; createdAt: string; body: Record<string, unknown> };

const download = (c: Cert): void => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(c, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `certificate-${c.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

/** Signed purge and erasure certificates, downloadable as JSON. */
export function CertificatesCard() {
  const t = useTranslations('compliance');
  const f = useFormat();
  const list = useData<Cert[]>('/compliance/certificates').data;
  return (
    <Card className="divide-y divide-border p-0">
      <div className="px-4 py-2 font-medium">{t('certificates')}</div>
      {list && list.length === 0 ? <EmptyState title={t('certificatesEmpty')} /> : null}
      {list?.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
          <Chip tone="neutral">{t(`certKinds.${c.kind}`)}</Chip>
          <span>{c.subject}</span>
          <span className="text-sm text-fg-muted">{f.dateTime(new Date(c.createdAt))}</span>
          <span className="font-mono text-xs text-fg-subtle">{c.hash.slice(0, 12)}</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => download(c)}>{t('download')}</Button>
        </div>
      ))}
    </Card>
  );
}

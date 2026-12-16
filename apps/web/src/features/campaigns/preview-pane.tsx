'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Select, SegmentedControl, Switch } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

export type PreviewInput = { subject: string; preheader: string; design: unknown; bodyHtml: string; plainText: string; utm: unknown; name: string };
type Person = { id: string; name?: { firstName?: string; lastName?: string } };
type Preview = { subject: string; html: string; text: string };

const useDebounced = <T,>(v: T, ms = 500): T => {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
};

/**
 * What the email looks like at phone and desktop width, for a sample contact or a real one. It is the sender's own render (dynamic blocks,
 * merge fields, preheader), shown in an isolated frame. It is a width preview, not a mail client: see the notes under it.
 */
export function PreviewPane({ input }: { input: PreviewInput }) {
  const t = useTranslations('emailComposer.preview');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [personId, setPersonId] = useState('');
  const [all, setAll] = useState(false);
  const debounced = useDebounced(input);
  const people = useQuery({
    queryKey: qk(getTenant(), 'email-design', 'preview-people'),
    queryFn: async () => (await api.post<{ data: Person[] }>('/records/person/query', { limit: 20 })).data,
    staleTime: 60_000,
  });
  const body = {
    subject: debounced.subject, preheader: debounced.preheader || null, plainText: debounced.plainText || null, utm: debounced.utm, name: debounced.name,
    ...(debounced.design ? { design: debounced.design } : { bodyHtml: debounced.bodyHtml }), personId: personId || null, showAllBlocks: all || !personId,
  };
  const preview = useQuery({
    queryKey: qk(getTenant(), 'email-design', 'preview', JSON.stringify(body)),
    queryFn: async () => (await api.post<{ data: Preview }>('/campaigns/preview', body)).data,
    enabled: !!(debounced.design || debounced.bodyHtml.trim()),
  });
  const label = (p: Person) => [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' ') || p.id.slice(0, 8);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl aria-label={t('device')} value={device} onValueChange={(v) => setDevice(v as 'desktop' | 'mobile')} options={[{ value: 'desktop', label: t('desktop') }, { value: 'mobile', label: t('mobile') }]} />
        <Select aria-label={t('contact')} className="w-56" value={personId} placeholder={t('sample')} onValueChange={setPersonId} options={[{ value: '', label: t('sample') }, ...(people.data ?? []).map((p) => ({ value: p.id, label: label(p) }))]} />
        {personId ? <Switch label={t('showAll')} checked={all} onCheckedChange={setAll} /> : null}
      </div>
      {preview.data ? (
        <div className="rounded-card p-3 shadow-[0_0_0_1px_var(--k-ring)]">
          <p className="mb-2 text-sm"><span className="text-fg-muted">{t('subjectLine')}</span> <strong>{preview.data.subject}</strong></p>
          <div className="mx-auto overflow-hidden rounded border border-border bg-surface" style={{ width: device === 'mobile' ? 375 : '100%', maxWidth: '100%' }}>
            {/* sandbox="" blocks scripts, forms and top navigation: the HTML is never run, only shown. */}
            <iframe title={t('frame')} sandbox="" srcDoc={preview.data.html} className="h-[32rem] w-full border-0" />
          </div>
        </div>
      ) : <p className="text-sm text-fg-muted">{preview.isFetching ? t('loading') : t('nothing')}</p>}
      <Banner tone="info" title={t('limitsTitle')}>
        <ul className="list-disc pl-4 text-sm">
          <li>{t('limitWidth')}</li>
          <li>{t('limitOutlook')}</li>
          <li>{t('limitGmail')}</li>
          <li>{t('limitDark')}</li>
          <li>{t('limitTest')}</li>
        </ul>
      </Banner>
    </div>
  );
}

'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Design } from '@kasuwa/shared';
import { Banner, Button, Dialog, Field, Input, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type TemplateSummary = { id: string; name: string; description: string | null; category: string; subject: string; preheader: string; starter: boolean; hasDesign: boolean };
export type LoadedTemplate = TemplateSummary & { design: Design | null; bodyHtml: string };

const key = () => qk(getTenant(), 'email-design', 'templates');

export function useTemplates() {
  return useQuery({ queryKey: key(), queryFn: async () => (await api.get<{ data: TemplateSummary[] }>('/email-design/templates')).data });
}

/** Template gallery: the built-in starters and the workspace's own saved templates. Picking one hands its content to the composer. */
export function TemplateGallery({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (t: LoadedTemplate) => void }) {
  const t = useTranslations('emailComposer.gallery');
  const list = useTemplates();
  const [busy, setBusy] = useState<string | null>(null);
  const mine = (list.data ?? []).filter((x) => !x.starter);
  const starters = (list.data ?? []).filter((x) => x.starter);

  const pick = async (id: string) => {
    setBusy(id);
    try {
      onPick((await api.get<{ data: LoadedTemplate }>(`/email-design/templates/${id}`)).data);
      onOpenChange(false);
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (id: string) => {
    try {
      await api.delete(`/email-design/templates/${id}`);
      await list.refetch();
    } catch (e) {
      notify.error(e);
    }
  };

  const tile = (x: TemplateSummary) => (
    <li key={x.id} className="flex flex-col justify-between gap-2 rounded-card p-3 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2"><strong className="text-md">{x.name}</strong><Tag>{t(`cat.${x.category}`)}</Tag></div>
        {x.description ? <p className="text-sm text-fg-muted">{x.description}</p> : null}
        {!x.hasDesign ? <p className="text-xs text-fg-muted">{t('codeOnly')}</p> : null}
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" loading={busy === x.id} onClick={() => void pick(x.id)}>{t('use')}</Button>
        {!x.starter ? <Button size="sm" variant="ghost" onClick={() => void remove(x.id)}>{t('delete')}</Button> : null}
      </div>
    </li>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('title')} description={t('description')} size="lg" closeLabel={t('close')}>
      {list.isLoading ? <Skeleton className="h-32" /> : (
        <div className="flex flex-col gap-4">
          <section aria-label={t('yours')}>
            <h3 className="mb-2 text-md font-semibold">{t('yours')}</h3>
            {mine.length ? <ul className="grid gap-2 sm:grid-cols-2">{mine.map(tile)}</ul> : <p className="text-sm text-fg-muted">{t('noneYet')}</p>}
          </section>
          <section aria-label={t('starters')}>
            <h3 className="mb-2 text-md font-semibold">{t('starters')}</h3>
            <ul className="grid gap-2 sm:grid-cols-2">{starters.map(tile)}</ul>
          </section>
        </div>
      )}
    </Dialog>
  );
}

/** Names the current email and saves it as a workspace template. */
export function SaveTemplateDialog({ open, onOpenChange, defaultName, payload }: { open: boolean; onOpenChange: (o: boolean) => void; defaultName: string; payload: () => Record<string, unknown> }) {
  const t = useTranslations('emailComposer.gallery');
  const qc = useQueryClient();
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/email-design/templates', { ...payload(), name: name.trim() });
      void qc.invalidateQueries({ queryKey: key() });
      notify.success(t('saved'));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('saveTitle')} closeLabel={t('close')} footer={<Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void save()}>{t('save')}</Button>}>
      <div className="flex flex-col gap-3">
        <Field label={t('templateName')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <p className="text-sm text-fg-muted">{t('saveNote')}</p>
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </div>
    </Dialog>
  );
}

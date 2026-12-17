'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, PenTool } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, EmptyState, Field, Input, Select, Skeleton, Tag, FileTextIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { WidgetProps } from '@/features/layouts/types';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { notify } from '@/shell/notify';
import { DocumentLibrarySheet } from '@/features/w24d/documents/document-library-sheet';
import { DocumentPreviewDialog } from '@/features/w24d/documents/document-preview-dialog';
import { EnvelopeList } from '@/features/w24d/esign/envelope-list';

type Template = { id: string; name: string };
type Item = { id: string; fileId: string; name: string; kind: string; size: number; createdAt: string };

/** Record-page widget (custom widget name `documents`): generate PDFs, file them, send for signature, track proposals. */
export function DocumentsWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('documents');
  const qc = useQueryClient();
  const tenant = getTenant();
  const [format, setFormat] = useState<'pdf' | 'docx'>('pdf');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const w = useTranslations('w24d');
  const canSend = useMyProfile().data?.permissionFlags.includes('ESIGN_SEND') ?? false;
  const [preview, setPreview] = useState(false);
  const [library, setLibrary] = useState(false);
  const [signFor, setSignFor] = useState<Item | null>(null);
  const [signer, setSigner] = useState({ name: '', email: '' });
  const emailBad = signer.email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signer.email.trim());

  const templates = useQuery({
    queryKey: qk(tenant, 'doc-templates', object),
    queryFn: async () => (await api.post<{ data: Template[] }>('/records/documentTemplate/query', { filter: { targetObject: { eq: object }, isActive: { eq: true } } })).data,
    enabled: !editing,
  });
  const items = useQuery({
    queryKey: qk(tenant, 'doc-items', object, recordId),
    queryFn: async () => (await api.get<{ data: Item[] }>('/documents/library/items', { query: { object, id: recordId } })).data,
    enabled: !editing,
  });
  const fail = (e: unknown) => notify.error(e, t('failed'));
  const generate = useMutation({
    mutationFn: () => api.post('/documents/generate', { templateId: templateId ?? templates.data?.[0]?.id, object, recordId, format }),
    onSuccess: () => { notify.success(t('generated')); void qc.invalidateQueries({ queryKey: qk(tenant, 'doc-items', object, recordId) }); },
    onError: fail,
  });
  const sendForSignature = useMutation({
    mutationFn: () => api.post('/esign/envelopes', { name: signFor!.name.replace(/\.pdf$/i, ''), source: { fileId: signFor!.fileId }, target: { object, id: recordId }, signers: [{ name: signer.name.trim(), email: signer.email.trim() }], send: true }),
    onSuccess: () => {
      notify.success(t('sent'));
      setSignFor(null);
      setSigner({ name: '', email: '' });
      void qc.invalidateQueries({ queryKey: qk(tenant, 'doc-items', object, recordId) });
      void qc.invalidateQueries({ queryKey: qk(tenant, 'envelopes', object, recordId) }); // the new request must show in the list below
    },
    onError: fail,
  });
  const download = async (id: string) => window.open((await api.get<{ data: { url: string } }>(`/documents/library/items/${id}/download`)).data.url, '_blank', 'noopener');

  if (editing) return <p className="p-3 text-fg-muted">{t('title')}</p>;
  if (items.isPending || templates.isPending) return <Skeleton className="m-3 h-24" />;
  return (
    <section className="flex flex-col gap-3 p-3" aria-label={t('title')}>
      {templates.data?.length ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('template')}>{(id) => <Select id={id} value={templateId ?? templates.data![0]!.id} onValueChange={setTemplateId} options={templates.data!.map((x) => ({ value: x.id, label: x.name }))} />}</Field>
          <Field label={t('format')}>{(id) => <Select id={id} value={format} onValueChange={(v) => setFormat(v as 'pdf' | 'docx')} options={[{ value: 'pdf', label: 'PDF' }, { value: 'docx', label: 'DOCX' }]} />}</Field>
          <Button variant="primary" leftIcon={<FileTextIcon size={14} />} loading={generate.isPending} onClick={() => generate.mutate()}>{t('generate')}</Button>
          <Button variant="secondary" onClick={() => setPreview(true)}>{w('docPreview.open')}</Button>
          <Button variant="secondary" onClick={() => setLibrary(true)}>{w('library.open')}</Button>
        </div>
      ) : (
        <Banner tone="info" title={t('noTemplates')} />
      )}
      {items.data?.length ? (
        <ul className="flex flex-col divide-y divide-border">
          {items.data.map((i) => (
            <li key={i.id} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate">{i.name}</span>
              <Tag color={i.kind === 'SIGNED' ? 'green' : 'gray'}>{t(`kind.${i.kind}`)}</Tag>
              <Button size="sm" variant="ghost" leftIcon={<FileDown size={14} />} onClick={() => void download(i.id)}>{t('download')}</Button>
              {i.name.toLowerCase().endsWith('.pdf') && i.kind === 'GENERATED' && <Button size="sm" leftIcon={<PenTool size={14} />} onClick={() => setSignFor(i)}>{t('sendForSignature')}</Button>}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t('empty')} />
      )}
      <EnvelopeList object={object} recordId={recordId} canSend={canSend} />
      {preview && templates.data?.length ? <DocumentPreviewDialog open templateId={templateId ?? templates.data[0]!.id} templateName={templates.data.find((x) => x.id === (templateId ?? templates.data![0]!.id))?.name ?? ''} object={object} recordId={recordId} onClose={() => setPreview(false)} /> : null}
      <DocumentLibrarySheet object={object} recordId={recordId} open={library} onClose={() => setLibrary(false)} />
      <Dialog
        open={!!signFor}
        onOpenChange={(o) => !o && setSignFor(null)}
        title={t('sendTitle')}
        closeLabel={t('close')}
        footer={<Button variant="primary" loading={sendForSignature.isPending} disabled={!signer.name.trim() || !signer.email.trim() || emailBad} onClick={() => sendForSignature.mutate()}>{t('send')}</Button>}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('signerName')}>{(id) => <Input id={id} value={signer.name} onChange={(e) => setSigner((s) => ({ ...s, name: e.target.value }))} />}</Field>
          <Field label={t('signerEmail')} error={emailBad ? t('signerEmailInvalid') : undefined}>{(id) => <Input id={id} type="email" value={signer.email} onChange={(e) => setSigner((s) => ({ ...s, email: e.target.value }))} />}</Field>
        </div>
      </Dialog>
    </section>
  );
}

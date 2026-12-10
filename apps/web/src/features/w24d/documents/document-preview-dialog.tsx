'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, EmptyState, Skeleton } from '@kasuwa/ui';
import { MonoChip } from '@/features/settings/integrations/intg-ui';
import { Seg } from '@/features/relay/relay-ui';
import { useDocumentPreview, useTemplateFields, useValidateTemplate, type RenderedBlock } from './use-document-preview';

function Block({ b }: { b: RenderedBlock }) {
  if (b.type === 'heading') return <h4 className={b.level === 1 ? 'm-0 text-xl font-semibold' : 'm-0 text-lg font-semibold'}>{b.text}</h4>;
  if (b.type === 'paragraph') return <p className={`m-0 text-[14px] ${b.bold ? 'font-semibold' : ''}`} style={{ textAlign: b.align }}>{b.text}</p>;
  if (b.type === 'pagebreak') return <hr className="border-divider" />;
  if (b.type === 'signature') return <div className="mt-4 flex w-64 flex-col gap-1"><span className="h-8 border-b border-slate-strong" /><span className="text-[12px] text-slate">{b.label}</span></div>;
  return (
    <table className="w-full border-collapse text-[13px]">
      <thead><tr>{b.columns.map((c) => <th key={c.header} className="border-b border-ring px-2 py-1.5 font-medium text-slate" style={{ textAlign: c.align }}>{c.header}</th>)}</tr></thead>
      <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((cell, j) => <td key={j} className="border-b border-divider px-2 py-1.5 tabular-nums" style={{ textAlign: b.columns[j]?.align }}>{cell}</td>)}</tr>)}</tbody>
      {b.footer.length ? <tfoot>{b.footer.map((f) => <tr key={f.label}><td className="px-2 py-1.5 font-semibold" colSpan={Math.max(1, b.columns.length - 1)}>{f.label}</td><td className="px-2 py-1.5 text-right font-semibold tabular-nums">{f.value}</td></tr>)}</tfoot> : null}
    </table>
  );
}

/** Live preview of a template with this record's values, plus the template's merge fields and a check that the template is sound. */
export function DocumentPreviewDialog({ templateId, templateName, object, recordId, open, onClose }: { templateId: string; templateName: string; object: string; recordId: string; open: boolean; onClose: () => void }) {
  const t = useTranslations('w24d.docPreview');
  const [tab, setTab] = useState<'preview' | 'fields'>('preview');
  const preview = useDocumentPreview(templateId, object, recordId);
  const fields = useTemplateFields(templateId);
  const check = useValidateTemplate(templateId);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} size="lg" title={t('title', { name: templateName })} description={t('lead')} closeLabel={t('close')} footer={<Button variant="ghost" onClick={onClose}>{t('close')}</Button>}>
      <div className="flex flex-col gap-3">
        <Seg label={t('view')} value={tab} onChange={setTab} options={[{ value: 'preview', label: t('tabPreview') }, { value: 'fields', label: t('tabFields', { n: fields.data?.fields.length ?? 0 }) }]} />
        {tab === 'preview' ? (
          <>
            {preview.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
            {preview.isLoading ? <Skeleton className="h-64 w-full" /> : null}
            {preview.data?.missing.length ? <Banner tone="warning" title={t('missing', { n: preview.data.missing.length })}>{preview.data.missing.join(', ')}</Banner> : null}
            {preview.data && !preview.data.blocks.length ? <EmptyState title={t('emptyTemplate')} description={t('emptyTemplateHint')} /> : null}
            {preview.data?.blocks.length ? (
              <article aria-label={t('page')} className="flex flex-col gap-3 rounded-card bg-surface p-8 shadow-[0_0_0_1px_var(--k-ring)]">
                {preview.data.blocks.map((b, i) => <Block key={i} b={b} />)}
              </article>
            ) : null}
          </>
        ) : (
          <div className="flex flex-col gap-3">
            {fields.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
            {fields.isLoading ? <Skeleton className="h-20 w-full" /> : null}
            {fields.data ? (
              <>
                <p className="m-0 text-[13px] text-slate">{fields.data.targetObject ? t('fieldsFor', { object: fields.data.targetObject }) : t('fieldsAny')}</p>
                <div className="flex flex-wrap gap-1.5">{fields.data.fields.map((f) => <MonoChip key={f}>{`{{${f}}}`}</MonoChip>)}</div>
                {!fields.data.fields.length ? <p className="m-0 text-[13px] text-slate">{t('noFields')}</p> : null}
              </>
            ) : null}
            <div className="flex items-center gap-3 border-t border-divider pt-3">
              <Button variant="secondary" loading={check.isPending} onClick={() => check.mutate()}>{t('validate')}</Button>
              {check.data ? <span role="status" className="text-[13px] text-jade-text">{t('valid', { fields: check.data.fields.length, blocks: check.data.blocks })}</span> : null}
              {check.error ? <span role="alert" className="text-[13px] text-status-critical-text">{t('invalid')}</span> : null}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

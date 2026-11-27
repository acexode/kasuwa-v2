'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from '@/features/marketing/chrome';
import { useMkAction, useRecords } from '@/features/marketing/hooks';
import { slugify } from './forms-page';

export type Block = { type: 'hero'; heading?: string; subheading?: string; ctaText?: string; ctaHref?: string } | { type: 'text'; body?: string } | { type: 'image'; url?: string; alt?: string } | { type: 'form' };
type Page = { id: string; name: string; slug: string; title: string; status: string; blocks: Block[]; formId: string | null; viewCount: number };
const BLOCKS = ['hero', 'text', 'image', 'form'] as const;

/** Only http(s) and site-relative URLs may be used for images and buttons (mirrors what the server renders). */
export const safeHref = (u?: string): string => (u && /^(https?:\/\/|\/)/i.test(u.trim()) ? u.trim() : '');

function BlockEditor({ b, onChange, onRemove }: { b: Block; onChange: (b: Block) => void; onRemove: () => void }) {
  const t = useTranslations('forms');
  return (
    <div className="flex flex-col gap-2 rounded border border-border p-3">
      <div className="flex items-center gap-2"><Tag>{t(`block.${b.type}`)}</Tag><Button size="sm" variant="ghost" className="ml-auto" onClick={onRemove}>{t('removeBlock')}</Button></div>
      {b.type === 'hero' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('heading')}>{(id) => <Input id={id} value={b.heading ?? ''} onChange={(e) => onChange({ ...b, heading: e.target.value })} />}</Field>
          <Field label={t('subheading')}>{(id) => <Input id={id} value={b.subheading ?? ''} onChange={(e) => onChange({ ...b, subheading: e.target.value })} />}</Field>
          <Field label={t('ctaText')}>{(id) => <Input id={id} value={b.ctaText ?? ''} onChange={(e) => onChange({ ...b, ctaText: e.target.value })} />}</Field>
          <Field label={t('ctaHref')}>{(id) => <Input id={id} value={b.ctaHref ?? ''} onChange={(e) => onChange({ ...b, ctaHref: e.target.value })} />}</Field>
        </div>
      )}
      {b.type === 'text' && <Field label={t('body')}>{(id) => <Textarea id={id} rows={4} value={b.body ?? ''} onChange={(e) => onChange({ ...b, body: e.target.value })} />}</Field>}
      {b.type === 'image' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('imageUrl')}>{(id) => <Input id={id} value={b.url ?? ''} onChange={(e) => onChange({ ...b, url: e.target.value })} />}</Field>
          <Field label={t('imageAlt')}>{(id) => <Input id={id} value={b.alt ?? ''} onChange={(e) => onChange({ ...b, alt: e.target.value })} />}</Field>
        </div>
      )}
      {b.type === 'form' && <p className="text-sm text-fg-muted">{t('formBlockNote')}</p>}
    </div>
  );
}

/** Plain preview of the blocks (text is shown as text, never as HTML). */
export function PagePreview({ title, blocks }: { title: string; blocks: Block[] }) {
  const t = useTranslations('forms');
  return (
    <div className="flex flex-col gap-4 rounded border border-border bg-surface p-4" aria-label={t('preview')}>
      <p className="text-xs text-fg-muted">{title}</p>
      {blocks.map((b, i) => {
        if (b.type === 'hero') return <section key={i}><h2 className="text-xl font-semibold">{b.heading}</h2>{b.subheading && <p>{b.subheading}</p>}{b.ctaText && safeHref(b.ctaHref) && <span className="mt-2 inline-block rounded bg-primary px-3 py-1 text-fg-on-primary">{b.ctaText}</span>}</section>;
        if (b.type === 'text') return <section key={i}>{String(b.body ?? '').split(/\n{2,}/).map((p, j) => <p key={j} className="whitespace-pre-line">{p}</p>)}</section>;
        if (b.type === 'image') return safeHref(b.url) ? <img key={i} src={safeHref(b.url)} alt={b.alt ?? ''} className="max-w-full" /> : null;
        return <div key={i} className="rounded border border-dashed border-border p-3 text-sm text-fg-muted">{t('formPlaceholder')}</div>;
      })}
    </div>
  );
}

export function LandingPagesPage() {
  const t = useTranslations('forms');
  const pages = useRecords<Page>('landingPage');
  const forms = useRecords<{ name: string; status: string }>('marketingForm');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [formId, setFormId] = useState<string | undefined>();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const reset = () => { setEditing(null); setName(''); setSlug(''); setTitle(''); setFormId(undefined); setBlocks([]); };
  const save = useMkAction(() => api[editing ? 'patch' : 'post'](editing ? `/records/landingPage/${editing}` : '/records/landingPage', { name, slug, title: title || name, formId: formId ?? null, blocks }), { success: t('pageSaved'), onDone: reset });
  const setStatus = useMkAction(({ id, status }: { id: string; status: string }) => api.patch(`/records/landingPage/${id}`, { status }), { success: t('pageUpdated') });
  const load = (p: Page) => { setEditing(p.id); setName(p.name); setSlug(p.slug); setTitle(p.title); setFormId(p.formId ?? undefined); setBlocks(p.blocks ?? []); };

  return (
    <MarketingFrame title={t('pagesTitle')} section="pages">
      <p className="text-sm text-fg-muted">{t('pagesIntro')}</p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{editing ? t('editPage') : t('newPage')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => { setName(e.target.value); if (!editing) setSlug(slugify(e.target.value)); }} />}</Field>
          <Field label={t('slug')}>{(id) => <Input id={id} value={slug} onChange={(e) => setSlug(e.target.value)} />}</Field>
          <Field label={t('pageTitle')}>{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        </div>
        <Field label={t('pageForm')}>{(id) => <Select id={id} value={formId} placeholder={t('noForm')} onValueChange={setFormId} options={(forms.data ?? []).filter((f) => f.status === 'published').map((f) => ({ value: f.id, label: f.name }))} />}</Field>
        {blocks.map((b, i) => <BlockEditor key={i} b={b} onChange={(x) => setBlocks(blocks.map((y, j) => (j === i ? x : y)))} onRemove={() => setBlocks(blocks.filter((_, j) => j !== i))} />)}
        <div className="flex flex-wrap gap-2">{BLOCKS.map((k) => <Button key={k} size="sm" onClick={() => setBlocks([...blocks, { type: k }])}>{t('addBlock', { block: t(`block.${k}`) })}</Button>)}</div>
        {blocks.length > 0 && <PagePreview title={title || name} blocks={blocks} />}
        <div className="flex gap-2"><Button variant="primary" disabled={!name.trim() || !slug.trim()} onClick={() => save.mutate(undefined)}>{t('save')}</Button>{editing && <Button variant="ghost" onClick={reset}>{t('cancel')}</Button>}</div>
      </Card>
      {pages.isLoading ? <Skeleton className="h-24" /> : pages.data?.map((p) => (
        <Card key={p.id} className="flex flex-wrap items-center gap-2">
          <strong>{p.name}</strong><Tag color={p.status === 'published' ? 'green' : 'gray'}>{t(`status.${p.status}`)}</Tag>
          <span className="text-sm text-fg-muted">{t('views', { count: p.viewCount })}</span>
          <span className="ml-auto flex gap-2">
            <Button size="sm" onClick={() => load(p)}>{t('edit')}</Button>
            <Button size="sm" variant={p.status === 'published' ? 'ghost' : 'primary'} onClick={() => setStatus.mutate({ id: p.id, status: p.status === 'published' ? 'draft' : 'published' })}>{p.status === 'published' ? t('unpublish') : t('publish')}</Button>
          </span>
        </Card>
      ))}
    </MarketingFrame>
  );
}

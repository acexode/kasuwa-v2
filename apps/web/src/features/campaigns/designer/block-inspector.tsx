'use client';

import type { Editor } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { DynamicRule, FIELD_OPS, SOCIAL_NETWORKS, type Block, type Design } from '@kasuwa/shared';
import { Button, Field, Input, Select, SegmentedControl, Textarea } from '@kasuwa/ui';
import { RichEditor } from '@/features/activities/rich-editor-lazy';
import { hexOk, updateBlock } from './model';

export type SegmentOption = { id: string; name: string };

/** Fields a "show if" rule can test: the merge fields people see in the editor hint. */
export const RULE_FIELDS = ['person.name.firstName', 'person.name.lastName', 'person.jobTitle', 'person.city', 'company.name', 'email'] as const;
const noMembers = async () => [];
const ALIGN = ['left', 'center', 'right'] as const;

type Props = { design: Design; onChange: (d: Design) => void; block: Block | null; segments: SegmentOption[] };

export function BlockInspector({ design, onChange, block, segments }: Props) {
  const t = useTranslations('emailComposer.designer');
  if (!block) return <PageSettings design={design} onChange={onChange} />;
  const patch = (p: Record<string, unknown>) => onChange(updateBlock(design, block.id, p as Partial<Block>));
  return (
    <div className="flex flex-col gap-3" data-testid="inspector">
      <h3 className="text-md font-semibold">{t(`blocks.${block.type}`)}</h3>
      {block.type === 'text' ? <TextEditor key={block.id} html={block.html} onHtml={(html) => patch({ html })} label={t('blocks.text')} /> : null}
      {block.type === 'image' ? (
        <>
          <Field label={t('imageUrl')} hint={t('imageUrlHint')}>{(id) => <Input id={id} value={block.src} placeholder="https://" onChange={(e) => patch({ src: e.target.value })} />}</Field>
          <Field label={t('alt')} hint={t('altHint')}>{(id) => <Input id={id} value={block.alt} onChange={(e) => patch({ alt: e.target.value })} />}</Field>
          <Field label={t('linkTo')}>{(id) => <Input id={id} value={block.href ?? ''} placeholder="https://" onChange={(e) => patch({ href: e.target.value || undefined })} />}</Field>
          <Field label={t('width')}>{(id) => <Input id={id} type="number" min={16} max={1200} value={block.width ?? ''} onChange={(e) => patch({ width: e.target.value ? Number(e.target.value) : undefined })} />}</Field>
        </>
      ) : null}
      {block.type === 'button' ? (
        <>
          <Field label={t('label')}>{(id) => <Input id={id} value={block.label} onChange={(e) => patch({ label: e.target.value })} />}</Field>
          <Field label={t('url')}>{(id) => <Input id={id} value={block.href} placeholder="https://" onChange={(e) => patch({ href: e.target.value })} />}</Field>
          <Hex label={t('background')} value={block.background} onChange={(v) => patch({ background: v })} />
          <Hex label={t('textColour')} value={block.color} onChange={(v) => patch({ color: v })} />
        </>
      ) : null}
      {block.type === 'divider' ? <Hex label={t('colour')} value={block.color} onChange={(v) => patch({ color: v })} /> : null}
      {block.type === 'spacer' ? <Field label={t('height')}>{(id) => <Input id={id} type="number" min={4} max={200} value={block.height} onChange={(e) => patch({ height: Math.max(4, Math.min(200, Number(e.target.value) || 24)) })} />}</Field> : null}
      {block.type === 'social' ? (
        <div className="flex flex-col gap-2">
          {block.items.map((it, i) => (
            <div key={i} className="flex items-end gap-1">
              <Field label={t('network')} className="w-28">{(id) => <Select id={id} value={it.network} onValueChange={(v) => patch({ items: block.items.map((x, j) => (j === i ? { ...x, network: v } : x)) })} options={SOCIAL_NETWORKS.map((n) => ({ value: n, label: t(`networks.${n}`) }))} />}</Field>
              <Field label={t('url')} className="min-w-0 flex-1">{(id) => <Input id={id} value={it.url} placeholder="https://" onChange={(e) => patch({ items: block.items.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />}</Field>
              <Button size="sm" variant="ghost" aria-label={t('removeItem')} onClick={() => patch({ items: block.items.filter((_, j) => j !== i) })}>–</Button>
            </div>
          ))}
          {block.items.length < 8 ? <Button size="sm" onClick={() => patch({ items: [...block.items, { network: 'website', url: 'https://' }] })}>{t('addItem')}</Button> : null}
        </div>
      ) : null}
      {block.type === 'footer' ? (
        <>
          <Field label={t('footerText')} hint={t('footerHint')}>{(id) => <Textarea id={id} rows={3} value={block.text} onChange={(e) => patch({ text: e.target.value })} />}</Field>
          <Field label={t('unsubscribeLabel')}>{(id) => <Input id={id} value={block.unsubscribeLabel} onChange={(e) => patch({ unsubscribeLabel: e.target.value })} />}</Field>
        </>
      ) : null}
      {block.type === 'html' ? <Field label={t('htmlCode')} hint={t('htmlHint')}>{(id) => <Textarea id={id} rows={8} className="font-mono text-xs" value={block.code} onChange={(e) => patch({ code: e.target.value })} />}</Field> : null}
      {block.type === 'columns' ? (
        <Field label={t('columnCount')}>
          {() => (
            <SegmentedControl
              aria-label={t('columnCount')}
              value={String(block.columns.length)}
              onValueChange={(v) => {
                const n = Number(v);
                const cols = block.columns.slice(0, n);
                // Dropping a column keeps its blocks: they move to the last one left.
                for (const lost of block.columns.slice(n)) cols[n - 1] = [...cols[n - 1]!, ...lost];
                while (cols.length < n) cols.push([]);
                patch({ columns: cols });
              }}
              options={[{ value: '2', label: '2' }, { value: '3', label: '3' }]}
            />
          )}
        </Field>
      ) : null}
      {block.type === 'text' || block.type === 'image' || block.type === 'button' || block.type === 'social' ? (
        <Field label={t('align')}>{() => <SegmentedControl aria-label={t('align')} value={('align' in block && block.align) || (block.type === 'text' ? 'left' : 'center')} onValueChange={(v) => patch({ align: v })} options={ALIGN.map((a) => ({ value: a, label: t(`aligns.${a}`) }))} />}</Field>
      ) : null}
      <RuleEditor key={`${block.id}:rule`} rule={block.rule} segments={segments} onChange={(rule) => patch({ rule })} />
    </div>
  );
}

function PageSettings({ design, onChange }: { design: Design; onChange: (d: Design) => void }) {
  const t = useTranslations('emailComposer.designer');
  const s = design.settings;
  const set = (p: Partial<Design['settings']>) => onChange({ ...design, settings: { ...s, ...p } });
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-md font-semibold">{t('pageSettings')}</h3>
      <p className="text-sm text-fg-muted">{t('pickBlock')}</p>
      <Field label={t('contentWidth')}>{(id) => <Input id={id} type="number" min={320} max={700} value={s.width} onChange={(e) => set({ width: Math.max(320, Math.min(700, Number(e.target.value) || 600)) })} />}</Field>
      <Hex label={t('pageBackground')} value={s.background} onChange={(v) => set({ background: v })} />
      <Hex label={t('contentBackground')} value={s.contentBackground} onChange={(v) => set({ contentBackground: v })} />
      <Hex label={t('textColour')} value={s.textColor} onChange={(v) => set({ textColor: v })} />
      <Hex label={t('linkColour')} value={s.linkColor} onChange={(v) => set({ linkColor: v })} />
      <Field label={t('font')}>{(id) => (
        <Select id={id} value={s.fontFamily} onValueChange={(v) => set({ fontFamily: v })} options={[
          { value: 'Arial, Helvetica, sans-serif', label: 'Arial' }, { value: 'Georgia, "Times New Roman", serif', label: 'Georgia' },
          { value: 'Verdana, Geneva, sans-serif', label: 'Verdana' }, { value: '"Trebuchet MS", Helvetica, sans-serif', label: 'Trebuchet' }, { value: '"Courier New", monospace', label: 'Courier' },
        ]} />
      )}</Field>
      <p className="text-xs text-fg-muted">{t('fontNote')}</p>
    </div>
  );
}

/** Hex colour field: email clients need a literal colour, so this is a text field with a live swatch. Only valid colours reach the design. */
function Hex({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
    return (
    <Field label={label}>
      {(id) => (
        <div className="flex items-center gap-2">
          <span aria-hidden className="size-8 shrink-0 rounded border border-border" style={{ background: hexOk(value) ? value : 'transparent' }} />
          <Input
            id={id}
            value={draft}
            maxLength={7}
            aria-invalid={!hexOk(draft)}
            onChange={(e) => {
              const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
              setDraft(v);
              if (hexOk(v)) onChange(v.toUpperCase());
            }}
            onBlur={() => setDraft(value)}
          />
        </div>
      )}
    </Field>
  );
}

function TextEditor({ html, onHtml, label }: { html: string; onHtml: (h: string) => void; label: string }) {
  const editor = useRef<Editor | null>(null);
  const ready = useCallback((e: Editor) => {
    if (editor.current === e) return;
    editor.current = e;
    e.commands.setContent(html, { emitUpdate: false });
  }, []); // seeded once per block: the parent keys this component by block id
  return <RichEditor value={null} ariaLabel={label} allowImages={false} searchMembersFn={noMembers} onEditorReady={ready} onChange={() => { if (editor.current) onHtml(editor.current.getHTML()); }} />;
}

/** "Show this block to…": everyone, people in a segment (or not in it), or people whose field matches. */
export function RuleEditor({ rule, segments, onChange }: { rule: DynamicRule | undefined; segments: SegmentOption[]; onChange: (r: DynamicRule | undefined) => void }) {
  const t = useTranslations('emailComposer.designer');
  const kind = rule?.kind ?? 'always';
  return (
    <fieldset className="flex flex-col gap-2 rounded border border-border p-2">
      <legend className="px-1 text-sm font-medium">{t('showTo')}</legend>
      <Select
        aria-label={t('showTo')}
        value={kind}
        onValueChange={(v) => {
          if (v === 'always') onChange(undefined);
          else if (v === 'segment') onChange({ kind: 'segment', segmentId: segments[0]?.id ?? '' } as DynamicRule);
          else onChange({ kind: 'field', field: 'person.city', op: 'eq', value: '' });
        }}
        options={[{ value: 'always', label: t('ruleAlways') }, { value: 'segment', label: t('ruleSegment') }, { value: 'field', label: t('ruleField') }]}
      />
      {rule?.kind === 'segment' ? (
        <>
          <Select aria-label={t('segment')} value={rule.segmentId} placeholder={t('pickSegment')} onValueChange={(v) => onChange({ ...rule, segmentId: v })} options={segments.map((s) => ({ value: s.id, label: s.name }))} />
          <Select aria-label={t('membership')} value={rule.negate ? 'out' : 'in'} onValueChange={(v) => onChange({ ...rule, negate: v === 'out' })} options={[{ value: 'in', label: t('inSegment') }, { value: 'out', label: t('notInSegment') }]} />
        </>
      ) : null}
      {rule?.kind === 'field' ? (
        <>
          <Select aria-label={t('field')} value={rule.field} onValueChange={(v) => onChange({ ...rule, field: v })} options={RULE_FIELDS.map((f) => ({ value: f, label: t(`ruleFields.${f.replace(/\./g, '_')}`) }))} />
          <Select aria-label={t('operator')} value={rule.op} onValueChange={(v) => onChange({ ...rule, op: v as (typeof FIELD_OPS)[number] })} options={FIELD_OPS.map((o) => ({ value: o, label: t(`ops.${o}`) }))} />
          {rule.op !== 'empty' && rule.op !== 'notEmpty' ? <Input aria-label={t('value')} value={rule.value ?? ''} onChange={(e) => onChange({ ...rule, value: e.target.value })} /> : null}
        </>
      ) : null}
      {rule ? <p className="text-xs text-fg-muted">{t('ruleNote')}</p> : null}
    </fieldset>
  );
}

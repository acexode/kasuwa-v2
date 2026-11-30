'use client';

import type { ReactNode } from 'react';
import { Badge, Banner, Button, Card, Input, ProgressBar, Separator, Tag, type BadgeProps, type TagProps } from '@kasuwa/ui';
import { UI_FN_KEY, type UiTree } from './ui-tree';

export type Dispatch = (handlerId: string, payload?: unknown) => void;

const gap = ['gap-0', 'gap-1', 'gap-2', 'gap-3', 'gap-4', 'gap-5', 'gap-6', 'gap-7', 'gap-8'];
const align = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' } as const;
const tone = { default: '', muted: 'text-fg-muted', danger: 'text-danger', success: 'text-success' } as const;
const weight = { normal: 'font-normal', medium: 'font-medium', bold: 'font-semibold' } as const;
const headingClass = { 1: 'text-xl font-semibold', 2: 'text-lg font-semibold', 3: 'text-base font-semibold' } as const;

const handlerOf = (v: unknown): string | null =>
  typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>)[UI_FN_KEY] === 'string' ? ((v as Record<string, unknown>)[UI_FN_KEY] as string) : null;

const text = (children: (UiTree | string)[]) => children.filter((c): c is string => typeof c === 'string').join('');

/** Draws a validated tree with design-system components. Unknown tags cannot reach here (validated first). */
export function renderTree(node: UiTree | string, dispatch: Dispatch, key?: string | number): ReactNode {
  if (typeof node === 'string') return node;
  const p = node.props;
  const kids = () => node.children.map((c, i) => renderTree(c, dispatch, i));
  switch (node.tag) {
    case 'stack':
      return (
        <div key={key} className={['flex', p.direction === 'row' ? 'flex-row' : 'flex-col', gap[(p.gap as number | undefined) ?? 2], align[(p.align as keyof typeof align | undefined) ?? 'stretch'], p.wrap ? 'flex-wrap' : ''].join(' ')}>
          {kids()}
        </div>
      );
    case 'text':
      return <span key={key} className={[tone[(p.tone as keyof typeof tone | undefined) ?? 'default'], weight[(p.weight as keyof typeof weight | undefined) ?? 'normal']].join(' ')}>{text(node.children)}</span>;
    case 'heading': {
      const level = ((p.level as 1 | 2 | 3 | undefined) ?? 2);
      const Tag_ = (`h${level}` as 'h1' | 'h2' | 'h3');
      return <Tag_ key={key} className={headingClass[level]}>{text(node.children)}</Tag_>;
    }
    case 'button': {
      const h = handlerOf(p.onClick);
      return (
        <Button key={key} variant={p.variant as never} size={p.size as never} disabled={p.disabled === true} onClick={h ? () => dispatch(h) : undefined}>
          {text(node.children)}
        </Button>
      );
    }
    case 'badge': return <Badge key={key} tone={p.tone as BadgeProps['tone']}>{text(node.children)}</Badge>;
    case 'tag': return <Tag key={key} color={p.color as TagProps['color']}>{text(node.children)}</Tag>;
    case 'input': {
      const h = handlerOf(p.onChange);
      return (
        <Input
          key={key} aria-label={(p.label as string | undefined) ?? undefined} placeholder={p.placeholder as string | undefined} disabled={p.disabled === true}
          defaultValue={p.value as string | undefined} onChange={h ? (e) => dispatch(h, { value: e.target.value }) : undefined}
        />
      );
    }
    case 'card': return <Card key={key} className="flex flex-col gap-2 p-3">{kids()}</Card>;
    case 'separator': return <Separator key={key} />;
    case 'banner': return <Banner key={key} tone={p.tone as never} title={p.title as string | undefined}>{kids()}</Banner>;
    case 'progress': return <ProgressBar key={key} value={p.value as number} max={p.max as number | undefined} label={p.label as string | undefined} />;
    default: return null;
  }
}

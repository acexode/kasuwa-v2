/**
 * Authoring helpers for front components. They build a plain tree of allow-listed host components;
 * the host renders it with the design system. Handlers (onClick, onChange) stay inside the sandbox.
 */
export type UiChild = UiNode | string | null | false | undefined;
export type UiNode = { tag: string; props: Record<string, unknown>; children: (UiNode | string)[] };

export function h(tag: string, props: Record<string, unknown> = {}, ...children: UiChild[]): UiNode {
  const flat: (UiNode | string)[] = [];
  const push = (c: UiChild | UiChild[]) => {
    if (Array.isArray(c)) c.forEach(push);
    else if (c !== null && c !== undefined && c !== false) flat.push(c);
  };
  children.forEach(push);
  return { tag, props, children: flat };
}

type P<T> = T & Record<string, unknown>;
export const ui = {
  stack: (props: P<{ direction?: 'row' | 'column'; gap?: number; align?: 'start' | 'center' | 'end' | 'stretch'; wrap?: boolean }>, ...c: UiChild[]) => h('stack', props, ...c),
  text: (props: P<{ tone?: 'default' | 'muted' | 'danger' | 'success'; weight?: 'normal' | 'medium' | 'bold' }>, ...c: string[]) => h('text', props, ...c),
  heading: (props: P<{ level?: 1 | 2 | 3 }>, ...c: string[]) => h('heading', props, ...c),
  button: (props: P<{ variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent'; size?: 'sm' | 'md' | 'lg'; disabled?: boolean; onClick?: () => void }>, ...c: string[]) => h('button', props, ...c),
  badge: (props: P<{ tone?: 'neutral' | 'primary' | 'accent' | 'danger' }>, ...c: string[]) => h('badge', props, ...c),
  tag: (props: P<{ color?: 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'pink' | 'teal' | 'orange' | 'brown' }>, ...c: string[]) => h('tag', props, ...c),
  input: (props: P<{ value?: string; placeholder?: string; label?: string; disabled?: boolean; onChange?: (e: { value: string }) => void }>) => h('input', props),
  card: (...c: UiChild[]) => h('card', {}, ...c),
  separator: () => h('separator'),
  banner: (props: P<{ tone?: 'info' | 'success' | 'warning' | 'danger'; title?: string }>, ...c: UiChild[]) => h('banner', props, ...c),
  progress: (props: P<{ value: number; max?: number; label?: string }>) => h('progress', props),
};

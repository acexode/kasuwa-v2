import { createElement, type ComponentType, type SVGProps } from 'react';

export type KasuwaIconProps = {
  size?: number | string;
  strokeWidth?: number | string;
  className?: string;
  fill?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  'aria-label'?: string;
} & Omit<SVGProps<SVGSVGElement>, 'width' | 'height' | 'viewBox' | 'strokeWidth' | 'fill' | 'ref'>;

export type IconSpec = {
  viewBox: string;
  strokeWidth?: number;
  fill?: string;
  strokeLinecap?: 'round' | 'butt' | 'square';
  strokeLinejoin?: 'round' | 'miter' | 'bevel';
  /** The design fills this one conditionally (e.g. a favourited star); the caller passes `fill`. */
  dataFill?: boolean;
  shapes: ReadonlyArray<readonly [string, Record<string, string>]>;
};

export type IconComponent = ComponentType<KasuwaIconProps>;
type IconFn = {
  (props: KasuwaIconProps): ReturnType<typeof createElement>;
  displayName?: string;
};

const camel = (k: string) => k.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** Keeps the design's viewBox, stroke width and caps; colour is always `currentColor`. */
export const createIcon = (name: string, spec: IconSpec): IconComponent => {
  const Icon: IconFn = ({ size = 16, strokeWidth, fill, className, 'aria-hidden': ariaHidden, 'aria-label': ariaLabel, ...rest }) =>
    createElement(
      'svg',
      {
        ...rest,
        width: size,
        height: size,
        viewBox: spec.viewBox,
        fill: fill ?? spec.fill ?? 'none',
        stroke: 'currentColor',
        strokeWidth: strokeWidth ?? spec.strokeWidth,
        strokeLinecap: spec.strokeLinecap,
        strokeLinejoin: spec.strokeLinejoin,
        className,
        // Decorative unless the caller labels it.
        'aria-hidden': ariaLabel ? undefined : (ariaHidden ?? true),
        'aria-label': ariaLabel,
        role: rest.role ?? (ariaLabel ? 'img' : undefined),
        focusable: 'false',
      },
      spec.shapes.map(([tag, props], i) =>
        createElement(tag, { key: i, ...Object.fromEntries(Object.entries(props).map(([k, v]) => [camel(k), v === 'currentColor' ? 'currentColor' : v])) }),
      ),
    );
  Icon.displayName = `Icon(${name})`;
  return Icon;
};

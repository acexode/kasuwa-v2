/// <reference types="node" />
// Node types only here: the test reads the generated CSS from disk, but @kasuwa/ui is a browser package.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8');

function block(header: string): Record<string, string> {
  const start = css.indexOf(header);
  if (start < 0) throw new Error(`block not found: ${header}`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--k-([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

const themes = {
  light: block('[data-theme="light"] {'),
  dark: block(':root[data-theme="dark"], [data-theme="dark"] {'),
};

function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// [foreground, background, minimum ratio]. Disabled text is a UI-only 3:1 use per the spec.
const AA = 4.5;
const pairs: Array<[string, string, number]> = [];
for (const fg of ['ink', 'slate', 'slate-strong']) for (const bg of ['surface', 'canvas']) pairs.push([fg, bg, AA]);
pairs.push(['jade-text', 'surface', AA], ['champagne-text', 'surface', AA], ['rail-text', 'rail', AA], ['rail-label', 'rail', AA]);
pairs.push(['money-pos', 'surface', AA], ['money-neg', 'surface', AA], ['text-disabled', 'surface', 3]);
for (const t of ['stone', 'sky', 'denim', 'iris', 'plum', 'rose', 'clay', 'moss', 'jade', 'champagne']) pairs.push([`tag-${t}-fg`, `tag-${t}-bg`, AA]);

describe('token contrast (WCAG AA)', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const [fg, bg, min] of pairs) {
      it(`${theme}: ${fg} on ${bg} >= ${min}`, () => {
        const t = themes[theme];
        expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(min);
      });
    }
  }
});

describe('token coverage', () => {
  it('every legacy tag colour name still resolves to a Relay tag', () => {
    for (const c of ['gray', 'green', 'amber', 'red', 'blue', 'purple', 'pink', 'teal', 'orange', 'brown']) {
      for (const theme of ['light', 'dark'] as const) {
        expect(themes[theme][`tag-${c}-bg`]).toMatch(/^var\(--k-tag-[a-z]+-bg\)$/);
      }
    }
  });
  it('defines the density variants', () => {
    for (const d of ['default', 'compact', 'comfortable']) expect(css).toContain(`[data-density="${d}"]`);
  });
});

describe('motion tokens', () => {
  const theme = readFileSync(join(__dirname, 'theme.css'), 'utf8');
  it('defines the catalogue durations, exits at 0.8x and the loop speeds', () => {
    const m = block(':root');
    expect(m['dur-micro']).toBe('120ms');
    expect(m['dur-micro-exit']).toBe('96ms');
    expect(m['dur-component-exit']).toBe('144ms');
    expect(m['dur-page-exit']).toBe('192ms');
    expect(m['skeleton-duration']).toBe('1.4s');
    expect(m['dur-spin']).toBe('0.8s');
    expect(m['live-hold']).toBe('2s');
  });
  it('turns loops and shimmer off under reduced motion', () => {
    const rm = theme.slice(theme.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(rm).toContain('.k-skeleton { animation: none');
    expect(rm).toContain('.k-spin');
    expect(rm).toContain('.k-caret');
  });
});

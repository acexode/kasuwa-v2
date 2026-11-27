import { renderToStaticMarkup } from 'react-dom/server';
import type { IconComponent } from '@kasuwa/ui';

const SIZE = 32;

/** Rasterise an icon to a 32px ink mask (1 where there is ink). Used to compare how icons look, not how they are coded. */
export async function inkOf(Icon: IconComponent): Promise<Uint8Array> {
  const sharp = (await import('sharp')).default;
  const raw = renderToStaticMarkup(<Icon size={SIZE} />).replace(/currentColor/g, '#000');
  const svg = raw.includes('xmlns=') ? raw : raw.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  const { data } = await sharp(Buffer.from(svg), { density: 72 }).flatten({ background: '#fff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return Uint8Array.from(data, (v) => (v < 160 ? 1 : 0));
}

/** Intersection over union of two ink masks. */
export function overlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    both += x & y;
    either += x | y;
  }
  return both / either;
}

/** Every pair of marks whose overlap exceeds `max`, as readable strings. */
export function similarPairs(items: { id: string; ink: Uint8Array }[], max: number): string[] {
  const out: string[] = [];
  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length; b++) {
      const o = overlap(items[a]!.ink, items[b]!.ink);
      if (o > max) out.push(`${items[a]!.id} ~ ${items[b]!.id}: ${o.toFixed(2)}`);
    }
  }
  return out;
}

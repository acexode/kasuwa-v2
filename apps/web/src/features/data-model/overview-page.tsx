'use client';

import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AbTestsIcon, Banner, ChevronDownIcon, DropdownMenu, OpenFullPageIcon, PlusIcon, Skeleton, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { FilterChip, Seg, relChip } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import type { AdminObject } from './admin-model';
import { FOLDED_AREAS, OPEN_AREAS, ObjectTile, areaOf, fmt, useObjectStats, type Area } from './data-ui';
import { useAdminObjects } from './objects-admin-page';

export type Edge = { from: string; to: string; field: string };

/** One edge per active RELATION field whose target is another listed object (self relations are drawn as a label only). */
export function relationEdges(objects: AdminObject[]): Edge[] {
  const names = new Set(objects.map((o) => o.apiName));
  const out: Edge[] = [];
  for (const o of objects) {
    for (const f of o.fields) {
      const target = f.relation?.targetObject;
      if (f.isActive && f.type === 'RELATION' && target && names.has(target) && target !== o.apiName) out.push({ from: o.apiName, to: target, field: f.label });
    }
  }
  return out;
}

const COLS = 4;
const W = 168;
const H = 56;
const GX = 56;
const GY = 48;

/** Box centres on a grid, row by row. Kept for callers that want a plain grid. */
export function layoutBoxes(names: string[]): Map<string, { x: number; y: number }> {
  return new Map(names.map((n, i) => [n, { x: (i % COLS) * (W + GX) + W / 2, y: Math.floor(i / COLS) * (H + GY) + H / 2 }]));
}

type M2M = { junction: string; source: string; target: string };
export type Link = { a: string; b: string; kind: 'many-to-one' | 'one-to-many' | 'many-to-many' | 'both'; count: number };

/** One link per pair of objects. `many-to-one` reads from `a` to `b` (a holds the lookup); both ways or a junction collapse to one label. */
export function buildLinks(objects: AdminObject[], m2m: M2M[] = []): Link[] {
  const map = new Map<string, { a: string; b: string; ab: number; ba: number; mm: boolean }>();
  const key = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const slot = (x: string, y: string) => {
    const k = key(x, y);
    if (!map.has(k)) map.set(k, { a: x < y ? x : y, b: x < y ? y : x, ab: 0, ba: 0, mm: false });
    return map.get(k)!;
  };
  for (const e of relationEdges(objects)) {
    const s = slot(e.from, e.to);
    if (e.from === s.a) s.ab += 1; else s.ba += 1;
  }
  const names = new Set(objects.map((o) => o.apiName));
  for (const m of m2m) if (names.has(m.source) && names.has(m.target) && m.source !== m.target) slot(m.source, m.target).mm = true;
  return [...map.values()].map((s) => ({ a: s.a, b: s.b, count: s.ab + s.ba + (s.mm ? 1 : 0), kind: s.mm ? 'many-to-many' : s.ab && s.ba ? 'both' : s.ab ? 'many-to-one' : 'one-to-many' }));
}

/** The label of a link as seen from `from` (the end nearer the centre). */
export function linkLabelKey(l: Link, from: string): 'manyToOne' | 'oneToMany' | 'manyToMany' | 'both' {
  if (l.kind === 'many-to-many') return 'manyToMany';
  if (l.kind === 'both') return 'both';
  const fromIsA = from === l.a;
  // `many-to-one` means a holds the lookup to b: a is the "many" side.
  return (l.kind === 'many-to-one') === fromIsA ? 'manyToOne' : 'oneToMany';
}

/** Objects within `depth` steps of the centre (Infinity: every object the centre reaches), with their ring. */
export function reach(centre: string, links: Link[], depth: number): Map<string, number> {
  const ring = new Map<string, number>([[centre, 0]]);
  let frontier = [centre];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next: string[] = [];
    for (const n of frontier) {
      for (const l of links) {
        const other = l.a === n ? l.b : l.b === n ? l.a : null;
        if (other && !ring.has(other)) { ring.set(other, d); next.push(other); }
      }
    }
    frontier = next;
  }
  return ring;
}

export type Placed = { name: string; x: number; y: number; ring: number };

const NODE_GAP = 230;
/** Orbits a ring needs so neighbours stay one node-width apart on the ellipse. */
const orbitsFor = (n: number, rx: number, ry: number) => {
  const perimeter = 2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2);
  return Math.max(1, Math.ceil(n / Math.max(6, Math.floor(perimeter / NODE_GAP))));
};

/** Rings of nodes around the centre; a crowded ring is spread over several nested orbits, and the canvas grows only past three. */
export function layoutRings(ring: Map<string, number>): { nodes: Placed[]; width: number; height: number } {
  const maxRing = Math.max(0, ...ring.values());
  const byRing: string[][] = Array.from({ length: maxRing + 1 }, () => []);
  for (const [n, r] of ring) byRing[r]!.push(n);
  const probe = orbitsFor(Math.max(1, ...byRing.slice(1).map((r) => r.length)), 470, 300);
  const grow = Math.max(1, probe / 3);
  const width = Math.round(1080 * grow);
  const height = Math.round(760 * grow);
  const cx = width / 2;
  const cy = height / 2;
  const nodes: Placed[] = [{ name: byRing[0]![0]!, x: cx, y: cy, ring: 0 }];
  for (let r = 1; r <= maxRing; r++) {
    const list = byRing[r]!;
    const rx = (width / 2 - 140) * (r / maxRing);
    const ry = (height / 2 - 80) * (r / maxRing);
    const orbits = orbitsFor(list.length, rx, ry);
    const counts = Array.from({ length: orbits }, (_, o) => list.filter((_, i) => i % orbits === o).length);
    list.forEach((name, i) => {
      const o = i % orbits;
      const k = Math.floor(i / orbits);
      const scale = Math.max(0.4, 1 - o * (orbits > 2 ? 0.2 : 0.3));
      const a = -Math.PI / 2 + (2 * Math.PI * k) / counts[o]! + (o % 2 ? Math.PI / counts[o]! : 0);
      nodes.push({ name, x: cx + rx * scale * Math.cos(a), y: cy + ry * scale * Math.sin(a), ring: r });
    });
  }
  return { nodes, width, height };
}

/** A standalone SVG of the diagram for the PNG export (the on-screen nodes are HTML, so this redraws them). */
export function diagramSvg(nodes: Placed[], lines: { a: string; b: string }[], labels: Map<string, string>, width: number, height: number, ink: { line: string; fill: string; stroke: string; text: string; accent: string }): string {
  const at = new Map(nodes.map((n) => [n.name, n]));
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const ls = lines.map((l) => { const p = at.get(l.a)!; const q = at.get(l.b)!; return `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${ink.line}" stroke-width="1.5"/>`; }).join('');
  const ns = nodes.map((n) => `<rect x="${n.x - 100}" y="${n.y - 28}" width="200" height="56" rx="12" fill="${ink.fill}" stroke="${n.ring === 0 ? ink.accent : ink.stroke}" stroke-width="${n.ring === 0 ? 2 : 1}"/><text x="${n.x}" y="${n.y + 5}" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="14" font-weight="600" fill="${ink.text}">${esc(labels.get(n.name) ?? n.name)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${ink.fill}"/>${ls}${ns}</svg>`;
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

async function exportPng(svg: string, width: number, height: number, name: string) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('render')); img.src = url; });
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx?.scale(2, 2);
  ctx?.drawImage(img, 0, 0, width, height);
  URL.revokeObjectURL(url);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.png`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

/** Settings > Data model > Diagram: objects as boxes around the one you centre on, relation fields as lines. */
export function DataModelOverviewPage() {
  const t = useTranslations('dataSettings.diagram');
  const dm = useTranslations('dataSettings.model');
  const locale = useLocale();
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const q = useAdminObjects();
  const stats = useObjectStats();
  const m2m = useQuery({ queryKey: qk(getTenant(), 'metadata', 'many-to-many'), queryFn: async () => (await api.get<{ data: M2M[] }>('/metadata/many-to-many')).data });
  const [centre, setCentre] = useState('');
  const [steps, setSteps] = useState<'1' | '2' | 'all'>('1');
  const [area, setArea] = useState('');
  const [customOnly, setCustomOnly] = useState('');
  const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);

  const objects = useMemo(() => (q.data ?? []).filter((o) => o.isActive), [q.data]);
  const byName = useMemo(() => new Map(objects.map((o) => [o.apiName, o])), [objects]);
  const links = useMemo(() => buildLinks(objects, m2m.data), [objects, m2m.data]);
  const degree = (n: string) => links.filter((l) => l.a === n || l.b === n).length;
  const start = centre && byName.has(centre) ? centre : byName.has('opportunity') ? 'opportunity' : [...objects].sort((x, y) => degree(y.apiName) - degree(x.apiName))[0]?.apiName ?? '';
  const keep = (o: AdminObject) => o.apiName === start || ((!area || areaOf(o) === area) && (!customOnly || o.isCustom));
  const visibleNames = new Set(objects.filter(keep).map((o) => o.apiName));
  const visibleLinks = links.filter((l) => visibleNames.has(l.a) && visibleNames.has(l.b));
  const ring = useMemo(() => (start ? reach(start, visibleLinks, steps === 'all' ? Infinity : Number(steps)) : new Map<string, number>()), [start, visibleLinks, steps]);
  const { nodes, width, height } = useMemo(() => (ring.size ? layoutRings(ring) : { nodes: [] as Placed[], width: 1080, height: 760 }), [ring]);
  const at = new Map(nodes.map((n) => [n.name, n]));
  const shownLinks = visibleLinks.filter((l) => at.has(l.a) && at.has(l.b));
  const labelFor = (l: Link) => {
    const near = (at.get(l.a)?.ring ?? 0) <= (at.get(l.b)?.ring ?? 0) ? l.a : l.b;
    return t(`kinds.${linkLabelKey(l, near)}`) + (l.count > 1 && l.kind !== 'many-to-many' ? ` · ${l.count}` : '');
  };
  const centreObj = byName.get(start);
  const sub = (o: AdminObject, isCentre: boolean) => {
    const f = o.fields.filter((x) => x.isActive).length;
    const r = stats.data?.[o.id];
    return isCentre && typeof r === 'number' ? t('fieldsRecords', { fields: f, records: fmt(r, locale) }) : t('fields', { n: f });
  };
  const areas = ([...OPEN_AREAS, ...FOLDED_AREAS] as Area[]).filter((a) => objects.some((o) => areaOf(o) === a));

  // Keep the centre object in view when the canvas is wider than the page.
  useEffect(() => {
    const el = scroller.current;
    const c = nodes[0];
    if (!el || !c) return;
    el.scrollTo?.({ left: Math.max(0, c.x * zoom - el.clientWidth / 2), top: Math.max(0, c.y * zoom - el.clientHeight / 2) });
  }, [nodes, zoom]);

  const doExport = () => {
    const labels = new Map(objects.map((o) => [o.apiName, o.labelPlural]));
    const svg = diagramSvg(nodes, shownLinks, labels, width, height, { line: cssVar('--k-ring-control'), fill: cssVar('--k-surface'), stroke: cssVar('--k-ring'), text: cssVar('--k-ink'), accent: cssVar('--k-jade') });
    void exportPng(svg, width, height, `data-model-${start}`);
  };

  return (
    <SettingsPage title={t('title')} description={t('description')} wide crumbs={[{ label: dm('title'), href: `/${tenant}/settings/data-model` }]}>
      {q.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu
          trigger={
            <button type="button" className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-surface px-3 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
              {t('centreOn')} <b className="font-semibold">{centreObj?.labelPlural ?? '—'}</b><ChevronDownIcon size={12} aria-hidden />
            </button>
          }
          items={[...objects].sort((x, y) => x.labelPlural.localeCompare(y.labelPlural, locale)).map((o) => ({ label: o.labelPlural, onSelect: () => setCentre(o.apiName) }))}
        />
        <Seg label={t('steps')} value={steps} onChange={setSteps} size={32} options={[{ value: '1', label: t('oneStep') }, { value: '2', label: t('twoSteps') }, { value: 'all', label: t('everything') }]} />
        <FilterChip label={t('area')} idle={t('allAreas')} value={area} onChange={setArea} options={areas.map((a) => ({ value: a, label: dm(`areas.${a}`) }))} anyLabel={t('allAreas')} prefix={false} />
        <FilterChip label={t('kind')} idle={t('allObjects')} value={customOnly} onChange={setCustomOnly} options={[{ value: 'custom', label: t('customOnly') }]} anyLabel={t('allObjects')} prefix={false} />
        <span className="flex-1" />
        <button type="button" onClick={doExport} disabled={!nodes.length} className={cn(relChip, '!border-0 !bg-transparent !shadow-none')}><AbTestsIcon size={16} />{t('export')}</button>
      </div>
      {q.isLoading ? <Skeleton className="h-[480px] w-full" /> : (
        <div className="relative overflow-hidden rounded-card shadow-[0_0_0_1px_var(--k-ring)]" style={{ backgroundImage: 'radial-gradient(var(--k-ring-control) 1px, transparent 1px)', backgroundSize: '16px 16px', backgroundColor: 'var(--k-surface)' }}>
          <div ref={scroller} className="overflow-auto" style={{ maxHeight: 'min(760px, 80vh)' }}>
            <div role="group" aria-label={t('title')} className="relative" style={{ width: width * zoom, height: height * zoom, minWidth: '100%' }}>
              <div className="absolute left-0 top-0 origin-top-left" style={{ width, height, transform: `scale(${zoom})` }}>
                <svg width={width} height={height} className="absolute inset-0" aria-hidden>
                  {shownLinks.map((l) => <line key={`${l.a}-${l.b}`} x1={at.get(l.a)!.x} y1={at.get(l.a)!.y} x2={at.get(l.b)!.x} y2={at.get(l.b)!.y} stroke="var(--k-ring-control)" strokeWidth={1.5} />)}
                </svg>
                {shownLinks.map((l) => {
                  const p = at.get(l.a)!; const r = at.get(l.b)!;
                  return (
                    <div key={`${l.a}-${l.b}-l`} className="pointer-events-none absolute flex w-32 -translate-x-1/2 -translate-y-1/2 justify-center" style={{ left: (p.x + r.x) / 2, top: (p.y + r.y) / 2 }}>
                      <span className="h-6 rounded-full bg-canvas px-2 text-[12px] leading-6 whitespace-nowrap text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{labelFor(l)}</span>
                    </div>
                  );
                })}
                {nodes.map((n) => {
                  const o = byName.get(n.name);
                  if (!o) return null;
                  const isCentre = n.ring === 0;
                  return (
                    <button
                      key={n.name} type="button" aria-pressed={isCentre}
                      onClick={() => setCentre(n.name)}
                      onDoubleClick={() => router.push(`/${tenant}/settings/data-model/${o.id}`)}
                      className={cn('absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-[12px] bg-surface px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', isCentre ? 'w-[240px] shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'w-[200px] shadow-[0_0_0_1px_var(--k-ring)] hover:shadow-[0_0_0_1px_var(--k-ring-control)]')}
                      style={{ left: n.x, top: n.y }}
                    >
                      <ObjectTile object={o} />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-[14px] leading-tight font-semibold">{o.labelPlural}</span>
                        <span className="truncate text-[12px] text-slate">{sub(o, isCentre)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          {!nodes.length ? <p className="m-0 p-10 text-center text-[13px] text-slate">{t('empty')}</p> : null}
          {nodes.length === 1 ? <p className="absolute inset-x-0 bottom-6 m-0 text-center text-[13px] text-slate">{t('noLinks')}</p> : null}
          <div className="absolute bottom-4 right-4 flex gap-1 rounded-[12px] bg-surface p-1 shadow-[0_0_0_1px_var(--k-ring),var(--k-shadow-overlay)]">
            <button type="button" aria-label={t('zoomIn')} onClick={() => setZoom(Math.min(2, +(zoom + 0.25).toFixed(2)))} className="flex size-8 items-center justify-center rounded-[8px] text-slate-strong hover:bg-seg-track"><PlusIcon size={16} /></button>
            <button type="button" aria-label={t('zoomReset')} onClick={() => setZoom(1)} className="flex size-8 items-center justify-center rounded-[8px] text-slate-strong hover:bg-seg-track"><OpenFullPageIcon size={16} /></button>
          </div>
        </div>
      )}
    </SettingsPage>
  );
}

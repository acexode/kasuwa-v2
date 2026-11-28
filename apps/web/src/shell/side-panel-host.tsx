'use client';

import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { lazy, Suspense, useEffect, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { IconButton, Sheet, Skeleton, CloseIcon, ExpandIcon, SparklesIcon } from '@kasuwa/ui';
import { useQuery } from '@tanstack/react-query';
import { objectMetaOptions } from '@/features/objects/use-object';
import { recordLabel } from '@/features/record-page/record-label';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { closeSidePanel, getSidePanelPage, sidePanelBack, useSidePanelStack } from './registry/side-panels';
import { createStore } from './registry/store';

type AnyProps = Record<string, unknown>;
const lazyCache = new Map<string, LazyExoticComponent<ComponentType<AnyProps>>>();
function pageComponent(id: string) {
  const reg = getSidePanelPage(id);
  if (!reg) return null;
  let c = lazyCache.get(id);
  if (!c) {
    const made = lazy(reg.load as unknown as () => Promise<{ default: ComponentType<AnyProps> }>);
    lazyCache.set(id, made);
    c = made;
  }
  return c;
}

/** Record pages show the record's title, the create form "New {object}"; anything else keeps its registered title. */
function usePanelTitle(pageId: string | undefined, props: unknown, fallback: string): string {
  const t = useTranslations('actions');
  const p = (props ?? {}) as { object?: string; id?: string };
  const isRecord = pageId === 'record' || pageId === 'record.preview';
  const wantsMeta = isRecord || pageId === 'actions.create';
  const meta = useQuery({ ...objectMetaOptions(p.object ?? ''), enabled: wantsMeta && !!p.object });
  const rec = useQuery({
    queryKey: qk(getTenant(), 'records', p.object, p.id),
    enabled: isRecord && !!p.object && !!p.id,
    queryFn: async () => (await api.get<ItemResponse<RecordRow>>(`/records/${p.object}/${p.id}`)).data,
  });
  if (pageId === 'actions.create' && meta.data) return t('formTitle', { object: meta.data.labelSingular });
  if (isRecord && meta.data && rec.data) return recordLabel(meta.data, rec.data, fallback);
  return fallback;
}

const DOCK_QUERY = '(min-width: 1280px)';
export const DOCK_WIDTH = 420;
/** The record preview is 560px wide, docked or not. */
export const RECORD_PANEL_WIDTH = 560;
/** Whether the record preview docks beside the page (the panel's own dock button toggles it). */
export const recordDock = createStore(false);

/** True on screens wide enough to dock a panel beside the page instead of covering it. */
function useCanDock(): boolean {
  const [can, setCan] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(DOCK_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(DOCK_QUERY);
    if (!mq) return;
    const on = () => setCan(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return can;
}

const panelFallback = <div className="flex flex-col gap-3 p-4"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-3/4" /></div>;

/** Mounted once by the shell. Registry API lives in ./registry/side-panels. */
export function SidePanelHost() {
  const t = useTranslations('common');
  const stack = useSidePanelStack();
  const router = useRouter();
  const top = stack[stack.length - 1];
  const reg = top ? getSidePanelPage(top.pageId) : undefined;
  const Page = top ? pageComponent(top.pageId) : null;
  const regTitle = reg ? (typeof reg.title === 'function' ? reg.title(top!.props) : reg.title) : '';
  const title = usePanelTitle(top?.pageId, top?.props, regTitle);
  const canDock = useCanDock();
  const wantsDock = recordDock.use();
  const isRecordPreview = top?.pageId === 'record.preview';
  const docked = !!top && canDock && (top.pageId === 'ai.chat' || (isRecordPreview && wantsDock));
  const width = isRecordPreview ? RECORD_PANEL_WIDTH : DOCK_WIDTH;
  // The shell pads the page by this much so a docked panel pushes content instead of covering it.
  useEffect(() => {
    if (!docked) return;
    document.documentElement.style.setProperty('--k-dock-w', `${width}px`);
    return () => void document.documentElement.style.removeProperty('--k-dock-w');
  }, [docked, width]);
  useEffect(() => {
    if (!docked && !isRecordPreview) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && closeSidePanel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docked, isRecordPreview]);
  const fullHref = reg?.fullPage && getTenant() ? reg.fullPage(top!.props, getTenant()!) : null;

  if (isRecordPreview && top && Page) {
    const body = (
      <Suspense fallback={panelFallback}>
        <Page key={top.key} {...(top.props as AnyProps)} />
      </Suspense>
    );
    if (docked) {
      return (
        <aside role="dialog" aria-label={title} data-testid="docked-panel" style={{ width }} className="fixed bottom-0 right-0 top-11 z-dialog flex max-w-full flex-col overflow-hidden border-l border-ring bg-surface max-md:hidden">
          {body}
        </aside>
      );
    }
    return (
      <>
        <div aria-hidden className="fixed inset-0 z-dialog bg-ink/5" onClick={closeSidePanel} />
        <aside role="dialog" aria-label={title} style={{ width }} className="fixed inset-y-0 right-0 z-dialog flex max-w-full flex-col overflow-hidden border-l border-ring bg-surface shadow-[-16px_0_40px_rgba(11,15,23,0.14)]">
          {body}
        </aside>
      </>
    );
  }

  if (docked && top && Page) {
    return (
      <aside role="complementary" aria-label={title} data-testid="docked-panel" style={{ width: DOCK_WIDTH }} className="fixed bottom-0 right-0 top-11 z-dialog flex max-w-full flex-col border-l border-divider bg-surface max-md:hidden">
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-divider px-4">
          <SparklesIcon size={16} aria-hidden className="text-jade-text" />
          <h2 className="flex-1 truncate text-lg font-semibold text-ink">{title}</h2>
          {fullHref && <IconButton size="sm" label={t('expand')} icon={<ExpandIcon size={14} />} onClick={() => { closeSidePanel(); router.push(fullHref); }} />}
          <IconButton size="sm" label={t('close')} icon={<CloseIcon size={14} />} onClick={closeSidePanel} />
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={panelFallback}>
            <Page key={top.key} {...(top.props as AnyProps)} />
          </Suspense>
        </div>
      </aside>
    );
  }

  return (
    <Sheet
      open={!!top}
      onOpenChange={(o) => !o && closeSidePanel()}
      modal={false}
      title={title}
      closeLabel={t('close')}
      className={top?.pageId === 'ai.chat' ? '!max-w-[420px] max-md:!max-w-full' : 'max-w-xl max-md:max-w-full'}
      headerActions={
        <>
          {stack.length > 1 && <IconButton size="sm" label={t('back')} icon={<ArrowLeft size={14} />} onClick={sidePanelBack} />}
          {fullHref && (
            <IconButton
              size="sm"
              label={t('expand')}
              icon={<ExpandIcon size={14} />}
              onClick={() => {
                closeSidePanel();
                router.push(fullHref);
              }}
            />
          )}
        </>
      }
    >
      {top && Page && (
        <Suspense fallback={panelFallback}>
          <Page key={top.key} {...(top.props as AnyProps)} />
        </Suspense>
      )}
    </Sheet>
  );
}

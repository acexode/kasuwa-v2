'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, EmptyState, FileTextIcon, Skeleton, WarningIcon } from '@kasuwa/ui';
import { RecordChip } from '@/features/fields/chips';
import { PageHead, TabStrip } from '@/features/sales/page-head';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi, type ApprovalItem, type ApprovalProcess } from './api';

const eyebrow = 'text-[11px] font-semibold tracking-[0.08em] text-slate uppercase';
const initialsOf = (n?: string) => (n ?? '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const when = (iso: string) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

function Row({ item, open, onOpen, process, onDecide, busy }: { item: ApprovalItem; open: boolean; onOpen: () => void; process?: ApprovalProcess; onDecide: (d: 'approve' | 'reject', comment: string) => void; busy: boolean }) {
  const t = useTranslations('approvals');
  const [comment, setComment] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  const canReject = comment.trim().length > 0;
  const act = (d: 'approve' | 'reject') => { if (!busy && (d === 'approve' || canReject)) onDecide(d, comment.trim()); };
  return (
    <li
      className={`grid grid-cols-[32px_minmax(0,1fr)_auto] items-start gap-3 border-b border-divider px-4 py-3.5 last:border-b-0 ${open ? 'bg-surface shadow-[inset_2px_0_0_var(--k-jade)]' : 'cursor-pointer hover:bg-surface'}`}
      onClick={() => !open && onOpen()}
    >
      <span className="inline-flex size-[30px] items-center justify-center rounded-full bg-surface-sunken text-[10px] font-bold text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{initialsOf(item.submitterName)}</span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-[14px]">
          <strong className="font-semibold">{item.submitterName ?? t('inbox.someone')}</strong> <span className="text-slate-strong">{t('inbox.asks')}</span>{' '}
          <span className="inline-flex align-middle"><RecordChip object={item.object} id={item.recordId} labelOverride={item.recordLabel ?? item.recordId} /></span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-[14px] font-medium"><WarningIcon size={13} strokeWidth={2} className="text-champagne-text" />{item.processName}</span>
        {open && (
          <div className="mt-1 flex flex-col gap-2">
            <label className="sr-only" htmlFor={`c-${item.id}`}>{t('comment')}</label>
            <textarea
              id={`c-${item.id}`} ref={ref} rows={1} value={comment} placeholder={t('inbox.commentPlaceholder')} onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); act('approve'); }
                if ((e.metaKey || e.ctrlKey) && e.key === 'Backspace') { e.preventDefault(); act('reject'); }
              }}
              className="min-h-10 w-full resize-none rounded-control bg-surface px-3 py-2.5 text-[14px] text-ink shadow-[inset_0_0_0_1.5px_var(--k-jade)] outline-none placeholder:text-slate"
            />
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] text-slate">{item.submitterName ? t('inbox.commentGoes', { name: item.submitterName }) : t('commentRequired')}</span>
              <span className="flex-1" />
              <Button variant="secondary" className="h-9 text-status-critical-text" disabled={busy || !canReject} onClick={() => act('reject')}>
                {t('reject')} <span className="font-mono text-[11px] text-slate">⌘⌫</span>
              </Button>
              <Button variant="primary" className="h-9" disabled={busy} onClick={() => act('approve')}>
                {t('approve')} <span className="font-mono text-[11px] text-fg-on-primary/70">⌘↵</span>
              </Button>
            </div>
          </div>
        )}
      </div>
      <span className="text-[12.5px] whitespace-nowrap text-slate">{when(item.submittedAt)}</span>
    </li>
  );
}

function HowItWorks({ process, step }: { process?: ApprovalProcess; step: number }) {
  const t = useTranslations('approvals');
  const tenant = useParams<{ tenant: string }>()?.tenant;
  if (!process) return null;
  return (
    <aside className="flex flex-col gap-3.5" aria-label={t('inbox.how')}>
      <div className="flex items-center justify-between gap-2">
        <span className={eyebrow}>{t('inbox.how')}</span>
        <Link href={`/${tenant}/settings/approvals`} className="text-[13px] font-medium text-jade-text">{t('inbox.editProcess')}</Link>
      </div>
      <ol className="flex flex-col">
        {process.steps.map((s, i) => (
          <li key={s.id} className="grid grid-cols-[16px_minmax(0,1fr)] gap-3 border-b border-divider py-3 first:pt-0">
            <span className="text-xs font-semibold text-slate-strong">{i + 1}</span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[14px] font-semibold">{s.approvers.map((a) => (a.id ? `${t(`builder.types.${a.type}`)}: ${a.id}` : t(`builder.types.${a.type}`))).join(', ')}</span>
              <span className="text-[13px] text-slate-strong">
                {s.mode === 'all' ? t('builder.all') : t('builder.any')} · {s.order === 'serial' ? t('builder.serial') : t('builder.parallel')}
                {i === step && ` · ${t('inbox.youAreHere')}`}
                {s.escalateAfterHours ? ` · ${t('inbox.escalates', { h: s.escalateAfterHours })}` : ''}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className="text-[13px] text-slate">{process.name} · {process.object}</p>
      <p className="text-xs text-slate">
        <kbd className="rounded-[4px] border border-ring-control px-1 font-mono text-[11px]">J</kbd> <kbd className="rounded-[4px] border border-ring-control px-1 font-mono text-[11px]">K</kbd> {t('inbox.next')} · <kbd className="rounded-[4px] border border-ring-control px-1 font-mono text-[11px]">⌘↵</kbd> {t('approve').toLowerCase()} · <kbd className="rounded-[4px] border border-ring-control px-1 font-mono text-[11px]">⌘⌫</kbd> {t('reject').toLowerCase()}
      </p>
    </aside>
  );
}

/** My work, Approvals tab: requests waiting on me, the open one expanded for an inline decision. */
export function ApprovalsInboxPage() {
  const t = useTranslations('approvals');
  const tenant = useParams<{ tenant: string }>()?.tenant;
  const router = useRouter();
  const inbox = useWfQuery(['inbox'], wfApi.inbox);
  const processes = useWfQuery(['approval-processes'], wfApi.approvalProcesses);
  const [openId, setOpenId] = useState<string | null>(null);
  const decide = useWfMutation((a: { id: string; decision: 'approve' | 'reject'; comment: string }) => wfApi.decide(a.id, a.decision, a.comment), [['inbox']]);
  const items = useMemo(() => inbox.data ?? [], [inbox.data]);
  const current = items.find((i) => i.id === openId) ?? items[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || e.metaKey || e.ctrlKey || e.altKey) return;
      const i = items.findIndex((x) => x.id === current?.id);
      if (e.key === 'j' && items[i + 1]) setOpenId(items[i + 1]!.id);
      if (e.key === 'k' && i > 0) setOpenId(items[i - 1]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, current?.id]);

  const process = processes.data?.find((p) => p.name === current?.processName);
  return (
    <div className="flex min-h-full flex-col bg-surface" data-testid="approvals-inbox">
      <PageHead eyebrow={t('inbox.eyebrow')} title={t('inbox.myWork')} />
      <TabStrip
        label={t('inbox.myWork')}
        value="approvals"
        onChange={(k) => { if (k === 'tasks') router.push(`/${tenant}/tasks`); }}
        tabs={[{ key: 'approvals', label: t('inbox.title'), count: inbox.data ? items.length : undefined }, { key: 'tasks', label: t('inbox.tasks') }]}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6 px-6 pt-4 pb-7 max-lg:grid-cols-1">
        <div className="flex flex-col gap-3">
          {inbox.isLoading && <Skeleton className="h-24 w-full" />}
          {inbox.isError && <Banner tone="danger">{t('errors.load')}</Banner>}
          {inbox.data?.length === 0 && <EmptyState icon={<FileTextIcon size={20} />} title={t('inbox.empty')} />}
          {items.length > 0 && (
            <ul className="overflow-hidden rounded-[12px] bg-surface-sunken shadow-[inset_0_0_0_1px_var(--k-ring)]">
              {items.map((i) => (
                <Row
                  key={i.id} item={i} open={i.id === current?.id} onOpen={() => setOpenId(i.id)} busy={decide.isPending}
                  process={process}
                  onDecide={(decision, comment) => decide.mutate({ id: i.id, decision, comment }, { onSuccess: () => { notify.success(t('done')); setOpenId(null); } })}
                />
              ))}
            </ul>
          )}
        </div>
        <HowItWorks process={process} step={current?.stepIndex ?? 0} />
      </div>
    </div>
  );
}

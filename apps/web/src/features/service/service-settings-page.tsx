'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Banner, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { AsideCard, AsideNote, LabelledSelect } from '@/features/settings/you-ui';
import { relChip, relChipOn } from '@/features/relay/relay-ui';
import { ChannelMark } from '@/features/channels/ch-ui';
import { useServiceSettings, type ServiceSettings } from './use-service-settings';

const NONE = 'none';

/** Settings > Channels > Service desk: where ticket replies come from, which channels open tickets, and the fallback queue. */
export function ServiceSettingsPage() {
  const t = useTranslations('w24b.svc');
  const { settings, options, canEdit, save } = useServiceSettings();
  const base = settings.data;
  const [draft, setDraft] = useState<ServiceSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (base && !draft) setDraft(base); }, [base, draft]);

  const dirty = !!base && !!draft && JSON.stringify(base) !== JSON.stringify(draft);
  const opts = options.data;
  const queueName = useMemo(() => opts?.queues.find((q) => q.id === draft?.defaultQueueId)?.name, [opts, draft]);

  if (settings.isLoading || options.isLoading || (!draft && !settings.isError)) {
    return <SettingsPage title={t('title')} description={t('description')}><Skeleton className="h-64 w-full" /></SettingsPage>;
  }
  if (settings.isError || !draft || !opts) {
    return <SettingsPage title={t('title')} description={t('description')}><Banner tone="danger" title={t('loadFailed')}>{t('loadFailedHint')}</Banner></SettingsPage>;
  }

  const toggleChannel = (id: string) => setDraft({ ...draft, inboundChannelIds: draft.inboundChannelIds.includes(id) ? draft.inboundChannelIds.filter((x) => x !== id) : [...draft.inboundChannelIds, id] });
  const onSave = async () => {
    setSaving(true);
    try { await save(draft); notify.success(t('saved')); } catch (e) { notify.error(e); } finally { setSaving(false); }
  };

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      aside={
        <>
          <AsideCard title={t('aside.how')}>
            <ol className="m-0 flex list-none flex-col gap-2 p-0 text-[13px] leading-normal text-slate-strong">
              <li>{t('aside.step1')}</li>
              <li>{t('aside.step2')}</li>
              <li>{t('aside.step3', { queue: queueName ?? t('aside.noQueue') })}</li>
            </ol>
          </AsideCard>
          <AsideNote>{t('aside.note')}</AsideNote>
        </>
      }
    >
      {!canEdit && <Banner tone="info" title={t('readOnly')}>{t('readOnlyHint')}</Banner>}
      <SettingsCard>
        <SettingsBlock title={t('reply.title')} description={t('reply.hint')}>
          <LabelledSelect
            label={t('reply.label')}
            value={draft.emailAccountId ?? NONE}
            disabled={!canEdit}
            options={[{ value: NONE, label: t('reply.none') }, ...opts.accounts.map((a) => ({ value: a.id, label: a.handle }))]}
            onValueChange={(v) => setDraft({ ...draft, emailAccountId: v === NONE ? null : v })}
            hint={draft.emailAccountId ? undefined : t('reply.noneHint')}
          />
        </SettingsBlock>
        <SettingsBlock title={t('inbound.title')} description={t('inbound.hint')}>
          <div role="group" aria-label={t('inbound.title')} className="flex flex-col gap-2">
            {opts.channels.map((c) => {
              const on = draft.inboundChannelIds.includes(c.id);
              return (
                <label key={c.id} className={`${on ? relChipOn : relChip} !h-12 !w-full !justify-start !gap-3 !px-3 ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                  <input type="checkbox" className="sr-only" checked={on} disabled={!canEdit} onChange={() => toggleChannel(c.id)} />
                  <ChannelMark kind={c.kind} size={28} />
                  <span className="min-w-0 flex-1 truncate text-left text-[14px]">{c.name}</span>
                  <span className="text-[12px] font-medium text-slate">{on ? t('inbound.on') : t('inbound.off')}</span>
                </label>
              );
            })}
          </div>
          {draft.inboundChannelIds.length === 0 && <p className="m-0 text-[12px] text-champagne-text">{t('inbound.noneHint')}</p>}
        </SettingsBlock>
        <SettingsBlock title={t('queue.title')} description={t('queue.hint')}>
          <LabelledSelect
            label={t('queue.label')}
            value={draft.defaultQueueId ?? NONE}
            disabled={!canEdit}
            options={[{ value: NONE, label: t('queue.none') }, ...opts.queues.map((q) => ({ value: q.id, label: q.name }))]}
            onValueChange={(v) => setDraft({ ...draft, defaultQueueId: v === NONE ? null : v })}
          />
        </SettingsBlock>
      </SettingsCard>
      <SaveBar dirty={dirty && canEdit} saving={saving} onSave={() => void onSave()} onDiscard={() => setDraft(base ?? null)} />
    </SettingsPage>
  );
}

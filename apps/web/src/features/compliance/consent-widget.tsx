'use client';

import { Chip } from './chip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Select, Skeleton, Switch, Tag } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useData, useDo } from './hooks';

const CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP', 'VOICE', 'PUSH'] as const;
const PURPOSES = ['marketing', 'service', 'transactional'] as const;

type Standing = { purpose: string; channel: string; status: string; lawfulBasis: string; since: string; expiresAt: string | null; subjectType?: string };
type Ledger = { id: string; purpose: string; channel: string; status: string; source: string | null; textVersion: string | null; ipAddress: string | null; createdAt: string; subjectType?: string };
type Basis = { id: string; purpose: string; lawfulBasis: string; noticeVersion: string | null; source: string | null; recordedAt: string };
type Person = { standing: Standing[]; ledger: Ledger[]; preferences?: Record<string, boolean>; processing?: Basis[] };
type Decision = { allowed: boolean; reason: string; message: string; retryAt?: string };

const TONE = { GRANTED: 'success', WITHDRAWN: 'danger', DENIED: 'danger', EXPIRED: 'warning', PENDING: 'neutral' } as const;

/**
 * Consent tab of a contact or lead. Two separate things are shown: permission to communicate (standing and ledger, per channel and
 * purpose) and the lawful basis for processing the data. Contacts also get channel preferences and a "can I contact?" check.
 */
export function ConsentWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('compliance');
  const f = useFormat();
  const isLead = object === 'lead';
  const enabled = (object === 'person' || isLead) && !editing;
  const q = useData<Person>(isLead ? `/consent/leads/${recordId}` : `/consent/people/${recordId}`, enabled);
  const [channel, setChannel] = useState<string>('EMAIL');
  const [purpose, setPurpose] = useState<string>('marketing');
  const [decision, setDecision] = useState<Decision | null>(null);
  const grant = useDo(() => api.post(`/consent/people/${recordId}/grant`, { channel, purpose, source: 'agent' }), { success: t('consentGranted') });
  const withdraw = useDo(() => api.post(`/consent/people/${recordId}/withdraw`, { channel, purpose, source: 'agent' }), { success: t('consentWithdrawn') });
  const pref = useDo((v: { channel: string; enabled: boolean }) => api.put(`/consent/people/${recordId}/preferences`, { [v.channel]: v.enabled }));
  const check = useDo(() => api.post<{ data: Decision }>('/consent/check', { personId: recordId, channel, purpose }), { onDone: (r) => setDecision(r.data) });

  if (!enabled) return <p className="text-sm text-fg-muted">{t('consentPlaceholder')}</p>;
  if (!q.data) return <Skeleton className="h-32" />;
  const p = q.data;
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-2" data-testid="communicate-basis">
        <h3 className="font-medium">{t('communicateTitle')}</h3>
        {p.standing.length === 0 ? <p className="text-sm text-fg-muted">{t('noConsent')}</p> : null}
        <div className="flex flex-wrap gap-2">
          {p.standing.map((s) => (
            <Chip key={`${s.purpose}|${s.channel}`} tone={TONE[s.status as keyof typeof TONE] ?? 'neutral'}>{s.purpose} · {s.channel} · {t(`consentStatus.${s.status}`)}</Chip>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col gap-2" data-testid="processing-basis">
        <h3 className="font-medium">{t('processingTitle')}</h3>
        <p className="text-xs text-fg-muted">{t('processingHint')}</p>
        {(p.processing ?? []).length === 0 ? <p className="text-sm text-fg-muted">{t('noProcessing')}</p> : null}
        <div className="flex flex-col gap-1">
          {(p.processing ?? []).map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Tag color="blue">{t(`lawfulBasis.${b.lawfulBasis}`)}</Tag>
              <span>{b.purpose}</span>
              {b.noticeVersion ? <span className="text-fg-muted">{t('noticeVersion', { version: b.noticeVersion })}</span> : null}
              <span className="ml-auto text-fg-subtle">{f.dateTime(new Date(b.recordedAt))}</span>
            </div>
          ))}
        </div>
      </Card>

      {isLead ? null : <Card className="flex flex-col gap-3">
        <div className="grid items-end gap-3 sm:grid-cols-4">
          <Field label={t('purpose')}>{(id) => <Select id={id} value={purpose} onValueChange={setPurpose} options={PURPOSES.map((x) => ({ value: x, label: t(`purposes.${x}`) }))} />}</Field>
          <Field label={t('channel')}>{(id) => <Select id={id} value={channel} onValueChange={setChannel} options={[...CHANNELS].map((x) => ({ value: x, label: x }))} />}</Field>
          <Button variant="primary" loading={grant.isPending} onClick={() => grant.mutate(undefined)}>{t('grant')}</Button>
          <Button variant="secondary" loading={withdraw.isPending} onClick={() => withdraw.mutate(undefined)}>{t('withdraw')}</Button>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" loading={check.isPending} onClick={() => check.mutate(undefined)}>{t('canContact')}</Button>
          {decision ? (
            <Banner tone={decision.allowed ? 'success' : 'warning'} className="flex-1">
              {decision.allowed ? t('contactAllowed') : t(`reasons.${decision.reason}`)}
              {decision.retryAt ? ` · ${t('retryAt', { when: f.dateTime(new Date(decision.retryAt)) })}` : ''}
            </Banner>
          ) : null}
        </div>
      </Card>}

      {isLead ? null : <Card className="flex flex-col gap-2">
        <h3 className="font-medium">{t('preferences')}</h3>
        <div className="flex flex-wrap gap-4">
          {CHANNELS.map((c) => <Switch key={c} checked={p.preferences?.[c] !== false} onCheckedChange={(v) => pref.mutate({ channel: c, enabled: v })} label={c} />)}
        </div>
      </Card>}

      <Card className="divide-y divide-border p-0">
        <div className="px-4 py-2 font-medium">{t('ledger')}</div>
        {p.ledger.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
            <Tag color={e.status === 'GRANTED' ? 'green' : 'red'}>{t(`consentStatus.${e.status}`)}</Tag>
            <span>{e.purpose} · {e.channel}</span>
            {e.subjectType && e.subjectType !== 'person' ? <Tag color="blue">{t(`subject.${e.subjectType}`)}</Tag> : null}
            <span className="text-fg-muted">{[e.source, e.textVersion, e.ipAddress].filter(Boolean).join(' · ')}</span>
            <span className="ml-auto text-fg-subtle">{f.dateTime(new Date(e.createdAt))}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}

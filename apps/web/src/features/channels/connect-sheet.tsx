'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sheet } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { relPrimary } from '@/features/relay/relay-ui';
import { btnGhost36, btnSecondary32, ChannelMark } from './ch-ui';
import { useChannelAction, useProviders, type Account } from './ch-data';

/** The kinds a workspace can connect here, in the design's order. Telegram is not drawn in the design but has a driver, so it follows the six. */
const KINDS = ['WHATSAPP', 'SMS', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'USSD', 'TELEGRAM'] as const;
/** Credential fields each provider needs; the API stores them encrypted and never returns them. */
export const CREDENTIAL_FIELDS: Record<string, string[]> = {
  meta_cloud: ['accessToken', 'appSecret', 'verifyToken', 'wabaId'],
  africastalking: ['username', 'apiKey'],
  termii: ['apiKey'],
  twilio: ['accountSid', 'authToken'],
  meta_messenger: ['accessToken', 'appSecret', 'verifyToken'],
  meta_instagram: ['accessToken', 'appSecret', 'verifyToken'],
  telegram_bot: ['botToken', 'secretToken'],
};

const radio = (on: boolean) => (on ? 'size-4 flex-none rounded-full border-[5px] border-jade' : 'size-4 flex-none rounded-full border-[1.5px] border-ring-control');

/** Right-hand drawer in three steps: pick the channel, pick how to connect it, then enter its details. */
export function ConnectChannelSheet({ open, onOpenChange, initialKind, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; initialKind?: string; onCreated?: (a: Account) => void }) {
  const t = useTranslations('channels');
  const tc = useTranslations('chan.connect');
  const { tenant } = useParams<{ tenant: string }>();
  const providers = useProviders();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<string>('WHATSAPP');
  const [provider, setProvider] = useState('');
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [creds, setCreds] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setStep(initialKind ? 2 : 1); setKind(initialKind ?? 'WHATSAPP'); setProvider(''); setName(''); setIdentifier(''); setCreds({});
  }, [open, initialKind]);

  const options = (providers.data ?? []).filter((p) => p.kind === kind && p.provider !== 'fake');
  const chosen = provider && options.some((o) => o.provider === provider) ? provider : (options[0]?.provider ?? '');
  const create = useChannelAction(
    () => api.post<{ data: Account }>('/channels/accounts', { kind, provider: chosen, name, identifier: identifier || undefined, credentials: creds }),
    { success: t('created'), onDone: (r) => { onOpenChange(false); onCreated?.(r.data); } },
  );
  const ussd = kind === 'USSD';

  const footer = (
    <>
      {step > 1 && <button type="button" className={btnGhost36} onClick={() => setStep((step - 1) as 1 | 2)}>{tc('back')}</button>}
      <button type="button" className={btnSecondary36} onClick={() => onOpenChange(false)}>{tc('cancel')}</button>
      {!ussd && (step < 3 ? (
        <button type="button" className={relPrimary} disabled={step === 2 && !chosen} onClick={() => setStep((step + 1) as 2 | 3)}>{tc('continue')}</button>
      ) : (
        <button type="button" className={relPrimary} disabled={!name.trim() || !chosen || create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</button>
      ))}
    </>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={tc('title')} subtitle={tc('step', { n: step, kind: tc(`kinds.${kind}`) })} closeLabel={tc('close')} className="!max-w-[480px]" footer={footer}>
      <div className="flex flex-col gap-5 p-6">
        {step === 1 && (
          <div className="flex flex-col gap-2">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{tc('channel')}</span>
            <div role="radiogroup" aria-label={tc('channel')} className="grid grid-cols-3 gap-2">
              {KINDS.map((k) => {
                const on = k === kind;
                return (
                  <button key={k} type="button" role="radio" aria-checked={on} onClick={() => { setKind(k); setProvider(''); setStep(2); }}
                    className={`flex flex-col items-center gap-1.5 rounded-[10px] px-1 py-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}>
                    <ChannelMark kind={k} size={28} />
                    {tc(`kinds.${k}`)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {step === 2 && ussd && (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-[14px] leading-normal text-slate-strong">{tc('ussdBody')}</p>
            <Link href={`/${tenant}/chatbots`} className={`${btnSecondary32} self-start no-underline`}>{tc('ussdOpen')}</Link>
          </div>
        )}

        {step === 2 && !ussd && (
          <>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{tc('how')}</span>
              <div role="radiogroup" aria-label={tc('how')} className="flex flex-col gap-2">
                {options.map((o, i) => {
                  const on = o.provider === chosen;
                  return (
                    <button key={o.provider} type="button" role="radio" aria-checked={on} onClick={() => setProvider(o.provider)}
                      className={`flex items-center gap-3 rounded-[10px] p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken'}`}>
                      <span aria-hidden className={radio(on)} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[14px] font-semibold">{t.has(`providers.${o.provider}`) ? t(`providers.${o.provider}`) : o.provider}</span>
                        <span className="text-[12px] text-slate">{tc.has(`hint.${o.provider}`) ? tc(`hint.${o.provider}`) : tc('hint.default')}</span>
                      </span>
                      {i === 0 && options.length > 1 && <span className="inline-flex h-6 flex-none items-center rounded-full bg-jade-tint px-2 text-[12px] font-semibold text-jade-deep">{tc('recommended')}</span>}
                    </button>
                  );
                })}
                {!providers.isLoading && options.length === 0 && <p className="m-0 text-[13px] text-slate">{tc('noProviders')}</p>}
              </div>
            </div>
            {chosen === 'meta_cloud' && (
              <>
                <button type="button" disabled className="flex h-11 items-center justify-center gap-2.5 rounded-[10px] border-0 bg-ch-facebook text-[14px] font-semibold text-white opacity-50">{tc('facebook')}</button>
                <span className="text-[12px] leading-normal text-slate">{tc('facebookNote')}</span>
              </>
            )}
          </>
        )}

        {step === 3 && !ussd && (
          <>
            <Labelled label={t('name')}>{(id) => <YouInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Labelled>
            <Labelled label={t('identifier')} hint={t('identifierHint')}>{(id) => <YouInput id={id} value={identifier} onChange={(e) => setIdentifier(e.target.value)} />}</Labelled>
            {(CREDENTIAL_FIELDS[chosen] ?? []).map((f) => (
              <Labelled key={f} label={t(`credential.${f}`)}>{(id) => <YouInput id={id} type="password" autoComplete="off" value={creds[f] ?? ''} onChange={(e) => setCreds({ ...creds, [f]: e.target.value })} />}</Labelled>
            ))}
            <span className="text-[12px] leading-normal text-slate">{tc('secretsNote')}</span>
          </>
        )}
      </div>
    </Sheet>
  );
}

const btnSecondary36 =
  'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-ring-control bg-surface px-3 text-md font-medium text-ink outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

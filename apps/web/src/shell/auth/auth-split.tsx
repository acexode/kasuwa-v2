'use client';

import { useTranslations } from 'next-intl';
import { createContext, useContext, useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { CallIcon, ConversationsIcon, EmailIcon, KasuwaIcon, SmsIcon, UssdIcon, cn } from '@kasuwa/ui';

type AsideCtx = { setAside: (n: ReactNode | null) => void };
const AsideContext = createContext<AsideCtx>({ setAside: () => undefined });

/** Pass a memoised node. A page replaces the default hero on the right (the workspace summary does) while it is mounted. */
export function useAuthAside(node: ReactNode) {
  const { setAside } = useContext(AsideContext);
  useEffect(() => {
    setAside(node);
    return () => setAside(null);
  }, [node, setAside]);
}

function Brand({ small }: { small?: boolean }) {
  const sz = small ? 'size-[26px] rounded-[7px]' : 'size-[30px] rounded-lg';
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className={cn('flex items-center justify-center bg-jade shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]', sz)}>
        <KasuwaIcon size={small ? 15 : 17} strokeWidth={2.3} className="text-fg-on-primary" />
      </span>
      <span className={cn('font-semibold tracking-[-0.01em]', small ? 'text-lg text-fg' : 'text-[20px] text-fg-on-primary')}>Kasuwa</span>
    </span>
  );
}

const SPOKES = [
  { y: 60, d: 150, Icon: ConversationsIcon },
  { y: 120, d: 164, Icon: SmsIcon },
  { y: 180, d: 178, Icon: CallIcon },
  { y: 240, d: 192, Icon: EmailIcon },
  { y: 300, d: 206, Icon: UssdIcon },
];

/** Every channel feeding one line. Decorative. */
function Ledger() {
  return (
    <svg width="560" height="360" viewBox="0 0 580 360" aria-hidden="true" className="text-rail-label">
      {SPOKES.map(({ y, d, Icon }) => (
        <g key={y}>
          <circle cx="40" cy={y} r="17" fill="none" className="stroke-rail-kbd-ring" strokeWidth="1.5" />
          <polyline points={`57,${y} ${d},${y} ${d},180 330,180`} fill="none" className="stroke-rail-kbd-ring" strokeWidth="1.5" />
          <Icon x={31} y={y - 9} size={18} strokeWidth={2} />
        </g>
      ))}
      <line x1="330" x2="560" y1="180" y2="180" className="stroke-jade-glow" strokeWidth="1.5" />
      {[360, 400, 440, 480, 520].map((x) => (
        <line key={x} x1={x} x2={x} y1="172" y2="188" className="stroke-rail-kbd-ring" strokeWidth="1.5" />
      ))}
      <circle cx="560" cy="180" r="5" className="fill-jade-glow" />
    </svg>
  );
}

/** Split sign-in surface: the form on a white half, the Kasuwa hero on the obsidian half (hidden on phones). */
export function AuthFrame({ children }: { children: ReactNode }) {
  const t = useTranslations('auth');
  const [aside, setAside] = useState<ReactNode | null>(null);
  return (
    <AsideContext.Provider value={{ setAside }}>
      <div className="flex min-h-dvh bg-surface text-fg antialiased">
        <main className="flex min-w-0 flex-[5_1_0] flex-col justify-center px-[22px] py-7 md:px-16 md:py-12">
          <div className="mx-auto flex w-full max-w-[400px] flex-col gap-5">
            <div className="pb-[18px] md:hidden"><Brand small /></div>
            {children}
          </div>
          <p className="mt-auto pt-6 text-center text-[12.5px] text-slate md:hidden">{t('footerLinks')}</p>
        </main>
        <aside aria-label="Kasuwa" className="hidden min-w-0 flex-[7_1_0] flex-col justify-between gap-8 bg-rail px-16 pb-10 pt-12 text-fg-on-primary md:flex">
          <Brand />
          {aside ?? (
            <div className="flex flex-col gap-10">
              <div className="-mr-6 flex justify-end"><Ledger /></div>
              <h2 className="m-0 max-w-[620px] text-[52px] font-semibold leading-[1.08] tracking-[-0.035em] text-fg-on-primary">
                {t('heroLead')} <span className="text-jade-glow">{t('heroAccent')}</span>
              </h2>
            </div>
          )}
          <div className="flex gap-5 text-[13px] text-rail-label">
            <a href="#" className="text-inherit no-underline">{t('privacy')}</a>
            <a href="#" className="text-inherit no-underline">{t('terms')}</a>
            <a href="#" className="text-inherit no-underline">{t('status')}</a>
            <span className="ml-auto">© 2026 Kasuwa</span>
          </div>
        </aside>
      </div>
    </AsideContext.Provider>
  );
}

export function AuthHeading({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="m-0 text-[30px] font-semibold leading-[1.15] tracking-[-0.025em]">{title}</h1>
      {sub && <p className="m-0 text-[15px] leading-normal text-slate-strong">{sub}</p>}
    </div>
  );
}

export const authInputClass =
  'flex h-11 w-full items-center rounded-nav bg-surface px-3 text-[15px] text-fg shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:text-fg-subtle focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] aria-[invalid=true]:shadow-[inset_0_0_0_1.5px_var(--k-danger)]';

export function AuthInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(authInputClass, props.className)} />;
}

/** Label above, optional right-hand link, error or hint underneath. */
export function AuthField({ label, aside, error, hint, children }: { label: string; aside?: ReactNode; error?: ReactNode; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-[13px] font-semibold">
        <label htmlFor={id}>{label}</label>
        {aside && <span className="font-medium">{aside}</span>}
      </div>
      {children(id)}
      {error ? <span role="alert" className="text-[13px] leading-normal text-status-critical-text">{error}</span> : hint ? <span className="text-[13px] text-slate">{hint}</span> : null}
    </div>
  );
}

/** Primary and secondary page buttons are 46px tall, 12px radius (the design's size, not the 44px `lg`). */
export const authPrimary = '!h-[46px] !rounded-control !text-[15px] font-semibold';
export const authSecondary = '!h-[46px] !rounded-control !text-[15px] font-medium';
export const authLink = 'font-semibold text-jade no-underline hover:underline';

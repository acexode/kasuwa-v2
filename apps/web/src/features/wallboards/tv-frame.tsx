'use client';

import { useEffect, useState, type ReactNode } from 'react';

/** Fits a 1920 by 1080 wall to whatever screen it is shown on. */
export function useFit() {
  const [k, setK] = useState(1);
  useEffect(() => {
    const fit = () => setK(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return k;
}

export function useClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(id); }, []);
  return new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** The dark full-screen shell for team displays: title, quiet subtitle, clock, and a 1920 by 1080 stage that scales to fit. */
export function TvFrame({ title, subtitle, children, footer, testId }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; testId?: string }) {
  const k = useFit();
  const time = useClock();
  return (
    <div data-theme="dark" data-testid={testId} className="fixed inset-0 z-overlay overflow-hidden bg-canvas text-ink">
      <div className="relative origin-top-left px-16 py-10" style={{ width: 1920, height: 1080, transform: `scale(${k})` }}>
        <div className="mb-8 flex items-baseline gap-6">
          <h1 className="text-[34px] font-semibold tracking-[-0.01em]">{title}</h1>
          {subtitle && <span className="text-[26px] text-slate">{subtitle}</span>}
          <span className="ml-auto text-[34px] font-medium text-slate tabular-nums">{time}</span>
        </div>
        {children}
        {footer && <div className="absolute right-16 bottom-10 left-16 flex items-baseline justify-between text-[22px] text-slate">{footer}</div>}
      </div>
    </div>
  );
}

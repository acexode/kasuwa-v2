/**
 * Starts the token refresh from <head>, before the JS bundle has downloaded and hydrated, so the
 * refresh -> /me chain no longer waits behind them. api.ts takes the result over (once) in refreshAccessToken.
 * Public pages (booking, portal, surveys, sign-in...) skip it: they have no session to restore.
 */
const PUBLIC = ['book', 'portal', 'i', 'sign', 'survey', 'tv', 'ui', 'unsubscribe', 'optin', 'mcp', 'confirm-email', 'create-workspace', 'invite', 'sign-in', 'sign-up', 'forgot-password', 'reset-password'];

export const earlyRefreshScript = `try{var s=location.pathname.split('/')[1];if(s&&${JSON.stringify(PUBLIC)}.indexOf(s)<0)window.__kRefresh=fetch('/api/v1/auth/refresh',{method:'POST',credentials:'same-origin'}).then(function(r){return r.ok?r.json():null}).catch(function(){return null})}catch(e){}`;

type Early = Promise<{ accessToken?: string } | null>;

/** The head script's in-flight refresh, handed out once. */
export function takeEarlyRefresh(): Early | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __kRefresh?: Early };
  const p = w.__kRefresh ?? null;
  delete w.__kRefresh;
  return p;
}

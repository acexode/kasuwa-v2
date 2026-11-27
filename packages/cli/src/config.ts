import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type Profile = {
  url: string;
  tenant: string;
  /** API key (`kas_...`) or a bearer access token. */
  token: string;
  kind: 'api_key' | 'access_token';
};

type Store = { current?: string; profiles: Record<string, Profile> };

export const credentialsPath = () => process.env.KASUWA_CREDENTIALS ?? join(homedir(), '.kasuwa', 'credentials.json');

function readStore(path = credentialsPath()): Store {
  if (!existsSync(path)) return { profiles: {} };
  try { return JSON.parse(readFileSync(path, 'utf8')) as Store; } catch { return { profiles: {} }; }
}

export function saveProfile(name: string, profile: Profile, path = credentialsPath()): void {
  const store = readStore(path);
  store.profiles[name] = profile;
  store.current = name;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(store, null, 2), { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* not supported on this filesystem */ }
}

export function removeProfile(name?: string, path = credentialsPath()): boolean {
  const store = readStore(path);
  const key = name ?? store.current;
  if (!key || !store.profiles[key]) return false;
  delete store.profiles[key];
  if (store.current === key) store.current = Object.keys(store.profiles)[0];
  writeFileSync(path, JSON.stringify(store, null, 2), { mode: 0o600 });
  return true;
}

/** Environment overrides (CI): KASUWA_URL, KASUWA_TENANT, KASUWA_API_KEY. */
export function resolveProfile(name?: string, path = credentialsPath()): Profile | null {
  const { KASUWA_URL, KASUWA_TENANT, KASUWA_API_KEY } = process.env;
  if (KASUWA_URL && KASUWA_TENANT && KASUWA_API_KEY) return { url: KASUWA_URL, tenant: KASUWA_TENANT, token: KASUWA_API_KEY, kind: 'api_key' };
  const store = readStore(path);
  return store.profiles[name ?? store.current ?? ''] ?? null;
}

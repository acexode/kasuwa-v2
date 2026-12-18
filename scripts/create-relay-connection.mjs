#!/usr/bin/env node
/**
 * Creates (or updates) the Relay dialler connection for one workspace. Secrets come from the environment of whoever runs
 * this, so nobody else has to see them. Run from the owner's own terminal:
 *
 *   KASUWA_TENANT=... KASUWA_EMAIL=... KASUWA_PASSWORD=... \
 *   RELAY_BASE_URL=http://127.0.0.1:<relay-port> RELAY_TENANT_ID=<relay tenant slug> RELAY_API_TOKEN=<service credential> \
 *   [RELAY_CONSOLE_URL=...] [RELAY_CALLER_ID=+234...] node scripts/create-relay-connection.mjs
 *
 * On create it prints the webhook URL path and the webhook secret ONCE; paste them into Relay's Kasuwa connection. Use
 * ROTATE=1 to issue a new webhook secret for an existing connection.
 */
const API = (process.env.KASUWA_API ?? 'http://127.0.0.1:4100/api/v1').replace(/\/$/, '');
const need = (k) => { const v = process.env[k]; if (!v) { console.error(`Set ${k}`); process.exit(1); } return v; };
const TENANT = need('KASUWA_TENANT'), EMAIL = need('KASUWA_EMAIL'), PASSWORD = need('KASUWA_PASSWORD');
const baseUrl = need('RELAY_BASE_URL'), externalTenantId = need('RELAY_TENANT_ID'), apiToken = need('RELAY_API_TOKEN');

const login = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, tenant: TENANT }) })).json();
const token = login.accessToken ?? login.data?.accessToken;
if (!token) { console.error('Kasuwa login failed'); process.exit(1); }
async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'x-kasuwa-tenant': TENANT, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) { console.error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`); process.exit(1); }
  return text ? JSON.parse(text) : null;
}
const config = { baseUrl, externalTenantId, enforceConsent: false, ...(process.env.RELAY_CONSOLE_URL ? { consoleUrl: process.env.RELAY_CONSOLE_URL } : {}), ...(process.env.RELAY_CALLER_ID ? { callerId: process.env.RELAY_CALLER_ID } : {}) };
const existing = (await api('GET', '/telephony/connections')).data.find((c) => c.provider === 'dialler');
let out;
if (!existing) out = (await api('POST', '/telephony/connections', { provider: 'dialler', name: 'Relay', isDefault: true, config, secrets: { apiToken } })).data;
else {
  await api('PATCH', `/telephony/connections/${existing.id}`, { config, secrets: { apiToken } });
  out = process.env.ROTATE ? (await api('POST', `/telephony/connections/${existing.id}/rotate-secret`)).data : { webhookPath: existing.webhookPath };
}
console.log(existing ? 'Connection updated.' : 'Connection created.');
console.log(`Webhook path (append to the Kasuwa API origin): ${out.webhookPath}`);
if (out.webhookSecret) console.log(`Webhook secret (shown once, give it to Relay): ${out.webhookSecret}`);

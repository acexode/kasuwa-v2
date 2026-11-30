// Seeds a few integrations so the W20-G settings pages show data: webhooks, a function and a Teams chat install.
// KASUWA_API=http://127.0.0.1:4133/api/v1 node scripts/seed-w20g.mjs
const API = (process.env.KASUWA_API ?? 'http://127.0.0.1:4100/api/v1').replace(/\/$/, '');
const login = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.KASUWA_EMAIL ?? 'demo@kasuwa.local', password: process.env.KASUWA_PASSWORD ?? 'Kasuwa-Demo-2026!', tenant: process.env.KASUWA_TENANT ?? 'demo-workspace' }) });
const { accessToken } = await login.json();
const call = async (method, path, body) => {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}`, 'x-kasuwa-tenant': process.env.KASUWA_TENANT ?? 'demo-workspace' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) console.log(method, path, r.status, (await r.text()).slice(0, 160));
  return r.ok ? r.json().catch(() => ({})) : null;
};
await call('POST', '/webhooks', { url: 'https://etl.sahel.ng/kasuwa', eventPatterns: ['deal.*', 'invoice.*', 'payment.received'], isActive: true, description: 'Data warehouse sync' });
await call('POST', '/webhooks', { url: 'https://erp.sahelgroup.com/hook', eventPatterns: ['order.created'], isActive: true, description: 'Old ERP bridge' });
await call('POST', '/logic-functions', { name: 'calculate_vat', code: "// Adds Nigerian VAT to every quote line unless the customer is exempt\nreturn { vatRate: 0.075, total: (input?.subtotal ?? 0) * 1.075 };\n", timeoutMs: 5000, isActive: true, triggers: { event: { pattern: 'quote.saved' } } });
await call('POST', '/logic-functions', { name: 'assign_by_lga', code: 'return { owner: null };\n', timeoutMs: 5000, isActive: true, triggers: { event: { pattern: 'lead.created' } } });
await call('POST', '/chatops/installs', { provider: 'teams', externalTeamId: 'sahel-logistics', teamName: 'Sahel Logistics', secrets: { webhookUrl: 'https://example.invalid/teams-hook' } });
console.log('done');

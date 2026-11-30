#!/usr/bin/env node
/**
 * Demo-data seeder for the local demo workspace. Talks only to the public HTTP API (RLS and business rules apply).
 *
 *   node scripts/seed-demo.mjs            create what is missing (idempotent)
 *   node scripts/seed-demo.mjs --reset    delete what this seeder created
 *   node scripts/seed-demo.mjs --only tickets,kb      run named steps only (see STEP list below)
 *
 * Every item has a natural key (a unique name, subject, e-mail or note marker), looked up before it is created, so a
 * second run adds nothing. Reset regenerates the same keys, so no manifest file is needed.
 */

const API = (process.env.KASUWA_API ?? 'http://127.0.0.1:4100/api/v1').replace(/\/$/, '');
const TENANT = process.env.KASUWA_TENANT ?? 'demo-workspace';
const EMAIL = process.env.KASUWA_EMAIL ?? 'demo@kasuwa.local';
const PASSWORD = process.env.KASUWA_PASSWORD ?? 'Kasuwa-Demo-2026!';
const argv = process.argv.slice(2);
const RESET = argv.includes('--reset');
const onlyArg = argv.indexOf('--only');
const ONLY = onlyArg >= 0 ? new Set(String(argv[onlyArg + 1] ?? '').split(',').filter(Boolean)) : null;
const VERBOSE = argv.includes('--verbose');

// ---------------------------------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------------------------------

class ApiError extends Error {
  constructor(status, method, path, body) {
    const detail = typeof body === 'object' && body ? (body.detail ?? JSON.stringify(body)) : String(body);
    super(`${method} ${path} -> ${status}: ${String(detail).slice(0, 300)}`);
    this.status = status;
    this.body = body;
  }
}

let token = null;
async function login() {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, tenant: TENANT }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.accessToken) throw new Error(`Login failed (${res.status}): ${JSON.stringify(body).slice(0, 200)}`);
  token = body.accessToken;
}

async function raw(method, path, body, { auth = true, headers = {}, form = false } = {}) {
  if (auth && !token) await login();
  for (let attempt = 0; attempt < 5; attempt++) {
    const h = { 'x-kasuwa-tenant': TENANT, ...headers };
    if (auth) h.authorization = `Bearer ${token}`;
    let payload;
    if (body !== undefined) {
      if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(body).toString(); }
      else if (typeof body === 'string') payload = body;
      else { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    }
    const res = await fetch(`${API}${path}`, { method, headers: h, body: payload });
    if (res.status === 401 && auth && attempt === 0) { await login(); continue; }
    if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
    const text = await res.text();
    let json = text;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
    return { status: res.status, body: json };
  }
  throw new Error(`Too many retries for ${method} ${path}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Returns the parsed body, or throws ApiError on non-2xx. */
async function api(method, path, body, opts) {
  const r = await raw(method, path, body, opts);
  if (r.status >= 300) throw new ApiError(r.status, method, path, r.body);
  return r.body;
}
const data = (b) => (b && typeof b === 'object' && 'data' in b ? b.data : b);

// ---------------------------------------------------------------------------------------------------------------------
// Time, money, random helpers
// ---------------------------------------------------------------------------------------------------------------------

const TZ = 'Africa/Lagos';
const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const NOW = new Date();
const TODAY = ymd(NOW);
const dayOffset = (n) => new Date(NOW.getTime() + n * 86_400_000);
const dateIn = (n) => ymd(dayOffset(n));
/** ISO instant for local (Lagos, UTC+1) wall-clock time on day offset n. */
const wat = (n, h = 9, m = 0) => new Date(`${ymd(dayOffset(n))}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+01:00`).toISOString();
const agoMin = (min) => new Date(NOW.getTime() - min * 60_000).toISOString();
const inMin = (min) => new Date(NOW.getTime() + min * 60_000).toISOString();

const naira = (n) => ({ amountMinor: String(Math.round(n * 100)), currencyCode: 'NGN' });
const minor = (n) => String(Math.round(n * 100));

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261128);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const ascii = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[ƊɗƁ]/g, 'd').replace(/[Ƙƙ]/g, 'k').replace(/[Ɛɛ]/g, 'e').replace(/[^A-Za-z0-9]/g, '').toLowerCase();

// ---------------------------------------------------------------------------------------------------------------------
// Bookkeeping
// ---------------------------------------------------------------------------------------------------------------------

const counts = {}; // label -> { created, existing }
const skipped = []; // { what, why }
const kept = []; // things reset could not delete
const bump = (label, key) => { (counts[label] ??= { created: 0, existing: 0, deleted: 0 })[key]++; };
const log = (...a) => console.log(...a);
const vlog = (...a) => { if (VERBOSE) console.log('   ', ...a); };
const skip = (what, e) => {
  const why = e instanceof ApiError ? `${e.status} ${String(typeof e.body === 'object' && e.body ? (e.body.detail ?? '') : e.body).slice(0, 140)}` : String(e?.message ?? e);
  skipped.push({ what, why });
  console.log(`   ! skipped ${what}: ${why}`);
};

const S = { ids: {} }; // shared state between steps

async function findOne(object, filter) {
  const r = await api('POST', `/records/${object}/query`, { filter, limit: 1, skipCount: true });
  return r.data?.[0] ?? null;
}
async function findAll(object, filter, max = 1000) {
  const out = [];
  let cursor;
  while (out.length < max) {
    const r = await api('POST', `/records/${object}/query`, { filter, limit: 200, cursor, skipCount: true });
    out.push(...r.data);
    if (!r.pageInfo?.hasNextPage) break;
    cursor = r.pageInfo.endCursor;
  }
  return out;
}
/** Create a record unless one with the same key filter exists. Returns the record. */
async function ensure(object, filter, body, label = object) {
  const hit = await findOne(object, filter);
  if (hit) { bump(label, 'existing'); return hit; }
  const rec = data(await api('POST', `/records/${object}`, body));
  bump(label, 'created');
  return rec;
}
async function destroy(object, filter, label = object) {
  let n = 0;
  for (const r of await findAll(object, filter)) {
    try { await api('DELETE', `/records/${object}/${r.id}?hard=true`); n++; bump(label, 'deleted'); } catch (e) {
      kept.push(`${label} ${r.id}: ${e.message.slice(0, 120)}`);
    }
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------------------------------------------------

// [name, domain, city, state, country, employees, arr (NGN m)]
const COMPANIES = [
  ['Dangote Cement Plc', 'dangotecement.com', 'Lagos', 'Lagos', 'NG', 12000, 4800],
  ['Lekki Gardens Estates', 'lekkigardens.ng', 'Lagos', 'Lagos', 'NG', 640, 310],
  ['Zenith Bank Plc', 'zenithbank.com', 'Lagos', 'Lagos', 'NG', 9800, 6200],
  ['Sahel Haulage', 'sahelhaulage.ng', 'Kano', 'Kano', 'NG', 210, 92],
  ['Wuse Market Traders', 'wusemarket.org', 'Abuja', 'FCT', 'NG', 85, 18],
  ['Medplus Kano', 'medpluskano.ng', 'Kano', 'Kano', 'NG', 320, 140],
  ['Dala Foods', 'dalafoods.ng', 'Kano', 'Kano', 'NG', 480, 260],
  ['Abuja Mall Estates', 'abujamall.ng', 'Abuja', 'FCT', 'NG', 150, 75],
  ['Accra Freight Co.', 'accrafreight.com.gh', 'Accra', 'Greater Accra', 'GH', 260, 130],
  ['Adebayo & Sons Distribution', 'adebayosons.ng', 'Ibadan', 'Oyo', 'NG', 190, 88],
  ['Kano Mills Ltd', 'kanomills.ng', 'Kano', 'Kano', 'NG', 560, 210],
  ['Chisco Transport', 'chisco.ng', 'Lagos', 'Lagos', 'NG', 1300, 420],
  ['Filmhouse Lagos', 'filmhouse.ng', 'Lagos', 'Lagos', 'NG', 780, 380],
  ['Transcorp Hilton Abuja', 'transcorphilton.ng', 'Abuja', 'FCT', 'NG', 1100, 520],
  ['Bayview Bank', 'bayviewbank.ng', 'Lagos', 'Lagos', 'NG', 2400, 1900],
  ['Ikeja Electric', 'ikejaelectric.ng', 'Lagos', 'Lagos', 'NG', 3100, 1450],
  ['Ada Fabrics', 'adafabrics.ng', 'Lagos', 'Lagos', 'NG', 35, 6],
  ['Crestline Telecom', 'crestline.ng', 'Lagos', 'Lagos', 'NG', 4200, 3300],
  ['Ngozi Provisions', 'ngoziprovisions.ng', 'Enugu', 'Enugu', 'NG', 22, 3],
  ['Kwara Agro Processing', 'kwaraagro.ng', 'Ilorin', 'Kwara', 'NG', 140, 54],
  ['Port Harcourt Marine Services', 'phmarine.ng', 'Port Harcourt', 'Rivers', 'NG', 410, 240],
  ['Jos Mining Supplies', 'josmining.ng', 'Jos', 'Plateau', 'NG', 95, 41],
  ['Tema Logistics Ltd', 'temalogistics.com.gh', 'Tema', 'Greater Accra', 'GH', 330, 160],
  ['Kumasi Cocoa Cooperative', 'kumasicocoa.org.gh', 'Kumasi', 'Ashanti', 'GH', 600, 220],
  ['Dakar Fresh Imports', 'dakarfresh.sn', 'Dakar', 'Dakar', 'SN', 120, 70],
  ['Abidjan Telecom Services', 'abidjantelecom.ci', 'Abidjan', 'Lagunes', 'CI', 900, 410],
  ['Enugu Pharma Distributors', 'enugupharma.ng', 'Enugu', 'Enugu', 'NG', 175, 83],
  ['Calabar Hospitality Group', 'calabarhospitality.ng', 'Calabar', 'Cross River', 'NG', 260, 97],
];
const CO = Object.fromEntries(COMPANIES.map((c, i) => [c[0], i]));

// [first, last, title] ; person i belongs to company i % 28, so the order below places the key characters.
const PEOPLE = [
  ['Ngozi', 'Okonkwo', 'Group Procurement Manager'], ['Ọláyínká', 'Adébáyọ̀', 'Head of Property Operations'], ['Chidinma', 'Obi', 'Digital Banking Lead'],
  ['Ɗahiru', 'Ƙasimu', 'Fleet Operations Manager'], ['Zainab', 'Abdullahi', 'Association Secretary'], ['Musa', 'Danjuma', 'Pharmacy Operations Lead'],
  ['Hauwa', 'Garba', 'Head of Distribution'], ['Emeka', 'Nwosu', 'Facilities Director'], ['Ɛfua', 'Mensah', 'Operations Director'],
  ['Kẹ́hìndé', 'Àjàyí', 'Managing Partner'], ['Bashir', 'Yakubu', 'Plant Manager'], ['Tọ́pẹ́', 'Adéwálé', 'Customer Experience Manager'],
  ['Folasade', 'Ogunbanjo', 'Head of Cinemas'], ['Emmanuel', 'Osei', 'Guest Experience Manager'], ['Ikenna', 'Eze', 'Chief Operating Officer'],
  ['Fọláṣadé', 'Ògúnlẹ́yẹ̀', 'Customer Care Director'], ['Adaeze', 'Nnamdi', 'Owner'], ['Kwame', 'Boateng', 'Contact Centre Head'],
  ['Mama Ngozi', 'Okeke', 'Proprietor'], ['Yusuf', 'Ibrahim', 'Operations Manager'], ['Ọ̀ṣun', 'Bámidélé', 'Marine Operations Lead'],
  ['Danladi', 'Bako', 'Procurement Officer'], ['Akosua', 'Asante', 'Logistics Coordinator'], ['Kofi', 'Owusu', 'General Manager'],
  ['Aminata', 'Diop', 'Import Director'], ['Awa', 'Kouassi', 'Customer Service Lead'], ['Obinna', 'Chukwuemeka', 'Supply Chain Manager'],
  ['Ibiene', 'Briggs', 'Group Front Office Manager'], ['Babatunde', 'Fashola', 'Head of Procurement'], ['Chukwuma', 'Ọkafọ̀', 'Customer Success Manager'],
  ['Hadiza', 'Mohammed', 'IT Manager'], ['Segun', 'Adeleke', 'Finance Director'], ['Maryam', 'Sani', 'Dispatch Supervisor'],
  ['Ayọ̀délé', 'Ọlátúnjí', 'Head of Retail'], ['Nneka', 'Uzor', 'Head of Sales'], ['Lamidi', 'Salami', 'Warehouse Manager'],
  ['Efosa', 'Igbinedion', 'Operations Lead'], ['Ama', 'Darko', 'Customer Experience Lead'], ['Sulaiman', 'Aliyu', 'Regional Manager'],
  ['Temitope', 'Ajibade', 'Chief Financial Officer'], ['Amaka', 'Onyeama', 'Marketing Director'], ['Idris', 'Lawal', 'Branch Manager'],
  ['Fatima', 'Bello', 'Call Centre Manager'], ['Oluwaseun', 'Akinwale', 'Head of Digital'], ['Nana', 'Agyeman', 'Sales Operations Manager'],
  ['Mariama', 'Ba', 'Quality Manager'], ['Yaw', 'Frimpong', 'Procurement Lead'], ['Chiamaka', 'Okoro', 'Operations Manager'],
  ['Tunde', 'Ọ̀gúnbámirùn', 'Facilities Manager'], ['Rakiya', 'Usman', 'Customer Care Manager'], ['Uche', 'Anyanwu', 'Head of IT'],
  ['Funmilayo', 'Adesanya', 'Hotel Manager'], ['Gbenga', 'Oyelaran', 'Transport Coordinator'], ['Blessing', 'Etim', 'Admin Manager'],
  ['Halima', 'Dauda', 'Head of Service'], ['Adwoa', 'Quaye', 'Accounts Manager'], ['Ousmane', 'Sow', 'Commercial Director'],
  ['Kouadio', 'Yao', 'Support Team Lead'], ['Nkechi', 'Obiora', 'Pharmacy Director'], ['Ọlátúndé', 'Adéyẹmí', 'Regional Sales Manager'],
];

const CITY = (i) => COMPANIES[i % COMPANIES.length][2];
const PHONE_PREFIX = { NG: ['+23480', '+23481', '+23470', '+23490'], GH: ['+23324', '+23354', '+23320'], SN: ['+22177'], CI: ['+22507'] };
const phoneFor = (i, country) => {
  const p = PHONE_PREFIX[country] ?? PHONE_PREFIX.NG;
  return `${p[i % p.length]}${String(1000000 + ((i * 7919) % 8999999)).padStart(7, '0')}`.slice(0, 14);
};
const personEmail = (i) => {
  const [f, l] = PEOPLE[i];
  return `${ascii(f)}.${ascii(l)}@${COMPANIES[i % COMPANIES.length][1]}`;
};

// [name, company, amount NGN m, stage, close in days, days in stage, win/loss reason]
const OPPS = [
  // Qualification
  ['Haulage dispatch CRM', 'Sahel Haulage', 9.6, 'QUALIFICATION', 63, 4],
  ['Traders’ loyalty programme', 'Wuse Market Traders', 4.3, 'QUALIFICATION', 53, 6],
  ['Pharmacy refill reminders', 'Medplus Kano', 3.2, 'QUALIFICATION', 61, 2],
  ['WhatsApp order desk', 'Ngozi Provisions', 2.4, 'QUALIFICATION', 70, 9],
  ['Cocoa cooperative payments portal', 'Kumasi Cocoa Cooperative', 6.8, 'QUALIFICATION', 80, 3],
  ['Port logistics tracking', 'Port Harcourt Marine Services', 14.5, 'QUALIFICATION', 75, 1],
  ['Branch queue management', 'Bayview Bank', 31.0, 'QUALIFICATION', -6, 24],
  ['Guest complaints line', 'Calabar Hospitality Group', 5.1, 'QUALIFICATION', 66, 17],
  // Discovery
  ['Distributor portal', 'Dala Foods', 12.9, 'DISCOVERY', 16, 5],
  ['Tenant service desk', 'Abuja Mall Estates', 8.8, 'DISCOVERY', 24, 8],
  ['Cross-border dispatch', 'Accra Freight Co.', 52.2, 'DISCOVERY', 21, 3],
  ['Dealer ordering over USSD', 'Kwara Agro Processing', 7.4, 'DISCOVERY', 33, 12],
  ['Fleet breakdown hotline', 'Tema Logistics Ltd', 11.8, 'DISCOVERY', 29, 6],
  ['Mine-site supply ordering', 'Jos Mining Supplies', 4.9, 'DISCOVERY', -3, 21],
  ['Subscriber retention outbound', 'Abidjan Telecom Services', 26.0, 'DISCOVERY', 41, 4],
  // Proposal
  ['Outlet ordering for 220 retailers', 'Adebayo & Sons Distribution', 18.4, 'PROPOSAL', 13, 7],
  ['Mill-gate order tracking', 'Kano Mills Ltd', 11.2, 'PROPOSAL', 11, 5],
  ['Booking line for 14 terminals', 'Chisco Transport', 16.7, 'PROPOSAL', 10, 19],
  ['Estate buyer WhatsApp assistant', 'Lekki Gardens Estates', 22.5, 'PROPOSAL', 19, 4],
  ['Pharma distributor ordering', 'Enugu Pharma Distributors', 9.3, 'PROPOSAL', 27, 10],
  ['Fresh produce import desk', 'Dakar Fresh Imports', 6.1, 'PROPOSAL', 35, 3],
  ['Billing enquiries line', 'Ikeja Electric', 48.0, 'PROPOSAL', -9, 16],
  ['Store reminders on WhatsApp', 'Ada Fabrics', 1.2, 'PROPOSAL', 8, 2],
  // Negotiation
  ['Ticketing for 9 cinemas', 'Filmhouse Lagos', 21.6, 'NEGOTIATION', 5, 6],
  ['Guest WhatsApp concierge', 'Transcorp Hilton Abuja', 18.9, 'NEGOTIATION', 9, 3],
  ['CX pilot, phase 2', 'Zenith Bank Plc', 35.8, 'NEGOTIATION', 18, 8],
  ['Contact centre seats expansion', 'Dangote Cement Plc', 124.5, 'NEGOTIATION', 33, 11],
  ['Branch assistant rollout', 'Bayview Bank', 142.0, 'NEGOTIATION', 33, 9],
  ['Billing dispute desk', 'Ikeja Electric', 96.0, 'NEGOTIATION', 31, 2],
  ['Tier-1 support, Ghana', 'Kumasi Cocoa Cooperative', 17.2, 'NEGOTIATION', 12, 5],
  // Won
  ['Dealer helpline', 'Dangote Cement Plc', 62.25, 'WON', -18, 18],
  ['Buyer support desk', 'Lekki Gardens Estates', 28.0, 'WON', -33, 33],
  ['USSD order tracking', 'Kano Mills Ltd', 4.6125, 'WON', -10, 10],
  ['CX pilot, phase 1', 'Zenith Bank Plc', 35.8, 'WON', -25, 25],
  ['Tier-1 support, Nigeria', 'Crestline Telecom', 80.0, 'WON', -47, 47],
  ['Outlet reminders', 'Ada Fabrics', 0.54, 'WON', -4, 4],
  // Lost
  ['Fleet tracking rollout', 'Chisco Transport', 19.0, 'LOST', -14, 14, 'PRICE'],
  ['Branch helpdesk', 'Medplus Kano', 7.7, 'LOST', -21, 21, 'COMPETITOR'],
  ['Passenger notifications', 'Sahel Haulage', 5.5, 'LOST', -38, 38, 'COMPETITOR'],
  ['Loyalty SMS campaigns', 'Wuse Market Traders', 2.1, 'LOST', -29, 29, 'NO_DECISION'],
];

// [first, last, company, source, status, rating, note]
const LEADS = [
  ['Ìbùkún', 'Adélékè', 'Lagos Island Pharmacy Group', 'WEB', 'NEW', 'HOT', 'Asked for a demo of the WhatsApp inbox.'],
  ['Yusuf', 'Garba', 'Gombe Grains Ltd', 'FORM', 'NEW', 'WARM', 'Downloaded the BPO pricing sheet.'],
  ['Nkechi', 'Eze', 'Aba Garment Cluster', 'REFERRAL', 'WORKING', 'HOT', 'Referred by Adebayo & Sons.'],
  ['Kwesi', 'Appiah', 'Cape Coast Tours', 'WHATSAPP', 'NEW', 'WARM', 'Messaged the sales WhatsApp line.'],
  ['Aisha', 'Sulaiman', 'Kaduna Textile Mills', 'PHONE', 'WORKING', 'WARM', 'Called twice about outbound reminders.'],
  ['Tèmítọ́pẹ́', 'Ọlájídé', 'Ibadan Cold Chain', 'EVENT', 'QUALIFIED', 'HOT', 'Met at the Lagos CX summit.'],
  ['Emeka', 'Okafor', 'Onitsha Traders Union', 'WEB', 'NEW', 'COLD', 'Newsletter sign-up.'],
  ['Hajara', 'Bello', 'Sokoto Poultry Farms', 'MISSED_CALL', 'NEW', 'WARM', 'Missed call, call-back due.'],
  ['Selase', 'Agbeko', 'Ho Rural Bank', 'EMAIL', 'WORKING', 'WARM', 'Replied to the partner mailer.'],
  ['Folarin', 'Balogun', 'Ogun Fresh Dairy', 'FORM', 'QUALIFIED', 'HOT', 'Wants 40 seats from January.'],
  ['Oyindamola', 'Thompson', 'Victoria Island Logistics', 'WEB', 'UNQUALIFIED', 'COLD', 'Too small for managed BPO.'],
  ['Adamu', 'Zubairu', 'Maiduguri Relief Supplies', 'IMPORT', 'NEW', 'COLD', 'From the trade-fair import.'],
  ['Efua', 'Addo', 'Takoradi Port Agents', 'REFERRAL', 'NEW', 'WARM', 'Referral from Tema Logistics.'],
  ['Chinedu', 'Ugwu', 'Nsukka Agro Hub', 'WEB', 'WORKING', 'WARM', 'Wants USSD ordering for farmers.'],
  ['Maimuna', 'Yahaya', 'Katsina Hides and Skins', 'PHONE', 'NEW', 'COLD', 'Asked about call recording.'],
  ['Ọlámidé', 'Adégbìté', 'Lekki Fitness Chain', 'WHATSAPP', 'NEW', 'HOT', 'Wants membership reminders.'],
  ['Kofi', 'Mensah', 'Obuasi Gold Services', 'EVENT', 'WORKING', 'WARM', 'Booth visit at Accra expo.'],
  ['Bukola', 'Salako', 'Abeokuta Brewery Depot', 'FORM', 'QUALIFIED', 'WARM', 'Needs distributor portal.'],
  ['Ismaila', 'Abubakar', 'Kebbi Rice Millers', 'OTHER', 'NEW', 'COLD', 'Walk-in enquiry.'],
  ['Ngozi', 'Ibeh', 'Umuahia Pharma Stores', 'EMAIL', 'NEW', 'WARM', 'Asked for references.'],
];

// [sku, name, family, kind, unit, price NGN]
const PRODUCTS = [
  ['KS-SEAT', 'Contact centre seat, monthly', 'Platform', 'SERVICE', 'seat', 85000],
  ['KS-WA-ONB', 'WhatsApp Business API onboarding', 'Channels', 'SERVICE', 'one-off', 450000],
  ['KS-BPO-V', 'Managed BPO agent, voice (monthly)', 'Managed BPO', 'SERVICE', 'agent', 420000],
  ['KS-BPO-C', 'Managed BPO agent, chat and WhatsApp (monthly)', 'Managed BPO', 'SERVICE', 'agent', 350000],
  ['KS-SMS-100K', 'SMS bundle, 100,000 messages', 'Channels', 'PRODUCT', 'bundle', 380000],
  ['KS-USSD', 'USSD short code, annual', 'Channels', 'SERVICE', 'year', 1200000],
  ['KS-OH', 'Order Hub outlet subscription, monthly', 'Order Hub', 'SERVICE', 'outlet', 5000],
  ['KS-WFM', 'Workforce management add-on, per agent', 'Platform', 'SERVICE', 'agent', 12500],
  ['KS-IMPL', 'Implementation and training, day rate', 'Services', 'SERVICE', 'day', 250000],
  ['KS-SUP', 'Premium support, annual', 'Services', 'SERVICE', 'year', 3600000],
];
const BILLING_PERIOD = { 'KS-SEAT': 'MONTHLY', 'KS-BPO-V': 'MONTHLY', 'KS-BPO-C': 'MONTHLY', 'KS-OH': 'MONTHLY', 'KS-WFM': 'MONTHLY', 'KS-USSD': 'ANNUAL', 'KS-SUP': 'ANNUAL' };
const PRICE_BOOKS = [
  { name: 'Standard price book (NGN)', factor: 1, isStandard: true },
  { name: 'Enterprise 2026 (NGN)', factor: 0.9, isStandard: false },
];

// opportunity name -> [status, lines [sku, qty]]
const QUOTES = [
  ['Outlet ordering for 220 retailers', 'DRAFT', [['KS-OH', 220 * 12], ['KS-IMPL', 6]]],
  ['Mill-gate order tracking', 'SENT', [['KS-SEAT', 40], ['KS-USSD', 1], ['KS-IMPL', 4]]],
  ['Booking line for 14 terminals', 'DRAFT', [['KS-BPO-V', 14], ['KS-WFM', 14]]],
  ['Ticketing for 9 cinemas', 'SENT', [['KS-BPO-C', 18], ['KS-WA-ONB', 9], ['KS-IMPL', 5]]],
  ['Guest WhatsApp concierge', 'APPROVED', [['KS-BPO-C', 12], ['KS-WA-ONB', 1], ['KS-SMS-100K', 3]]],
  ['CX pilot, phase 2', 'ACCEPTED', [['KS-BPO-V', 20], ['KS-WFM', 20], ['KS-SUP', 1]]],
  ['Contact centre seats expansion', 'ACCEPTED', [['KS-SEAT', 300], ['KS-WFM', 300], ['KS-IMPL', 12]]],
  ['Distributor portal', 'DRAFT', [['KS-OH', 120], ['KS-IMPL', 8], ['KS-SUP', 1]]],
];

// key, company, status, due offset days, lines [desc, qty, unit price NGN], payments [amount NGN | 'full' | 'half', method, reference, days ago]
const INVOICES = [
  ['dangote-dealer-helpline', 'Dangote Cement Plc', 'ISSUED', -9, [['Dealer helpline, 60 agent-months', 1, 57_900_000]], [['full', 'bank_transfer', 'TRF FRM DANGOTE CEMENT PLC/INV2271', 0]]],
  ['kano-mills-ussd', 'Kano Mills Ltd', 'ISSUED', -2, [['USSD order tracking, setup and first year', 1, 4_290_000]], [['full', 'ussd', 'USSD737/KANO MILLS LTD/1127', 0]]],
  ['zenith-cx-pilot', 'Zenith Bank Plc', 'ISSUED', 14, [['CX pilot, phase 1, 50% milestone', 1, 33_300_000]], [['half', 'bank_transfer', 'ZENITH BANK PLC CX PILOT 50PCT', 0]]],
  ['ada-fabrics-reminders', 'Ada Fabrics', 'ISSUED', 7, [['Store reminders, WhatsApp onboarding', 1, 502_300]], [['full', 'paystack', 'PSK_3MA81Z', 0]]],
  ['chisco-fleet-support', 'Chisco Transport', 'ISSUED', -5, [['Dispatch hotline, November', 1, 7_767_442]], []],
  ['adebayo-outlet-pilot', 'Adebayo & Sons Distribution', 'DRAFT', 14, [['Outlet ordering pilot, 20 outlets', 1, 288_372]], []],
];
// Unmatched deposits arrive as gateway webhooks against quotes (no invoice yet): quote name, amount NGN m.
const DEPOSITS = [['Ticketing for 9 cinemas', 2.16], ['Guest WhatsApp concierge', 1.89], ['Mill-gate order tracking', 1.2]];

// subject, requester company idx offset, priority, type, channel, status, queue, minutes-left (null none), assignee 'me'|null
const QUEUES = ['Billing', 'Network faults', 'SIM and line', 'Roaming', 'Enterprise'];
const TICKETS = [
  ['No network in Surulere since morning', 'urgent', 'incident', 'phone', 'open', 'Network faults', 'breached'],
  ['Data not delivered after recharge', 'high', 'incident', 'whatsapp', 'open', 'Billing', 12],
  ['Roaming in Accra not working', 'high', 'incident', 'email', 'open', 'Roaming', 21],
  ['Charged twice for 2GB bundle', 'normal', 'question', 'web', 'new', 'Billing', 34],
  ['Port-in stuck for 3 days', 'high', 'problem', 'phone', 'open', 'SIM and line', 48],
  ['Line barred after SIM swap', 'urgent', 'incident', 'phone', 'open', 'SIM and line', 52],
  ['Cannot reach Order Hub dashboard', 'normal', 'question', 'web', 'pending', 'Enterprise', null],
  ['Invoice INV-2290 shows wrong VAT', 'normal', 'question', 'email', 'new', 'Billing', null],
  ['WhatsApp templates still pending approval', 'high', 'task', 'email', 'on_hold', 'Enterprise', null],
  ['USSD session times out on *737#', 'urgent', 'incident', 'sms', 'open', 'Network faults', 'breached'],
  ['Need 20 extra agent seats from January', 'low', 'task', 'email', 'new', 'Enterprise', null],
  ['Call recordings missing for 24 Nov', 'high', 'problem', 'web', 'pending', 'Enterprise', null],
  ['Wrong balance after top-up', 'normal', 'incident', 'whatsapp', 'new', 'Billing', null],
  ['Roaming bundle expired early in Lomé', 'normal', 'question', 'chat', 'solved', 'Roaming', null],
  ['eSIM activation failed on Pixel 8', 'normal', 'incident', 'chat', 'open', 'SIM and line', null],
  ['Password reset link not arriving', 'low', 'question', 'web', 'solved', 'Enterprise', null],
  ['Refund for failed recharge of ₦5,000', 'normal', 'question', 'email', 'solved', 'Billing', null],
  ['Slow data in Kano Sabon Gari', 'normal', 'incident', 'phone', 'new', 'Network faults', null],
  ['Request statement of account, Q3', 'low', 'task', 'email', 'closed', 'Billing', null],
  ['Voice quality dropping on Abuja routes', 'high', 'problem', 'email', 'on_hold', 'Network faults', null],
];

const KB_CATEGORIES = ['Data', 'Billing', 'SIM and line', 'Roaming', 'Devices', 'Internal'];
// title, summary, category, visibility, status, views, helpful%
const KB_ARTICLES = [
  ['Check your data balance with *323#', 'Dial *323#, or use the app. What each line on the balance screen means.', 'Data', 'public', 'published', 31800, 94],
  ['Bundle not delivered after recharge', 'What to do when money leaves your account but the bundle does not arrive.', 'Billing', 'public', 'published', 12400, 86],
  ['Failed recharge, money debited: reversal timelines', 'How long each bank takes to reverse a failed debit, and when we refund instead.', 'Billing', 'public', 'published', 9900, 81],
  ['Port your number to Crestline', 'Keep your number when you move from another network. Takes 2 to 3 working days.', 'SIM and line', 'public', 'published', 6700, 72],
  ['Roaming in Ghana, Togo and Benin', 'Rates, how to turn roaming on, and which partner networks to pick.', 'Roaming', 'public', 'published', 4200, 58],
  ['Set up a 5G SIM', 'Check your phone supports 5G, swap the SIM, and turn on 5G in settings.', 'Devices', 'public', 'published', 3600, 77],
  ['Lift a post-swap fraud hold (FH-2)', 'Agents only. Approval, the lift itself, and what to tell the customer.', 'Internal', 'internal', 'published', 2100, 90],
  ['Escalating a network fault to the NOC', 'Internal runbook: the information the NOC needs before it will open an incident.', 'Internal', 'internal', 'in_review', 0, 0],
  ['Use eSIM on iPhone and Pixel', 'Scan the QR code, install the profile and set your default line.', 'Devices', 'public', 'draft', 0, 0],
  ['Ọ̀nà tuntun láti rà data (Yoruba)', 'Bí a ṣe lè ra data pẹ̀lú *323# àti ohun èlò wa.', 'Data', 'public', 'draft', 0, 0],
];

const SEGMENTS = [
  ['Lagos and Ogun decision makers', 'Directors and heads of department in Lagos and Ogun.', 'person', { filter: { and: [{ city: { in: ['Lagos', 'Ogun'] } }, { jobTitle: { contains: 'Head' } }] }, channel: 'whatsapp' }],
  ['Kano and Abuja operations leads', 'Operations contacts in the North for the dispatch campaign.', 'person', { filter: { or: [{ city: { eq: 'Kano' } }, { city: { eq: 'Abuja' } }] }, channel: 'sms' }],
  ['Ghana and francophone contacts', 'Contacts outside Nigeria for the cross-border launch.', 'person', { filter: { city: { in: ['Accra', 'Tema', 'Kumasi', 'Dakar', 'Abidjan'] } }, channel: 'whatsapp' }],
  ['Hot and warm leads', 'Leads rated hot or warm, not yet converted.', 'lead', { filter: { and: [{ rating: { in: ['HOT', 'WARM'] } }, { isConverted: { eq: false } }] }, channel: 'email' }],
];

// ---------------------------------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------------------------------

const steps = [];
const step = (name, run, reset) => steps.push({ name, run, reset });

step('setup', async () => {
  const dir = data(await api('GET', '/members/directory'));
  const me = dir.find((m) => m.email.toLowerCase() === EMAIL.toLowerCase()) ?? dir[0];
  S.me = me.id;
  const pipes = data(await api('GET', '/sales/pipelines'));
  const p = pipes.find((x) => x.isDefault && x.objectApiName === 'opportunity') ?? pipes[0];
  S.pipeline = p.id;
  log(`signed in as ${me.email} (member ${S.me.slice(0, 8)}), pipeline "${p.name}"`);
});

// ---- accounts and contacts -----------------------------------------------------------------------------------------
step('companies', async () => {
  S.company = {};
  for (const [name, domain, city, state, country, employees, arr] of COMPANIES) {
    const rec = await ensure('company', { name: { eq: name } }, {
      name, domainName: { primaryLinkUrl: `https://${domain}` }, employees, accountType: 'B2B', ownerId: S.me, idealCustomerProfile: arr > 200,
      address: { city, state, country, street1: null }, annualRecurringRevenue: naira(arr * 1_000_000),
    }, 'companies');
    S.company[name] = rec.id;
  }
}, async () => { for (const c of COMPANIES) await destroy('company', { name: { eq: c[0] } }, 'companies'); });

step('people', async () => {
  S.person = [];
  for (let i = 0; i < PEOPLE.length; i++) {
    const [first, last, title] = PEOPLE[i];
    const co = COMPANIES[i % COMPANIES.length];
    const email = personEmail(i);
    const rec = await ensure('person', { 'emails.primaryEmail': { eq: email } }, {
      name: { firstName: first, lastName: last }, emails: { primaryEmail: email }, phones: { primaryPhoneNumber: phoneFor(i, co[4]), primaryPhoneCountryCode: co[4] },
      jobTitle: title, city: co[2], companyId: S.company[co[0]], ownerId: S.me,
    }, 'people');
    S.person.push(rec);
  }
}, async () => { for (let i = 0; i < PEOPLE.length; i++) await destroy('person', { 'emails.primaryEmail': { eq: personEmail(i) } }, 'people'); });

// ---- catalogue -----------------------------------------------------------------------------------------------------
step('catalogue', async () => {
  S.product = {};
  for (const [sku, name, family, kind, unit, price] of PRODUCTS) {
    const rec = await ensure('product', { sku: { eq: sku } }, { sku, name, family, kind, unit, taxCategory: 'STANDARD', billingPeriod: BILLING_PERIOD[sku] ?? 'ONE_OFF', isActive: true, listPrice: naira(price), description: `${name}. Demo catalogue item.` }, 'products');
    S.product[sku] = rec.id;
  }
  S.priceBook = {};
  for (const pb of PRICE_BOOKS) {
    const rec = await ensure('priceBook', { name: { eq: pb.name } }, { name: pb.name, currency: 'NGN', isStandard: pb.isStandard, isActive: true, validFrom: '2026-01-01', validTo: '2026-12-31' }, 'price books');
    S.priceBook[pb.name] = rec.id;
    for (const [sku, , , , , price] of PRODUCTS) {
      await ensure('priceBookEntry', { and: [{ priceBookId: { eq: rec.id } }, { productId: { eq: S.product[sku] } }] }, { priceBookId: rec.id, productId: S.product[sku], unitPrice: naira(price * pb.factor), isActive: true }, 'price book entries');
    }
  }
}, async () => {
  for (const pb of PRICE_BOOKS) {
    const rec = await findOne('priceBook', { name: { eq: pb.name } });
    if (rec) await destroy('priceBookEntry', { priceBookId: { eq: rec.id } }, 'price book entries');
    await destroy('priceBook', { name: { eq: pb.name } }, 'price books');
  }
  for (const p of PRODUCTS) await destroy('product', { sku: { eq: p[0] } }, 'products');
});

// ---- sales ---------------------------------------------------------------------------------------------------------
const oppKey = (o) => o[0];
step('opportunities', async () => {
  S.opp = {};
  const stageKeys = {};
  let wonN = 0;
  for (const o of OPPS) {
    const [name, company, amount, stage, close, age, reason] = o;
    const body = {
      name, companyId: S.company[company], amount: naira(amount * 1_000_000), stage, closeDate: dateIn(close), ownerId: S.me, pipelineId: S.pipeline,
      stageEnteredAt: agoMin(age * 1440 + 30),
      pointOfContactId: S.person[CO[company]]?.id,
    };
    if (stage === 'WON') body.winLossReason = reason ?? ['RELATIONSHIP', 'FEATURES', 'PRICE'][wonN++ % 3];
    else if (reason) body.winLossReason = reason;
    let rec = await ensure('opportunity', { name: { eq: name } }, body, 'opportunities');
    // The create hook stamps stageEnteredAt with "now"; back-date it so rotting and ageing look real.
    const want = new Date(body.stageEnteredAt).getTime();
    if (rec.stageEnteredAt && Math.abs(new Date(rec.stageEnteredAt).getTime() - want) > 12 * 3600_000) {
      try { rec = data(await api('PATCH', `/records/opportunity/${rec.id}`, { stageEnteredAt: body.stageEnteredAt })); } catch (e) { skip('opportunity stageEnteredAt', e); }
    }
    S.opp[name] = rec;
    stageKeys[stage] = (stageKeys[stage] ?? 0) + 1;
  }
  try { await api('POST', '/sales/rotting/scan', {}); } catch (e) { skip('rotting scan', e); }
  log('   stages', JSON.stringify(stageKeys));
}, async () => { for (const o of OPPS) await destroy('opportunity', { name: { eq: oppKey(o) } }, 'opportunities'); });

step('leads', async () => {
  for (let i = 0; i < LEADS.length; i++) {
    const [first, last, company, source, status, rating, notes] = LEADS[i];
    const email = `${ascii(first)}.${ascii(last)}@${ascii(company)}.ng`;
    await ensure('lead', { 'emails.primaryEmail': { eq: email } }, {
      name: { firstName: first, lastName: last }, companyName: company, emails: { primaryEmail: email }, phones: { primaryPhoneNumber: phoneFor(i + 100, 'NG'), primaryPhoneCountryCode: 'NG' },
      source, status, rating, notes, ownerId: S.me, utmSource: source === 'WEB' ? 'google' : null, utmMedium: source === 'WEB' ? 'cpc' : null, utmCampaign: source === 'WEB' ? 'cx-summit-2026' : null,
    }, 'leads');
  }
}, async () => {
  for (const l of LEADS) await destroy('lead', { 'emails.primaryEmail': { eq: `${ascii(l[0])}.${ascii(l[1])}@${ascii(l[2])}.ng` } }, 'leads');
});

// ---- tasks and notes -----------------------------------------------------------------------------------------------
const TASK_TITLES = [
  // [title, day offset, hour, status, [target kind, name]]
  ['Call Ngozi about the seat expansion', 0, 11, 'TODO', ['opp', 'Contact centre seats expansion']],
  ['Send revised quote to Filmhouse', 0, 14, 'TODO', ['opp', 'Ticketing for 9 cinemas']],
  ['Prepare Zenith steering committee deck', 0, 16, 'IN_PROGRESS', ['company', 'Zenith Bank Plc']],
  ['Confirm WhatsApp number verification with Meta', 0, 17, 'TODO', ['company', 'Transcorp Hilton Abuja']],
  ['Chase Chisco for the booking-line sign-off', -1, 10, 'TODO', ['opp', 'Booking line for 14 terminals']],
  ['Follow up Bayview on legal review', -2, 15, 'TODO', ['opp', 'Branch assistant rollout']],
  ['Share USSD test report with Kano Mills', -3, 12, 'IN_PROGRESS', ['company', 'Kano Mills Ltd']],
  ['Update Ikeja Electric stakeholder map', -5, 9, 'TODO', ['opp', 'Billing dispute desk']],
  ['Re-engage Medplus after lost deal', -8, 10, 'TODO', ['company', 'Medplus Kano']],
  ['Book discovery workshop with Dala Foods', 1, 10, 'TODO', ['opp', 'Distributor portal']],
  ['Send case study to Abuja Mall Estates', 2, 13, 'TODO', ['opp', 'Tenant service desk']],
  ['Quarterly business review, Dangote Cement', 4, 11, 'TODO', ['company', 'Dangote Cement Plc']],
  ['Draft Ghana pricing sheet', 5, 15, 'TODO', ['opp', 'Cross-border dispatch']],
  ['Intro call with Abidjan Telecom', 6, 9, 'TODO', ['opp', 'Subscriber retention outbound']],
  ['Renewal conversation, Crestline Telecom', 9, 14, 'TODO', ['company', 'Crestline Telecom']],
  ['Send onboarding checklist to Ada Fabrics', 3, 10, 'TODO', ['company', 'Ada Fabrics']],
  ['Collect signed order form, Lekki Gardens', -12, 11, 'DONE', ['company', 'Lekki Gardens Estates']],
  ['Handover to support, Dangote dealer helpline', -15, 10, 'DONE', ['opp', 'Dealer helpline']],
  ['Invoice Zenith for the first milestone', -22, 16, 'DONE', ['company', 'Zenith Bank Plc']],
  ['Prepare NEGOTIATION brief for Filmhouse', -1, 12, 'DONE', ['opp', 'Ticketing for 9 cinemas']],
].map((t) => ({ title: `${t[0]}`, off: t[1], hour: t[2], status: t[3], target: t[4] }));

const targetOf = (t) => {
  const [kind, name] = t;
  if (kind === 'opp') return { object: 'opportunity', id: S.opp[name]?.id };
  if (kind === 'company') return { object: 'company', id: S.company[name] };
  return null;
};

step('tasks', async () => {
  for (const t of TASK_TITLES) {
    const hit = await findOne('task', { title: { eq: t.title } });
    if (hit) { bump('tasks', 'existing'); continue; }
    const tgt = targetOf(t.target);
    await api('POST', '/tasks', {
      title: t.title, dueAt: wat(t.off, t.hour), status: t.status, assigneeId: S.me, targets: tgt?.id ? [tgt] : [],
      body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Demo task. ${t.target[1]}.` }] }] },
    });
    bump('tasks', 'created');
  }
}, async () => { for (const t of TASK_TITLES) await destroy('task', { title: { eq: t.title } }, 'tasks'); });

// Notes linked to several records each, as in the "note linked to four records" design.
const NOTES = [
  ['Discovery call, Dangote Cement: seat expansion', 'Ngozi confirmed budget for 300 seats from January. Procurement wants a 12-month price lock. Tunde Bello owns the commercial paper; Aisha Yusuf joins for the legal review.', [['company', 'Dangote Cement Plc'], ['opp', 'Contact centre seats expansion'], ['opp', 'Dealer helpline'], ['person', 0]]],
  ['Lekki Gardens: buyer support desk kick-off', 'Ọláyínká wants WhatsApp first, voice second. Average 400 enquiries a day in launch week. Agree a Hausa and Yoruba script pack.', [['company', 'Lekki Gardens Estates'], ['person', 1], ['opp', 'Buyer support desk'], ['opp', 'Estate buyer WhatsApp assistant']]],
  ['Zenith CX pilot: phase 1 review', 'CSAT up from 3.9 to 4.3 over six weeks. Branch-queue deflection is the headline for phase 2. Steering committee on 2 December.', [['company', 'Zenith Bank Plc'], ['opp', 'CX pilot, phase 1'], ['opp', 'CX pilot, phase 2']]],
  ['Bayview Bank legal review', 'Legal asked for a data-residency clause and a 30-day exit. No meeting since proposal v2 on 19 Nov. Aisha to call Ikenna Eze.', [['company', 'Bayview Bank'], ['opp', 'Branch assistant rollout'], ['opp', 'Branch queue management']]],
  ['Ikeja Electric in legal', 'Contract is in legal review for two days. Kept out of commit until the liability cap is agreed.', [['company', 'Ikeja Electric'], ['opp', 'Billing dispute desk'], ['opp', 'Billing enquiries line']]],
  ['Filmhouse: negotiation notes', 'They want per-cinema pricing and a WhatsApp ticket-confirmation flow. Discount ceiling is 8% on the three-year term.', [['company', 'Filmhouse Lagos'], ['opp', 'Ticketing for 9 cinemas'], ['person', 12]]],
  ['Chisco Transport: quiet for 7+ days', 'No reply to the last two e-mails. Try Gbenga Oyelaran on WhatsApp and offer a 14-terminal pilot.', [['company', 'Chisco Transport'], ['opp', 'Booking line for 14 terminals'], ['opp', 'Fleet tracking rollout']]],
  ['Kano Mills USSD go-live', 'Session timeout fixed on *737#. Collections via USSD start 1 December. Reconcile first week manually.', [['company', 'Kano Mills Ltd'], ['opp', 'USSD order tracking'], ['opp', 'Mill-gate order tracking']]],
  ['Ghana expansion call', 'Accra Freight, Tema Logistics and Kumasi Cocoa all want cedi invoicing. Check FX lock on the quote and Paystack Ghana support.', [['company', 'Accra Freight Co.'], ['company', 'Tema Logistics Ltd'], ['company', 'Kumasi Cocoa Cooperative'], ['opp', 'Cross-border dispatch']]],
  ['Transcorp Hilton: concierge pilot scope', 'Guests message in English and French. Handover to the front desk after 10 pm. Pilot at two properties first.', [['company', 'Transcorp Hilton Abuja'], ['opp', 'Guest WhatsApp concierge'], ['person', 13]]],
];

step('notes', async () => {
  for (const [title, text, targets] of NOTES) {
    const hit = await findOne('note', { title: { eq: title } });
    if (hit) { bump('notes', 'existing'); continue; }
    const tg = targets.map(([k, v]) => (k === 'company' ? { object: 'company', id: S.company[v] } : k === 'opp' ? { object: 'opportunity', id: S.opp[v]?.id } : { object: 'person', id: S.person[v]?.id })).filter((t) => t.id);
    await api('POST', '/notes', { title, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, targets: tg });
    bump('notes', 'created');
  }
}, async () => { for (const n of NOTES) await destroy('note', { title: { eq: n[0] } }, 'notes'); });

// ---- quotes, invoices, payments ------------------------------------------------------------------------------------
const quoteName = (opp) => `${opp} · proposal v1`;
step('quotes', async () => {
  S.quote = {};
  const pbId = S.priceBook['Standard price book (NGN)'];
  for (const [oppName, status, lines] of QUOTES) {
    const opp = S.opp[oppName];
    if (!opp) { skip(`quote for ${oppName}`, 'opportunity missing'); continue; }
    let q = await findOne('quote', { name: { eq: quoteName(oppName) } });
    if (q) { bump('quotes', 'existing'); S.quote[oppName] = q; continue; }
    q = data(await api('POST', `/quotes/from-opportunity/${opp.id}`, { name: quoteName(oppName), priceBookId: pbId }));
    bump('quotes', 'created');
    await api('PUT', `/quotes/${q.id}/lines`, { lines: lines.map(([sku, qty]) => ({ productId: S.product[sku], quantity: qty })) });
    const poc = opp.pointOfContactId;
    if (poc) { try { await api('PATCH', `/records/quote/${q.id}`, { contactId: poc }); } catch { /* optional */ } }
    if (status !== 'DRAFT') {
      await api('POST', `/quotes/${q.id}/submit`);
      if (status === 'SENT' || status === 'ACCEPTED') {
        const sent = data(await api('POST', `/quotes/${q.id}/send`));
        if (status === 'ACCEPTED' && sent.publicPath) {
          try { await api('POST', `/public${sent.publicPath.replace(/^\/public/, '')}/accept`, { note: 'Accepted via demo seed.' }, { auth: false }); } catch (e) { skip(`accept quote ${oppName}`, e); }
        }
      }
    }
    S.quote[oppName] = data(await api('GET', `/records/quote/${q.id}`));
    vlog('quote', oppName, S.quote[oppName].status);
  }
}, async () => {
  for (const [oppName] of QUOTES) await destroy('quote', { name: { eq: quoteName(oppName) } }, 'quotes');
});

const invNote = (key) => `[demo:${key}]`;
step('invoices', async () => {
  S.invoice = {};
  for (const [key, company, status, due, lines, pays] of INVOICES) {
    let inv = await findOne('invoice', { notes: { contains: invNote(key) } });
    if (inv) { bump('invoices', 'existing'); S.invoice[key] = inv; continue; }
    const coIdx = CO[company];
    inv = data(await api('POST', '/invoices', {
      companyId: S.company[company], contactId: S.person[coIdx]?.id, currency: 'NGN', dueDate: dateIn(due), notes: `${invNote(key)} Demo invoice.`,
      lines: lines.map(([description, quantity, unit]) => ({ description, quantity, unitPriceMinor: minor(unit) })),
    }));
    bump('invoices', 'created');
    if (status !== 'DRAFT') {
      inv = data(await api('POST', `/invoices/${inv.id}/issue`));
      const total = BigInt(inv.total?.amountMinor ?? '0');
      for (const [amt, method, reference, ago] of pays) {
        const amountMinor = amt === 'full' ? total : amt === 'half' ? total / 2n : BigInt(minor(amt));
        try { await api('POST', `/invoices/${inv.id}/payments`, { amountMinor: String(amountMinor), method, reference, paidAt: agoMin(ago * 1440 + 90) }); } catch (e) { skip(`payment ${reference}`, e); }
      }
    }
    S.invoice[key] = data(await api('GET', `/records/invoice/${inv.id}`));
  }
}, async () => {
  for (const [key] of INVOICES) {
    const inv = await findOne('invoice', { notes: { contains: invNote(key) } });
    if (!inv) continue;
    if (inv.status === 'DRAFT') await destroy('invoice', { id: { eq: inv.id } }, 'invoices');
    else kept.push(`invoice ${inv.invoiceNumber} (${inv.status}): issued invoices are legal records and cannot be deleted by the API`);
  }
});

step('deposits', async () => {
  // Unmatched receipts: a gateway webhook for a quote deposit records a payment with no invoice.
  const secret = 'demo-gateway-secret';
  try { await api('PUT', '/payments/providers/log', { secret, isActive: true }); } catch (e) { return skip('payment provider config', e); }
  const { createHmac } = await import('node:crypto');
  const links = await findAll('paymentLink', {});
  for (const [oppName, amt] of DEPOSITS) {
    const q = S.quote?.[oppName] ?? (await findOne('quote', { name: { eq: quoteName(oppName) } }));
    if (!q) { skip(`deposit ${oppName}`, 'quote missing'); continue; }
    let link = links.find((l) => l.quoteId === q.id);
    if (link) { bump('payment links', 'existing'); continue; }
    try {
      const payer = `accounts@${ascii(oppName).slice(0, 10)}.ng`;
      const made = data(await api('POST', '/payment-links', { quoteId: q.id, amountMinor: minor(amt * 1_000_000), provider: 'log', email: payer }));
      link = await findOne('paymentLink', { id: { eq: made.id ?? made.linkId } }) ?? (await findAll('paymentLink', {})).find((l) => l.quoteId === q.id);
      bump('payment links', 'created');
      const body = JSON.stringify({ eventId: `demo-dep-${q.id}`, reference: link.reference, status: 'success', amountMinor: minor(amt * 1_000_000), currency: 'NGN', email: payer, feeMinor: String(BigInt(minor(amt * 1_000_000)) * 15n / 1000n) });
      const sig = createHmac('sha256', secret).update(body).digest('hex');
      const r = await raw('POST', `/payments/webhooks/log/${TENANT}`, body, { auth: false, headers: { 'content-type': 'application/json', 'x-log-signature': sig } });
      vlog('webhook', oppName, r.status, JSON.stringify(r.body));
      if (r.status >= 300) skip(`deposit webhook ${oppName}`, new ApiError(r.status, 'POST', 'webhook', r.body));
    } catch (e) { skip(`deposit ${oppName}`, e); }
  }
}, async () => {
  for (const [oppName] of DEPOSITS) {
    const q = await findOne('quote', { name: { eq: quoteName(oppName) } });
    if (!q) continue;
    const links = await findAll('paymentLink', { quoteId: { eq: q.id } });
    for (const l of links) {
      for (const p of await findAll('payment', { paymentLinkId: { eq: l.id } })) { try { await api('DELETE', `/records/payment/${p.id}?hard=true`); bump('payments', 'deleted'); } catch (e) { kept.push(`payment ${p.reference}: ${e.message.slice(0, 100)}`); } }
      try { await api('POST', `/payment-links/${l.id}/cancel`); } catch { /* already paid */ }
    }
  }
});

step('payout-setup', async () => {
  // Fee terms (1.5% of the amount, capped) for when a gateway does not report the fee, and where payouts land: bank name and last 4 digits only.
  // Demo keys (not real gateways) so both providers show as connected.
  for (const provider of ['paystack', 'flutterwave']) {
    try { await api('PUT', `/payments/providers/${provider}`, { secret: `demo-${provider}-secret`, isActive: true }); bump('payment providers', 'created'); } catch (e) { skip(`provider ${provider}`, e); }
  }
  for (const provider of ['paystack', 'flutterwave', 'log']) {
    try { await api('PUT', `/payments/providers/${provider}/fees`, { percentBps: 150, flatMinor: '0', capMinor: minor(200_000) }); bump('provider fee terms', 'created'); } catch (e) { skip(`fee terms ${provider}`, e); }
  }
  try { await api('PUT', '/payments/settlement', { bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', payoutDays: 'DAILY' }); bump('settlement account', 'created'); } catch (e) { skip('settlement account', e); }
}, async () => {
  kept.push('provider fee terms and the settlement account are left in place (shared settings, no delete endpoint)');
});

step('bank-transfers', async () => {
  // Bank transfers received outside a gateway: two that resemble open invoices (one part payment, one exact) and one unknown payer.
  const open = (await findAll('invoice', { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } })).filter((i) => BigInt(i.balanceDue?.amountMinor ?? '0') > 0n);
  const names = new Map((await findAll('company', {})).map((c) => [c.id, c.name]));
  const plan = [];
  if (open[0]) plan.push([`demo-bank-1`, names.get(open[0].companyId) ?? 'Demo payer', BigInt(open[0].balanceDue.amountMinor) * 4n / 10n, 'bank_transfer', 'PART PYMT']);
  if (open[1]) plan.push([`demo-bank-2`, names.get(open[1].companyId) ?? 'Demo payer', BigInt(open[1].balanceDue.amountMinor), 'bank_transfer', 'SETTLEMENT']);
  plan.push([`demo-bank-3`, 'Unknown payer', 800000n, 'bank_transfer', null]);
  for (const [reference, payerName, amountMinor, method, narration] of plan) {
    if (await findOne('payment', { reference: { eq: reference } })) { bump('bank transfers', 'existing'); continue; }
    try { await api('POST', '/payments/record', { amountMinor: String(amountMinor), payerName, method, reference, narration: narration ?? undefined }); bump('bank transfers', 'created'); } catch (e) { skip(`bank transfer ${reference}`, e); }
  }
}, async () => {
  for (const ref of ['demo-bank-1', 'demo-bank-2', 'demo-bank-3']) {
    const p = await findOne('payment', { reference: { eq: ref } });
    if (p) { try { await api('DELETE', `/records/payment/${p.id}?hard=true`); bump('bank transfers', 'deleted'); } catch (e) { kept.push(`bank transfer ${ref}`); } }
  }
});

// ---- document activity: customer views of sent quotes, a reminder on the overdue invoice ---------------------------------
step('doc-activity', async () => {
  // One customer view on the quote that was sent to Ticketing for 9 cinemas (the public link logs it; refreshes within five minutes do not count twice).
  const viewed = S.quote?.['Ticketing for 9 cinemas'];
  if (viewed?.status === 'SENT') {
    if (!(await api('GET', `/quotes/${viewed.id}/detail`).then((r) => data(r).views.count).catch(() => 0))) {
      try { const link = data(await api('POST', `/quotes/${viewed.id}/public-link`)); await api('GET', link.publicPath, undefined, { auth: false }); bump('quote views', 'created'); } catch (e) { skip('quote view', e); }
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  const late = (await findAll('invoice', { status: { in: ['ISSUED'] } })).find((i) => i.dueDate && i.dueDate < today);
  if (late) {
    const have = data(await api('GET', `/invoices/${late.id}/detail`)).reminders.length;
    if (!have) { await api('POST', `/invoices/${late.id}/reminders`, { channel: 'whatsapp' }); bump('invoice reminders', 'created'); } else bump('invoice reminders', 'existing');
  }
}, async () => { /* timeline entries stay with their records */ });

// ---- service desk --------------------------------------------------------------------------------------------------
step('service-setup', async () => {
  S.queue = {};
  for (const name of QUEUES) {
    const rec = await ensure('ticketQueue', { name: { eq: name } }, { name, description: `${name} queue (demo)`, assignmentMode: 'round_robin', isDefault: name === 'Enterprise' }, 'ticket queues');
    S.queue[name] = rec.id;
    try { await api('PUT', `/ticket-queues/${rec.id}/members`, { memberId: S.me, isActive: true }); } catch (e) { vlog('queue member', e.message); }
  }
  const policies = data(await api('GET', '/sla-policies'));
  const name = 'Standard support SLA';
  if (policies.find((p) => p.name === name)) bump('SLA policies', 'existing');
  else {
    await api('POST', '/sla-policies', {
      name, description: 'First response in an hour, resolution in a working day, tighter for urgent.', isActive: true,
      milestones: [
        { kind: 'first_response', minutes: 60, byPriority: { urgent: 15, high: 30, normal: 60, low: 240 }, warnPct: 80 },
        { kind: 'resolution', minutes: 480, byPriority: { urgent: 120, high: 240, normal: 480, low: 1440 }, warnPct: 80 },
      ],
    });
    bump('SLA policies', 'created');
  }
}, async () => {
  for (const p of data(await api('GET', '/sla-policies'))) if (p.name === 'Standard support SLA') { try { await api('DELETE', `/sla-policies/${p.id}`); bump('SLA policies', 'deleted'); } catch (e) { kept.push(`SLA policy: ${e.message.slice(0, 100)}`); } }
  for (const n of QUEUES) await destroy('ticketQueue', { name: { eq: n } }, 'ticket queues');
});

step('tickets', async () => {
  S.ticket = {};
  for (let i = 0; i < TICKETS.length; i++) {
    const [subject, priority, ticketType, channel, status, queue, sla] = TICKETS[i];
    let t = await findOne('ticket', { subject: { eq: subject } });
    const unassigned = i % 4 === 3 || status === 'new';
    if (t) {
      bump('tickets', 'existing');
      // Queue routing auto-assigns on intake; keep the intended unassigned ones unassigned.
      if (unassigned && t.assigneeId) { try { t = data(await api('PATCH', `/records/ticket/${t.id}`, { assigneeId: null })); } catch (e) { skip('ticket unassign', e); } }
      S.ticket[subject] = t; continue;
    }
    const person = S.person[(i * 3 + 5) % S.person.length];
    const made = data(await api('POST', '/tickets', {
      subject, description: `${subject}. Reported by ${person.name.firstName} ${person.name.lastName} via ${channel}. Please advise.`, priority, ticketType, channel, contactId: person.id,
      queueId: S.queue[queue] ?? null, assigneeId: unassigned ? null : S.me,
    }));
    bump('tickets', 'created');
    const patch = {};
    if (status !== 'new') patch.status = status;
    if (unassigned) patch.assigneeId = null;
    if (['solved', 'closed'].includes(status)) { patch.solvedAt = agoMin(60 * (6 + i)); if (status === 'closed') patch.closedAt = agoMin(60 * 3); patch.csatScore = [5, 4, 4, 3, 5][i % 5]; }
    if (sla === 'breached') { patch.firstResponseDueAt = agoMin(18); patch.slaBreached = true; }
    else if (typeof sla === 'number') { patch.firstResponseDueAt = inMin(sla); patch.resolutionDueAt = inMin(sla + 240); }
    if (Object.keys(patch).length) {
      try { await api('PATCH', `/records/ticket/${made.id}`, patch); } catch (e) {
        // Retry the plain status alone so the board still reflects the intended state.
        if (patch.status) { try { await api('PATCH', `/records/ticket/${made.id}`, { status: patch.status }); } catch (e2) { skip(`ticket status ${subject}`, e2); } }
        skip(`ticket SLA/timing fields (${subject})`, e);
      }
    }
    if (i % 3 === 0 && status !== 'new') {
      try { await api('POST', `/tickets/${made.id}/reply`, { body: `Hello ${person.name.firstName}, we are looking into this now and will update you shortly.`, kind: 'public', sendEmail: false }); } catch (e) { vlog('reply', e.message); }
    }
    S.ticket[subject] = data(await api('GET', `/records/ticket/${made.id}`));
  }
}, async () => { for (const t of TICKETS) await destroy('ticket', { subject: { eq: t[0] } }, 'tickets'); });

step('survey', async () => {
  const surveys = data(await api('GET', '/surveys'));
  const defs = [['After-resolution CSAT (demo)', 'csat', 'How satisfied were you with the help you received?'], ['Relationship NPS (demo)', 'nps', 'How likely are you to recommend Kasuwa to a colleague? (0 to 10)']];
  S.survey = {};
  for (const [name, kind, question] of defs) {
    let sv = surveys.find((s) => s.name === name);
    if (sv) bump('surveys', 'existing');
    else { sv = data(await api('POST', '/surveys', { name, kind, question, channel: 'email', sendOnSolve: kind === 'csat', isActive: true, thankYou: 'Thank you for your feedback.' })); bump('surveys', 'created'); }
    S.survey[kind] = sv.id;
  }
  const tickets = Object.values(S.ticket ?? {});
  for (const kind of ['csat', 'nps']) {
    const existing = await findAll('surveyResponse', { surveyId: { eq: S.survey[kind] } });
    const want = kind === 'csat' ? 24 : 20;
    for (let n = existing.length; n < want; n++) {
      const score = kind === 'csat' ? pick([5, 5, 5, 4, 4, 4, 3, 2, 1]) : pick([10, 10, 9, 9, 9, 8, 8, 7, 6, 5, 3]);
      const comment = n % 3 === 0 ? pick(['Fast and polite, thank you.', 'Waited too long for a reply.', 'Issue fixed first time.', 'Agent knew the product well.', 'Had to explain the problem twice.']) : null;
      try {
        await api('POST', '/records/surveyResponse', { surveyId: S.survey[kind], kind, channel: 'email', score, comment, personId: S.person[(n * 5) % S.person.length].id, ticketId: tickets[n % Math.max(tickets.length, 1)]?.id ?? null });
        bump('survey responses', 'created');
      } catch (e) { skip('survey responses', e); break; }
    }
    if (existing.length) bump('survey responses', 'existing');
  }
}, async () => {
  for (const sv of data(await api('GET', '/surveys'))) {
    if (!/\(demo\)$/.test(sv.name)) continue;
    await destroy('surveyResponse', { surveyId: { eq: sv.id } }, 'survey responses');
    try { await api('DELETE', `/surveys/${sv.id}`); bump('surveys', 'deleted'); } catch (e) { kept.push(`survey ${sv.name}: ${e.message.slice(0, 100)}`); }
  }
});

step('kb', async () => {
  const cats = data(await api('GET', '/knowledge/categories'));
  S.kbCat = {};
  for (const name of KB_CATEGORIES) {
    let c = cats.find((x) => x.name === name);
    if (c) bump('KB categories', 'existing');
    else { c = data(await api('POST', '/knowledge/categories', { name })); bump('KB categories', 'created'); }
    S.kbCat[name] = c.id;
  }
  for (const [title, summary, cat, visibility, status, views, helpful] of KB_ARTICLES) {
    const hit = await findOne('knowledgeArticle', { title: { eq: title } });
    if (hit) { bump('KB articles', 'existing'); continue; }
    const body = `${summary}\n\n## Steps\n\n1. Open the app or dial the shortcode.\n2. Follow the prompts.\n3. If the problem continues, contact support and quote your ticket number.\n`;
    const a = data(await api('POST', '/knowledge/articles', { title, summary, body, categoryId: S.kbCat[cat], visibility }));
    bump('KB articles', 'created');
    try {
      if (status === 'in_review') await api('POST', `/knowledge/articles/${a.id}/submit`, {});
      if (status === 'published') {
        await api('POST', `/knowledge/articles/${a.id}/submit`, {});
        // Four-eyes rule: the author cannot approve. With a single member the article stays in review.
        if (!S.kbNoReviewer) await api('POST', `/knowledge/articles/${a.id}/approve`, { note: 'Approved for the demo.' });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && /author cannot approve/i.test(JSON.stringify(e.body))) {
        if (!S.kbNoReviewer) skip('KB publish (articles left in review)', 'the author cannot approve their own article and the workspace has one member');
        S.kbNoReviewer = true;
      } else skip(`publish article ${title}`, e);
    }
    if (views) { try { await api('PATCH', `/records/knowledgeArticle/${a.id}`, { viewCount: views, helpfulYes: Math.round(views * helpful / 100 / 8), helpfulNo: Math.round(views * (100 - helpful) / 100 / 8) }); } catch (e) { vlog('kb counters', e.message); } }
  }
}, async () => {
  for (const a of KB_ARTICLES) {
    for (const r of await findAll('knowledgeArticle', { title: { eq: a[0] } })) {
      try { await api('DELETE', `/records/knowledgeArticle/${r.id}?hard=true`); bump('KB articles', 'deleted'); } catch {
        try { await api('POST', `/knowledge/articles/${r.id}/archive`); await api('DELETE', `/records/knowledgeArticle/${r.id}?hard=true`); bump('KB articles', 'deleted'); } catch (e) { kept.push(`KB article ${a[0]}: ${e.message.slice(0, 100)}`); }
      }
    }
  }
  for (const c of data(await api('GET', '/knowledge/categories'))) if (KB_CATEGORIES.includes(c.name)) { try { await api('DELETE', `/knowledge/categories/${c.id}`); bump('KB categories', 'deleted'); } catch (e) { kept.push(`KB category ${c.name}: ${e.message.slice(0, 80)}`); } }
});

// ---- marketing -----------------------------------------------------------------------------------------------------
// Knowledge base signals: searches the help centre could not answer, and one reply reused on several solved tickets
// (these feed "Searches with no good answer" and "Suggested from tickets").
const KB_GAPS = [['how long does port in take', 5], ['esim pixel', 3], ['reverse wrong recharge', 2]];
const REUSED_REPLY = 'Please restart your phone, then dial *123# and choose option 2 to re-activate your line. It can take up to 10 minutes to show.';
step('kb-insights', async () => {
  for (const [text, n] of KB_GAPS) {
    // Agent searches are logged; each query returns nothing because no article covers it.
    for (let i = 0; i < n; i++) { try { await api('GET', `/knowledge/search?q=${encodeURIComponent(text + ' zzqx')}`); } catch (e) { vlog('kb search', e.message); break; } }
    bump('KB searches', 'created');
  }
  const solved = Object.values(S.ticket ?? {}).filter((t) => t.status === 'solved').slice(0, 3);
  for (const t of solved) {
    try {
      const thread = data(await api('GET', `/tickets/${t.id}/thread`));
      if (thread.some((m) => m.bodyText === REUSED_REPLY)) { bump('reused replies', 'existing'); continue; }
      await api('POST', `/tickets/${t.id}/reply`, { body: REUSED_REPLY, kind: 'public', sendEmail: false });
      bump('reused replies', 'created');
    } catch (e) { skip('reused replies', e); }
  }
}, async () => { /* searches and replies are history; nothing to remove */ });

step('marketing', async () => {
  S.segment = {};
  for (const [name, description, objectType, rules] of SEGMENTS) {
    const seg = await ensure('segment', { name: { eq: name } }, { name, description, objectType, rules, mode: 'live', refreshMinutes: 60 }, 'segments');
    S.segment[name] = seg;
    try { await api('POST', `/segments/${seg.id}/refresh`, {}); } catch (e) { vlog('segment refresh', e.message); }
  }
  const welcomeSeg = S.segment[SEGMENTS[0][0]];
  const definition = {
    start: 'welcome',
    steps: [
      { id: 'welcome', type: 'send_whatsapp', settings: { template: 'kasuwa_intro', language: 'en' }, next: 'wait1', x: 80, y: 80 },
      { id: 'wait1', type: 'wait', settings: { days: 2 }, next: 'check', x: 80, y: 200 },
      { id: 'check', type: 'branch', condition: { kind: 'engagement', event: 'email_clicked', withinHours: 72 }, yes: 'notify', no: 'sms', x: 80, y: 320 },
      { id: 'notify', type: 'notify_owner', settings: { message: 'Contact engaged with the intro message.' }, next: null, x: 0, y: 440 },
      { id: 'sms', type: 'send_sms', settings: { body: 'Hi, this is Kasuwa. Would a 20-minute demo help? Reply YES.' }, next: null, x: 200, y: 440 },
    ],
  };
  const jname = 'Welcome journey: new decision makers';
  await ensure('journey', { name: { eq: jname } }, { name: jname, description: 'WhatsApp intro, two-day wait, then branch on engagement.', status: 'draft', entry: { kind: 'segment', segmentId: welcomeSeg.id }, definition, allowReenrol: false }, 'journeys');

  const list = data(await api('GET', '/marketing/broadcasts'));
  const bname = 'Order Hub launch: Kano and Abuja';
  if (list.find((b) => b.name === bname)) bump('broadcasts', 'existing');
  else {
    await api('POST', '/marketing/broadcasts', { name: bname, channel: 'sms', segmentId: S.segment[SEGMENTS[1][0]].id, template: { language: 'en', body: 'Kasuwa Order Hub: let customers order on WhatsApp any time. First month free. Reply STOP to opt out.' } });
    bump('broadcasts', 'created');
  }
}, async () => {
  const bname = 'Order Hub launch: Kano and Abuja';
  for (const b of data(await api('GET', '/marketing/broadcasts'))) if (b.name === bname) { try { await api('POST', `/marketing/broadcasts/${b.id}/cancel`); } catch { /* no delete endpoint */ } kept.push(`broadcast "${bname}" (${b.status}): no delete endpoint, cancelled only`); }
  await destroy('journey', { name: { eq: 'Welcome journey: new decision makers' } }, 'journeys');
  for (const s of SEGMENTS) await destroy('segment', { name: { eq: s[0] } }, 'segments');
});

// ---- omnichannel inbox ---------------------------------------------------------------------------------------------
const CHANNELS = [
  { kind: 'WHATSAPP', provider: 'meta_cloud', name: 'Kasuwa WhatsApp (demo)', identifier: '1055550001', displayPhone: '+234 1 700 5500', credentials: { appSecret: 'demo-app-secret', verifyToken: 'demo-verify', accessToken: 'demo-token', wabaId: '1' } },
  { kind: 'SMS', provider: 'log', name: 'Kasuwa SMS, log driver (demo)', identifier: 'KASUWA', displayPhone: 'KASUWA', credentials: {} },
  { kind: 'WEBCHAT', provider: 'webchat', name: 'Kasuwa website chat (demo)', identifier: null, displayPhone: null, credentials: {}, config: { title: 'Chat with Kasuwa', greeting: 'Hi! How can we help?', preChatFields: ['name', 'email'] } },
];
const WA_CONVOS = [
  [5, ['Good morning, my dealers cannot log in to the helpline portal.', 'It says the number is not registered.']],
  [11, ['Hello, please can you resend invoice INV-2290? The VAT looks wrong.']],
  [1, ['Hi, we want to add a Yoruba script for the buyer desk.', 'Can we test it this week?', 'Thank you!']],
  [17, ['Our agents are seeing duplicate WhatsApp tickets since this morning.']],
  [14, ['Please share the pilot report for the board paper.']],
  [8, ['Akwaaba! Can you quote in cedis for 12 chat agents?']],
];
const SMS_CONVOS = [
  [3, ['STATUS INV-2279']],
  [10, ['USSD session keeps timing out on *737#']],
  [6, ['Please call me back about the distributor portal.']],
  [18, ['Pls resend my payment receipt']],
];
const WEB_CONVOS = [
  ['Tola Bakare', 'tola.bakare@example.ng', '+2348021110001', ['Hi, do you support Hausa-speaking agents for outbound reminders?']],
  ['Kojo Annan', 'kojo.annan@example.com.gh', '+233241110002', ['I would like a demo for our Accra call centre.', 'We have about 40 seats.']],
  ['Aisha Lawal', 'aisha.lawal@example.ng', '+2348031110003', ['What does the WFM add-on cost per agent?']],
];

step('inbox', async () => {
  const { createHmac } = await import('node:crypto');
  const existing = data(await api('GET', '/channels/accounts'));
  S.chan = {};
  for (const c of CHANNELS) {
    let acct = existing.find((a) => a.name === c.name);
    if (acct) bump('channel accounts', 'existing');
    else {
      try { acct = data(await api('POST', '/channels/accounts', { kind: c.kind, provider: c.provider, name: c.name, identifier: c.identifier, displayPhone: c.displayPhone, credentials: c.credentials, config: c.config ?? {} })); bump('channel accounts', 'created'); } catch (e) { skip(`channel account ${c.kind}`, e); continue; }
    }
    S.chan[c.kind] = acct;
  }
  const webhookPath = (a) => new URL(a.webhookUrl).pathname.replace(/^\/api\/v1/, '');
  const seen = async (kind, addr) => (await findAll('conversation', { and: [{ channel: { eq: kind } }, { contactAddress: { eq: addr } }] })).length > 0;

  // WhatsApp: inbound signed with the account's app secret, linked to seeded contacts by phone number.
  if (S.chan.WHATSAPP) {
    for (const [pi, msgs] of WA_CONVOS) {
      const p = S.person[pi];
      const num = p.phones.primaryPhoneNumber;
      if (await seen('WHATSAPP', num)) { bump('WhatsApp threads', 'existing'); continue; }
      let t = Math.floor(Date.now() / 1000) - msgs.length * 240 - pi * 600;
      for (let m = 0; m < msgs.length; m++) {
        const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1055550001', display_phone_number: '2341700550' }, contacts: [{ profile: { name: `${p.name.firstName} ${p.name.lastName}` }, wa_id: num.replace('+', '') }], messages: [{ from: num.replace('+', ''), id: `demo-wa-${pi}-${m}`, timestamp: String(t), type: 'text', text: { body: msgs[m] } }] } }] }] });
        t += 120;
        const sig = `sha256=${createHmac('sha256', 'demo-app-secret').update(body).digest('hex')}`;
        const r = await raw('POST', webhookPath(S.chan.WHATSAPP), body, { auth: false, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig } });
        if (r.status >= 300) { skip('WhatsApp inbound', new ApiError(r.status, 'POST', 'webhook', r.body)); break; }
      }
      bump('WhatsApp threads', 'created');
    }
  }
  // SMS through the log driver.
  if (S.chan.SMS) {
    for (const [pi, msgs] of SMS_CONVOS) {
      const p = S.person[pi];
      const num = p.phones.primaryPhoneNumber;
      if (await seen('SMS', num)) { bump('SMS threads', 'existing'); continue; }
      for (let m = 0; m < msgs.length; m++) {
        const r = await raw('POST', webhookPath(S.chan.SMS), { from: num, text: msgs[m], id: `demo-sms-${pi}-${m}` }, { auth: false });
        if (r.status >= 300) { skip('SMS inbound', new ApiError(r.status, 'POST', 'webhook', r.body)); break; }
      }
      bump('SMS threads', 'created');
    }
  }
  // Web chat: public widget API, one session per visitor.
  if (S.chan.WEBCHAT) {
    const wtoken = new URL(S.chan.WEBCHAT.webhookUrl).pathname.split('/').pop();
    for (const [name, email, phone, msgs] of WEB_CONVOS) {
      const hit = (await findAll('conversation', { channel: { eq: 'WEBCHAT' } })).find((c) => (c.subject ?? '').includes(name) || (c.contactAddress ?? '').includes(email));
      if (hit) { bump('web chat threads', 'existing'); continue; }
      try {
        const sess = data(await api('POST', `/public/webchat/${wtoken}/sessions`, { name, email, phone }, { auth: false }));
        for (const text of msgs) await api('POST', '/public/webchat/messages', { text }, { auth: false, headers: { 'x-webchat-session': sess.sessionToken } });
        bump('web chat threads', 'created');
      } catch (e) { skip(`web chat ${name}`, e); break; }
    }
  }
  // Agent side: a reply on SMS and web chat, assignments, statuses and one internal note.
  const convs = await findAll('conversation', {});
  let i = 0;
  for (const c of convs) {
    i++;
    if (c.assigneeId || !['SMS', 'WEBCHAT', 'WHATSAPP'].includes(c.channel)) continue;
    if (c.channel !== 'WHATSAPP' && i % 2 === 0) {
      // Replies can be refused outside quiet hours; the assignment below still applies.
      try { await api('POST', `/inbox/conversations/${c.id}/reply`, { text: c.channel === 'SMS' ? 'Thanks, we are on it and will update you shortly.' : 'Thanks for reaching out. A colleague will join this chat in a moment.' }); } catch (e) { vlog('reply', e.message); }
    }
    try {
      if (i % 5 !== 0) await api('POST', `/inbox/conversations/${c.id}/assign`, { memberId: S.me });
      if (i % 4 === 1) await api('POST', `/inbox/conversations/${c.id}/notes`, { text: 'Demo note: customer is on the Enterprise plan, handle with priority.' });
      if (i % 7 === 0) await api('POST', `/inbox/conversations/${c.id}/status`, { status: 'DONE' });
    } catch (e) { vlog('inbox action', e.message); }
  }
}, async () => {
  for (const c of await findAll('conversation', {})) {
    const addr = c.contactAddress ?? '';
    const mine = S.person?.length ? S.person.some((p) => p.phones?.primaryPhoneNumber === addr) : true;
    if (mine || /example\.(ng|com\.gh)/.test(addr) || c.channel === 'WEBCHAT') {
      try { await api('DELETE', `/records/conversation/${c.id}?hard=true`); bump('conversations', 'deleted'); } catch (e) { kept.push(`conversation ${c.id.slice(0, 8)}: ${e.message.slice(0, 80)}`); }
    }
  }
  for (const a of data(await api('GET', '/channels/accounts'))) if (CHANNELS.some((c) => c.name === a.name)) { try { await api('DELETE', `/channels/accounts/${a.id}`); bump('channel accounts', 'deleted'); } catch (e) { kept.push(`channel account ${a.name}: ${e.message.slice(0, 80)}`); } }
});

// ---- forecast and wallboard ----------------------------------------------------------------------------------------
step('forecast', async () => {
  const cal = data(await api('GET', '/fiscal/calendar'));
  const periods = data(await api('GET', '/fiscal/periods?kind=QUARTER'));
  if (!periods.length) {
    try { await api('PUT', '/fiscal/calendar', { kind: 'STANDARD', startMonth: cal.startMonth ?? 1, years: [2026, 2027] }); bump('fiscal calendar', 'created'); } catch (e) { return skip('fiscal calendar', e); }
  } else bump('fiscal calendar', 'existing');
  const current = data(await api('GET', '/fiscal/current?kind=QUARTER'));
  if (!current) return skip('forecast quota', 'no current fiscal quarter');
  const name = `${current.name ?? 'Current quarter'} quota (demo)`;
  await ensure('quota', { name: { eq: name } }, { name, ownerType: 'USER', ownerId: S.me, periodId: current.id, amountMinor: Number(minor(360_000_000)), currencyCode: 'NGN' }, 'quotas');
  const note = 'Demo call: Bayview and Ikeja kept out of commit.';
  // Nudge reps who have not submitted, so the screen shows the reminder line.
  try { await api('POST', `/forecast/periods/${current.id}/remind`); bump('forecast reminders', 'created'); } catch (e) { vlog('forecast reminder', e.message); }
  const hist = data(await api('GET', `/forecast/adjustments?periodId=${current.id}&memberId=${S.me}`));
  if (Array.isArray(hist) && hist.some((h) => h.note === note)) bump('forecast adjustments', 'existing');
  else try { await api('POST', '/forecast/adjustments', { periodId: current.id, memberId: S.me, category: 'COMMIT', amountMinor: Number(minor(245_000_000)), note }); bump('forecast adjustments', 'created'); } catch (e) { skip('forecast adjustment', e); }
  S.period = current;
}, async () => {
  for (const q of await findAll('quota', { name: { contains: '(demo)' } })) { try { await api('DELETE', `/records/quota/${q.id}?hard=true`); bump('quotas', 'deleted'); } catch (e) { kept.push(`quota: ${e.message.slice(0, 80)}`); } }
  kept.push('fiscal calendar and forecast adjustment history are left in place (shared settings, no delete endpoint)');
});

step('wallboard', async () => {
  const name = 'Contact centre floor (demo)';
  const boards = data(await api('GET', '/wallboards'));
  if (boards.find((b) => b.name === name)) bump('wallboards', 'existing');
  else { await api('POST', '/wallboards', { name, source: 'computed', slaSeconds: 20, refreshSeconds: 5 }); bump('wallboards', 'created'); }
  // A day of calls so the computed wallboard has numbers.
  const mk = (n, dir, status, minsAgo, wait, talk) => ({
    externalCallId: `demo-call-${n}`, direction: dir, status, provider: 'demo',
    fromNumber: dir === 'INBOUND' ? phoneFor(n, 'NG') : '+2348001234567', toNumber: dir === 'INBOUND' ? '+2341700550' : phoneFor(n, 'NG'),
    startedAt: agoMin(minsAgo), answeredAt: status === 'ANSWERED' || status === 'ENDED' ? agoMin(minsAgo - wait / 60) : null,
    endedAt: status === 'ENDED' || status === 'MISSED' ? agoMin(minsAgo - (wait + talk) / 60) : null, waitSeconds: wait, talkSeconds: status === 'ENDED' ? talk : 0,
    durationSeconds: wait + (status === 'ENDED' ? talk : 0), agentId: S.me, personId: S.person[n % S.person.length]?.id ?? null, campaign: 'Inbound support',
  });
  const calls = [];
  for (let n = 1; n <= 22; n++) calls.push(mk(n, 'INBOUND', n % 7 === 0 ? 'MISSED' : 'ENDED', 20 + n * 17, 6 + ((n * 5) % 40), 120 + ((n * 37) % 420)));
  for (let n = 23; n <= 28; n++) calls.push(mk(n, 'OUTBOUND', 'ENDED', 30 + n * 11, 4, 90 + n * 9));
  for (const c of calls) {
    try { await ensure('call', { externalCallId: { eq: c.externalCallId } }, c, 'calls'); } catch (e) { skip('calls', e); break; }
  }
}, async () => {
  for (const b of data(await api('GET', '/wallboards'))) if (b.name === 'Contact centre floor (demo)') { try { await api('DELETE', `/wallboards/${b.id}`); bump('wallboards', 'deleted'); } catch (e) { kept.push(`wallboard: ${e.message.slice(0, 80)}`); } }
  await destroy('call', { externalCallId: { startsWith: 'demo-call-' } }, 'calls');
});

// ---------------------------------------------------------------------------------------------------------------------
// Call centre (W14-A): voice queues, the caller journey, call scripts and a day of calls to fill the Calls screen
// ---------------------------------------------------------------------------------------------------------------------

const CC_QUEUES = [
  { name: 'Billing', menuKey: '1', routingStrategy: 'LONGEST_IDLE', requiredSkills: ['Billing', 'Pidgin'], callbackAfterSeconds: 180, voicemailAfterSeconds: 600, slTargetPct: 80, slTargetSeconds: 20 },
  { name: 'Network faults', menuKey: '2', routingStrategy: 'SKILLS_FIRST', requiredSkills: ['Network', 'Hausa'], callbackAfterSeconds: 180, voicemailAfterSeconds: 600, slTargetPct: 80, slTargetSeconds: 30 },
  { name: 'SIM and line', menuKey: '3', routingStrategy: 'LONGEST_IDLE', requiredSkills: ['SIM', 'ID checks'], callbackAfterSeconds: 300, voicemailAfterSeconds: null, slTargetPct: 80, slTargetSeconds: 20 },
  { name: 'Roaming', menuKey: '4', routingStrategy: 'ROUND_ROBIN', requiredSkills: ['Roaming', 'French'], callbackAfterSeconds: null, voicemailAfterSeconds: 600, slTargetPct: 80, slTargetSeconds: 30 },
  { name: 'Enterprise', menuKey: '0', routingStrategy: 'ACCOUNT_OWNER', requiredSkills: ['Enterprise'], callbackAfterSeconds: null, voicemailAfterSeconds: null, slTargetPct: 90, slTargetSeconds: 15 },
];

const sayNode = (id, name, text, next, extra = {}) => ({ id, type: 'say', name, text, next, ...extra });
const SIM_SWAP_GRAPH = {
  start: 'greet',
  nodes: [
    sayNode('greet', 'Greeting', 'Good morning, thank you for calling {company.name}. My name is {agent.first}. How can I help today?', 'rec'),
    { id: 'rec', type: 'compliance', name: 'Recording notice', verbatim: true, text: 'This call is recorded for quality and training. Agent ticks once read.', next: 'verify' },
    { id: 'verify', type: 'form', name: 'Verify identity', title: 'Verify identity', text: 'Before I make any change, I need to confirm it is you. Please give me the city you registered in and your job title.',
      fields: [{ object: 'person', field: 'city', label: 'Registered city', kind: 'text', required: true }, { object: 'person', field: 'jobTitle', label: 'Job title', kind: 'text', required: false }], next: 'idmatch' },
    { id: 'idmatch', type: 'branch', name: 'Did the ID match?', variable: 'idcheck', cases: [{ equals: 'match', next: 'confirm', label: 'ID matches' }], default: 'fraud', defaultLabel: 'No match' },
    sayNode('confirm', 'Confirm the new SIM', 'Thank you, {customer.first}. I will swap your line to the new SIM now. It takes about 10 minutes.', 'book'),
    { id: 'fraud', type: 'transfer', name: 'Transfer · Fraud desk', target: 'Fraud desk', text: 'Warm transfer with a note' },
    { id: 'book', type: 'callback', name: 'Book activation check', text: 'Offer a call back in 15 minutes to confirm the new SIM works.', next: 'close' },
    { id: 'close', type: 'end', name: 'End of call', text: 'Thank the caller and close the call.' },
  ],
  translations: { ha: { greet: 'Ina kwana, na gode da kiran {company.name}. Sunana {agent.first}. Yaya zan taimaka yau?', rec: 'Ana nadar wannan kiran don inganci da horo.' } },
};
const simpleGraph = (greeting, close) => ({
  start: 'greet',
  nodes: [sayNode('greet', 'Greeting', greeting, 'ask'),
    { id: 'ask', type: 'question', name: 'What is the issue?', text: 'Ask what the caller needs help with.', variable: 'issue', answerType: 'text', required: true, next: 'close' },
    { id: 'close', type: 'end', name: 'End of call', text: close }],
  translations: { pcm: { greet: greeting, ask: 'Ask wetin dey worry di caller.', close } },
});
const CC_SCRIPTS = [
  { name: 'Billing complaints, inbound', queue: 'Billing', direction: 'INBOUND', graph: simpleGraph('Thank you for calling billing support, {customer.first}.', 'Confirm the refund or fix and thank the caller.'), publish: true },
  { name: 'SIM swap with ID check', queue: 'SIM and line', direction: 'INBOUND', graph: SIM_SWAP_GRAPH, publish: true, draft: true },
  { name: 'Network fault triage', queue: 'Network faults', direction: 'INBOUND', graph: simpleGraph('You have reached network support. Let us find the fault together.', 'Log the ticket and share the reference.'), publish: true },
  { name: 'Win-back, lapsed data users', campaign: 'Win-back', direction: 'OUTBOUND', graph: simpleGraph('Hello {customer.first}, we noticed you have not used data lately.', 'Thank the customer for their time.'), publish: false },
  { name: 'Enterprise onboarding call', queue: null, direction: null, graph: simpleGraph('Welcome to your onboarding call.', 'Agree the next step and close.'), publish: true },
];

const CC_IVR = (ids) => ({
  number: '+234 1 700 0550', lineName: 'Main line',
  hours: { open: '07:00', close: '22:00', days: 'EVERY_DAY', zone: 'WAT' },
  greeting: { languages: ['English', 'Pidgin'], text: 'For billing, press 1. For network and data, press 2. For SIM, swap and port-in, press 3. For roaming, press 4. To speak to someone, press 0.' },
  keys: [
    { key: '1', name: 'Billing and recharge', action: 'QUEUE', queueId: ids.Billing, thenQueue: false, message: { mode: 'TEXT', text: 'You have reached billing and recharge.' } },
    { key: '2', name: 'Network and data', action: 'MENU', thenQueue: false, submenu: { name: 'Network', keys: [
      { key: '1', name: 'No network or calls dropping', action: 'QUEUE', queueId: ids['Network faults'], thenQueue: false },
      { key: '2', name: 'Slow data', action: 'MESSAGE', thenQueue: true, queueId: ids['Network faults'], message: { mode: 'TEXT', text: 'Try switching mobile data off and on, then restart your phone.' } },
    ] } },
    { key: '3', name: 'SIM, swap and port-in', action: 'QUEUE', queueId: ids['SIM and line'], thenQueue: false },
    { key: '4', name: 'Roaming', action: 'QUEUE', queueId: ids.Roaming, thenQueue: false },
    { key: '0', name: 'Speak to someone', action: 'QUEUE', queueId: ids.Billing, thenQueue: false },
  ],
  noKey: { afterSeconds: 8, times: 2, then: 'ANY_AGENT' },
  hold: { announceEverySeconds: 60, message: 'All our agents are busy. Your call matters to us.' },
  voicemail: { destination: 'Inbox' },
});

step('callcentre', async () => {
  const have = Object.fromEntries(data(await api('GET', '/routing/queues')).map((q) => [q.name, q]));
  const ids = {};
  for (const q of CC_QUEUES) {
    if (have[q.name]) { ids[q.name] = have[q.name].id; await api('PATCH', `/routing/queues/${have[q.name].id}`, { ...q, memberIds: [S.me] }); bump('voice queues', 'existing'); continue; }
    const r = data(await api('POST', '/routing/queues', { ...q, mode: 'PULL', memberIds: [S.me] }));
    ids[q.name] = r.id;
    bump('voice queues', 'created');
  }
  await api('PUT', '/telephony/ivr', CC_IVR(ids));
  bump('caller journey', 'created');

  const scripts = data(await api('GET', '/scripts'));
  for (const sc of CC_SCRIPTS) {
    if (scripts.find((x) => x.name === sc.name)) { bump('call scripts', 'existing'); continue; }
    const created = data(await api('POST', '/scripts', { name: sc.name, queue: sc.queue ?? null, campaign: sc.campaign ?? null, direction: sc.direction ?? null }));
    const v1 = data(await api('POST', `/scripts/${created.id}/versions`, { graph: sc.graph }));
    if (sc.publish) await api('POST', `/scripts/versions/${v1.id}/publish`);
    if (sc.draft) await api('POST', `/scripts/${created.id}/versions`, { graph: sc.graph });
    bump('call scripts', 'created');
  }

  // A day of calls on the voice queues, yesterday and today, so the Calls screen has the full range of results.
  const OUTCOMES = ['Resolved', 'Refund raised', 'Escalated', 'Follow-up task', 'SIM swap booked', 'Ticket created'];
  const qnames = CC_QUEUES.map((q) => q.name);
  const callAt = (dayBack, h, m) => new Date(`${ymd(dayOffset(-dayBack))}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+01:00`).toISOString();
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const dayBack = i < 24 ? 1 : 0;
    const h = 8 + ((i * 7) % 14);
    const m = (i * 13) % 60;
    const outbound = i % 9 === 0;
    const kind = outbound ? 'out' : i % 11 === 3 ? 'missed' : i % 17 === 5 ? 'voicemail' : 'answered';
    const wait = 5 + ((i * 11) % 38);
    const talk = 100 + ((i * 53) % 480);
    const start = callAt(dayBack, h, m);
    const answered = kind === 'answered' || kind === 'out';
    rows.push({
      externalCallId: `demo-cc-${i}`, direction: outbound ? 'OUTBOUND' : 'INBOUND', status: answered ? 'ENDED' : 'MISSED', provider: 'demo',
      fromNumber: outbound ? '+2341700550' : phoneFor(i + 40, 'NG'), toNumber: outbound ? phoneFor(i + 40, 'NG') : '+2341700550',
      startedAt: start, answeredAt: answered ? new Date(new Date(start).getTime() + wait * 1000).toISOString() : null,
      endedAt: new Date(new Date(start).getTime() + (wait + (answered ? talk : 0)) * 1000).toISOString(),
      waitSeconds: kind === 'out' ? null : wait, talkSeconds: answered ? talk : 0, durationSeconds: wait + (answered ? talk : 0),
      agentId: answered ? S.me : null, personId: i % 3 === 0 ? null : S.person[i % S.person.length]?.id ?? null, campaign: qnames[i % qnames.length],
      dispositionLabel: kind === 'voicemail' ? 'Voicemail left' : kind === 'missed' ? 'Abandoned in queue' : answered ? OUTCOMES[i % OUTCOMES.length] : null,
      dispositionCode: kind === 'voicemail' ? 'VOICEMAIL' : kind === 'missed' ? 'ABANDONED' : null,
      recordingRef: answered ? `rec-demo-${i}` : null,
    });
  }
  for (const c of rows) {
    try { await ensure('call', { externalCallId: { eq: c.externalCallId } }, c, 'cc calls'); } catch (e) { skip('cc calls', e); break; }
  }
}, async () => {
  await destroy('call', { externalCallId: { startsWith: 'demo-cc-' } }, 'cc calls');
});

// ---------------------------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------------------------

async function hydrate() {
  S.company = Object.fromEntries((await findAll('company', {})).map((c) => [c.name, c.id]));
  S.person = [];
  for (let i = 0; i < PEOPLE.length; i++) { const p = await findOne('person', { 'emails.primaryEmail': { eq: personEmail(i) } }); S.person.push(p ?? { id: null, name: { firstName: PEOPLE[i][0], lastName: PEOPLE[i][1] }, phones: {} }); }
  S.opp = Object.fromEntries((await findAll('opportunity', {})).map((o) => [o.name, o]));
  S.product = Object.fromEntries((await findAll('product', {})).map((p) => [p.sku, p.id]));
  S.priceBook = Object.fromEntries((await findAll('priceBook', {})).map((p) => [p.name, p.id]));
  S.quote = Object.fromEntries((await findAll('quote', {})).map((q) => [q.name.replace(/ · proposal v1$/, ''), q]));
  S.ticket = Object.fromEntries((await findAll('ticket', {})).map((t) => [t.subject, t]));
  S.queue = Object.fromEntries((await findAll('ticketQueue', {})).map((q) => [q.name, q.id]));
}

async function main() {
  log(`${RESET ? 'RESET' : 'SEED'} ${API} tenant=${TENANT}`);
  const order = RESET ? [...steps].reverse() : steps;
  // Steps share lookups (ids by key); load what already exists so any subset of steps can run.
  await steps.find((s) => s.name === 'setup').run();
  await hydrate();
  for (const s of order) {
    if (s.name === 'setup') continue;
    if (ONLY && s.name !== 'setup' && !ONLY.has(s.name)) continue;
    const fn = RESET ? s.reset : s.run;
    if (!fn) continue;
    log(`- ${s.name}`);
    try { await fn(); } catch (e) { skip(`step ${s.name}`, e); if (VERBOSE) console.error(e); }
  }
  log('\nSummary');
  for (const [k, v] of Object.entries(counts)) log(`  ${k.padEnd(22)} created ${String(v.created).padStart(3)}  existing ${String(v.existing).padStart(3)}${v.deleted ? `  deleted ${v.deleted}` : ''}`);
  if (skipped.length) { log('\nSkipped / failed'); for (const s of skipped) log(`  - ${s.what}: ${s.why}`); }
  if (kept.length) { log('\nLeft in place'); for (const k of kept) log(`  - ${k}`); }
}

main().catch((e) => { console.error(e.message); process.exit(1); });

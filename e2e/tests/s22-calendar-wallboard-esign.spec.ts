import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openSession, session } from './support-session';
import { expectClean, watch, type Problems } from './support';

// Story: Amaka's team uses the host calendar, the call-centre wallboard and e-signature in one working day.
// Screenshots (evidence for every step) go to e2e/evidence/s22/; each "probe" records a suspected bug without
// stopping the chain, and the last test lists every failed probe.
test.describe.configure({ mode: 'serial' });

const TAG = Date.now().toString(36);
const EV = 'evidence/s22';
mkdirSync(EV, { recursive: true });
const shots: { file: string; note: string }[] = [];
const probes: { id: string; ok: boolean; detail: string }[] = [];

let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => {
  writeFileSync(`${EV}/README.md`, [
    '# s22 evidence: host calendar, wallboard and e-signature', '',
    `Run tag \`${TAG}\`. Each file is a 1440x900 viewport screenshot taken by e2e/tests/s22-calendar-wallboard-esign.spec.ts.`, '',
    ...shots.map((s) => `- \`${s.file}\`: ${s.note}`), '',
    '## Probes', '', ...probes.map((p) => `- ${p.ok ? 'PASS' : 'FAIL'} \`${p.id}\`: ${p.detail}`), '',
  ].join('\n'));
  await ctx.close();
});

let shotNo = 0;
async function shot(p: Page, name: string, note: string) {
  const file = `${String(++shotNo).padStart(2, '0')}-${name}.png`;
  await p.screenshot({ path: `${EV}/${file}`, fullPage: false });
  shots.push({ file, note });
}
function probe(id: string, ok: boolean, detail: string) {
  probes.push({ id, ok, detail });
  if (!ok) test.info().annotations.push({ type: 'probe-failed', description: `${id}: ${detail}` });
}

async function open(path: string, p: Page = page) {
  await p.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await p.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
}

/** In-page API call with the signed-in session (refresh cookie -> bearer token). */
async function api(method: string, path: string, body?: unknown, p: Page = page): Promise<{ status: number; json: any }> {
  return p.evaluate(async ({ s, method, path, body }) => {
    const rf = await fetch('/api/v1/auth/refresh', { method: 'POST' });
    const { accessToken } = await rf.json();
    const res = await fetch(`/api/v1${path}`, { method, headers: { Authorization: `Bearer ${accessToken}`, 'X-Kasuwa-Tenant': s, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: unknown = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  }, { s: slug, method, path, body });
}
const pub = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`http://localhost:4100/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let json: any = null; try { json = JSON.parse(t); } catch { json = t; }
  return { status: r.status, json };
};

/** A visitor: fresh browser context, no login, errors collected. */
async function visitor(browser: import('@playwright/test').Browser) {
  const vctx = await browser.newContext(); const vp = await vctx.newPage();
  const vprob = watch(vp);
  return { vctx, vp, vprob };
}

// ======================================================================================================
// 1. HOST CALENDAR
// ======================================================================================================
const PAGE_TITLE = `Discovery call ${TAG}`;
const ADDRESS = `discovery-${TAG}`;
const GUEST = `Ngozi Visitor ${TAG}`;
let hostEmail = '';
let slotStart = ''; // ISO of the slot the visitor books
let slotLabel = ''; // "HH:MM" as the booking page shows it
let eventId = '';
let manualId = '';

test('22.1 a booking page for the host is created (validation first)', async () => {
  hostEmail = session().email;
  await open('settings/booking-pages');
  await shot(page, 'calendar-booking-pages-list', 'Settings > Booking pages before creating one');
  await page.getByRole('button', { name: 'New booking page' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New booking page' });
  const create = dlg.getByRole('button', { name: 'Create' });
  await expect(create).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Title' }).fill(PAGE_TITLE);
  await dlg.getByRole('textbox', { name: 'Address name' }).fill(ADDRESS);
  await dlg.getByRole('textbox', { name: 'Host email' }).fill('nope@');
  await expect(create, 'invalid host email is refused').toBeDisabled();
  await shot(page, 'calendar-booking-page-invalid-email', 'New booking page dialog: Create stays disabled for an invalid host email');
  await dlg.getByRole('textbox', { name: 'Host email' }).fill(hostEmail);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByText(PAGE_TITLE).first()).toBeVisible({ timeout: 20000 });
  await shot(page, 'calendar-booking-page-created', 'The booking page is created with the host email set to the signed-in user');
  expectClean(problems, '22.1');
});

test('22.2 a visitor (no login) books a slot on the public page', async ({ browser }) => {
  const { vctx, vp, vprob } = await visitor(browser);
  await vp.goto(`/book/${slug}/${ADDRESS}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText(PAGE_TITLE).first()).toBeVisible({ timeout: 30000 });
  await shot(vp, 'calendar-public-booking-page', 'Public booking page as an anonymous visitor');
  // first day with offered times
  const days = vp.locator('section > div > button[aria-pressed]');
  await expect(days.first()).toBeVisible({ timeout: 20000 });
  await days.first().click();
  const times = vp.locator('ul > li > button[aria-pressed]');
  await expect(times.first()).toBeVisible();
  slotLabel = (await times.first().innerText({ timeout: 5000 })).trim();
  await shot(vp, 'calendar-public-pick-time', `Visitor picked a day; the first offered time is ${slotLabel}`);
  await times.first().click();
  await vp.getByRole('button', { name: `Continue with ${slotLabel}` }).click();
  const confirm = vp.getByRole('button', { name: 'Confirm booking' });
  await expect(confirm).toBeDisabled();
  await vp.getByRole('textbox', { name: 'Your name' }).fill(GUEST);
  await vp.getByRole('textbox', { name: 'Your email' }).fill('bad-email');
  await expect(confirm).toBeDisabled();
  await shot(vp, 'calendar-public-details-invalid', 'Details step: Confirm booking disabled until the email is valid');
  await vp.getByRole('textbox', { name: 'Your email' }).fill(`ngozi-${TAG}@test.kasuwa.dev`);
  await confirm.click();
  await expect(vp.getByRole('status').getByText(/booked/i).first()).toBeVisible({ timeout: 20000 });
  await shot(vp, 'calendar-public-booked', 'Visitor sees the booking confirmation');
  expect(vprob.pageErrors).toEqual([]);
  expect(vprob.badResponses).toEqual([]);
  await vctx.close();
  // remember the exact slot from the API (first offered slot before booking is now taken: look it up from the host side)
  const b = await api('GET', '/booking-pages');
  const pageRow = (b.json.data as { id: string; slug: string }[]).find((x) => x.slug === ADDRESS)!;
  const bookings = await api('GET', `/booking-pages/${pageRow.id}/bookings`);
  expect(bookings.json.data).toHaveLength(1);
  slotStart = bookings.json.data[0].starts_at;
});

test('22.3 the booking shows on the host calendar on the right day and time with the visitor name', async () => {
  await open('calendar');
  const row = page.getByRole('listitem').filter({ hasText: GUEST });
  await expect(row).toBeVisible({ timeout: 20000 });
  await shot(page, 'calendar-booking-appears', 'My calendar lists the new booking under its day with the visitor name');
  const rowText = (await row.innerText({ timeout: 5000 })).replace(/\s+/g, ' ');
  const exp = await page.evaluate((iso) => ({
    day: new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    time: new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
  }), slotStart);
  const section = page.getByRole('region').filter({ has: row });
  const heading = (await section.getByRole('heading', { level: 3 }).innerText({ timeout: 5000 })).trim();
  probe('cal-booking-day', heading === exp.day, `heading "${heading}" vs expected "${exp.day}"`);
  probe('cal-booking-time', rowText.includes(exp.time), `row "${rowText.slice(0, 90)}" vs expected time ${exp.time} (public page showed ${slotLabel})`);
  probe('cal-booking-guest-chip', rowText.includes(GUEST), 'guest shown as participant chip');
  expect(rowText).toContain(GUEST);
  expectClean(problems, '22.3');
});

test('22.4 the booking survives a reload and is listed in the page Bookings panel', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('listitem').filter({ hasText: GUEST })).toBeVisible({ timeout: 20000 });
  await open('settings/booking-pages');
  await page.getByText(PAGE_TITLE).first().click();
  await page.getByRole('button', { name: /^Bookings/ }).first().click();
  const sheet = page.getByRole('dialog').first();
  await expect(sheet.getByText(GUEST)).toBeVisible({ timeout: 15000 });
  await shot(page, 'calendar-bookings-panel-upcoming', 'Booking page > Bookings panel: the visitor appears under Upcoming 1');
  await expect(sheet.getByText(/Upcoming 1/)).toBeVisible();
  expectClean(problems, '22.4');
});

test('22.5 the booked slot is no longer offered on the public page and a second booking of it is refused', async ({ browser }) => {
  await page.keyboard.press('Escape').catch(() => undefined);
  const r = await pub('POST', `/public/booking/${slug}/${ADDRESS}/book`, { name: 'Second Visitor', email: `second-${TAG}@test.kasuwa.dev`, startsAt: slotStart });
  probe('cal-double-booking-refused', r.status === 409, `second booking of the same slot answered ${r.status}`);
  const slots = await pub('GET', `/public/booking/${slug}/${ADDRESS}/slots`);
  const still = (slots.json.data as { start: string }[]).some((s) => new Date(s.start).getTime() === new Date(slotStart).getTime());
  probe('cal-slot-hidden-after-booking', !still, 'booked start time is absent from the public slot list');
  const { vctx, vp } = await visitor(browser);
  await vp.goto(`/book/${slug}/${ADDRESS}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText(PAGE_TITLE).first()).toBeVisible({ timeout: 30000 });
  await vp.locator('section > div > button[aria-pressed]').first().click();
  await expect(vp.locator('ul > li > button[aria-pressed]').first()).toBeVisible();
  const labels = await vp.locator('ul > li > button[aria-pressed]').allInnerTexts();
  probe('cal-slot-hidden-in-ui', !labels.map((l) => l.trim()).includes(slotLabel), `offered times: ${labels.join(', ').slice(0, 80)}`);
  await shot(vp, 'calendar-public-slot-taken', `Public page after the booking: ${slotLabel} is no longer in the list`);
  await vctx.close();
});

test('22.6 a manual event needs a title and an end after the start; it appears, persists and can be cancelled', async () => {
  // a working day inside the booking page's hours (so the next test can check that it blocks the public slot)
  const offered = ((await pub('GET', `/public/booking/${slug}/${ADDRESS}/slots`)).json.data as { start: string }[]).map((x) => new Date(x.start));
  const target = offered.find((d) => d.getHours() === 14 && d.toDateString() !== new Date(slotStart).toDateString())!;
  expect(target, 'a 14:00 slot on another day').toBeTruthy();
  await open('calendar');
  await page.getByRole('button', { name: 'New event' }).first().click();
  const panel = page.getByRole('dialog').last();
  const save = panel.getByRole('button', { name: 'Save and invite' });
  await expect(save).toBeDisabled();
  await shot(page, 'calendar-new-event-empty', 'New event panel: Save disabled while empty');
  await panel.getByLabel('Title').fill(`Team sync ${TAG}`);
  await expect(save, 'still disabled without dates').toBeDisabled();
  // start picker: pick a day three days ahead, then a time
  const pickDate = async (which: 'Starts' | 'Ends', d: Date, hhmm: string) => {
    await panel.getByLabel(which).first().click();
    const cell = page.getByRole('gridcell', { name: d.toDateString() });
    await cell.click();
    await page.getByLabel('Time').last().fill(hhmm);
    await page.keyboard.press('Tab');
  };
  await pickDate('Starts', target, '14:00');
  await page.keyboard.press('Escape');
  await shot(page, 'calendar-new-event-start-set', 'Start set to 14:00 on a working day; end defaults to one hour later');
  await panel.getByLabel('Attendees (emails)').fill(`colleague-${TAG}@test.kasuwa.dev`);
  await expect(save).toBeEnabled({ timeout: 5000 });
  await save.click();
  await expect(page.getByRole('listitem').filter({ hasText: `Team sync ${TAG}` })).toBeVisible({ timeout: 20000 });
  await shot(page, 'calendar-manual-event-created', 'The manual event is on the calendar');
  const list = await api('GET', `/calendar/events?from=${new Date().toISOString()}&to=${new Date(Date.now() + 20 * 86400000).toISOString()}`);
  const mine = (list.json.data as { id: string; title: string; organizer_email?: string; participants: { email: string; isOrganizer: boolean }[] }[]).find((e) => e.title === `Team sync ${TAG}`)!;
  manualId = mine.id;
  const organizer = mine.participants.find((p) => p.isOrganizer)?.email ?? '';
  probe('cal-manual-organizer-is-host', organizer.toLowerCase() === hostEmail.toLowerCase(), `organizer of a manual event is "${organizer}" (host is the signed-in user)`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('listitem').filter({ hasText: `Team sync ${TAG}` })).toBeVisible({ timeout: 20000 });
  expectClean(problems, '22.6');
});

test('22.7 a manual event that overlaps the host booking page hours blocks that slot publicly', async ({ browser }) => {
  // the host email on the page is the signed-in user, who organises the manual event
  const slots = await pub('GET', `/public/booking/${slug}/${ADDRESS}/slots`);
  const list = (slots.json.data as { start: string }[]);
  const ev = await api('GET', `/calendar/events?from=${new Date().toISOString()}&to=${new Date(Date.now() + 20 * 86400000).toISOString()}`);
  const manual = (ev.json.data as { id: string; starts_at: string; ends_at: string; title: string }[]).find((e) => e.id === manualId)!;
  const overlapping = list.filter((s) => new Date(s.start) < new Date(manual.ends_at) && new Date(s.start).getTime() + 30 * 60000 > new Date(manual.starts_at).getTime());
  probe('cal-manual-event-blocks-slot', overlapping.length === 0, `${overlapping.length} public slot(s) still offered during "Team sync" (${manual.starts_at} - ${manual.ends_at}); the host is busy then`);
  const { vctx, vp } = await visitor(browser);
  await vp.goto(`/book/${slug}/${ADDRESS}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText(PAGE_TITLE).first()).toBeVisible({ timeout: 30000 });
  const t = new Date(manual.starts_at);
  await vp.locator('section > div > button', { hasText: new RegExp(`^${t.getDate()}$`) }).first().click();
  const labels = await vp.locator('ul > li > button[aria-pressed]').allInnerTexts();
  await shot(vp, 'calendar-public-day-with-host-event', `Public page for the day of the host's 14:00 event: offered times ${labels.slice(0, 8).join(', ')}...`);
  await vctx.close();
});

test('22.8 cancelling the manual event asks first, and it frees its time', async () => {
  await open('calendar');
  const row = page.getByRole('listitem').filter({ hasText: `Team sync ${TAG}` });
  await row.getByRole('button', { name: 'Cancel event' }).click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
  await expect(dlg.getByText(/Cancel .Team sync/)).toBeVisible();
  await shot(page, 'calendar-cancel-event-confirm', 'In-app confirmation (no native dialog) before cancelling an event');
  await dlg.getByRole('button', { name: 'Keep it' }).click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Cancel event' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: 'Cancel event' }).click();
  await expect(row).toBeHidden({ timeout: 15000 });
  await shot(page, 'calendar-event-cancelled', 'Event gone from the calendar after cancelling');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('listitem').filter({ hasText: `Team sync ${TAG}` })).toHaveCount(0);
  expectClean(problems, '22.8');
});

test('22.9 events outside the visible window: the calendar offers a way to see the next month and past events', async () => {
  const far = new Date(Date.now() + 25 * 86400000); far.setHours(11, 0, 0, 0);
  const created = await api('POST', '/calendar/events', { title: `Far event ${TAG}`, startsAt: far.toISOString(), endsAt: new Date(far.getTime() + 3600000).toISOString(), attendees: [] });
  expect(created.status).toBe(201);
  const past = new Date(Date.now() - 2 * 86400000); past.setHours(11, 0, 0, 0);
  const created2 = await api('POST', '/calendar/events', { title: `Past event ${TAG}`, startsAt: past.toISOString(), endsAt: new Date(past.getTime() + 3600000).toISOString(), attendees: [] });
  expect(created2.status).toBe(201);
  await open('calendar');
  await page.waitForTimeout(1500);
  const farRow = page.getByRole('listitem').filter({ hasText: `Far event ${TAG}` });
  const pastRow = page.getByRole('listitem').filter({ hasText: `Past event ${TAG}` });
  const range = page.getByRole('combobox', { name: 'Period' });
  await shot(page, 'calendar-default-window', 'Default window (next 2 weeks): an event 25 days ahead and one two days ago are not listed');
  expect(await farRow.isVisible()).toBe(false);
  const hasRange = (await range.count()) > 0;
  probe('cal-range-control-exists', hasRange, 'calendar has a period control');
  if (hasRange) {
    await range.click();
    await shot(page, 'calendar-period-menu', 'Period menu: next 2 weeks, 30 days, 3 months, past 30 days');
    await page.getByRole('option', { name: 'Next 3 months' }).click();
    await expect(farRow).toBeVisible({ timeout: 15000 });
    await shot(page, 'calendar-wider-window', 'Next 3 months: the far event is listed');
    await range.click();
    await page.getByRole('option', { name: 'Past 30 days' }).click();
    await expect(pastRow).toBeVisible({ timeout: 15000 });
    await expect(farRow).toBeHidden();
    await shot(page, 'calendar-past-window', 'Past 30 days: the past event is listed, the far one is not');
  }
  probe('cal-far-and-past-reachable', hasRange, 'far-future and past events can be shown');
  for (const r of [created, created2]) await api('POST', `/calendar/events/${r.json.data.id}/cancel`);
});

test('22.10 cancelling the booking from the calendar frees the slot publicly and shows as Cancelled on the page', async ({ browser }) => {
  await open('calendar');
  const row = page.getByRole('listitem').filter({ hasText: GUEST });
  await expect(row).toBeVisible({ timeout: 20000 });
  await row.getByRole('button', { name: 'Cancel event' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: 'Cancel event' }).click();
  await expect(row).toBeHidden({ timeout: 15000 });
  await shot(page, 'calendar-booking-cancelled', 'Booking removed from the host calendar after Cancel event');
  const slots = await pub('GET', `/public/booking/${slug}/${ADDRESS}/slots`);
  const freed = (slots.json.data as { start: string }[]).some((s) => new Date(s.start).getTime() === new Date(slotStart).getTime());
  probe('cal-cancel-frees-slot', freed, 'after the host cancels, the slot is offered again on the public page');
  const b = await api('GET', '/booking-pages');
  const pageRow = (b.json.data as { id: string; slug: string }[]).find((x) => x.slug === ADDRESS)!;
  const bookings = await api('GET', `/booking-pages/${pageRow.id}/bookings`);
  probe('cal-cancel-marks-booking', bookings.json.data[0]?.status === 'cancelled', `booking status after cancel: ${bookings.json.data[0]?.status}`);
  await open('settings/booking-pages');
  await page.getByText(PAGE_TITLE).first().click();
  await page.getByRole('button', { name: /^Bookings/ }).first().click();
  const sheet = page.getByRole('dialog').first();
  await sheet.getByRole('button', { name: /^Cancelled/ }).or(sheet.getByText(/^Cancelled/)).first().click().catch(() => undefined);
  await shot(page, 'calendar-bookings-panel-after-cancel', 'Bookings panel after the cancel: the booking should be under Cancelled, not Upcoming');
  const { vctx, vp } = await visitor(browser);
  await vp.goto(`/book/${slug}/${ADDRESS}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText(PAGE_TITLE).first()).toBeVisible({ timeout: 30000 });
  await vp.locator('section > div > button[aria-pressed]').first().click();
  await shot(vp, 'calendar-public-after-cancel', 'Public page after the host cancelled: the freed time should be offered again');
  await vctx.close();
});

// ======================================================================================================
// 2. WALLBOARD
// ======================================================================================================
const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
};
let tenantId = '';
let connId = ''; let connSecret = '';
let queueName = ''; let queueId = '';
let boardId = '';
let convId = '';
let baseLive: any = null;
const live = async () => (await api('GET', '/wallboards/live')).json.data;
async function postEvents(events: Record<string, unknown>[]) {
  const body = { events };
  const at = Math.floor(Date.now() / 1000);
  const sig = `t=${at},v1=${createHmac('sha256', connSecret).update(`${at}.${canonical(body)}`).digest('hex')}`;
  const r = await fetch(`http://localhost:4100/api/v1/telephony/webhooks/${tenantId}/${connId}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kasuwa-signature': sig }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

test('22.11 the wallboard shows its empty state when nothing is happening', async () => {
  tenantId = ((await api('GET', '/auth/me')).json.data.memberships as { tenant: { id: string; slug: string } }[]).find((m) => m.tenant.slug === slug)!.tenant.id;
  baseLive = await live();
  queueName = baseLive.queueOptions[0].name; queueId = baseLive.queueOptions[0].id;
  await open('wallboards');
  await expect(page.getByText('Waiting now')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(800);
  await shot(page, 'wallboard-empty-state', 'Wallboard with no waiting callers: dashes for service level / abandoned / handle time, empty floor');
  for (const label of ['Waiting now', 'Service level today', 'Answered', 'Abandoned', 'Avg handle', 'Queues', 'On the floor', 'Needs attention']) {
    await expect(page.getByText(label, { exact: false }).first(), label).toBeVisible();
  }
  if (baseLive.answered.offered === 0) {
    await expect(page.getByText('No callers waiting')).toBeVisible();
    await expect(page.getByText('No inbound calls yet')).toBeVisible();
    await expect(page.getByText('Nobody is signed in to the queues.')).toBeVisible();
    await expect(page.getByText('Nothing needs attention right now.')).toBeVisible();
  }
  expectClean(problems, '22.11');
});

test('22.12 the clock ticks and the figures refresh by themselves', async () => {
  const status = page.getByRole('status').filter({ hasText: 'Live' });
  const t1 = await status.innerText({ timeout: 5000 });
  await page.waitForTimeout(2200);
  const t2 = await status.innerText({ timeout: 5000 });
  probe('wb-clock-ticks', t1 !== t2, `live clock "${t1.replace(/\s+/g, ' ')}" -> "${t2.replace(/\s+/g, ' ')}"`);
  const hits: number[] = [];
  const on = (r: import('@playwright/test').Response) => { if (/\/wallboards\/live/.test(r.url())) hits.push(Date.now()); };
  page.on('response', on);
  await page.waitForTimeout(12000);
  page.off('response', on);
  probe('wb-auto-refresh', hits.length >= 2, `${hits.length} refreshes of /wallboards/live in 12 s (promised every 5 s)`);
  await shot(page, 'wallboard-after-refresh', `Wallboard after ${hits.length} automatic refreshes`);
});

test('22.13 the queue filter narrows the board to one queue and back', async () => {
  const filter = page.getByRole('button', { name: 'Queue', exact: true });
  await filter.click();
  await shot(page, 'wallboard-queue-menu', 'Queue filter menu lists All queues and every voice queue');
  const req = page.waitForResponse((r) => /wallboards\/live\?queue=/.test(r.url()), { timeout: 15000 });
  await page.getByRole('menuitem', { name: queueName }).click();
  expect((await req).status()).toBe(200);
  await expect(page.getByText(`${queueName} · updates every`)).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2); // head + one queue
  await shot(page, 'wallboard-queue-filtered', `Filtered to ${queueName}: subtitle and table show only that queue`);
  await filter.click();
  await page.getByRole('menuitem', { name: 'All queues' }).click();
  await expect(page.getByText('all queues · updates every')).toBeVisible();
  await expect.poll(async () => page.getByRole('row').count(), { timeout: 15000 }).toBeGreaterThan(2);
  expectClean(problems, '22.13');
});

test('22.14 TV boards: create (validation), open the full-screen view, delete', async () => {
  await page.getByRole('button', { name: 'Open TV view' }).click();
  await expect(page.getByRole('menuitem', { name: 'Manage TV boards' })).toBeVisible();
  await shot(page, 'wallboard-tv-menu', 'Open TV view menu with no boards yet: New TV board and Manage TV boards');
  await page.getByRole('menuitem', { name: 'Manage TV boards' }).click();
  const sheet = page.getByRole('dialog').filter({ hasText: 'TV boards' });
  await expect(sheet.getByText(/No TV boards yet|Open/).first()).toBeVisible();
  const create = sheet.getByRole('button', { name: 'Create board' });
  await expect(create).toBeDisabled();
  await shot(page, 'wallboard-tv-manage-empty', 'Manage TV boards sheet: Create disabled until a name is typed');
  await sheet.getByLabel('Name').fill(`Floor TV ${TAG}`);
  await sheet.getByLabel('Service level seconds').fill('20');
  await create.click();
  await expect(sheet.getByText(`Floor TV ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await shot(page, 'wallboard-tv-board-created', 'The new TV board is listed with Open and Delete');
  const nav = page.waitForURL(/\/tv\/.+\/wallboard\//, { timeout: 20000 });
  await sheet.getByRole('listitem').filter({ hasText: `Floor TV ${TAG}` }).first().getByRole('button', { name: 'Open' }).click();
  await nav;
  boardId = page.url().split('/').pop()!;
  await expect(page.getByTestId('tile-waiting')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await shot(page, 'wallboard-tv-view', 'Full-screen TV view of the board: tiles for service level, waiting, longest wait, handle time, abandoned, agents');
  await expect(page.getByTestId('tile-sla')).toBeVisible();
  await expect(page.getByText(/Source: .* · (live|refreshing every few seconds)/)).toBeVisible();
});

test('22.15 simulated calls (signed webhook) move the wallboard figures and the TV tiles', async () => {
  test.setTimeout(420_000);
  // "today" on the wallboard is the Lagos day: events a few minutes old must not straddle midnight
  const lagos = new Date(Date.now() + 3600_000);
  const sinceMidnight = lagos.getUTCHours() * 60 + lagos.getUTCMinutes();
  if (sinceMidnight < 5) await new Promise((r) => setTimeout(r, (5 - sinceMidnight) * 60_000 + 5_000));
  // a fake telephony connection in this workspace; events are signed with its own secret
  connSecret = `s22-${TAG}-${'x'.repeat(24)}`;
  const c = await api('POST', '/telephony/connections', { provider: 'fake', name: `S22 simulator ${TAG}`, secrets: { webhookSecret: connSecret } });
  expect([200, 201]).toContain(c.status);
  connId = c.json.data.id;
  const before = await live();
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const n = (k: string) => `s22-${TAG}-${k}`;
  const base = { direction: 'INBOUND', from: '+2348031112222', campaign: queueName, queue: queueName };
  const ev = [
    { eventId: n('a1'), kind: 'call.ringing', externalCallId: n('A'), at: iso(now - 150_000), ...base },
    { eventId: n('a2'), kind: 'call.answered', externalCallId: n('A'), at: iso(now - 140_000), ...base },
    { eventId: n('a3'), kind: 'call.ended', externalCallId: n('A'), at: iso(now - 20_000), durationSeconds: 130, ...base },
    { eventId: n('b1'), kind: 'call.ringing', externalCallId: n('B'), at: iso(now - 100_000), ...base },
    { eventId: n('b2'), kind: 'call.ended', externalCallId: n('B'), at: iso(now - 70_000), ...base },
    { eventId: n('c1'), kind: 'call.ringing', externalCallId: n('C'), at: iso(now - 60_000), ...base },
    { eventId: n('c2'), kind: 'call.answered', externalCallId: n('C'), at: iso(now - 20_000), ...base },
    { eventId: n('c3'), kind: 'call.ended', externalCallId: n('C'), at: iso(now - 5_000), durationSeconds: 55, ...base },
    { eventId: n('g1'), kind: 'agent.state', externalAgentId: n('agent1'), state: 'AVAILABLE', at: iso(now - 30_000) },
    { eventId: n('g2'), kind: 'agent.state', externalAgentId: n('agent2'), state: 'ON_CALL', at: iso(now - 30_000) },
  ];
  const res = await postEvents(ev);
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  expect(res.json.data).toMatchObject({ processed: ev.length, failed: 0 });
  // signature checks
  const forged = await fetch(`http://localhost:4100/api/v1/telephony/webhooks/${tenantId}/${connId}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kasuwa-signature': 't=1,v1=00' }, body: JSON.stringify({ events: [] }) });
  expect(forged.status).toBe(401);
  const after = await live();
  expect(after.answered.offered - before.answered.offered).toBe(3);
  expect(after.answered.answered - before.answered.answered).toBe(2);
  expect(after.abandoned.count - before.abandoned.count).toBe(1);
  await open('wallboards');
  await expect(page.getByText(`of ${after.answered.offered} offered`)).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(500);
  await shot(page, 'wallboard-after-calls', 'Wallboard after three simulated inbound calls (2 answered, 1 abandoned): Answered, Abandoned and handle time have moved');
  const answeredCard = page.locator('div').filter({ has: page.getByText('Answered', { exact: true }) }).filter({ hasText: `of ${after.answered.offered} offered` }).last();
  await expect(answeredCard).toContainText(String(after.answered.answered));
  await expect(page.getByText(`${after.abandoned.count} ${after.abandoned.count === 1 ? 'call' : 'calls'} · target under 4%`)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: queueName });
  probe('wb-queue-sl-row', (await row.innerText({ timeout: 5000 })).includes('%'), `queue row after calls: ${(await row.innerText({ timeout: 5000 })).replace(/\s+/g, ' ')}`);
  // TV tile: the board is "all calls" so it should carry the same offered/answered
  await page.goto(`/tv/${slug}/wallboard/${boardId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('tile-sla')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('tile-sla')).toContainText(`${after.answered.answered} of ${after.answered.offered}`, { timeout: 20000 });
  await shot(page, 'wallboard-tv-after-calls', 'TV view after the calls: service level tile reads answered of offered; agent states include the two simulated agents');
  await expect(page.getByTestId('count-ON_CALL')).toContainText(/[1-9]/);
  expectClean(problems, '22.15');
});

test('22.16 a caller waiting in a queue shows up as Waiting now, in the queue row and under Needs attention; the tile updates without a reload', async () => {
  // leftovers from an earlier (aborted) run would keep the queue busy
  const stale = await api('POST', '/records/conversation/query', { filter: { queueId: { eq: queueId }, status: { eq: 'OPEN' } }, limit: 100 });
  for (const c of (stale.json?.data ?? []) as { id: string; subject: string }[]) if (String(c.subject).startsWith('S22 waiting')) await api('PATCH', `/records/conversation/${c.id}`, { status: 'DONE' });
  const r = await api('POST', '/records/conversation', { subject: `S22 waiting ${TAG}`, channel: 'WEBCHAT', status: 'OPEN', queueId, queuedAt: new Date(Date.now() - 95_000).toISOString() });
  if (![200, 201].includes(r.status)) {
    probe('wb-waiting-simulated', false, `could not queue a conversation through the API: ${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    return;
  }
  convId = r.json.data.id;
  await open('wallboards');
  const waitingCard = page.locator('div').filter({ hasText: /^Waiting now/ }).last();
  await expect(page.getByText(/Oldest 1:\d\d/)).toBeVisible({ timeout: 25000 });
  await shot(page, 'wallboard-caller-waiting', 'A waiting caller: Waiting now = 1, oldest wait ticking in the queue row, queue under target in Needs attention');
  await expect(page.getByRole('row').filter({ hasText: queueName }).first()).toContainText(/1:\d\d/);
  void waitingCard;
  // resolve it and watch the figure fall back by itself within a few refreshes
  await api('PATCH', `/records/conversation/${convId}`, { status: 'DONE' });
  await expect(page.getByText('No callers waiting')).toBeVisible({ timeout: 20000 });
  await shot(page, 'wallboard-waiting-cleared', 'After the conversation is done the tile returned to No callers waiting without a reload');
  expectClean(problems, '22.16');
});

test('22.17 wallboard cleanup and layout at a narrow width', async () => {
  await page.setViewportSize({ width: 820, height: 900 });
  await open('wallboards');
  await expect(page.getByText('Waiting now')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(800);
  await shot(page, 'wallboard-narrow', 'Wallboard at 820 px wide: tiles wrap, queue table scrolls inside its card');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  probe('wb-no-page-overflow-820', overflow <= 1, `horizontal page overflow at 820 px: ${overflow}px`);
  await page.setViewportSize({ width: 1440, height: 900 });
  // delete the TV board through the UI, then the simulator connection
  await open('wallboards');
  await page.getByRole('button', { name: 'Open TV view' }).click();
  await page.getByRole('menuitem', { name: 'Manage TV boards' }).click();
  const sheet = page.getByRole('dialog').filter({ hasText: 'TV boards' });
  await sheet.getByRole('listitem').filter({ hasText: `Floor TV ${TAG}` }).first().getByRole('button', { name: 'Delete' }).click();
  await expect(sheet.getByText(`Floor TV ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  await shot(page, 'wallboard-tv-board-deleted', 'TV board deleted from the manage sheet');
  const del = await api('DELETE', `/telephony/connections/${connId}`);
  expect([200, 204]).toContain(del.status);
  expectClean(problems, '22.17');
});

// ======================================================================================================
// 3. E-SIGNATURE
// ======================================================================================================
const SIGNER = { name: `Tunde Signer ${TAG}`, email: `tunde-${TAG}@test.kasuwa.dev` };
let templateId = ''; let layoutId = '';
let envA = ''; // signed through the page
let envB = ''; // declined
let envC = ''; // voided
let linkA = ''; let linkB = ''; let linkC = '';
let secretUsed: string | null = null;

/** Signing links are derived from the server secret, which the app never shows. Try the secrets this repo documents for dev. */
function candidateSecrets(): string[] {
  const out: string[] = [];
  for (const k of ['ESIGN_SECRET', 'ENCRYPTION_KEY']) if (process.env[k]) out.push(process.env[k]!);
  try {
    const sample = require('node:fs').readFileSync('../.env.example', 'utf8') as string; // checked-in sample, not a secret file
    const m = /^ENCRYPTION_KEY=(.+)$/m.exec(sample);
    if (m) out.push(m[1]!.trim());
  } catch { /* none */ }
  return out;
}
const signerToken = (secret: string, signerId: string) => {
  const payload = Buffer.from(`${tenantId}:${signerId}`, 'utf8').toString('base64url');
  return `${payload}.${createHmac('sha256', secret).update(`esign-link:${payload}`).digest('base64url')}`;
};
async function linkFor(envelopeId: string): Promise<string | null> {
  const d = (await api('GET', `/esign/envelopes/${envelopeId}`)).json.data;
  const signerId = d.signers[0].id as string;
  const secrets = secretUsed ? [secretUsed] : candidateSecrets();
  for (const s of secrets) {
    const tok = signerToken(s, signerId);
    const r = await fetch(`http://localhost:4100/api/v1/public/sign/${tok}/track`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seconds: 0 }) });
    if (r.status !== 404) { secretUsed = s; return tok; }
  }
  return null;
}
/** Generates a PDF from the template through the widget's own API and sends it, like the widget does. */
async function newEnvelope(name: string, signer = SIGNER) {
  const gen = await api('POST', '/documents/generate', { templateId, object: 'documentTemplate', recordId: templateId, format: 'pdf', fileName: name });
  expect([200, 201]).toContain(gen.status);
  const env = await api('POST', '/esign/envelopes', { name, source: { fileId: gen.json.data.file.id }, target: { object: 'documentTemplate', id: templateId }, signers: [signer], send: true });
  expect([200, 201]).toContain(env.status);
  return env.json.data.id as string;
}

test('22.18 e-sign: set up a template and a record page that carries the Documents widget', async () => {
  const objs = (await api('GET', '/metadata/objects')).json.data as { id: string; apiName: string }[];
  const objectId = objs.find((o) => o.apiName === 'documentTemplate')!.id;
  // layouts left behind by an aborted earlier run would hide the "before" state
  for (const l of ((await api('GET', `/layouts?objectId=${objectId}`)).json.data ?? []) as { id: string; name: string }[]) if (l.name.startsWith('S22 documents')) await api('DELETE', `/layouts/${l.id}`);
  const t = await api('POST', '/records/documentTemplate', { name: `Service agreement ${TAG}`, targetObject: 'documentTemplate', isActive: true, body: { blocks: [{ type: 'heading', level: 1, text: 'Service agreement' }, { type: 'paragraph', text: 'The customer agrees to the services described by {{name}}.' }, { type: 'signature', role: 'signer', label: 'Customer signature' }] } });
  expect(t.status).toBe(201);
  templateId = t.json.data.id;
  // Before: the default record page has no way to send anything for signature.
  await open(`objects/documentTemplate/${templateId}`);
  await page.waitForTimeout(1500);
  const hasDocs = (await page.getByText('Send for signature').count()) + (await page.getByRole('region', { name: 'Documents' }).count());
  await shot(page, 'esign-default-record-page', 'A record page on the default layout: nothing offers "Send for signature" or Documents');
  probe('esign-entry-point-by-default', hasDocs > 0, 'default record pages (and the quote builder, whose "Send for e-signature" button is permanently disabled) offer no way to start a signature request');
  const l = await api('POST', '/layouts', { name: `S22 documents ${TAG}`, type: 'RECORD_PAGE', objectId, tabs: [{ title: 'Documents', layoutMode: 'vertical', position: 0, widgets: [{ type: 'CUSTOM', title: 'Documents', config: { component: 'documents' }, grid: { x: 0, y: 0, w: 12, h: 8 }, position: 0 }] }] });
  expect(l.status, JSON.stringify(l.json).slice(0, 200)).toBe(201);
  layoutId = l.json.data.id;
});

test('22.19 e-sign: generate the document, then the send dialog validates the signer', async () => {
  await open(`objects/documentTemplate/${templateId}`);
  const generate = page.getByRole('button', { name: 'Generate' });
  await expect(generate).toBeVisible({ timeout: 30000 });
  await shot(page, 'esign-documents-widget-empty', 'Documents widget on the record: template picker, Generate, no documents yet');
  await generate.click();
  const item = page.getByRole('listitem').filter({ hasText: `Service agreement ${TAG}` }).first();
  await expect(item).toBeVisible({ timeout: 30000 });
  await shot(page, 'esign-document-generated', 'A generated PDF is listed with Download and Send for signature');
  await item.getByRole('button', { name: 'Send for signature' }).click();
  const dlg = page.getByRole('dialog', { name: 'Send for signature' });
  const send = dlg.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeDisabled();
  await dlg.getByLabel('Signer name').fill(SIGNER.name);
  await dlg.getByLabel('Signer email').fill('not-an-email');
  const refusedClientSide = await send.isDisabled();
  await shot(page, 'esign-send-bad-email', 'Send dialog with an invalid signer email: should not be sendable');
  probe('esign-bad-email-blocked', refusedClientSide, 'Send stays disabled (or flags the field) for an invalid signer email');
  if (!refusedClientSide) {
    problems.badResponses.length = 0;
    await send.click();
    await page.waitForTimeout(2000);
    await shot(page, 'esign-send-bad-email-result', 'What the user sees after sending with an invalid email');
    problems.badResponses.length = 0;
    await dlg.getByLabel('Signer email').fill(SIGNER.email);
  } else {
    await dlg.getByLabel('Signer email').fill(SIGNER.email);
  }
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByTestId('envelope-list')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('envelope-list').getByText('Sent', { exact: true }).first()).toBeVisible();
  await shot(page, 'esign-sent', 'The signature request is listed with status Sent');
  const list = (await api('GET', `/esign/envelopes?object=documentTemplate&id=${templateId}`)).json.data as { id: string; status: string }[];
  expect(list.length).toBeGreaterThan(0);
  envA = list[0]!.id;
  problems.badResponses.length = 0;
  expectClean(problems, '22.19');
});

test('22.20 e-sign: the Manage panel shows signers, tracking, files and the activity trail; reminder works', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('envelope-list').getByRole('button', { name: 'Manage' }).first().click();
  const sheet = page.getByRole('dialog').first();
  await expect(sheet.getByText(SIGNER.name)).toBeVisible({ timeout: 15000 });
  await expect(sheet.getByText('Not opened yet')).toBeVisible();
  await expect(sheet.getByText('Nobody has opened it yet.')).toBeVisible();
  await expect(sheet.getByText('Sent for signature').first()).toBeVisible();
  await shot(page, 'esign-manage-sent', 'Manage panel right after sending: signer invited, not opened, activity shows created and sent');
  await sheet.getByRole('button', { name: 'Send reminder' }).click();
  await expect(page.getByText('Reminder sent').first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await shot(page, 'esign-reminder-sent', 'After Send reminder: toast, and the activity trail should gain a Reminder sent line');
  const trail = (await api('GET', `/esign/envelopes/${envA}/audit`)).json.data as { type: string }[];
  probe('esign-reminder-audited', trail.some((e) => e.type === 'reminded'), `audit types: ${trail.map((e) => e.type).join(', ')}`);
  expectClean(problems, '22.20');
});

test('22.21 signer side: a broken or tampered link says so plainly', async ({ browser }) => {
  const { vctx, vp, vprob } = await visitor(browser);
  await vp.goto('/sign/not-a-real-token', { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText('This signing link is not valid.')).toBeVisible({ timeout: 20000 });
  await shot(vp, 'esign-link-invalid', 'Visitor opens a made-up signing link: "This signing link is not valid."');
  const real = await linkFor(envA);
  if (real) {
    const tampered = real.slice(0, -3) + (real.endsWith('abc') ? 'xyz' : 'abc');
    await vp.goto(`/sign/${tampered}`, { waitUntil: 'domcontentloaded' });
    await expect(vp.getByText('This signing link is not valid.')).toBeVisible({ timeout: 20000 });
    await shot(vp, 'esign-link-tampered', 'A real link with its signature tampered with is refused the same way');
  }
  expect(vprob.pageErrors).toEqual([]);
  await vctx.close();
  test.skip(!real, 'cannot derive signer links: the running API uses a signing secret this test cannot know (set ESIGN_SECRET in the e2e environment)');
  linkA = real!;
});

test('22.22 signer side: open, draw a signature, sign', async ({ browser }) => {
  test.skip(!linkA, 'no derivable signing link');
  const { vctx, vp, vprob } = await visitor(browser);
  await vp.goto(`/sign/${linkA}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByRole('heading', { name: 'Add your signature' })).toBeVisible({ timeout: 30000 });
  await expect(vp.getByText('0 of 1 signed')).toBeVisible();
  await shot(vp, 'esign-signer-landing', 'Signer opens the link without logging in: document preview, signature panel, progress 0 of 1');
  const sign = vp.getByRole('button', { name: 'Sign document' });
  await expect(sign, 'consent is required').toBeDisabled();
  await vp.getByRole('tab', { name: 'Draw' }).click();
  await expect(sign).toBeDisabled();
  const pad = vp.getByLabel('Draw your signature here');
  await pad.scrollIntoViewIfNeeded();
  let box = (await pad.boundingBox())!;
  await vp.mouse.move(box.x + 30, box.y + box.height / 2);
  await vp.mouse.down();
  for (let i = 1; i <= 12; i++) await vp.mouse.move(box.x + 30 + i * 20, box.y + box.height / 2 + Math.sin(i) * 25);
  await vp.mouse.up();
  await vp.getByRole('checkbox').click();
  await expect(sign).toBeEnabled();
  await shot(vp, 'esign-signer-drawn', 'Drawn signature plus consent ticked: Sign document is enabled');
  // Clear removes the ink and the button locks again
  await vp.getByRole('button', { name: 'Clear' }).click();
  await expect(sign).toBeDisabled();
  await pad.scrollIntoViewIfNeeded();
  box = (await pad.boundingBox())!;
  await vp.mouse.move(box.x + 40, box.y + 40);
  await vp.mouse.down();
  for (let i = 1; i <= 10; i++) await vp.mouse.move(box.x + 40 + i * 22, box.y + 40 + (i % 3) * 20);
  await vp.mouse.up();
  await expect(sign).toBeEnabled();
  await sign.click();
  await expect(vp.getByText('Thank you, you have signed.')).toBeVisible({ timeout: 30000 });
  await shot(vp, 'esign-signer-signed', 'After signing: "Thank you, you have signed."');
  // the signature panel is gone: no second signing from this page
  await expect(vp.getByRole('button', { name: 'Sign document' })).toHaveCount(0);
  expect(vprob.pageErrors).toEqual([]);
  expect(vprob.badResponses).toEqual([]);
  await vctx.close();
});

test('22.23 host side: status is Completed, activity trail is complete, and the signed copy downloads as a PDF', async () => {
  test.skip(!linkA, 'no derivable signing link');
  await open(`objects/documentTemplate/${templateId}`);
  await expect(page.getByTestId('envelope-list').getByText('Completed', { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await shot(page, 'esign-completed-list', 'Documents widget: the request is now Completed and the signed file is in the library');
  await page.getByTestId('envelope-list').getByRole('button', { name: 'Manage' }).first().click();
  const sheet = page.getByRole('dialog').first();
  await expect(sheet.getByText('Signed', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  for (const line of ['Request created', 'Sent for signature', 'Opened by signer', 'Signed', 'All signatures collected']) {
    await expect(sheet.getByText(line, { exact: true }).first(), line).toBeVisible();
  }
  await expect(sheet.getByRole('button', { name: /Send reminder|Void/ })).toHaveCount(0);
  await shot(page, 'esign-manage-completed', 'Manage panel after signing: signer Signed, tracking, full activity trail incl. IP, downloads enabled, no Remind/Void');
  // downloads
  const d = (await api('GET', `/esign/envelopes/${envA}/downloads`)).json.data as { original: string | null; signed: string | null; certificate: string | null };
  expect(d.signed, 'signed copy available').toBeTruthy();
  expect(d.certificate, 'certificate available').toBeTruthy();
  for (const k of ['signed', 'certificate', 'original'] as const) {
    const r = await page.request.get(d[k]!.startsWith('http') ? d[k]! : `http://localhost:3100${d[k]}`);
    const buf = await r.body();
    probe(`esign-download-${k}`, r.status() === 200 && buf.subarray(0, 4).toString() === '%PDF', `${k}: HTTP ${r.status()}, ${buf.length} bytes, starts "${buf.subarray(0, 5).toString()}"`);
  }
  const anchors = await sheet.getByRole('link').allInnerTexts();
  probe('esign-download-buttons-enabled', anchors.length >= 3, `download links in the panel: ${anchors.join(' | ')}`);
  // the audit trail is hash-chained: verify prev links
  const audit = (await api('GET', `/esign/envelopes/${envA}/audit`)).json.data as { type: string; hash: string; prevHash?: string; prev_hash?: string }[];
  const chained = audit.every((e, i) => i === 0 || (e.prevHash ?? e.prev_hash) === audit[i - 1]!.hash);
  probe('esign-audit-chain', chained && audit.length >= 5, `${audit.length} audit events, chain intact: ${chained}`);
  expectClean(problems, '22.23');
});

test('22.24 signer side: the used link now says it is already signed and cannot be signed again', async ({ browser }) => {
  test.skip(!linkA, 'no derivable signing link');
  const { vctx, vp } = await visitor(browser);
  await vp.goto(`/sign/${linkA}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText(/already signed|fully signed/i)).toBeVisible({ timeout: 30000 });
  await expect(vp.getByRole('button', { name: 'Sign document' })).toHaveCount(0);
  await shot(vp, 'esign-link-after-signing', 'The same link after signing: info banner, no signing controls');
  const again = await pub('POST', `/public/sign/${linkA}/sign`, { values: {}, consent: true });
  probe('esign-double-sign-refused', again.status === 409, `signing twice answered ${again.status}`);
  await vctx.close();
});

test('22.25 signer side: typing a name signs a second request; declining asks for a reason and ends the request', async ({ browser }) => {
  test.skip(!linkA, 'no derivable signing link');
  envB = await newEnvelope(`Decline me ${TAG}`, { name: `Chika Decliner ${TAG}`, email: `chika-${TAG}@test.kasuwa.dev` });
  linkB = (await linkFor(envB))!;
  const { vctx, vp, vprob } = await visitor(browser);
  await vp.goto(`/sign/${linkB}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByRole('heading', { name: 'Add your signature' })).toBeVisible({ timeout: 30000 });
  // typed mode is the default and starts with the signer's name
  const typed = vp.getByLabel('Type your full name');
  await expect(typed).toHaveValue(`Chika Decliner ${TAG}`);
  await typed.fill('');
  await vp.getByRole('checkbox').click();
  await expect(vp.getByRole('button', { name: 'Sign document' }), 'an empty typed signature cannot be submitted').toBeDisabled();
  await shot(vp, 'esign-typed-empty', 'Typed mode with the name field emptied: Sign document disabled');
  await typed.fill(`Chika Decliner ${TAG}`);
  await vp.getByRole('button', { name: 'Decline' }).click();
  const dlg = vp.getByRole('dialog');
  await expect(dlg.getByText('Why are you declining? (optional)')).toBeVisible();
  await shot(vp, 'esign-decline-dialog', 'Decline opens an in-page dialog asking for an optional reason (no native prompt)');
  await dlg.getByRole('textbox').fill('The price in section 2 is wrong');
  await dlg.getByRole('button', { name: 'Decline' }).click();
  await expect(vp.getByText('You declined to sign.')).toBeVisible({ timeout: 20000 });
  await shot(vp, 'esign-declined', 'After declining: "You declined to sign."');
  expect(vprob.nativeDialogs).toEqual([]);
  expect(vprob.pageErrors).toEqual([]);
  await vp.reload({ waitUntil: 'domcontentloaded' });
  await expect(vp.getByText('This document was declined.')).toBeVisible({ timeout: 20000 });
  await shot(vp, 'esign-declined-reload', 'Reloading the declined link shows it is declined and offers no signing');
  await vctx.close();
  // host side
  await open(`objects/documentTemplate/${templateId}`);
  const row = page.getByTestId('envelope-list').getByText(`Decline me ${TAG}`).locator('xpath=ancestor::div[contains(@class,"items-center")][1]');
  await expect(row.getByText('Declined', { exact: true })).toBeVisible({ timeout: 20000 });
  await row.getByRole('button', { name: 'Manage' }).click();
  const sheet = page.getByRole('dialog').first();
  await expect(sheet.getByText('Declined').first()).toBeVisible();
  const detail = (await api('GET', `/esign/envelopes/${envB}`)).json.data;
  probe('esign-decline-reason-kept', detail.signers[0].declineReason === 'The price in section 2 is wrong', `decline reason stored: "${detail.signers[0].declineReason}"`);
  const reasonShown = await sheet.getByText('The price in section 2 is wrong').count();
  probe('esign-decline-reason-visible', reasonShown > 0, 'the host can read why the signer declined in the Manage panel');
  await shot(page, 'esign-manage-declined', 'Host Manage panel for the declined request (status Declined, activity shows Declined)');
  await expect(sheet.getByRole('button', { name: /Send reminder|Void/ })).toHaveCount(0);
  expectClean(problems, '22.25');
});

test('22.26 voiding a request from the app kills its signing link', async ({ browser }) => {
  test.skip(!linkA, 'no derivable signing link');
  envC = await newEnvelope(`Void me ${TAG}`, { name: `Emeka Voided ${TAG}`, email: `emeka-${TAG}@test.kasuwa.dev` });
  linkC = (await linkFor(envC))!;
  await open(`objects/documentTemplate/${templateId}`);
  const row = page.getByTestId('envelope-list').getByText(`Void me ${TAG}`).locator('xpath=ancestor::div[contains(@class,"items-center")][1]');
  await row.getByRole('button', { name: 'Manage' }).click();
  const sheet = page.getByRole('dialog').first();
  await sheet.getByRole('button', { name: 'Void', exact: true }).click();
  const dlg = page.getByRole('dialog').filter({ hasText: 'Void this request?' });
  await expect(dlg).toBeVisible();
  await shot(page, 'esign-void-dialog', 'Void confirmation with optional reason (in-app dialog)');
  await dlg.getByRole('textbox').fill('Sent to the wrong customer');
  await dlg.getByRole('button', { name: 'Void request' }).click();
  await expect(page.getByTestId('envelope-list').getByText('Voided', { exact: true })).toBeVisible({ timeout: 20000 });
  await shot(page, 'esign-voided', 'The request is Voided in the list');
  const { vctx, vp } = await visitor(browser);
  await vp.goto(`/sign/${linkC}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText('The sender cancelled this document.')).toBeVisible({ timeout: 30000 });
  await expect(vp.getByRole('button', { name: 'Sign document' })).toHaveCount(0);
  await shot(vp, 'esign-link-voided', 'A voided request: the signer sees that the sender cancelled it, with nothing to sign');
  await vctx.close();
  expectClean(problems, '22.26');
});

test('22.27 e-sign validation at the API: signers, emails, fields, source type', async () => {
  const gen = await api('POST', '/documents/generate', { templateId, object: 'documentTemplate', recordId: templateId, format: 'pdf' });
  const fileId = gen.json.data.file.id as string;
  const target = { object: 'documentTemplate', id: templateId };
  const base = { name: `Validation ${TAG}`, source: { fileId }, target };
  const cases: [string, unknown, number[]][] = [
    ['no signers', { ...base, signers: [] }, [400, 422]],
    ['bad signer email', { ...base, signers: [{ name: 'A', email: 'nope' }] }, [400, 422]],
    ['empty signer name', { ...base, signers: [{ name: '', email: 'a@test.kasuwa.dev' }] }, [400, 422]],
    ['fields without a signature field', { ...base, signers: [{ name: 'A', email: 'a@test.kasuwa.dev' }], fields: [{ signer: 0, type: 'DATE', page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] }, [400, 422]],
    ['field on a page the document does not have', { ...base, signers: [{ name: 'A', email: 'a@test.kasuwa.dev' }], fields: [{ signer: 0, type: 'SIGNATURE', page: 9, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] }, [400, 422]],
    ['field past the page edge', { ...base, signers: [{ name: 'A', email: 'a@test.kasuwa.dev' }], fields: [{ signer: 0, type: 'SIGNATURE', page: 0, x: 0.9, y: 0.1, w: 0.5, h: 0.05 }] }, [400, 422]],
    ['field for a signer that does not exist', { ...base, signers: [{ name: 'A', email: 'a@test.kasuwa.dev' }], fields: [{ signer: 3, type: 'SIGNATURE', page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] }, [400, 422]],
    ['source file missing', { ...base, source: { fileId: '00000000-0000-4000-8000-000000000000' }, signers: [{ name: 'A', email: 'a@test.kasuwa.dev' }] }, [400, 404, 422]],
    ['name missing', { ...base, name: '', signers: [{ name: 'A', email: 'a@test.kasuwa.dev' }] }, [400, 422]],
  ];
  const lines: string[] = [];
  for (const [label, body, ok] of cases) {
    const r = await api('POST', '/esign/envelopes', body);
    probe(`esign-validate-${label.replace(/\W+/g, '-')}`, ok.includes(r.status), `${label}: ${r.status}`);
    lines.push(`${label}: ${r.status}`);
  }
  // a draft with a custom signature field is accepted, can be sent only from DRAFT, and a second send is refused
  const good = await api('POST', '/esign/envelopes', { ...base, signers: [{ name: 'A', email: `draft-${TAG}@test.kasuwa.dev` }], fields: [{ signer: 0, type: 'SIGNATURE', page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.06 }] });
  expect(good.status).toBe(201);
  expect(good.json.data.status).toBe('DRAFT');
  const s1 = await api('POST', `/esign/envelopes/${good.json.data.id}/send`);
  const s2 = await api('POST', `/esign/envelopes/${good.json.data.id}/send`);
  probe('esign-send-twice-refused', s1.status === 200 && s2.status === 409, `first send ${s1.status}, second ${s2.status}`);
  const remindDone = await api('POST', `/esign/envelopes/${envA}/remind`);
  probe('esign-remind-completed-refused', remindDone.status === 409, `reminder on a completed request: ${remindDone.status}`);
  const voidDone = await api('POST', `/esign/envelopes/${envA}/void`, {});
  probe('esign-void-completed-refused', voidDone.status === 409, `void on a completed request: ${voidDone.status}`);
  const missing = await api('GET', '/esign/envelopes/00000000-0000-4000-8000-000000000000');
  probe('esign-unknown-envelope-404', missing.status === 404, `unknown envelope: ${missing.status}`);
  await api('POST', `/esign/envelopes/${good.json.data.id}/void`, { reason: 'validation run' });
  test.info().annotations.push({ type: 'validation', description: lines.join('; ') });
  problems.badResponses.length = 0;
});

test('22.28 the sent request link cannot be reached across the wire without the right token (public API)', async () => {
  const r1 = await pub('GET', '/public/sign/abc.def');
  const r2 = await pub('GET', `/public/sign/${'a'.repeat(500)}`);
  const r3 = await pub('POST', '/public/sign/abc.def/sign', { values: {}, consent: true });
  probe('esign-public-garbage-404', [r1.status, r2.status, r3.status].every((s) => s === 404 || s === 400), `garbage tokens answered ${r1.status}/${r2.status}/${r3.status} (no 5xx)`);
});

// ======================================================================================================
// cleanup and verdict
// ======================================================================================================
test('22.98 clean-up: the temporary record layout is removed', async () => {
  if (layoutId) {
    const r = await api('DELETE', `/layouts/${layoutId}`);
    expect([200, 204]).toContain(r.status);
  }
  await open('calendar');
  await shot(page, 'calendar-final-state', 'Final state of My calendar after the run (test events cancelled)');
});

test('22.99 every probe passed (failed probes are listed in the README and the annotations)', async () => {
  const failed = probes.filter((p) => !p.ok);
  expect(failed.map((p) => `${p.id}: ${p.detail}`), 'failed probes').toEqual([]);
});

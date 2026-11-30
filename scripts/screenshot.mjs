#!/usr/bin/env node
// Screenshot an app page (signed in) or an unpacked design page, so a screen can be compared with its design.
//
//   node scripts/screenshot.mjs --app /demo-workspace/inbox --out inbox.png [--theme dark] [--density compact]
//   node scripts/screenshot.mjs --design C:/dev/ideas/kasuwa-design-src/conversations/000_xxx --out design.png
//
// Options: --no-login (signed-out pages) --width 1440 --height 900 --full (whole page) --base http://127.0.0.1:3100 --wait 2500 (ms after load)
// Sign-in uses KASUWA_EMAIL / KASUWA_PASSWORD (local demo account by default). Needs Chrome and Node 22+.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
    return acc;
  }, []),
);
const width = Number(args.width ?? 1440);
const height = Number(args.height ?? 900);
const base = args.base ?? 'http://127.0.0.1:3100';
const wait = Number(args.wait ?? 2500);
const out = resolve(args.out ?? 'screenshot.png');
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
if (!args.app && !args.design) throw new Error('pass --app <path> or --design <page folder or html file>');

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'kasuwa-shot-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run',
  '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cdpTarget() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

let ws; let seq = 0; const pending = new Map(); const waiters = [];
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
function once(method) { return new Promise((res) => waiters.push({ method, res })); }

async function go(url) {
  const loaded = once('Page.loadEventFired');
  await send('Page.navigate', { url });
  await Promise.race([loaded, sleep(30000)]);
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

try {
  ws = new WebSocket(await cdpTarget());
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else if (m.method) for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].method === m.method) waiters.splice(i, 1)[0].res(m.params);
  };
  await send('Page.enable');
  if (args.logs) {
    const orig = ws.onmessage;
    ws.onmessage = (e) => { orig(e); const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') console.log('EXC', m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text); if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.log('ERR', m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 1500)); };
  }
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });

  if (args.design) {
    let file = resolve(args.design);
    if (!file.endsWith('.html')) file = join(file, '_template_markup.html');
    if (!existsSync(file)) throw new Error(`no design markup at ${file}`);
    await go(pathToFileURL(file).href);
    // The export stores viewBox as sc-camel-view-box; restore it so icons draw at the right scale.
    await evaluate(`document.querySelectorAll('[sc-camel-view-box]').forEach(e=>{e.setAttribute('viewBox',e.getAttribute('sc-camel-view-box'))})`);
    // --inject <file.js>: run a script file in the page first (e.g. load Inter locally: the exports reference fonts that are not on disk, so text falls back to the system font and widths drift).
    if (args.inject) await evaluate(readFileSync(resolve(args.inject), 'utf8'));
  } else {
    // Sign in through the web origin so the refresh cookie is first-party, then open the page.
    if (args['no-login'] === 'true') {
      await go(`${base}${args.app.startsWith('/') ? '' : '/'}${args.app}`);
    } else {
    await go(`${base}/`);
    const email = process.env.KASUWA_EMAIL ?? 'demo@kasuwa.local';
    const password = process.env.KASUWA_PASSWORD ?? 'Kasuwa-Demo-2026!';
    const status = await evaluate(`fetch('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(${JSON.stringify({ email, password })})}).then(r=>r.status)`);
    if (status >= 300) throw new Error(`sign-in failed: HTTP ${status}`);
    await evaluate(`localStorage.setItem('kasuwa.tip.shortcuts', '"once"')`);
    if (args.theme) await evaluate(`localStorage.setItem('kasuwa.theme', ${JSON.stringify(args.theme)})`);
    if (args.density) await evaluate(`(()=>{const k='kasuwa.prefs.v2';const p=JSON.parse(localStorage.getItem(k)||'{}');p.density=${JSON.stringify(args.density)};p.densityVersion=2;localStorage.setItem(k,JSON.stringify(p))})()`);
    // Git Bash rewrites a leading-slash argument into a Windows path (C:/Program Files/Git/...). Undo that.
    const appPath = args.app.replace(/^[A-Za-z]:[\\/].*?[\\/]Git(?=[\\/])/, '').replace(/\\/g, '/');
    await go(`${base}${appPath.startsWith('/') ? '' : '/'}${appPath}`);
    }
  }
  await sleep(wait);
  // The signed-in user's saved preferences win over localStorage on load, so force the requested theme and density on <html> afterwards.
  if (!args.design && (args.theme || args.density)) {
    await evaluate(`(()=>{const h=document.documentElement;${args.theme ? `h.dataset.theme=${JSON.stringify(args.theme)};` : ''}${args.density ? `h.dataset.density=${JSON.stringify(args.density)};` : ''}})()`);
    await sleep(600);
  }
  // --eval '<js>' runs after the wait (e.g. open a menu, press a key) and prints its result; --settle ms waits after it.
  if (args.eval) {
    const r = await evaluate(args.eval);
    if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r));
    await sleep(Number(args.settle ?? 800));
  }
  let clip;
  if (args.full === 'true') {
    const { contentSize } = await send('Page.getLayoutMetrics');
    clip = { x: 0, y: 0, width, height: Math.min(Math.ceil(contentSize.height), 12000), scale: 1 };
  }
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!clip, ...(clip ? { clip } : {}) });
  writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log(out);
} finally {
  try { ws?.close(); } catch { /* closed */ }
  chrome.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files */ }
}

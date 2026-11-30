import { ALLOWED_UPLOAD, ChatApiError, createClient, isEmail, MAX_UPLOAD_BYTES, mergeMessages, type ChatConfig, type ChatMessage } from './client';
import { pickLocale, type Strings } from './i18n';

/**
 * Embed: <script src="https://app.example.com/kasuwa-chat.js" data-token="CHANNEL_TOKEN" data-api="https://api.example.com" async></script>
 * Optional: data-lang="en|fr|pcm", data-open="true". Everything renders inside a shadow root so site styles cannot leak in, and
 * message text is only ever written with textContent (never innerHTML).
 */
export type WidgetOptions = { token: string; api: string; lang?: string; open?: boolean; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> };

const CSS = (c: string) => `
:host{all:initial}*{box-sizing:border-box;font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
:host{--c:${c};--edge:color-mix(in srgb,${c} 55%,#fff);--deep:color-mix(in srgb,${c} 70%,#000);--ink:#0b1220;--mute:#5d6679;--rule:#e6e8ec;--ctl:#e1e4e9}
button{font:inherit;cursor:pointer}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--c);outline-offset:2px}
svg{flex:none;display:block}
.btn{position:fixed;right:20px;bottom:20px;width:56px;height:56px;border-radius:4px;border:0;background:var(--c);color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(11,18,32,.22);z-index:2147483000}
.panel{position:fixed;right:20px;bottom:88px;width:380px;max-width:calc(100vw - 24px);height:600px;max-height:calc(100vh - 110px);background:#fff;color:var(--ink);border-radius:8px;box-shadow:0 0 0 1px var(--rule),0 12px 32px rgba(11,18,32,.18);display:none;flex-direction:column;overflow:hidden;z-index:2147483000}
.panel.open{display:flex}
.head{flex:none;height:60px;background:var(--c);color:#fff;padding:0 14px;display:flex;align-items:center;gap:10px}
.tile{flex:none;width:30px;height:30px;border-radius:7px;background:#fff;color:var(--c);font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center}
.who{display:flex;flex-direction:column;min-width:0}.who b{font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.who span{font-size:12px;opacity:.85}
.head button{margin-left:auto;width:36px;height:36px;border:0;border-radius:4px;background:transparent;color:#fff;display:flex;align-items:center;justify-content:center}
.head button:hover{background:rgba(255,255,255,.12)}
.body{flex:1;min-height:0;overflow:auto;padding:18px 16px;display:flex;flex-direction:column;gap:14px;background:#fff}
.hi{font-size:20px;font-weight:600;letter-spacing:-.01em;line-height:1.3}.lead{font-size:14px;line-height:1.5;color:#4a5468}
.m{max-width:88%;display:flex;flex-direction:column;gap:3px}.m small{font-size:11.5px;color:var(--mute)}
.m div{padding:2px 0 2px 10px;box-shadow:inset 2px 0 0 var(--ctl);font-size:14.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.m.visitor{align-self:flex-end}.m.visitor small{text-align:right}.m.visitor div{box-shadow:inset 2px 0 0 var(--edge)}.m.agent,.m.bot{align-self:flex-start}
.file{margin-top:4px;font-size:13px;color:#4a5468}
.typing{flex:none;min-height:22px;padding:0 16px 6px;font-size:12.5px;color:var(--mute);display:flex;align-items:center;gap:6px}
.typing i{width:6px;height:6px;border-radius:50%;background:var(--mute);animation:p 1.2s ease-in-out infinite}
@keyframes p{0%,100%{opacity:.35}50%{opacity:1}}@media (prefers-reduced-motion:reduce){.typing i{animation:none}}
.form{flex:none;padding:0 16px 16px;display:flex;flex-direction:column;gap:14px;overflow:auto}
.form label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600}
.form input,.form textarea{min-height:48px;padding:0 14px;border:0;border-radius:10px;box-shadow:inset 0 0 0 1px var(--ctl);background:#fff;color:var(--ink);font-size:16px;font-weight:400;width:100%}
.form textarea{padding:12px 14px;resize:none}.form input:focus,.form textarea:focus{outline:0;box-shadow:inset 0 0 0 2px var(--c)}
.form input::placeholder,.form textarea::placeholder{color:var(--mute)}
.form button.go{height:44px;background:var(--c);color:#fff;border:0;border-radius:12px;font-size:15.5px;font-weight:600}
.bar{flex:none;display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--rule);background:#fff;align-items:center}
.bar input[type=text]{flex:1;border:0;outline:0;padding:0;font-size:15px;min-width:0;color:var(--ink);background:transparent}.bar input::placeholder{color:var(--mute)}
.bar button{width:36px;height:36px;border:0;border-radius:4px;display:flex;align-items:center;justify-content:center}.bar .send{background:var(--c);color:#fff}.bar .att{background:transparent;color:#4a5468}
.err{flex:none;color:#b00020;font-size:12px;padding:0 16px 6px}
.pw{flex:none;padding:0 0 8px;text-align:center;font-size:11px;color:var(--mute)}`;

const svg = (d: string, size = 18, sw = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = { chat: 'M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12z', close: 'M7 7l10 10M17 7 7 17', down: 'm6 9 6 6 6-6', clip: 'M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7', up: 'M12 19V5M5 12l7-7 7 7' };
const initials = (s: string) => s.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '·';
const clock = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }); };

type El = HTMLElement;
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  for (const k of kids) e.append(k);
  return e;
};

// Static markup from our own constants only; no visitor or tenant text ever reaches innerHTML.
const icon = (el: HTMLElement, d: string, size?: number, sw?: number): HTMLElement => { el.innerHTML = svg(d, size, sw); return el; };

export async function mountWidget(opts: WidgetOptions): Promise<{ destroy(): void }> {
  const t: Strings = pickLocale(opts.lang, typeof navigator === 'undefined' ? undefined : navigator.language);
  const api = createClient(opts.api, opts.token);
  const store = opts.storage ?? (() => { try { return window.localStorage; } catch { return undefined; } })();
  const key = `kasuwa-chat:${opts.token}`;
  let cfg: ChatConfig;
  try {
    cfg = await api.config();
  } catch {
    return { destroy() { /* nothing mounted */ } };
  }

  const host = h('div');
  const root = host.attachShadow({ mode: 'open' });
  root.append(h('style', { textContent: CSS(/^#[0-9a-f]{3,8}$/i.test(cfg.brandColor) ? cfg.brandColor : '#2563eb') }));
  const launcher = icon(h('button', { class: 'btn', title: t.open }), ICON.chat, 24);
  launcher.setAttribute('aria-label', t.open);
  const panel = h('div', { class: 'panel' });
  panel.setAttribute('role', 'dialog');
  const closeBtn = icon(h('button', { title: t.close }), ICON.down);
  closeBtn.setAttribute('aria-label', t.close);
  const content = h('div', { class: 'content' });
  content.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0';
  const sub = h('span', { textContent: cfg.online ? t.online : t.offlineTitle });
  panel.append(h('div', { class: 'head' }, h('span', { class: 'tile', textContent: initials(cfg.title) }), h('span', { class: 'who' }, h('b', { textContent: cfg.title }), sub), closeBtn), content, h('div', { class: 'pw', textContent: t.poweredBy }));
  root.append(launcher, panel);
  document.body.append(host);

  let messages: ChatMessage[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let open = false;
  let view: 'prechat' | 'chat' | 'offline' | 'done' = 'prechat';
  let body: El | undefined;
  let typing: El | undefined;
  let typingSet: ((on: boolean) => void) | undefined;
  let errBox: El | undefined;

  const showError = (m: string) => { if (errBox) errBox.textContent = m; };
  const scrollDown = () => { if (body) body.scrollTop = body.scrollHeight; };

  const paint = () => {
    if (!body) return;
    body.replaceChildren(...messages.map((m) => {
      const who = m.from === 'visitor' ? t.you : m.from === 'bot' ? t.assistant : cfg.title;
      const inner = h('div');
      if (m.text) inner.append(m.text);
      for (const f of m.media ?? []) inner.append(h('span', { class: 'file', textContent: f.name ?? 'file' }));
      return h('div', { class: `m ${m.from}` }, h('small', { textContent: `${who} · ${clock(m.at)}` }), inner);
    }));
    scrollDown();
  };

  const poll = async () => {
    timer = undefined;
    if (view !== 'chat') return;
    try {
      const r = await api.poll();
      messages = mergeMessages(messages, r.messages);
      typingSet?.(r.agentTyping);
      paint();
    } catch (e) {
      if (e instanceof ChatApiError && e.status === 401) { store?.removeItem(key); view = 'prechat'; render(); return; }
    }
    schedule();
  };
  const schedule = () => { if (!timer && view === 'chat') timer = setTimeout(() => void poll(), open && document.visibilityState === 'visible' ? 3000 : 15000); };

  const renderChat = () => {
    view = 'chat';
    body = h('div', { class: 'body' });
    typing = h('div', { class: 'typing' });
    typingSet = (on) => typing!.replaceChildren(...(on ? [h('i'), t.typing] : []));
    errBox = h('div', { class: 'err' });
    const input = h('input', { type: 'text', placeholder: t.placeholder, maxLength: 4000 });
    input.setAttribute('aria-label', t.placeholder);
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain' });
    file.style.display = 'none';
    const att = icon(h('button', { class: 'att', title: t.attach }), ICON.clip, 18, 1.8);
    att.setAttribute('aria-label', t.attach);
    const send = icon(h('button', { class: 'send', title: t.send }), ICON.up, 16, 2.4);
    send.setAttribute('aria-label', t.send);
    const doSend = async (fileId?: string) => {
      const text = input.value.trim();
      if (!text && !fileId) return;
      input.value = '';
      showError('');
      try {
        await api.send(text, fileId);
        await poll();
      } catch (e) {
        input.value = text;
        showError(e instanceof ChatApiError && e.status === 429 ? e.message : t.error);
      }
    };
    send.onclick = () => void doSend();
    input.onkeydown = (ev) => { if (ev.key === 'Enter') void doSend(); };
    att.onclick = () => file.click();
    file.onchange = async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      if (f.size > MAX_UPLOAD_BYTES) return showError(t.fileTooBig);
      if (!ALLOWED_UPLOAD.test(f.type)) return showError(t.fileType);
      try {
        const up = await api.upload({ name: f.name, type: f.type, blob: f });
        await doSend(up.fileId);
      } catch { showError(t.error); }
    };
    content.replaceChildren(body, typing, errBox, h('div', { class: 'bar' }, att, file, input, send));
    paint();
    void poll();
  };

  const field = (type = 'text') => h('input', { type, maxLength: 200 });
  const labelled = (text: string, control: HTMLElement) => h('label', {}, text, control);

  const renderPreChat = () => {
    view = 'prechat';
    const wants = new Set(cfg.preChatFields);
    const name = field();
    const email = field('email');
    const phone = field('tel');
    const err = h('div', { class: 'err' });
    errBox = err;
    const go = h('button', { class: 'go', textContent: t.start });
    go.onclick = async () => {
      err.textContent = '';
      if (wants.has('email') && email.value && !isEmail(email.value)) { err.textContent = t.email; return; }
      try {
        const token = await api.start({ name: name.value.trim() || undefined, email: email.value.trim() || undefined, phone: phone.value.trim() || undefined });
        store?.setItem(key, token);
        renderChat();
      } catch { err.textContent = t.error; }
    };
    content.replaceChildren(h('div', { class: 'body' }, h('span', { class: 'hi', textContent: cfg.greeting })), h('div', { class: 'form' }, ...(wants.has('name') ? [labelled(t.name, name)] : []), ...(wants.has('email') ? [labelled(t.email, email)] : []), ...(wants.has('phone') ? [labelled(t.phone, phone)] : []), err, go));
  };

  const renderOffline = () => {
    view = 'offline';
    const name = field();
    const email = field('email');
    const msg = h('textarea', { rows: 4, maxLength: 4000 });
    const err = h('div', { class: 'err' });
    const go = h('button', { class: 'go', textContent: t.offlineSend });
    go.onclick = async () => {
      err.textContent = '';
      if (!isEmail(email.value) || !msg.value.trim()) { err.textContent = t.error; return; }
      try {
        await api.offline({ name: name.value.trim() || undefined, email: email.value.trim(), message: msg.value.trim() });
        view = 'done';
        content.replaceChildren(h('div', { class: 'body' }, h('span', { class: 'hi', textContent: t.offlineThanks })));
      } catch { err.textContent = t.error; }
    };
    content.replaceChildren(h('div', { class: 'body' }, h('span', { class: 'hi', textContent: t.offlineTitle }), h('span', { class: 'lead', textContent: cfg.offlineMessage })), h('div', { class: 'form' }, labelled(t.name, name), labelled(t.email, email), labelled(t.message, msg), err, go));
  };

  const render = () => {
    const saved = store?.getItem(key);
    if (saved) { api.setSession(saved); renderChat(); }
    else if (!cfg.online) renderOffline();
    else renderPreChat();
  };

  const toggle = (v: boolean) => {
    open = v;
    panel.classList.toggle('open', v);
    icon(launcher, v ? ICON.close : ICON.chat, 24);
    if (v) { if (!content.childNodes.length) render(); else void poll(); }
  };
  launcher.onclick = () => toggle(!open);
  closeBtn.onclick = () => toggle(false);
  if (opts.open) toggle(true);

  return { destroy() { if (timer) clearTimeout(timer); host.remove(); } };
}

/** Auto-mount from the embedding `<script>` tag. */
function autoMount(): void {
  const s = (document.currentScript as HTMLScriptElement | null) ?? document.querySelector<HTMLScriptElement>('script[data-token][src*="kasuwa-chat"]');
  const token = s?.dataset.token;
  if (!s || !token) return;
  const api = s.dataset.api ?? new URL(s.src).origin;
  const start = () => void mountWidget({ token, api, lang: s.dataset.lang, open: s.dataset.open === 'true' });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}

if (typeof document !== 'undefined') autoMount();

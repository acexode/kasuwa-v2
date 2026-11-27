import { ALLOWED_UPLOAD, ChatApiError, createClient, isEmail, MAX_UPLOAD_BYTES, mergeMessages, type ChatConfig, type ChatMessage } from './client';
import { pickLocale, type Strings } from './i18n';

/**
 * Embed: <script src="https://app.example.com/kasuwa-chat.js" data-token="CHANNEL_TOKEN" data-api="https://api.example.com" async></script>
 * Optional: data-lang="en|fr|pcm", data-open="true". Everything renders inside a shadow root so site styles cannot leak in, and
 * message text is only ever written with textContent (never innerHTML).
 */
export type WidgetOptions = { token: string; api: string; lang?: string; open?: boolean; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> };

const CSS = (c: string) => `
:host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.btn{position:fixed;right:20px;bottom:20px;width:56px;height:56px;border-radius:50%;border:0;background:${c};color:#fff;font-size:24px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25);z-index:2147483000}
.panel{position:fixed;right:20px;bottom:88px;width:340px;max-width:calc(100vw - 24px);height:480px;max-height:calc(100vh - 110px);background:#fff;color:#111;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;z-index:2147483000}
.panel.open{display:flex}.head{background:${c};color:#fff;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;font-weight:600}
.head button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer}
.body{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f6f7f9}
.m{max-width:80%;padding:8px 10px;border-radius:10px;font-size:14px;line-height:1.35;white-space:pre-wrap;word-break:break-word}
.m.visitor{align-self:flex-end;background:${c};color:#fff}.m.agent,.m.bot{align-self:flex-start;background:#fff;border:1px solid #e3e5e8}
.typing{font-size:12px;color:#666;min-height:16px;padding:0 12px}
.form{padding:12px;display:flex;flex-direction:column;gap:8px;overflow:auto}.form input,.form textarea{padding:9px;border:1px solid #cfd3d8;border-radius:8px;font-size:14px;width:100%}
.form button.go{background:${c};color:#fff;border:0;border-radius:8px;padding:10px;font-size:14px;cursor:pointer}
.bar{display:flex;gap:6px;padding:8px;border-top:1px solid #e3e5e8;background:#fff;align-items:center}
.bar input[type=text]{flex:1;padding:9px;border:1px solid #cfd3d8;border-radius:8px;font-size:14px;min-width:0}
.bar button{border:0;border-radius:8px;padding:9px 12px;cursor:pointer;font-size:14px}.bar .send{background:${c};color:#fff}.bar .att{background:#eef0f3}
.err{color:#b00020;font-size:12px;padding:0 12px}`;

type El = HTMLElement;
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  for (const k of kids) e.append(k);
  return e;
};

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
  const launcher = h('button', { class: 'btn', title: t.open, textContent: '💬' });
  launcher.setAttribute('aria-label', t.open);
  const panel = h('div', { class: 'panel' });
  panel.setAttribute('role', 'dialog');
  const closeBtn = h('button', { textContent: '×', title: t.close });
  closeBtn.setAttribute('aria-label', t.close);
  const content = h('div', { class: 'content' });
  content.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0';
  panel.append(h('div', { class: 'head' }, h('span', { textContent: cfg.title }), closeBtn), content);
  root.append(launcher, panel);
  document.body.append(host);

  let messages: ChatMessage[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let open = false;
  let view: 'prechat' | 'chat' | 'offline' | 'done' = 'prechat';
  let body: El | undefined;
  let typing: El | undefined;
  let errBox: El | undefined;

  const showError = (m: string) => { if (errBox) errBox.textContent = m; };
  const scrollDown = () => { if (body) body.scrollTop = body.scrollHeight; };

  const paint = () => {
    if (!body) return;
    body.replaceChildren(...messages.map((m) => {
      const bubble = h('div', { class: `m ${m.from}` });
      if (m.text) bubble.append(m.text);
      for (const f of m.media ?? []) bubble.append(h('div', { textContent: `📎 ${f.name ?? 'file'}` }));
      return bubble;
    }));
    scrollDown();
  };

  const poll = async () => {
    timer = undefined;
    if (view !== 'chat') return;
    try {
      const r = await api.poll();
      messages = mergeMessages(messages, r.messages);
      if (typing) typing.textContent = r.agentTyping ? t.typing : '';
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
    errBox = h('div', { class: 'err' });
    const input = h('input', { type: 'text', placeholder: t.placeholder, maxLength: 4000 });
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain' });
    file.style.display = 'none';
    const att = h('button', { class: 'att', textContent: '📎', title: t.attach });
    att.setAttribute('aria-label', t.attach);
    const send = h('button', { class: 'send', textContent: t.send });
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

  const field = (ph: string, type = 'text') => h('input', { type, placeholder: ph, maxLength: 200 });

  const renderPreChat = () => {
    view = 'prechat';
    const wants = new Set(cfg.preChatFields);
    const name = field(t.name);
    const email = field(t.email, 'email');
    const phone = field(t.phone, 'tel');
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
    content.replaceChildren(h('div', { class: 'body' }, h('div', { class: 'm agent', textContent: cfg.greeting })), h('div', { class: 'form' }, ...(wants.has('name') ? [name] : []), ...(wants.has('email') ? [email] : []), ...(wants.has('phone') ? [phone] : []), err, go));
  };

  const renderOffline = () => {
    view = 'offline';
    const name = field(t.name);
    const email = field(t.email, 'email');
    const msg = h('textarea', { placeholder: t.message, rows: 4, maxLength: 4000 });
    const err = h('div', { class: 'err' });
    const go = h('button', { class: 'go', textContent: t.offlineSend });
    go.onclick = async () => {
      err.textContent = '';
      if (!isEmail(email.value) || !msg.value.trim()) { err.textContent = t.error; return; }
      try {
        await api.offline({ name: name.value.trim() || undefined, email: email.value.trim(), message: msg.value.trim() });
        view = 'done';
        content.replaceChildren(h('div', { class: 'body' }, h('div', { class: 'm agent', textContent: t.offlineThanks })));
      } catch { err.textContent = t.error; }
    };
    content.replaceChildren(h('div', { class: 'body' }, h('div', { class: 'm agent', textContent: cfg.offlineMessage })), h('div', { class: 'form' }, name, email, msg, err, go));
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

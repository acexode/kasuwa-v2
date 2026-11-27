import { esc } from '../marketing/util';
import { publicFields } from './form-validation';

type PublicField = ReturnType<typeof publicFields>[number];
export type PublicForm = { name: string; slug: string; fields: PublicField[]; successMessage: string; redirectUrl?: string; captchaProvider?: string };

const safeUrl = (u: unknown): string => (typeof u === 'string' && /^(https?:\/\/|\/)/i.test(u.trim()) ? u.trim() : '');

/** One input. Everything user-controlled is escaped; the form works with JS off only as far as showing the fields. */
function fieldHtml(f: PublicField, id: string): string {
  const req = f.required ? ' required' : '';
  const name = esc(f.key);
  if (f.type === 'hidden') return `<input type="hidden" name="${name}">`;
  if (f.type === 'consent' || f.type === 'checkbox') return `<label class="k-check"><input type="checkbox" name="${name}" value="true"${req}> <span>${esc(f.label)}</span></label>`;
  const label = `<label for="${id}-${name}">${esc(f.label)}${f.required ? ' *' : ''}</label>`;
  if (f.type === 'textarea') return `${label}<textarea id="${id}-${name}" name="${name}" rows="4"${req}></textarea>`;
  if (f.type === 'select') return `${label}<select id="${id}-${name}" name="${name}"${req}><option value="">Select...</option>${f.options.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`;
  const type = f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text';
  return `${label}<input id="${id}-${name}" type="${type}" name="${name}"${req}>`;
}

export const FORM_CSS = '.k-form{font-family:system-ui,sans-serif;max-width:480px;display:grid;gap:10px}.k-form label{font-size:14px}.k-form input[type=text],.k-form input[type=email],.k-form input[type=tel],.k-form textarea,.k-form select{width:100%;padding:8px;border:1px solid #bbb;border-radius:6px;box-sizing:border-box;font:inherit}.k-form button{padding:10px 14px;border:0;border-radius:6px;background:#1a56db;color:#fff;font:inherit;cursor:pointer}.k-check{display:flex;gap:8px;align-items:flex-start}.k-msg{padding:8px;border-radius:6px;background:#eef6ee}.k-err{padding:8px;border-radius:6px;background:#fdeeee}.k-hp{position:absolute;left:-9999px}';

/** The markup of a form. A hidden honeypot catches naive bots; hidden UTM inputs are filled by the script. */
export function renderFormMarkup(form: PublicForm, id = 'kf'): string {
  const fields = form.fields.map((f) => fieldHtml(f, id)).join('\n');
  const utm = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].filter((k) => !form.fields.some((f) => f.key === k)).map((k) => `<input type="hidden" name="${k}">`).join('');
  return `<form class="k-form" id="${id}" data-slug="${esc(form.slug)}" novalidate>${fields}${utm}<div class="k-hp" aria-hidden="true"><label>Leave empty<input type="text" name="_hp" tabindex="-1" autocomplete="off"></label></div><button type="submit">Submit</button><div class="k-out" role="status"></div></form>`;
}

/**
 * Browser script that wires a form: fills UTM fields from the URL, adds the first-party visitor id when the tracking snippet set one,
 * posts JSON, and shows the result. `endpoint` is the absolute submit URL.
 */
export function formScript(endpoint: string, redirectUrl?: string): string {
  return `(function(){var f=document.getElementById(%ID%);if(!f)return;var q=new URLSearchParams(location.search);
['utm_source','utm_medium','utm_campaign','utm_term','utm_content'].forEach(function(k){var e=f.elements[k];if(e&&q.get(k))e.value=q.get(k)});
function vid(){var m=document.cookie.match(/(?:^|; )_kv=([^;]+)/);return m?m[1]:undefined}
f.addEventListener('submit',function(ev){ev.preventDefault();var o=f.querySelector('.k-out');var d={};
Array.prototype.forEach.call(f.elements,function(e){if(!e.name)return;if(e.type==='checkbox'){d[e.name]=e.checked}else if(e.value!==''){d[e.name]=e.value}});
var b=f.querySelector('button');b.disabled=true;
fetch(${JSON.stringify(endpoint)},{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({data:d,visitorId:vid()})})
.then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(x){b.disabled=false;
if(x.ok){o.className='k-out k-msg';o.textContent=x.j.message||'Thank you!';f.reset();var red=x.j.redirectUrl||${JSON.stringify(redirectUrl ?? '')};if(red)location.href=red}
else{o.className='k-out k-err';o.textContent=(x.j.errors&&x.j.errors.map(function(e){return e.message}).join('. '))||x.j.detail||'Something went wrong'}})
.catch(function(){b.disabled=false;o.className='k-out k-err';o.textContent='Network error'})})})();`;
}

/** Embed script for third-party sites: finds `<div data-kasuwa-form>` and renders the form into it. */
export function embedScript(form: PublicForm, endpoint: string): string {
  const markup = renderFormMarkup(form, 'kasuwa-form');
  return `(function(){var s=document.currentScript;var host=document.querySelector('[data-kasuwa-form="${esc(form.slug)}"]');if(!host){host=document.createElement('div');s.parentNode.insertBefore(host,s)}
var st=document.createElement('style');st.textContent=${JSON.stringify(FORM_CSS)};document.head.appendChild(st);host.innerHTML=${JSON.stringify(markup)};
${formScript(endpoint, form.redirectUrl).replace('%ID%', JSON.stringify('kasuwa-form'))}})();`;
}

export type Block =
  | { type: 'hero'; heading?: string; subheading?: string; ctaText?: string; ctaHref?: string }
  | { type: 'text'; body?: string }
  | { type: 'image'; url?: string; alt?: string }
  | { type: 'form' };

/** Landing-page HTML. Blocks are escaped text only (no raw HTML), image/CTA URLs must be http(s) or relative. */
export function renderLandingPage(page: { title: string; blocks: Block[] }, form: PublicForm | null, endpoint: string | null, nonce: string, trackerSrc?: string): string {
  const body = page.blocks.map((b) => {
    switch (b.type) {
      case 'hero': return `<section class="hero"><h1>${esc(b.heading)}</h1>${b.subheading ? `<p>${esc(b.subheading)}</p>` : ''}${b.ctaText && safeUrl(b.ctaHref) ? `<a class="cta" href="${esc(safeUrl(b.ctaHref))}">${esc(b.ctaText)}</a>` : ''}</section>`;
      case 'text': return `<section>${String(b.body ?? '').split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</section>`;
      case 'image': return safeUrl(b.url) ? `<section><img src="${esc(safeUrl(b.url))}" alt="${esc(b.alt)}" style="max-width:100%"></section>` : '';
      case 'form': return form ? `<section id="form">${renderFormMarkup(form, 'kf')}</section>` : '';
    }
  }).join('\n');
  const hasForm = !!form && page.blocks.some((b) => b.type === 'form') && !!endpoint;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(page.title)}</title>
<style nonce="${nonce}">body{font-family:system-ui,sans-serif;margin:0;color:#111}main{max-width:720px;margin:0 auto;padding:24px;display:grid;gap:24px}.hero{padding:48px 0}.hero h1{font-size:2.2rem;margin:0 0 8px}.cta{display:inline-block;margin-top:12px;padding:10px 16px;background:#1a56db;color:#fff;border-radius:6px;text-decoration:none}${FORM_CSS}</style></head>
<body><main>${body}</main>${hasForm ? `<script nonce="${nonce}">${formScript(endpoint!, form!.redirectUrl).replace('%ID%', JSON.stringify('kf'))}</script>` : ''}${trackerSrc ? `<script nonce="${nonce}" src="${esc(trackerSrc)}" async></script>` : ''}</body></html>`;
}

/** The first-party tracking snippet served at `/public/track/:siteKey/k.js`. */
export function trackerScript(beaconUrl: string): string {
  return `(function(){try{var c=document.cookie.match(/(?:^|; )_kv=([^;]+)/);var id=c?c[1]:null;
if(!id){id=(window.crypto&&crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2)).replace(/[^A-Za-z0-9_-]/g,'');document.cookie='_kv='+id+'; Max-Age=31536000; Path=/; SameSite=Lax'}
var q=new URLSearchParams(location.search);var utm={};q.forEach(function(v,k){if(k.indexOf('utm_')===0)utm[k]=v});
function send(extra){var body=JSON.stringify(Object.assign({visitorId:id,url:location.href,title:document.title,referrer:document.referrer||undefined,token:q.get('kct')||undefined,utm:utm},extra||{}));
if(navigator.sendBeacon){navigator.sendBeacon(${JSON.stringify(beaconUrl)},new Blob([body],{type:'application/json'}))}else{fetch(${JSON.stringify(beaconUrl)},{method:'POST',headers:{'content-type':'application/json'},body:body,keepalive:true})}}
window.kasuwa={track:send};send();}catch(e){}})();`;
}

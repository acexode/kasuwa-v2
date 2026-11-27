/**
 * Sandbox for third-party front components.
 *
 * The app bundle never runs in the page. The host mounts a hidden `<iframe sandbox="allow-scripts" srcdoc>` (opaque
 * origin: no cookies, storage or access to the parent DOM) with a CSP that forbids every network request. Inside the
 * frame the bundle runs in a Web Worker. The worker renders to a tree of allow-listed components and posts it up;
 * the host validates the tree and draws it with the design system. The only way out is the RPC list in `rpc.ts`.
 *
 * Message protocol (worker <-> host), relayed unchanged by the frame:
 *   host   -> worker: { t: 'init', props } | { t: 'event', id, payload } | { t: 'rpc-result', id, ok, value | error }
 *   worker -> host:   { t: 'ready' } | { t: 'tree', tree } | { t: 'rpc', id, method, args } | { t: 'error', message }
 */

/** Removes ambient capabilities before any app code runs. The CSP is the second wall; this is the first. */
const LOCKDOWN = `
(function (g) {
  var names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel', 'navigator'];
  names.forEach(function (n) { try { Object.defineProperty(g, n, { value: undefined, configurable: false, writable: false }); } catch (e) { try { g[n] = undefined; } catch (e2) {} } });
})(self);
`;

/** Component lifecycle inside the worker. Expects the bundle to define `__kasuwaComponent` with a `render(props, api)`. */
const RUNTIME = `
(function (g) {
  var post = function (m) { g.postMessage(m); };
  var handlers = {};
  var nextHandler = 0;
  var pending = {};
  var nextRpc = 0;
  var props = {};
  var scheduled = false;

  function rpc(method, args) {
    return new Promise(function (resolve, reject) {
      var id = 'r' + (++nextRpc);
      pending[id] = { resolve: resolve, reject: reject };
      post({ t: 'rpc', id: id, method: method, args: args });
    });
  }
  var api = {
    records: {
      find: function (o, opts) { return rpc('records.find', [o, opts]); },
      get: function (o, id) { return rpc('records.get', [o, id]); },
      create: function (o, d) { return rpc('records.create', [o, d]); },
      update: function (o, id, d) { return rpc('records.update', [o, id, d]); },
      delete: function (o, id) { return rpc('records.delete', [o, id]); }
    },
    navigate: function (p) { return rpc('navigate', [p]); },
    toast: function (m) { return rpc('toast', [m]); },
    rerender: function () { schedule(); }
  };

  function serialize(node) {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') throw new Error('render() must return a ui node');
    var out = { tag: node.tag, props: {}, children: [] };
    Object.keys(node.props || {}).forEach(function (k) {
      var v = node.props[k];
      if (typeof v === 'function') { var id = 'h' + (++nextHandler); handlers[id] = v; out.props[k] = { $fn: id }; }
      else out.props[k] = v;
    });
    (node.children || []).forEach(function (c) { out.children.push(serialize(c)); });
    return out;
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    Promise.resolve().then(render);
  }

  async function render() {
    scheduled = false;
    try {
      var comp = g.__kasuwaComponent;
      if (!comp || typeof comp.render !== 'function') throw new Error('Bundle does not export render()');
      handlers = {};
      var tree = await comp.render(props, api);
      post({ t: 'tree', tree: serialize(tree) });
    } catch (e) {
      post({ t: 'error', message: String(e && e.message ? e.message : e) });
    }
  }

  g.addEventListener('message', function (ev) {
    var m = ev.data || {};
    if (m.t === 'init') { props = m.props || {}; render(); }
    else if (m.t === 'event') {
      var h = handlers[m.id];
      if (typeof h === 'function') {
        Promise.resolve().then(function () { return h(m.payload); }).then(schedule, function (e) { post({ t: 'error', message: String(e && e.message ? e.message : e) }); });
      }
    } else if (m.t === 'rpc-result') {
      var p = pending[m.id];
      if (p) { delete pending[m.id]; if (m.ok) p.resolve(m.value); else p.reject(new Error(m.error || 'rpc failed')); }
    }
  });
  post({ t: 'ready' });
})(self);
`;

/** The full worker source for a component bundle (IIFE assigned to `__kasuwaComponent`). */
export const buildWorkerSource = (bundle: string): string => `${LOCKDOWN}\n${bundle}\n${RUNTIME}`;

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const BS = String.fromCharCode(92);
const escapeForScript = (s: string): string => s.split('<').join(BS + 'u003c').split(LS).join(BS + 'u2028').split(PS).join(BS + 'u2029');

/** Content-Security-Policy of the frame: scripts are inline only, workers are blobs, and nothing can connect anywhere. */
export const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; worker-src blob:; child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; form-action 'none'";

/** `srcdoc` for the hidden iframe. `channel` pairs the frame with its host and is checked on every message. */
export function buildFrameHtml(bundle: string, channel: string): string {
  const worker = escapeForScript(JSON.stringify(buildWorkerSource(bundle)));
  const ch = escapeForScript(JSON.stringify(channel));
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"></head><body><script>
(function () {
  var channel = ${ch};
  var send = function (data) { parent.postMessage({ channel: channel, data: data }, '*'); };
  var worker;
  try {
    worker = new Worker(URL.createObjectURL(new Blob([${worker}], { type: 'text/javascript' })));
  } catch (e) { send({ t: 'error', message: 'Could not start the component: ' + e.message }); return; }
  worker.onmessage = function (e) { send(e.data); };
  worker.onerror = function (e) { send({ t: 'error', message: String(e.message || 'Component crashed') }); };
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.channel !== channel) return;
    worker.postMessage(e.data.data);
  });
})();
<\/script></body></html>`;
}

export const IFRAME_SANDBOX = 'allow-scripts';

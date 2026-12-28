// The local model engine: talks to WebLLM (through host.js) to run a small language model on
// the device's own graphics chip (WebGPU). Nothing here runs at page load: the worker and the
// library are only started by canRun / isCached / load, which index.js calls from a button
// press or when a model was downloaded on an earlier visit.
//
//   MODELS                         the choices offered, smallest first (see the table below)
//   createLocalEngine() -> engine
//   engine.kind                    'webllm'
//   engine.canRun(model)           -> Promise<{ ok, reason, f16 }>   checks WebGPU and free space
//   engine.isCached(variantId)     -> Promise<boolean>   all files stored; never downloads
//   engine.hasFiles()              -> Promise<boolean>   any model file at all is stored, whole or
//                                  partial. Cheap: does not start the worker or load the library.
//   engine.load(variantId, { onProgress({ progress, text }) }) -> Promise<void>
//   engine.generate(messages, { onRaw(rawTextSoFar), signal }) -> Promise<{ text, finish }>
//   engine.interrupt()             stop the running generate early (it still resolves)
//   engine.unload()                -> Promise<void>   free the model's memory, stop the worker
//   engine.remove()                -> Promise<void>   delete ALL stored model files, finished or
//                                  half downloaded. Does not need the worker, the library or a
//                                  working model, so it also works on a device the model crashes.
//
// Where the work runs: a module Web Worker (worker.js). If the worker cannot start, or the
// browser has WebGPU on the page but not in workers, the same host code runs on the main thread
// instead (the scene may stutter while a reply is being written). engine.where says which:
// 'worker' | 'page' | null.
//
// SECURITY: the worker is started from a blob: URL, not from the address of worker.js. A worker
// started from an http(s) address takes its Content-Security-Policy from that file's own response
// headers, and GitHub Pages sends none, so it would run with no policy at all. A blob: worker
// inherits the policy of the page (index.html), so the library, the downloaded WebGPU program
// and the conversation inside the worker can only reach the hosts the page allows. Do not
// change this back to new Worker(new URL('./worker.js', import.meta.url)).
//
// Where the files are kept: Cache Storage, in the caches webllm/config, webllm/model and
// webllm/wasm (WebLLM's names). Safari deletes script-written storage of sites not visited for
// about seven days unless the page is on the Home Screen; index.js copes (resume() finds nothing
// and the owner downloads again).
//
// Model ids are copied from prebuiltAppConfig.model_list of @mlc-ai/web-llm 0.2.89. Each choice
// has two builds: the "f16" one is smaller in memory but needs the WebGPU feature shader-f16;
// the "f32" one runs everywhere. vramMB is the library's own figure (vram_required_MB, measured
// with a 4096-token context; we ask for 2048, so real use is a little lower). sizeMB is the
// approximate download (weights at about 4.5 bits per parameter plus the 6 MB WebGPU program);
// it is an estimate, not a measured number.

export const MODELS = [
  {
    id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', f32: 'SmolLM2-360M-Instruct-q4f32_1-MLC',
    label: 'Small', sizeMB: 220, vramMB: 376, vramF32MB: 580,
    note: 'Best for iPhone. Quick, but simple and sometimes muddled.',
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', f32: 'Llama-3.2-1B-Instruct-q4f32_1-MLC',
    label: 'Medium', sizeMB: 710, vramMB: 879, vramF32MB: 1129,
    note: 'Newer phones. Better conversation.',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', f32: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    label: 'Large', sizeMB: 890, vramMB: 1630, vramF32MB: 1889,
    note: 'Computer or recent Android. Best answers.',
  },
];

// Settings for short spoken replies.
const CHAT_OPTS = { context_window_size: 2048 };
const PARAMS = { max_tokens: 90, temperature: 0.5, top_p: 0.85, frequency_penalty: 0.3 };   // cooler than usual: a 1B model at 0.7 wanders off ("I do not know" for Paris)
const BOOT_MS = 15000;       // how long the worker may take to say it is alive
const SILENCE_MS = 60000;    // give up on a reply when nothing arrives for this long

export function createLocalEngine() {
  let transport = null;      // { post(msg), close(), where }
  let starting = null;
  let nextId = 1;
  const pending = new Map(); // request id -> { resolve, reject, onDelta }
  let onProgress = null;
  let generating = null;     // the running generate: { stop }

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.ev === 'progress') { if (onProgress) onProgress({ progress: Number(msg.progress) || 0, text: String(msg.text || '') }); return; }
    if (msg.ev === 'delta') { const p = pending.get(msg.id); if (p && p.onDelta) p.onDelta(String(msg.text || '')); return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.value);
    else { const e = new Error((msg.error && msg.error.message) || 'failed'); e.name = (msg.error && msg.error.name) || 'Error'; p.reject(e); }
  }

  function failAll(message) {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  }

  // The host on the main thread, for when a worker cannot be used.
  async function startOnPage() {
    const { createHost } = await import('./host.js');
    const handle = createHost(msg => queueMicrotask(() => onMessage(msg)));
    return { where: 'page', post: msg => { handle(msg); }, close() {} };
  }

  function startWorker() {
    return new Promise((resolve, reject) => {
      let worker, blobUrl = '';
      const release = () => { if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch (err) { /* ignore */ } blobUrl = ''; } };
      try {
        // A one-line module that imports worker.js, served from a blob: URL so that the worker
        // inherits the page's Content-Security-Policy (see SECURITY in the header).
        const source = 'import ' + JSON.stringify(new URL('./worker.js', import.meta.url).href) + ';';
        blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        worker = new Worker(blobUrl, { type: 'module' });
      } catch (err) { release(); reject(err); return; }
      let booted = false;
      const timer = setTimeout(() => { if (!booted) { release(); worker.terminate(); reject(new Error('worker did not start')); } }, BOOT_MS);
      worker.onmessage = event => {
        const msg = event.data;
        if (!booted && msg && msg.ev === 'boot') {
          booted = true;
          clearTimeout(timer);
          release();
          const pageHasGpu = typeof navigator !== 'undefined' && !!navigator.gpu;
          if (!msg.gpu && pageHasGpu) { worker.terminate(); reject(new Error('no WebGPU in workers')); return; }
          resolve({ where: 'worker', post: m => worker.postMessage(m), close: () => worker.terminate() });
          return;
        }
        onMessage(msg);
      };
      worker.onerror = event => {
        if (event && event.preventDefault) event.preventDefault();
        if (!booted) { clearTimeout(timer); release(); worker.terminate(); reject(new Error('worker failed to start')); return; }
        // The worker died later (often: out of memory). Fail what was waiting and start afresh next time.
        failAll('The model stopped unexpectedly (out of memory?)');
        if (transport && transport.where === 'worker') { transport = null; }
        worker.terminate();
      };
    });
  }

  function start() {
    if (transport) return Promise.resolve(transport);
    if (!starting) {
      starting = startWorker().catch(() => startOnPage()).then(t => { transport = t; starting = null; return t; }, err => { starting = null; throw err; });
    }
    return starting;
  }

  async function request(op, payload, onDelta) {
    const t = await start();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onDelta });
      t.post(Object.assign({ id, op }, payload));
    });
  }

  async function canRun(model) {
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      return { ok: false, f16: false, reason: 'This page needs a secure address (https) to run a brain on the device.' };
    }
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      return { ok: false, f16: false, reason: 'This browser cannot run a brain on the device. Try the latest Safari or Chrome.' };
    }
    let adapter = null;
    try { adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }); } catch (err) { adapter = null; }
    if (!adapter) {
      return { ok: false, f16: false, reason: 'The graphics chip of this device is not available to the browser.' };
    }
    const f16 = !!(adapter.features && adapter.features.has('shader-f16'));
    if (typeof caches === 'undefined') {
      return { ok: false, f16, reason: 'This browser cannot store the download. Private browsing may be on.' };
    }
    // Free space, when the browser is willing to say.
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && typeof est.quota === 'number' && typeof est.usage === 'number') {
          const freeMB = (est.quota - est.usage) / 1048576;
          const needMB = Math.ceil(((model && model.sizeMB) || MODELS[0].sizeMB) * 1.15);
          if (freeMB < needMB) {
            return { ok: false, f16, reason: `Not enough free space. This needs about ${needMB} MB.` };
          }
        }
      }
    } catch (err) { /* no estimate: carry on */ }
    return { ok: true, f16, reason: 'This device can run a brain.' };
  }

  // True when WebLLM has stored anything at all. Lets us answer "nothing here" without starting
  // the worker or loading the library.
  async function hasStore() {
    if (typeof caches === 'undefined') return false;
    try { return (await caches.keys()).some(name => name.startsWith('webllm/')); } catch (err) { return false; }
  }

  const hasFiles = hasStore;

  async function isCached(variantId) {
    if (!(await hasStore())) return false;
    return (await request('cached', { modelId: variantId })) === true;
  }

  async function load(variantId, opts = {}) {
    onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    // Ask the browser not to clear the download when space runs low (it may say no; that is fine).
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (err) { /* optional */ }
    try { await request('load', { modelId: variantId, chatOpts: CHAT_OPTS }); }
    finally { onProgress = null; }
  }

  function interrupt() {
    if (!generating) return;
    generating.stop = true;
    if (transport) transport.post({ id: 0, op: 'interrupt' });
  }

  async function generate(messages, { onRaw, signal } = {}) {
    if (signal && signal.aborted) return { text: '', finish: 'abort' };
    let raw = '';
    let timer = null;
    const job = { stop: false };
    generating = job;
    const onAbort = () => interrupt();
    if (signal) signal.addEventListener('abort', onAbort);
    let giveUp;
    const silence = new Promise((_, reject) => { giveUp = reject; });
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { interrupt(); giveUp(new Error('The model took too long to answer')); }, SILENCE_MS);
    };
    const onDelta = piece => {
      arm();
      // The library clears a stop request that arrives before it starts writing, so ask again.
      if (job.stop) { if (transport) transport.post({ id: 0, op: 'interrupt' }); return; }
      raw += piece;
      if (onRaw) onRaw(raw);
    };
    arm();
    try {
      const work = request('generate', { messages, params: PARAMS }, onDelta);
      work.catch(() => {});      // if the silence timer wins, this must not become an unhandled rejection
      const result = await Promise.race([work, silence]);
      return { text: raw, finish: job.stop ? 'stop' : (result && result.finish) || 'stop' };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (generating === job) generating = null;
    }
  }

  async function unload() {
    if (!transport && !starting) return;
    try {
      const t = await start();
      interrupt();
      await Promise.race([request('unload', {}), new Promise(r => setTimeout(r, 4000))]);
      t.close();
    } catch (err) { /* nothing to unload */ }
    failAll('The model was unloaded');
    transport = null;
  }

  // Deletes WebLLM's caches whole, straight from the page. This removes finished and half
  // downloaded models alike and needs nothing else to work. (On a shared origin it also removes
  // a model that another page of the same site stored with WebLLM; it can be downloaded again.)
  async function remove() {
    if (typeof caches === 'undefined') return;
    const names = (await caches.keys()).filter(name => name.startsWith('webllm/'));
    await Promise.all(names.map(name => caches.delete(name)));
  }

  return {
    kind: 'webllm',
    get where() { return transport ? transport.where : null; },
    canRun, isCached, hasFiles, load, generate, interrupt, unload, remove,
  };
}

// The part that actually runs the model with WebLLM. It runs inside worker.js (preferred, so the
// 3D scene keeps animating) or, when a worker cannot be used, on the main thread. local.js is
// the only caller and speaks this small message protocol:
//
//   createHost(post) -> handle(message)
//
//   requests  { id, op, ... }                      answers { id, ok: true, value } or
//                                                          { id, ok: false, error: { name, message } }
//     op 'cached'    { modelId }                   -> boolean: every file of the model is stored
//     op 'load'      { modelId, chatOpts }         -> true; sends { ev: 'progress', progress, text }
//     op 'generate'  { messages, params }          -> { text, finish }; sends { ev: 'delta', id, text }
//     op 'interrupt' {}                            -> true (stops the running generate early)
//     op 'unload'    {}                            -> true
// (Deleting stored files is done by local.js itself, without this host.)
//
// The WebLLM library (vendor/web-llm, version 0.2.89) is imported on the first request, never
// at page load. Calls used: new MLCEngine({ appConfig, initProgressCallback, logLevel }),
// engine.reload, engine.chat.completions.create({ stream: true, ... }), engine.interruptGenerate,
// engine.unload, hasModelInCache, prebuiltAppConfig.
//
// WHAT IS DOWNLOADED, AND HOW IT IS CHECKED
// The engine is given its own list of exactly the six model builds in PINNED below, never the
// library's full list.
//   - The WebGPU program (.wasm) is the only downloaded thing that is EXECUTED. It comes from
//     raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs at one fixed commit (LIBS_COMMIT),
//     not from the moving "main" branch, and the library checks its SHA-256 against the value
//     below before running it (ModelRecord.integrity.model_lib). A changed file is refused.
//     The hashes were computed from the files at that commit (they were identical to "main" on
//     the day). To move to newer builds: change LIBS_COMMIT and LIBS_DIR, download each file,
//     and put in  "sha256-" + (openssl dgst -sha256 -binary FILE | base64).
//   - The settings, tokenizer and weights come from huggingface.co/mlc-ai/<model> and are DATA,
//     not code. TODO before release: they still follow that repository's "main" branch without a
//     hash. Pin them too by adding  model: '.../resolve/<commit sha>/'  and
//     integrity.config / integrity.tokenizer['tokenizer.json'] to each entry (the library
//     supports both; the weights themselves have no hash check in 0.2.89).

const LIB_URL = '../../vendor/web-llm/index.js';

const LIBS_COMMIT = '031aa891fe09882276f106a580f29161fc1968e2';
const LIBS_DIR = 'web-llm-models/v0_2_87/base/';
const LIBS_BASE = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/' + LIBS_COMMIT + '/' + LIBS_DIR;

// model id -> [file name of its WebGPU program, SHA-256 of that file]
const PINNED = {
  'SmolLM2-360M-Instruct-q4f16_1-MLC': ['SmolLM2-360M-Instruct-q4f16_1_cs1k-webgpu.wasm', 'sha256-vbNuZxnXwisIY2BFZlEjOv41xJRAfM8bUkUKatB7bUU='],
  'SmolLM2-360M-Instruct-q4f32_1-MLC': ['SmolLM2-360M-Instruct-q4f32_1_cs1k-webgpu.wasm', 'sha256-96f67L8XMn5m1c71oBPq7GumZ96SkoAHjIe+7RpOuGg='],
  'Llama-3.2-1B-Instruct-q4f16_1-MLC': ['Llama-3.2-1B-Instruct-q4f16_1_cs1k-webgpu.wasm', 'sha256-jb1+gdOSkfJmYXa4RvNtkkpgPpSAusc57l/A0i90sf0='],
  'Llama-3.2-1B-Instruct-q4f32_1-MLC': ['Llama-3.2-1B-Instruct-q4f32_1_cs1k-webgpu.wasm', 'sha256-1CZD3utJbUo0ht3wZv407+wypKUbFEQzAfghKl8BVkI='],
  'Qwen2.5-1.5B-Instruct-q4f16_1-MLC': ['Qwen2-1.5B-Instruct-q4f16_1_cs1k-webgpu.wasm', 'sha256-FV73NZyFn31kb0xa3FSNd5R12j4xlnAcep1LgoJ1Wag='],
  'Qwen2.5-1.5B-Instruct-q4f32_1-MLC': ['Qwen2-1.5B-Instruct-q4f32_1_cs1k-webgpu.wasm', 'sha256-jo5he7dldXq4ZVVwVGlnmIDpY22xDCGY0mqg89HujpA='],
};

// The library's own records for our six builds, with the program address pinned and its hash
// added. Throws if the vendored library no longer knows one of them or names another file.
export function pinnedConfig(lib) {
  const model_list = Object.keys(PINNED).map(id => {
    const rec = lib.prebuiltAppConfig.model_list.find(m => m.model_id === id);
    const [file, hash] = PINNED[id];
    if (!rec || !String(rec.model_lib).endsWith('/' + LIBS_DIR + file)) throw new Error('Model list out of date: ' + id);
    return Object.assign({}, rec, { model_lib: LIBS_BASE + file, integrity: { model_lib: hash, onFailure: 'error' } });
  });
  return Object.assign({}, lib.prebuiltAppConfig, { model_list });
}

export function createHost(post) {
  let lib = null;
  let appConfig = null;
  let engine = null;

  async function getLib() {
    if (!lib) { const l = await import(LIB_URL); appConfig = pinnedConfig(l); lib = l; }
    return lib;
  }

  function record(modelId) {
    return appConfig.model_list.find(m => m.model_id === modelId) || null;
  }

  // Same rule WebLLM uses to turn a model's address into the folder its files live in.
  function modelBase(rec) {
    let url = rec.model + (rec.model.endsWith('/') ? '' : '/');
    if (!/.+\/resolve\/.+\//.test(url)) url += 'resolve/main/';
    return new URL(url).href;
  }

  async function inCache(scope, url) {
    if (typeof caches === 'undefined') return false;
    if (!(await caches.has(scope))) return false;    // open() would create an empty cache
    const cache = await caches.open(scope);
    return (await cache.match(url)) !== undefined;
  }

  // True only when weights, tokenizer, settings and the WebGPU program are all stored, so that
  // loading needs no network at all.
  async function isCached(modelId) {
    await getLib();
    const rec = record(modelId);
    if (!rec) return false;
    const base = modelBase(rec);
    if (!(await inCache('webllm/config', new URL('mlc-chat-config.json', base).href))) return false;
    if (!(await inCache('webllm/wasm', rec.model_lib))) return false;
    const tokenizer = (await inCache('webllm/model', new URL('tokenizer.json', base).href))
      || (await inCache('webllm/model', new URL('tokenizer.model', base).href));
    if (!tokenizer) return false;
    if (!(await inCache('webllm/model', new URL('tensor-cache.json', base).href))) return false;
    return lib.hasModelInCache(modelId, appConfig);
  }

  async function load(modelId, chatOpts) {
    await getLib();
    if (!record(modelId)) throw new Error('Unknown model: ' + modelId);
    if (!engine) {
      engine = new lib.MLCEngine({
        appConfig,
        initProgressCallback: report => post({ ev: 'progress', progress: report.progress, text: report.text }),
        logLevel: 'WARN',
      });
    }
    await engine.reload(modelId, chatOpts || undefined);
    return true;
  }

  async function generate(id, messages, params) {
    if (!engine) throw new Error('No model is loaded');
    const stream = await engine.chat.completions.create({
      messages,
      stream: true,
      max_tokens: params.max_tokens,
      temperature: params.temperature,
      top_p: params.top_p,
      frequency_penalty: params.frequency_penalty,
    });
    let text = '', finish = null;
    for await (const chunk of stream) {
      const choice = chunk.choices && chunk.choices[0];
      if (!choice) continue;
      const piece = choice.delta && choice.delta.content;
      if (piece) { text += piece; post({ ev: 'delta', id, text: piece }); }
      if (choice.finish_reason) finish = choice.finish_reason;
    }
    return { text, finish };
  }

  async function unload() {
    if (engine) { const e = engine; engine = null; await e.unload(); }
    return true;
  }

  return async function handle(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.op !== 'string') return;
    const { id, op } = msg;
    try {
      let value;
      if (op === 'cached') value = await isCached(msg.modelId);
      else if (op === 'load') value = await load(msg.modelId, msg.chatOpts);
      else if (op === 'generate') value = await generate(id, msg.messages, msg.params || {});
      else if (op === 'interrupt') { if (engine) engine.interruptGenerate(); value = true; }
      else if (op === 'unload') value = await unload();
      else throw new Error('Unknown request: ' + op);
      post({ id, ok: true, value });
    } catch (err) {
      post({ id, ok: false, error: { name: (err && err.name) || 'Error', message: String((err && err.message) || err) } });
    }
  };
}

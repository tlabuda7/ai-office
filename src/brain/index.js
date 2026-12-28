// The brain: gives each person of the office something to say.
//
//   import { createBrain } from './brain/index.js';
//   const brain = createBrain();
//
//   brain.status() -> { engine, state, progress, detail, modelId, stored, stalled }
//       engine: 'scripted' | 'local'      which one answers right now
//       state:  'idle' | 'unsupported' | 'downloading' | 'loading' | 'ready' | 'error'
//       progress: 0..1, detail: plain words for the owner, modelId: the chosen model or null
//       stored:  true when a brain, a part of one, or the choice of one is kept on this device.
//                The UI should offer "Remove the brain from this device" (brain.forget) whenever
//                this is true, in every state, so there is always a way out.
//       stalled: true when the brain was NOT started by itself on this visit because it never
//                finished starting or answering last time (the tab probably ran out of memory).
//                state is then 'error' with a detail saying so. load(modelId) tries again.
//   brain.onStatus(fn) -> unsubscribe      fn(status) on every change
//   brain.models() -> [{ id, label, sizeMB, note }]      smallest first
//   brain.canRunLocal() -> Promise<{ ok, reason }>
//   brain.load(modelId) -> Promise<void>   download and start a model. Call ONLY from a button
//       press. Never rejects: a failure ends in state 'unsupported' or 'error' with a detail.
//   brain.resume() -> Promise<boolean>     start the model chosen on an earlier visit if all its
//       files are already on the device; never downloads. It does nothing (false) when the owner
//       pressed Stop last time, or when the last start or reply never finished (see stalled).
//   brain.unload() -> Promise<void>        the Stop button: stop the model or the download, keep
//       the files and the choice, and do not start it by itself on later visits. load() turns
//       that back on.
//   brain.forget() -> Promise<void>        stop it, delete every stored model file (finished or
//       half downloaded) and the remembered choice. Works in every state.
//   brain.reply(personId, userText, { activity, onText, signal }) -> Promise<string>
//       The full reply, already cleaned for speaking. onText(textSoFar) is called as it grows;
//       each call carries the whole text so far (the last call equals the resolved value).
//       Never rejects. A new reply() stops the one before it. When stopped (by signal or by a
//       newer reply) it resolves with what was said so far, possibly ''. Unknown person: ''.
//       A stopped reply is remembered only up to its last whole sentence (nothing if it had none).
//       Even with a model running, a few short factual questions (sums, the date, the weather,
//       the news, who are you, who are the others, a bare "okay", a joke) are answered by the
//       scripted engine, which gets them right. A line the microphone garbled ("the", "hm what")
//       gets "I did not catch that" and is not remembered. An attempt to turn the person into
//       someone else ("talk like a pirate") gets one of their own refusals (personas.js). A sum inside a longer line is worked out here and given to the model.
//       The model's text is tidied as it streams (speakable.js: clean, polish): no helpdesk
//       closing lines, no sentence repeated from the reply before.
//   brain.reset(personId)                  forget the conversation with that person, including
//       a reply that is still being written
//   brain.persona(personId) -> { id, name, role, blurb } | null
//
// Until a local model is ready, replies come from the scripted engine (scripted.js).
//
// URL parameters: ?brain=scripted  never use a model
//                 ?brain=fake      a pretend model for building and testing (see fake.js);
//                                  add &brainfail=download|reply|device to try the failures.
//                                  Both are honoured only on localhost / 127.0.0.1.
//
// localStorage (settings and chat history only, validated on every read). ALL keys of the page:
//   ai-office.brain.model     {"id": "...", "variant": "...", "auto": false?}  the chosen model;
//                             auto false = the owner pressed Stop, do not start it by itself
//   ai-office.brain.starting  "load" | "reply" while the model is starting or writing a reply.
//                             Still there on the next visit = the tab died in the middle.
//   ai-office.brain.history   {"v":1,"people":{"wout":[{"role":"user","text":"..."}, ...]}}
//                             the last 6 exchanges per person
//   ai-office.brain.fake      only with ?brain=fake (fake.js)
//   ai-office.voice.muted     "1" | "0" (voice.js)
//   ai-office.chat.*          small flags of the chat UI (chat.js)
// The downloaded model itself lives in Cache Storage under webllm/config, webllm/model and
// webllm/wasm (see local.js).
//
// SHARED ORIGIN: on GitHub Pages every project site of one account is the same origin, so
// these keys, the model caches and the microphone permission are visible to the account's
// other project sites. Everything read back is validated for that reason. forget() deletes
// the webllm/ caches whole, including a model another project of the account stored there.

import { PERSON_IDS, getPersona, buildMessages, isSwap, stayLine } from './personas.js';
import { createScripted, solveMath } from './scripted.js';
import { clean, finish, polish, shouldStop, sentences, endsSentence } from './speakable.js';
import { MODELS, createLocalEngine } from './local.js';
import { createFakeEngine } from './fake.js';

const STORE_MODEL = 'ai-office.brain.model';
const STORE_HISTORY = 'ai-office.brain.history';
const STORE_STARTING = 'ai-office.brain.starting';
const MAX_TURNS = 6;            // exchanges (owner line + reply) kept per person
const MAX_TEXT = 500;           // longest owner line or reply kept, in characters
const HISTORY_BUDGET = 1600;    // characters of history sent to the model (about 450 tokens)

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Storage helpers: everything read back is checked ----------

function readJSON(key) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (err) { return null; }
}
function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* storage is optional */ }
}
function removeKey(key) {
  try { localStorage.removeItem(key); } catch (err) { /* storage is optional */ }
}

// Keeps only well-formed owner/reply pairs, newest MAX_TURNS of them.
function sanitiseTurns(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i + 1 < list.length && i < 200; i++) {
    const u = list[i], a = list[i + 1];
    const ok = u && a && typeof u === 'object' && typeof a === 'object'
      && u.role === 'user' && a.role === 'assistant'
      && typeof u.text === 'string' && typeof a.text === 'string'
      && u.text.trim() && a.text.trim();
    if (!ok) continue;
    out.push({ role: 'user', text: u.text.slice(0, MAX_TEXT) }, { role: 'assistant', text: a.text.slice(0, MAX_TEXT) });
    i++;
  }
  return out.slice(-MAX_TURNS * 2);
}

function readHistory() {
  const people = {};
  const stored = readJSON(STORE_HISTORY);
  const from = stored && typeof stored === 'object' && stored.v === 1 && stored.people && typeof stored.people === 'object' ? stored.people : {};
  for (const id of PERSON_IDS) people[id] = sanitiseTurns(Object.prototype.hasOwnProperty.call(from, id) ? from[id] : null);
  return people;
}

function readChoice() {
  const stored = readJSON(STORE_MODEL);
  if (!stored || typeof stored !== 'object' || typeof stored.id !== 'string') return null;
  const model = MODELS.find(m => m.id === stored.id);
  if (!model) return null;
  const variant = stored.variant === model.f32 ? model.f32 : model.id;
  return { model, variant, auto: stored.auto !== false };
}

// True when anything at all is kept under the model key, even a value we no longer understand.
function hasChoice() {
  try { return localStorage.getItem(STORE_MODEL) !== null; } catch (err) { return false; }
}

// The part of a stopped reply worth remembering: its whole sentences, or nothing.
export function wholeSentences(text) {
  const parts = sentences(String(text || '')).filter(s => endsSentence(s, true));
  return parts.join(' ');
}

// The newest turns that fit the budget, oldest dropped first, always whole exchanges.
// The budget is in characters of plain English (about four to a token). Letters of other scripts
// and emoji cost a token or more each, so they count four times: a typed line of those must not
// push the prompt past the model's context (the model then fails instead of answering).
export function weight(text) {
  const s = String(text == null ? '' : text);
  let n = s.length;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x24f) n += 3;
  return n;
}

export function trimHistory(turns, budget = HISTORY_BUDGET) {
  let start = turns.length, used = 0;
  while (start >= 2) {
    const cost = weight(turns[start - 2].text) + weight(turns[start - 1].text);
    if (used + cost > budget) break;
    used += cost;
    start -= 2;
  }
  return turns.slice(start);
}

// A sum inside a longer thought goes to the model (see scripted.sure), and small models are bad
// at sums. So the sum is worked out here (scripted.js: a tiny parser, never eval) and handed to
// the model as a fact for this one reply.
export function sumNote(text) {
  let sum = null;
  try { sum = solveMath(text); } catch (err) { sum = null; }
  if (!sum || sum.zero || sum.value == null) return '';
  return `A calculator says: ${sum.say} is ${sum.value}. Use that number.`;
}

// What the microphone makes of a cough or half a word: one to four little words with nothing in
// them ("the", "hm what", "and uh"). A model answers such a line with something made up, so the
// person says they did not catch it instead.
const NOISE = new Set(['the', 'a', 'an', 'um', 'uh', 'er', 'erm', 'hm', 'hmm', 'mm', 'of', 'to', 'huh']);
const ALSO = new Set(['and', 'oh', 'ah', 'what', 'so', 'but', 'or']);      // noise only next to noise
export function misheard(text) {
  const words = String(text == null ? '' : text).toLowerCase().replace(/[^a-z' ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 4) return false;
  return words.some(w => NOISE.has(w)) && words.every(w => NOISE.has(w) || ALSO.has(w));
}

// Short lines the script answers better than a small model, on top of scripted.sure(): a bare
// "okay" (the model answers it with a non sequitur) and jokes (the model fumbles the punchline).
const SCRIPT_TOO = { ack: 1, joke: 1 };

// Plain words for the owner, followed by the browser's own short error text so that a failure
// on a phone (where there is no console to read) can be reported and diagnosed.
function describeError(err) {
  const d = describeErrorPlain(err);
  const raw = (((err && err.name) || '') + ' ' + ((err && err.message) || err || '')).replace(/\s+/g, ' ').trim().slice(0, 220);
  if (raw) d.detail += ' Details: ' + raw;
  return d;
}

function describeErrorPlain(err) {
  const text = ((err && err.name) || '') + ' ' + ((err && err.message) || err || '');
  if (/integrity/i.test(text)) return { state: 'error', detail: 'The download was not what was expected, so it was not used. Remove it and try again later.' };
  if (/quota|storage|disk/i.test(text)) return { state: 'error', detail: 'Not enough free space on this device for the download.' };
  if (/shader-f16|webgpu|compatible gpu|adapter|feature/i.test(text)) return { state: 'unsupported', detail: 'This browser cannot run this brain. The team will keep to simple replies.' };
  if (/lost|memory|oom|unexpectedly/i.test(text)) return { state: 'error', detail: 'This device ran out of memory. Try the smallest brain.' };
  if (/fetch|network|load failed|cannot fetch|abort|http|cors/i.test(text)) return { state: 'error', detail: 'The download did not finish. Check the connection and try again.' };
  return { state: 'error', detail: 'Something went wrong while getting the brain ready. Try again.' };
}

export function createBrain() {
  let params;
  try { params = new URLSearchParams(location.search); } catch (err) { params = new URLSearchParams(''); }
  // The pretend brain is a building aid: a link to the public page must not be able to switch it on.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(typeof location !== 'undefined' ? location.hostname : '');
  let mode = params.get('brain');                   // null | 'scripted' | 'fake'
  if (mode === 'fake' && !local) mode = null;
  const forcedScripted = mode === 'scripted';
  const hasGpu = typeof navigator !== 'undefined' && !!navigator.gpu;

  const scripted = createScripted();
  // The fake engine uses its own line dealer so it does not disturb the real scripted one.
  const engine = mode === 'fake'
    ? createFakeEngine({ scripted: createScripted(), fail: params.get('brainfail') || '' })
    : createLocalEngine();
  const canTry = !forcedScripted && (mode === 'fake' || hasGpu);

  const history = readHistory();
  const epoch = {};                 // person -> a number that reset() bumps, so a reply that was
  for (const id of PERSON_IDS) epoch[id] = 0;   // still running cannot write itself back afterwards
  const listeners = new Set();
  let files = false;                // model files (whole or partial) are on this device

  const IDLE = canTry
    ? { engine: 'scripted', state: 'idle', progress: 0, detail: 'Simple replies for now. Download a brain for real conversation.', modelId: null, stalled: false }
    : forcedScripted
      ? { engine: 'scripted', state: 'idle', progress: 0, detail: 'Simple replies only on this visit.', modelId: null, stalled: false }
      : { engine: 'scripted', state: 'unsupported', progress: 0, detail: 'This browser cannot run a brain on the device, so the team keeps to simple replies.', modelId: null, stalled: false };
  let st = Object.assign({ stored: hasChoice() }, IDLE);

  function setStatus(patch) {
    const next = Object.assign({}, st, patch);
    next.progress = Math.min(1, Math.max(0, Number(next.progress) || 0));
    next.stored = files || hasChoice();
    next.stalled = !!next.stalled;
    if (next.engine === st.engine && next.state === st.state && next.progress === st.progress && next.detail === st.detail && next.modelId === st.modelId
      && next.stored === st.stored && next.stalled === st.stalled) return;
    st = next;
    for (const fn of Array.from(listeners)) {
      try { fn(Object.assign({}, st)); } catch (err) { console.warn('brain: a status listener failed', err); }
    }
  }

  // ---------- Loading ----------

  let loadToken = 0;           // bumps whenever a load is started or cancelled
  let loading = null;          // { id, promise } while a load runs
  let failures = 0;            // model replies that failed in a row

  // Crash guard. A model that is too big for the device does not fail politely: the browser
  // kills the tab, reloads it, and the model would start again by itself, for ever. So a mark is
  // kept in localStorage while the model starts or writes a reply. If the mark is still there
  // on the next visit, the tab died in the middle, and resume() leaves the model alone.
  // Leaving the page normally (pagehide) is not a crash, so the mark is lifted for that.
  let mark = '';
  function setMark(value) {
    mark = value;
    if (value) { try { localStorage.setItem(STORE_STARTING, value); } catch (err) { /* storage is optional */ } }
    else removeKey(STORE_STARTING);
  }
  function crashedLastTime() {
    try { return localStorage.getItem(STORE_STARTING) !== null; } catch (err) { return false; }
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pagehide', () => { if (mark) removeKey(STORE_STARTING); });
    window.addEventListener('pageshow', () => { if (mark) setMark(mark); });
  }

  // Looks for model files on the device (cheap: no worker, no library) and tells the UI.
  async function checkFiles() {
    try { files = !!(await engine.hasFiles()); } catch (err) { files = false; }
    setStatus({});
  }
  checkFiles();

  // WebLLM's progress text says whether it is fetching or reading from the device.
  function progressStatus(model, report) {
    const fetching = /fetch/i.test(report.text);
    const percent = Math.round(Math.min(1, Math.max(0, report.progress)) * 100);
    if (fetching) return { engine: 'scripted', state: 'downloading', progress: report.progress, detail: `Downloading the ${model.label.toLowerCase()} brain: ${percent}%`, modelId: model.id };
    return { engine: 'scripted', state: 'loading', progress: /cache\[/i.test(report.text) ? report.progress : 1, detail: 'Waking up the brain…', modelId: model.id };
  }

  async function startModel(model, variant, token) {
    await engine.load(variant, { onProgress: report => { if (token === loadToken) setStatus(progressStatus(model, report)); } });
    if (token !== loadToken) return false;
    failures = 0;
    setStatus({ engine: 'local', state: 'ready', progress: 1, detail: `The ${model.label.toLowerCase()} brain is ready.`, modelId: model.id });
    return true;
  }

  async function canRunLocal() {
    if (forcedScripted) return { ok: false, reason: 'The brain is switched off for this visit.' };
    try {
      const r = await engine.canRun(MODELS[0]);
      return { ok: !!r.ok, reason: String(r.reason || '') };
    } catch (err) {
      return { ok: false, reason: 'This browser cannot run a brain on the device.' };
    }
  }

  function load(modelId) {
    const model = MODELS.find(m => m.id === modelId);
    if (!model) {
      setStatus({ state: 'error', detail: 'That brain is not on the list.' });
      return Promise.resolve();
    }
    if (loading && loading.id === model.id) return loading.promise;
    if (st.state === 'ready' && st.modelId === model.id) return Promise.resolve();

    const token = ++loadToken;
    const promise = (async () => {
      try {
        setStatus({ stalled: false });
        if (forcedScripted) { setStatus({ engine: 'scripted', state: 'unsupported', progress: 0, detail: 'The brain is switched off for this visit.', modelId: null }); return; }
        setStatus({ engine: 'scripted', state: 'downloading', progress: 0, detail: 'Checking this device…', modelId: model.id });
        stopReply();
        await engine.unload().catch(() => {});
        if (token !== loadToken) return;
        const can = await engine.canRun(model);
        if (token !== loadToken) return;
        if (!can.ok) { setStatus({ engine: 'scripted', state: 'unsupported', progress: 0, detail: String(can.reason), modelId: null }); return; }
        let variant = can.f16 ? model.id : model.f32;
        writeJSON(STORE_MODEL, { id: model.id, variant });
        setStatus({ detail: `Downloading the ${model.label.toLowerCase()} brain: 0%` });
        setMark('load');
        try {
          await startModel(model, variant, token);
        } catch (err) {
          // The smaller-memory build needs a WebGPU feature some devices lack: try the other build once.
          if (token === loadToken && variant === model.id && /shader-f16/i.test(String(err && err.message))) {
            variant = model.f32;
            writeJSON(STORE_MODEL, { id: model.id, variant });
            await startModel(model, variant, token);
          } else throw err;
        }
        if (token === loadToken) setMark('');
      } catch (err) {
        if (token !== loadToken) return;
        setMark('');                       // it failed politely: the page is still here
        console.warn('brain: could not load the model', err);
        const d = describeError(err);
        setStatus({ engine: 'scripted', state: d.state, progress: 0, detail: d.detail, modelId: d.state === 'error' ? model.id : null });
        engine.unload().catch(() => {});
      } finally {
        if (loading && loading.promise === promise) loading = null;
        checkFiles();
      }
    })();
    loading = { id: model.id, promise };
    return promise;
  }

  async function resume() {
    if (!canTry) return false;
    if (st.state === 'ready') return true;
    if (loading) return false;
    const choice = readChoice();
    if (!choice) return false;
    // The tab died while this model was starting or answering last time: do not walk into the
    // same wall again. The owner can try again (load) or remove it (forget).
    if (crashedLastTime()) {
      setStatus({ engine: 'scripted', state: 'error', progress: 0, stalled: true, modelId: choice.model.id,
        detail: 'The brain stopped unexpectedly last time, so it was not started. Try again, pick a smaller one, or remove it from this device.' });
      return false;
    }
    if (!choice.auto) {                  // the owner pressed Stop on an earlier visit
      setStatus(Object.assign({}, IDLE, { detail: STOPPED }));
      return false;
    }
    const token = ++loadToken;
    try {
      const cached = await engine.isCached(choice.variant);
      if (token !== loadToken) return false;
      if (!cached) {
        // A download that never finished: say so, so the owner can carry on or remove the part.
        try { files = !!(await engine.hasFiles()); } catch (err) { /* keep what we knew */ }
        if (token !== loadToken) return false;
        if (files) setStatus(Object.assign({}, IDLE, { detail: 'The download did not finish last time. Choose the brain again to carry on, or remove it.' }));
        else {
          // Nothing is stored any more (Safari clears downloads of pages not visited for a week).
          removeKey(STORE_MODEL);
          setStatus(Object.assign({}, IDLE, { detail: 'The brain is no longer on this device. You can download it again.' }));
        }
        return false;
      }
      setStatus({ engine: 'scripted', state: 'loading', progress: 0, detail: 'Waking up the brain…', modelId: choice.model.id });
      setMark('load');
      const ok = await startModel(choice.model, choice.variant, token);
      if (token === loadToken) setMark('');
      return ok;
    } catch (err) {
      if (token !== loadToken) return false;
      setMark('');
      console.warn('brain: could not resume the model', err);
      const d = describeError(err);
      setStatus({ engine: 'scripted', state: 'error', progress: 0, detail: d.detail, modelId: choice.model.id });
      engine.unload().catch(() => {});
      return false;
    }
  }

  const STOPPED = 'The brain is switched off. Choose it again to start it, or remove it from this device.';

  // The Stop button. Keeps the files, but the model no longer starts by itself.
  async function unload() {
    loadToken++;
    setMark('');
    stopReply();
    const wasDownloading = st.state === 'downloading';
    const stored = readJSON(STORE_MODEL);
    if (readChoice()) writeJSON(STORE_MODEL, { id: stored.id, variant: stored.variant, auto: false });
    try { await engine.unload(); } catch (err) { /* already gone */ }
    try { files = !!(await engine.hasFiles()); } catch (err) { /* keep what we knew */ }
    const kept = files || hasChoice();
    setStatus(Object.assign({}, IDLE, canTry && kept
      ? { detail: wasDownloading ? 'The download was stopped. Choose a brain to carry on, or remove what was downloaded.' : STOPPED }
      : null));
  }

  async function forget() {
    await unload();
    const ids = [];
    for (const m of MODELS) ids.push(m.id, m.f32);
    try { await engine.remove(ids); } catch (err) { console.warn('brain: could not delete the stored model', err); }
    try { await engine.unload(); } catch (err) { /* nothing was running */ }
    removeKey(STORE_MODEL);
    removeKey(STORE_STARTING);
    try { files = !!(await engine.hasFiles()); } catch (err) { files = false; }
    setStatus(Object.assign({}, IDLE, canTry ? { detail: files ? 'Some files could not be removed. Try again.' : 'The brain was removed from this device.' } : null));
  }

  // ---------- Replies ----------

  let current = null;                    // the running reply: { stop() }
  let queue = Promise.resolve();         // replies run strictly one after another

  function stopReply() { if (current) current.stop(); }

  function remember(personId, userText, replyText) {
    const turns = history[personId];
    turns.push({ role: 'user', text: userText.slice(0, MAX_TEXT) }, { role: 'assistant', text: replyText.slice(0, MAX_TEXT) });
    if (turns.length > MAX_TURNS * 2) turns.splice(0, turns.length - MAX_TURNS * 2);
    writeJSON(STORE_HISTORY, { v: 1, people: history });
  }

  let stays = 0;                         // how often somebody declined to become someone else

  function viaScript(personId, text, activity, emit, signal, brainMode) {
    return sayLine(scripted.reply(personId, text, { activity, brain: brainMode }), emit, signal);
  }

  // A ready-made line, said one word at a time like a model would.
  async function sayLine(line, emit, signal) {
    await sleep(280);                    // a short beat, as if thinking
    const words = line.split(' ');
    let said = '';
    for (const word of words) {
      if (signal.aborted) return said;
      said += (said ? ' ' : '') + word;
      emit(said);
      await sleep(35);
    }
    return said;
  }

  async function viaModel(personId, text, activity, emit, signal) {
    // A new line that is heavy by itself (see weight) leaves less room for what came before.
    const turns = trimHistory(history[personId], HISTORY_BUDGET - Math.max(0, weight(text) - MAX_TEXT));
    const prev = turns.length ? turns[turns.length - 1].text : '';   // their last reply, to avoid repeats
    const messages = buildMessages(personId, turns, text, activity, sumNote(text));
    let frozen = null;                   // the text at the moment we decided it was long enough
    let shown = '';
    let result;
    setMark('reply');                    // lifted below; still set on the next visit = the tab died here
    try {
      result = await engine.generate(messages, {
        signal,
        meta: { personId, userText: text, activity },
        onRaw: raw => {
          if (frozen !== null || signal.aborted) return;
          const tidy = polish(clean(raw), { prev, partial: true });
          const speakable = tidy.text;
          if (speakable && speakable !== shown) { shown = speakable; emit(speakable); }
          if (tidy.stop || shouldStop(speakable)) { frozen = speakable; engine.interrupt(); }
        },
      });
    } finally {
      if (mark === 'reply') setMark('');
    }
    if (signal.aborted) return shown;
    const done = polish(finish(frozen !== null ? frozen : result.text), { prev }).text;
    if (done && done !== shown) emit(done);
    return done;
  }

  function reply(personId, userText, opts) {
    const persona = getPersona(personId);
    if (!persona) return Promise.resolve('');
    const { activity, onText, signal } = opts || {};
    const text = String(userText == null ? '' : userText).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

    stopReply();                         // a new reply stops the one before it
    const controller = new AbortController();
    const job = { stop: () => controller.abort() };
    current = job;
    const onOuterAbort = () => controller.abort();
    if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', onOuterAbort); }

    let last = '';
    const emit = soFar => {
      if (controller.signal.aborted || soFar === last) return;
      last = soFar;
      if (typeof onText === 'function') { try { onText(soFar); } catch (err) { console.warn('brain: onText failed', err); } }
    };

    const run = async () => {
      const born = epoch[personId];      // reset() bumps this: then nothing of this reply is kept
      try {
        if (controller.signal.aborted) return '';
        let out = '';
        // Sums and "what I cannot know" answers stay with the script: it gets them right. So do
        // a bare "okay", a joke, and a line the microphone garbled.
        const garbled = st.state === 'ready' && misheard(text) && scripted.intentOf(text) !== 'ack';   // "hm" is an answer
        // "Talk like a pirate": the person declines in their own words. A small model would go
        // along, and stay a pirate for as long as that reply is in its history.
        if (st.state === 'ready' && isSwap(text)) out = await sayLine(stayLine(personId, stays++), emit, controller.signal);
        const scriptIt = !!out || garbled || scripted.sure(text)
          || (text.length <= 80 && Object.prototype.hasOwnProperty.call(SCRIPT_TOO, scripted.intentOf(text)));
        if (st.state === 'ready' && text && !scriptIt) {
          try {
            out = await viaModel(personId, text, activity, emit, controller.signal);
            if (out) failures = 0;
          } catch (err) {
            console.warn('brain: the model could not answer', err);
            out = '';
            last = '';
            // One hiccup is forgiven; twice in a row means the model is gone.
            if (!controller.signal.aborted && ++failures >= 2) {
              loadToken++;
              engine.unload().catch(() => {});
              setStatus({ engine: 'scripted', state: 'error', progress: 0, detail: 'The brain stopped working. Download it again, or carry on with simple replies.' });
            }
          }
        }
        if (!out && !controller.signal.aborted) {
          const brainMode = st.state === 'ready' ? 'ready'
            : (st.state === 'downloading' || st.state === 'loading') ? 'busy'
              : (st.state === 'unsupported' && !forcedScripted) ? 'unsupported' : 'none';
          // A garbled line gets the script's "I did not catch that" (its answer to silence).
          out = await viaScript(personId, garbled ? '' : text, typeof activity === 'string' ? activity : '', emit, controller.signal, brainMode);
        }
        // A stopped reply is kept only up to its last whole sentence, so half sentences never
        // go back to the model as "what I said". After reset() nothing is kept at all.
        const keep = controller.signal.aborted ? wholeSentences(out) : out;
        if (keep && text && !garbled && born === epoch[personId]) remember(personId, text, keep);
        return out;
      } catch (err) {
        console.warn('brain: reply failed', err);
        return last;
      } finally {
        if (signal) signal.removeEventListener('abort', onOuterAbort);
        if (current === job) current = null;
      }
    };

    const result = queue.then(run, run);
    queue = result.then(() => {}, () => {});
    return result;
  }

  function reset(personId) {
    if (!getPersona(personId)) return;
    epoch[personId]++;
    history[personId] = [];
    writeJSON(STORE_HISTORY, { v: 1, people: history });
  }

  function persona(personId) {
    const p = getPersona(personId);
    return p ? { id: p.id, name: p.name, role: p.role, blurb: p.blurb } : null;
  }

  return {
    status: () => Object.assign({}, st),
    onStatus(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => { listeners.delete(fn); }; },
    models: () => MODELS.map(m => ({ id: m.id, label: m.label, sizeMB: m.sizeMB, note: m.note })),
    canRunLocal, load, resume, unload, forget, reply, reset, persona,
    // For tests and debugging only.
    _debug: { history: id => (history[id] || []).map(t => Object.assign({}, t)), engine },
  };
}

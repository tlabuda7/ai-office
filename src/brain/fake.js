// A pretend local model for building the UI and for tests (?brain=fake). It has the same shape
// as the engine in local.js but downloads nothing and needs no WebGPU: "downloading" takes about
// four seconds, and replies come from the scripted lines, one word at a time.
//
//   createFakeEngine({ scripted, fail }) -> engine     (see local.js for the engine methods)
//     fail: 'download' the download breaks half way; 'reply' every reply breaks;
//           'device' canRun says no. Set with ?brainfail=download|reply|device.
//
// It remembers which pretend models were "downloaded" in localStorage, so resume() and forget()
// can be tried too.

const STORE = 'ai-office.brain.fake';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function readStored() {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) || '[]');
    return Array.isArray(list) ? list.filter(x => typeof x === 'string').slice(0, 8) : [];
  } catch (err) { return []; }
}
function writeStored(list) {
  try { if (list.length) localStorage.setItem(STORE, JSON.stringify(list)); else localStorage.removeItem(STORE); } catch (err) { /* storage is optional */ }
}

export function createFakeEngine({ scripted, fail = '' } = {}) {
  let loaded = null;
  let token = 0;
  let stopNow = false;

  async function canRun() {
    await sleep(60);
    if (fail === 'device') return { ok: false, f16: false, reason: 'This browser cannot run a brain on the device. Try the latest Safari or Chrome.' };
    return { ok: true, f16: true, reason: 'This device can run a brain.' };
  }

  async function isCached(variantId) { return readStored().includes(variantId); }
  async function hasFiles() { return readStored().length > 0; }

  async function load(variantId, { onProgress } = {}) {
    const mine = ++token;
    const cached = readStored().includes(variantId);
    const steps = cached ? 6 : 40;                       // 40 x 100 ms = about four seconds
    for (let i = 1; i <= steps; i++) {
      await sleep(100);
      if (mine !== token) throw new Error('The model was unloaded');
      if (fail === 'download' && !cached && i === steps / 2) throw new TypeError('Failed to fetch');
      const progress = i / steps;
      const text = cached ? `Loading model from cache[${i}/${steps}]` : `Fetching param cache[${i}/${steps}]: ${Math.round(progress * 100)}% completed`;
      if (onProgress) onProgress({ progress, text });
    }
    if (onProgress) onProgress({ progress: 1, text: 'Loading GPU shader modules[1/1]' });
    await sleep(400);
    if (mine !== token) throw new Error('The model was unloaded');
    if (!cached) writeStored(readStored().concat(variantId));
    loaded = variantId;
  }

  function interrupt() { stopNow = true; }

  // meta carries what the pretend model cannot work out from the messages alone.
  async function generate(messages, { onRaw, signal, meta = {} } = {}) {
    if (!loaded) throw new Error('No model is loaded');
    stopNow = false;
    await sleep(350);                                     // "thinking"
    if (fail === 'reply') throw new Error('Device was lost');
    const line = scripted.reply(meta.personId, meta.userText, { activity: meta.activity, brain: 'ready' });
    const words = line.split(' ');
    let raw = '';
    for (const word of words) {
      if (stopNow || (signal && signal.aborted)) return { text: raw, finish: 'stop' };
      raw += (raw ? ' ' : '') + word;
      if (onRaw) onRaw(raw);
      await sleep(70);
    }
    return { text: raw, finish: 'stop' };
  }

  async function unload() { token++; stopNow = true; loaded = null; }
  async function remove(variantIds) { writeStored(readStored().filter(id => !variantIds.includes(id))); }

  return { kind: 'fake', where: 'page', canRun, isCached, hasFiles, load, generate, interrupt, unload, remove };
}

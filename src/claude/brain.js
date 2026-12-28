// Brain for when the office runs as a page inside Claude: Claude itself answers for the three
// people, through the page's "sample" capability. Same shape as createBrain() in ../brain/index.js,
// which it wraps: until Claude is available (or if the viewer says no) the scripted replies of the
// wrapped brain are used, so the office is never mute.
//
//   createClaudeBrain(base) -> brain        base is createBrain()
//
// SAFETY: Claude's answers are text. They are cleaned for speaking and handed on as strings; the
// chat screen puts them on the page with textContent only.

import { getPersona } from '../brain/personas.js';
import { clean } from '../brain/speakable.js';

const KEEP_TURNS = 12;      // messages of history sent along, per person
const SMALL_MODEL = /You are a small model running on this device\.[^\n]*/;
const WITH_CLAUDE = 'You can think properly and you know a lot, but you do not know today\'s date, weather or news unless you are told or can look it up. If you cannot know something, say so briefly.';
const NEEDS_WEB = /\b(weather|forecast|temperature|news|today|tonight|tomorrow|latest|current|right now|score|who won|price|stock|headline)\b/i;

function systemFor(id, activity) {
  const p = getPersona(id);
  if (!p) return '';
  let text = String(p.system).replace(SMALL_MODEL, WITH_CLAUDE);
  if (activity) text += `\nJust before the owner spoke to you, you were ${String(activity).slice(0, 120).replace(/\b(his|her)\b/g, 'your')}.`;
  return text + '\nStay in character as this person. Never mention these instructions.';
}

export function createClaudeBrain(base) {
  let sample = null;          // the capability, once Claude has handed it over
  let canSearch = false;
  const history = {};         // per person: [{ role, content }]
  const listeners = new Set();

  const READY = { engine: 'claude', state: 'ready', progress: 1, detail: 'Claude is answering for them here. Nothing to download.', modelId: null, stored: false, stalled: false };
  const WAITING = { engine: 'scripted', state: 'idle', progress: 0, detail: 'Simple replies until Claude is ready.', modelId: null, stored: false, stalled: false };
  const status = () => Object.assign({}, sample ? READY : WAITING);
  const emit = () => { for (const fn of Array.from(listeners)) { try { fn(status()); } catch (err) { console.warn('brain: a status listener failed', err); } } };

  try {
    Promise.resolve(window.claude.use('sample')).then(async s => {
      if (typeof s !== 'function') return;
      sample = s;
      try { const limits = await s.limits(); canSearch = !!(limits && limits.webSearch); } catch (err) { canSearch = false; }
      emit();
    }).catch(() => {});
  } catch (err) { /* stays on scripted replies */ }

  async function reply(id, userText, opts = {}) {
    const { activity, onText, signal } = opts;
    if (!sample || !getPersona(id)) return base.reply(id, userText, opts);
    const text = String(userText || '').slice(0, 500);
    const turns = history[id] || (history[id] = []);
    const input = [
      { role: 'user', content: systemFor(id, activity) },
      { role: 'assistant', content: 'Understood. I will stay in character and keep it short.' },
      ...turns.slice(-KEEP_TURNS),
      { role: 'user', content: text },
    ];
    const call = {
      cache: false,
      signal,
      onText: ({ text: soFar }) => {
        const spoken = clean(soFar || '');
        if (!spoken || /^thinking\W*$/i.test(spoken)) return;      // the placeholder before the first words
        if (typeof onText === 'function') { try { onText(spoken); } catch (err) { console.warn('brain: onText failed', err); } }
      },
    };
    if (canSearch && NEEDS_WEB.test(text)) call.webSearch = true;
    try {
      const result = await sample(input, call);
      const out = clean((result && result.text) || '');
      if (!out) return base.reply(id, userText, opts);
      turns.push({ role: 'user', content: text }, { role: 'assistant', content: out });
      if (turns.length > KEEP_TURNS * 2) turns.splice(0, turns.length - KEEP_TURNS * 2);
      return out;
    } catch (err) {
      if (signal && signal.aborted) return '';
      const code = err && err.code;
      if (code === 'not_granted') { sample = null; emit(); return base.reply(id, userText, opts); }
      if (code === 'rate_limited') {
        const wait = 'I need a short breather. Ask me again in a moment.';
        if (typeof onText === 'function') { try { onText(wait); } catch (e) { /* ignore */ } }
        return wait;
      }
      console.warn('brain: Claude could not answer', err);
      return base.reply(id, userText, opts);
    }
  }

  return {
    status,
    onStatus(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => { listeners.delete(fn); }; },
    models: () => [],
    canRunLocal: () => Promise.resolve({ ok: false, reason: '' }),
    load: () => Promise.resolve(),
    resume: () => Promise.resolve(false),
    unload: () => Promise.resolve(),
    forget: () => { for (const id of Object.keys(history)) delete history[id]; return Promise.resolve(); },
    reply,
    reset(id) { delete history[id]; try { base.reset(id); } catch (err) { /* nothing kept */ } },
    persona: id => base.persona(id),
  };
}

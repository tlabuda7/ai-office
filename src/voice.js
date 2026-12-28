// Voice: speech out and speech in, using only what the browser already has (no keys, no downloads).
//
//   import { createVoice } from './voice.js';
//   const voice = createVoice();              // optional: createVoice({ allowRemoteVoices: true })
//
// SPEAKING (window.speechSynthesis)
//   voice.canSpeak                 true when the browser can speak. When false (or muted) speak() still
//                                  runs a silent timeline, so onStart / onWord / onEnd keep animations alive.
//   voice.unlock()                 call inside the first touch or click. iOS only speaks after that.
//   voice.speak(personId, text, { onStart, onEnd, onWord }) -> Promise<void>
//                                  personId is 'wout' | 'jess' | 'enow'. Resolves when this text has been
//                                  spoken or stopped; never rejects. Calls queue up, so a streaming reply
//                                  can be passed sentence by sentence. Long text is cut into sentences.
//                                  onStart()            first sound of this call
//                                  onWord(word, index)  about once per word: real word events where the
//                                                       platform sends them, a timer otherwise
//                                  onEnd()              finished or stopped (always called once)
//   voice.stop()                   stop speaking now and empty the queue (pending speak() calls resolve).
//   voice.speaking                 true while anything is being spoken or is queued.
//   voice.setMuted(bool), voice.muted     muted is the only thing kept in localStorage
//                                  (key 'ai-office.voice.muted'; all keys are listed in brain/index.js).
//   voice.describe(personId)       name of the voice picked for that person, e.g. "Karen (en-AU)".
//   voice.usesOnlineVoice          true when a picked voice sends the text to its maker to be spoken
//                                  (the settings sheet then says so).
//
// LISTENING (SpeechRecognition / webkitSpeechRecognition)
//   voice.canListen                false means: type instead. Becomes false when the microphone is refused
//                                  (a refusal that comes at once is forgiven one time: see retryListen).
//   voice.retryListen              true after such a forgiven refusal, until the next listen(). The UI
//                                  should then call listen() once more from the pointerup or click of the
//                                  same press: on touch screens pointerdown does not count as a user
//                                  gesture, and a browser that wants one for the microphone refuses there.
//   voice.listen({ onPartial, onError, lang }) -> session
//                                  Starting to listen stops any speech. Hold to talk: call on press.
//                                  onPartial(textSoFar)  everything heard so far, as it changes
//                                  onError(sentence)     listening ended by itself and cannot go on
//                                  lang                  default 'en-US'
//       session.stop()   -> Promise<string>   call on release; the best transcript ('' if nothing or refused)
//       session.cancel()                      throw it away; the microphone goes off at once
//
// FOR THE UI
//   voice.reason                   one plain sentence on what is unavailable and why ('' when all is well).
//   voice.speakReason, voice.listenReason   the same, one each.
//   voice.privacyNote              a sentence the settings sheet should show next to the microphone.
//   voice.onChange(fn) -> unsubscribe       fn() when voices load, mute flips, or canListen changes.
//   voice.refreshAudio()           the picture (and with it, on iPhone, the sound helper) was lost: ask
//                                  for the sound mode again. Safe to call at any time.
//   voice.debug                    counters and facts for the "For fixing problems" lines (text only).
//
// PRIVACY NOTES FOR THE NEXT PERSON
//   - Speech to text is done by the browser. Chrome sends the audio to Google and Safari may send it
//     to Apple. That is the browser's doing, not ours, but the owner should be told (voice.privacyNote).
//   - Some desktop voices ("Google UK English Male", Microsoft "Online (Natural)") send the text to
//     their maker to be spoken. They are NOT used unless the device has no on-device English voice,
//     or createVoice({ allowRemoteVoices: true }) is passed.
//   - Nothing here touches the DOM. Text only ever goes to the speech engine.
//
// NOT YET TRIED ON A REAL PHONE (the tests use pretend speech objects)
//   - iOS: after the microphone was on, speech can come out quietly through the earpiece for a moment.
//     speak() therefore waits MIC_SETTLE_MS after the microphone goes off. Raise it if replies are quiet.
//   - iOS: with the ring/silent switch on silent, speech makes no sound but still reports start and end.
//     The page cannot detect that; the settings sheet should say "No sound? Check the silent switch."
//   - Chrome on Android listens one phrase at a time (continuous mode repeats itself there), so during a
//     long hold it beeps and can drop a few words at each restart.
//   - iPhone and iPad (every browser there is WebKit): reported by the owner, the first recording worked
//     and every later one, after a reply had been spoken, came back empty. Nothing here could be tried
//     on a device, so listening is as careful as it can be there (search for isIOS):
//       one phrase per recogniser, started again while the button is held;
//       no recogniser starts before the one before it has really ended (REC_END_WAIT_MS at most);
//       speech is only cancelled when something is really speaking, and the microphone then waits
//       SPEECH_CUT_SETTLE_MS (SPEECH_END_SETTLE_MS after speech that ended by itself);
//       navigator.audioSession, where it exists, is set to 'play-and-record' before the first word is
//       spoken and before every recording, and never set back (measured: once the page has spoken in
//       another mode the microphone hears silence until a reload);
//       words that were heard are never replaced by a later empty result.
//   - With a big brain loaded the phone is short of memory, and it can take the graphics memory back
//     or restart a helper process. The sound mode is then asked for again (voice.refreshAudio, called
//     by chat.js when the picture is lost) and voice.debug says what the sound system reports
//     (audioType, audioState, audioSets, audioChanges, gpuLost), so a picture of the screen shows it.

const MUTE_KEY = 'ai-office.voice.muted';
const OLD_MUTE_KEY = 'aiOffice.voice.muted';   // the name used before; read once, then removed
const MIC_SETTLE_MS = 350;                     // quiet time between microphone off and the first spoken word
const QUICK_REFUSAL_MS = 1000;                 // a refusal faster than this was not the owner pressing "Don't allow"
const REC_END_WAIT_MS = 1000;                  // longest wait for the previous recogniser to say it has ended

// Who sounds like what. locales are scores for where the voice is from; likes breaks ties between
// equally good voices by name; pitch and rate are small nudges, and spread is a stronger pitch nudge
// used when the device gives two of them the same voice or does not say what kind of voice it is;
// wrong is the pitch nudge when the only voice left is the wrong kind (a woman's voice for a man).
const PEOPLE = {
  wout: { gender: 'm', pitch: 0.9, rate: 0.95, spread: 0.86, wrong: 0.76, lang: 'en-GB', likes: /\b(daniel|ryan|george|connor)\b/i,
    locales: { 'en-GB': 60, 'en-IE': 55, 'en-AU': 30, 'en-NZ': 28, 'en-US': 28, 'en-ZA': 26 } },
  jess: { gender: 'f', pitch: 1.05, rate: 1.08, spread: 1.14, wrong: 1.25, lang: 'en-AU', likes: /\b(karen|natasha)\b/i,
    locales: { 'en-AU': 60, 'en-NZ': 45, 'en-GB': 30, 'en-IE': 28, 'en-ZA': 25, 'en-US': 22 } },
  enow: { gender: 'm', pitch: 1.0, rate: 0.97, spread: 1.0, wrong: 0.88, lang: 'en-US', likes: /\b(abeo|luke|chilemba|arthur|oliver|thomas|aaron)\b/i,
    locales: { 'en-NG': 60, 'en-ZA': 56, 'en-KE': 56, 'en-GH': 56, 'en-TZ': 50, 'en-GB': 30, 'en-US': 29, 'en-IE': 24 } },
};
const IDS = Object.keys(PEOPLE);

// Joke voices on Apple platforms. Never used.
const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|jester|organ|trinoids|whisper|zarvox|wobble|superstar|good news|junior|ralph|fred|kathy|deranged|hysterical|princess)\b/i;
// Apple's robotic "Eloquence" set. Understandable, so allowed, but only as a last resort.
const ROBOTIC = /\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
const GOOD = /\b(enhanced|premium|natural|siri|neural)\b/i;

// The speech API does not say whether a voice is male or female, so go by the names platforms use.
const MALE = new Set(('daniel arthur oliver gordon aaron alex tom evan nathan rishi lee malcolm jamie ryan george david mark guy ' +
  'christopher eric roger steffan brian andrew thomas william james liam connor abeo luke chilemba elimu prabhat mitchell sam wayne ' +
  'ravi sean darren duncan neil elliot alfie noah ethan oscar tony jacob jason brandon davis').split(' '));
const FEMALE = new Set(('karen samantha moira tessa kate serena martha catherine fiona veena allison ava susan victoria zoe nicky ' +
  'joelle noelle stephanie isha sangeeta matilda zira hazel natasha sonia libby maisie aria jenny michelle ana emily ezinne leah ' +
  'asilia imani neerja molly clara luna rosa emma heera linda heather sara nancy amber ashley cora elizabeth jane monica olivia ' +
  'abbi bella hollie annette carly freya joanne kim tina elsie').split(' '));

function genderOf(name) {
  const n = name.toLowerCase();
  if (/\bfemale\b|\bwoman\b/.test(n)) return 'f';
  if (/\bmale\b|\bman\b/.test(n)) return 'm';
  if (/^google us english/.test(n)) return 'f';
  for (const w of n.split(/[^a-z]+/)) {
    if (MALE.has(w)) return 'm';
    if (FEMALE.has(w)) return 'f';
  }
  return '';
}

// 'en_AU', 'en-au', 'en-GB-u-sd-gbsct' -> 'en-AU', 'en-AU', 'en-GB'
function normLang(lang) {
  const p = String(lang || '').replace(/_/g, '-').split('-');
  return p[0].toLowerCase() + (p[1] ? '-' + p[1].toUpperCase() : '');
}

function score(p, v) {
  let s = p.locales[v.lang] ?? 10;
  s += !v.gender ? 10 : v.gender === p.gender ? 40 : -30;
  if (GOOD.test(v.name)) s += 8;
  else if (/\bgoogle\b/i.test(v.name)) s += 4;
  if (/\bcompact\b/i.test(v.name)) s -= 2;
  if (ROBOTIC.test(v.name)) s -= 25;
  if (p.likes.test(v.name)) s += 3;
  if (v.isDefault) s += 1;
  return s;
}

// Pick one voice per person from a raw voice list. Exported for tests and for the curious.
// Returns { wout, jess, enow }, each { voice, name, lang, pitch, rate } (voice is null when the list
// has nothing usable; the browser's default voice is used then).
export function pickVoices(rawVoices, { allowRemoteVoices = false } = {}) {
  let pool = [];
  for (const raw of rawVoices || []) {
    if (!raw || typeof raw.name !== 'string') continue;
    const lang = normLang(raw.lang);
    if (!lang.startsWith('en') || NOVELTY.test(raw.name)) continue;
    // base: "Daniel" and "Daniel (Enhanced)" are the same person and must not go to two characters
    const base = raw.name.replace(/\((enhanced|premium|compact)\)/gi, '').trim().toLowerCase() + '|' + lang;
    pool.push({ raw, base, name: raw.name, lang, gender: genderOf(raw.name), local: raw.localService !== false, isDefault: !!raw.default });
  }
  if (!allowRemoteVoices && pool.some(v => v.local)) pool = pool.filter(v => v.local);

  const out = {};
  if (!pool.length) {
    for (const id of IDS) {
      const p = PEOPLE[id];
      out[id] = { voice: null, name: '', lang: p.lang, pitch: clamp(p.pitch * p.spread), rate: p.rate };
    }
    return out;
  }
  // Best few for each person, then the combination with the best total where nobody shares a voice
  // if that can be avoided.
  const top = IDS.map(id => pool.map(v => ({ v, s: score(PEOPLE[id], v) })).sort((a, b) => b.s - a.s).slice(0, 6));
  let best = null, bestTotal = -Infinity;
  for (const a of top[0]) for (const b of top[1]) for (const c of top[2]) {
    let total = a.s + b.s + c.s;
    if (a.v.base === b.v.base) total -= 1000;
    if (a.v.base === c.v.base) total -= 1000;
    if (b.v.base === c.v.base) total -= 1000;
    if (total > bestTotal) { bestTotal = total; best = [a.v, b.v, c.v]; }
  }
  IDS.forEach((id, i) => {
    const p = PEOPLE[id], v = best[i];
    let pitch = p.pitch;
    const shared = best.some((o, k) => k !== i && o.base === v.base);
    if (v.gender && v.gender !== p.gender) pitch *= p.wrong;   // wrong kind of voice: lean on pitch
    else if (shared || !v.gender) pitch *= p.spread;                                   // same or unknown voice: spread them out
    out[id] = { voice: v.raw, name: v.name, lang: v.lang, pitch: clamp(pitch), rate: p.rate };
  });
  return out;
}

function clamp(x) { return Math.min(2, Math.max(0.5, Math.round(x * 100) / 100)); }

// Tidy text for the speech engine: no markdown marks, no emoji (engines read them out by name).
function clean(text) {
  let t = String(text ?? '').replace(/[*_#`~|<>]/g, ' ');
  try { t = t.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, ' '); } catch { /* old browser: leave emoji in */ }
  return t.replace(/\s+/g, ' ').trim();
}

// Cut text into pieces short enough that Chrome does not give up half way (it stops near 15 seconds).
// Exported for tests.
export function splitForSpeech(text, max = 180) {
  const t = clean(text);
  if (!t) return [];
  const sentences = t.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [t];
  const out = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let s of sentences) {
    while (s.length > max) {                                   // one very long sentence: cut at a comma or a space
      let cut = Math.max(s.lastIndexOf(', ', max), s.lastIndexOf('; ', max));
      cut = cut > max * 0.4 ? cut + 1 : s.lastIndexOf(' ', max);
      if (cut <= 0) cut = max;
      push(); out.push(s.slice(0, cut).trim()); s = s.slice(cut);
    }
    if (cur && cur.length + s.length > 120) push();            // keep tiny sentences together, they sound better
    cur += s;
  }
  push();
  return out.filter(Boolean);
}

const join = (a, b) => (a && b ? a.replace(/\s+$/, '') + ' ' + b.replace(/^\s+/, '') : a || b || '');
const safe = (fn, ...args) => { if (typeof fn === 'function') { try { return fn(...args); } catch (e) { console.warn('voice callback failed', e); } } };

export function createVoice({ allowRemoteVoices = false } = {}) {
  const w = typeof window !== 'undefined' ? window : {};
  const synth = w.speechSynthesis && typeof w.SpeechSynthesisUtterance === 'function' ? w.speechSynthesis : null;
  const Rec = w.SpeechRecognition || w.webkitSpeechRecognition || null;
  const ua = w.navigator?.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  // iPhone, iPad, iPod: every browser there is WebKit. An iPad can say it is a Mac, but a Mac has no touch.
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (w.navigator?.maxTouchPoints || 0) > 1);
  const SPEECH_CUT_SETTLE_MS = isIOS ? 500 : 350;   // microphone waits this long after speech was cut off
  const SPEECH_END_SETTLE_MS = isIOS ? 300 : 0;     // and this long after speech that ended by itself
  const REC_GAP_MS = isIOS ? 300 : 120;             // quiet time between one recogniser ending and the next starting
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) safe(fn); };

  // ---------------------------------------------------------------- settings
  let muted = false;
  try {
    let stored = w.localStorage?.getItem(MUTE_KEY);
    const old = w.localStorage?.getItem(OLD_MUTE_KEY);
    if (old != null) {                                    // move the setting to its new name
      if (stored == null && (old === '1' || old === '0')) { stored = old; w.localStorage.setItem(MUTE_KEY, old); }
      w.localStorage.removeItem(OLD_MUTE_KEY);
    }
    muted = stored === '1';
  } catch { /* private mode */ }

  // ---------------------------------------------------------------- voices
  let picks = null, voiceCount = -1;
  function voices() {
    let list = [];
    try { list = synth ? synth.getVoices() || [] : []; } catch { /* some webviews throw */ }
    if (!picks || list.length !== voiceCount) { voiceCount = list.length; picks = pickVoices(list, { allowRemoteVoices }); }
    return picks;
  }
  if (synth) {
    const refresh = () => { picks = null; voices(); changed(); };
    try {
      if (synth.addEventListener) synth.addEventListener('voiceschanged', refresh);
      else synth.onvoiceschanged = refresh;
    } catch { /* ignore */ }
    // The list often arrives late and the event is not sent everywhere, so look a few more times.
    let tries = 0;
    const poll = () => { const before = voiceCount; voices(); if (voiceCount !== before) changed(); if (voiceCount <= 0 && ++tries < 12) setTimeout(poll, 300); };
    poll();
  }

  // ---------------------------------------------------------------- speaking
  // queue holds pieces: { job, text, person }. A job is one speak() call.
  const queue = [];
  let current = null;        // the piece being spoken
  let blocked = false;       // the browser refused to speak (no touch yet): stay silent until unlock()
  let speakError = '';
  let lastCancel = 0, pumpTimer = 0;
  let micOffAt = 0;          // when the microphone last went off (see MIC_SETTLE_MS)
  let speechFreeAt = 0;      // the microphone should not start before this (speech has to let go of the sound)
  let busyRec = null;        // a recogniser that was started and has not fired its end event yet
  let busyUntil = 0;         // set once that recogniser was told to stop: stop waiting for its end after this
  let recEndedAt = 0;        // when a recogniser last really ended
  const keep = new Set();    // utterances must stay referenced or Chrome drops their events

  function cancelSynth() {
    if (!synth) return;
    try { synth.cancel(); } catch { /* ignore */ }
    lastCancel = Date.now();
    speechFreeAt = Math.max(speechFreeAt, lastCancel + SPEECH_CUT_SETTLE_MS);
    keep.clear();
  }

  // iOS (Safari 16.4 and later) lets a page say what it uses sound for. Speaking can leave the sound
  // system in a play-only state in which the microphone hears silence, so say so when listening
  // starts and hand it back afterwards. Does nothing anywhere else.
  const audioSession = isIOS ? w.navigator?.audioSession : null;
  // Measured on the owner's iPhone: once the page has spoken in any other mode, the microphone gives
  // silence until a reload, and switching the mode afterwards is too late. So the page asks for
  // 'play-and-record' at the first tap, before anything is spoken, and never leaves it.
  // setAudio() is called before every utterance and before every recogniser start, so nothing is
  // ever spoken in another mode, whoever asked for it (a reply, their own chats, the unlock tap).
  // force: write the mode even when it already reads right (after the system restarted its sound
  // helper the value the page reads can be stale).
  function setAudio(force) {
    if (!audioSession) return;
    try {
      if (force === true || audioSession.type !== 'play-and-record') { audioSession.type = 'play-and-record'; dbg.audioSets++; }
    } catch { /* ignore */ }
  }
  if (audioSession && typeof audioSession.addEventListener === 'function') {
    // 'interrupted' (a call, Siri, another app) and back: counted, and the mode is asked for again.
    try { audioSession.addEventListener('statechange', () => { dbg.audioChanges++; if (!session && !current) setAudio(); }); } catch { /* ignore */ }
  }
  function refreshAudio() {
    dbg.gpuLost++;
    setAudio(true);
  }

  function speak(personId, text, { onStart, onEnd, onWord } = {}) {
    const person = PEOPLE[personId] ? personId : 'wout';
    const parts = splitForSpeech(text);
    return new Promise(resolve => {
      const job = { left: parts.length, started: false, ended: false, onStart, onWord, word: 0,
        end() { if (job.ended) return; job.ended = true; safe(onEnd); resolve(); } };
      if (!parts.length) { job.end(); return; }
      for (const part of parts) queue.push({ job, text: part, person });
      pump();
    });
  }

  function pump() {
    if (current || !queue.length || pumpTimer) return;
    // Never speak while the microphone is on (listen() empties the queue, so this is for a speak()
    // that arrives during a recording): wait for it to go off.
    if (session) { pumpTimer = setTimeout(() => { pumpTimer = 0; pump(); }, 200); return; }
    // Speaking straight after cancel() gets swallowed, and straight after the microphone it can be quiet.
    const audible = synth && !muted && !blocked;
    let wait = Math.max(lastCancel + 90, audible ? micOffAt + MIC_SETTLE_MS : 0) - Date.now();
    // A recogniser that was told to stop but has not ended yet still holds the sound: let it finish.
    if (audible && busyRec && busyUntil && Date.now() < busyUntil) wait = Math.max(wait, 100);
    if (wait > 0) { pumpTimer = setTimeout(() => { pumpTimer = 0; pump(); }, wait); return; }
    const item = current = queue.shift();
    const pick = voices()[item.person];
    const seconds = Math.max(0.5, item.text.length / (15 * pick.rate));
    item.words = item.text.split(' ');
    item.wordMs = (seconds * 1000) / item.words.length;
    if (!synth || muted || blocked) { silent(item, seconds); return; }

    const u = new w.SpeechSynthesisUtterance(item.text);
    if (pick.voice) u.voice = pick.voice;
    u.lang = pick.voice?.lang || pick.lang;               // Android ignores the voice unless lang is set too
    u.pitch = pick.pitch; u.rate = pick.rate; u.volume = 1;
    u.onstart = () => { if (current === item) { speakError = ''; begun(item, seconds); } };
    u.onboundary = e => {
      if (current !== item || (e.name && e.name !== 'word')) return;
      clearInterval(item.tick); item.tick = 0;            // real word events: the timer is not needed
      word(item, wordAt(item.text, e.charIndex));
    };
    u.onend = () => {
      keep.delete(u);
      speechFreeAt = Math.max(speechFreeAt, Date.now() + SPEECH_END_SETTLE_MS);
      if (current === item) finish(item);
    };
    u.onerror = e => {
      keep.delete(u);
      if (current !== item) return;
      const code = e?.error || '';
      if (code === 'canceled' || code === 'interrupted') { finish(item); return; }   // someone called cancel(): not a failure
      if (code === 'not-allowed') { blocked = true; speakError = 'Tap the screen once so the browser lets the office speak.'; }
      else speakError = 'The browser could not speak just now.';
      clearTimeout(item.guard);
      if (item.begun) finish(item); else silent(item, seconds);   // keep the timeline going without sound
    };
    keep.add(u);
    item.audible = true;
    setAudio();                                           // before every utterance, in every path
    try {
      if (synth.paused) synth.resume();                   // can be stuck paused after the tab was in the background
      synth.speak(u);
    } catch { keep.delete(u); silent(item, seconds); return; }
    // No start event after a while means the browser is not really speaking (iOS before a touch).
    item.guard = setTimeout(() => {
      if (current !== item) return;
      blocked = true; speakError = 'Tap the screen once so the browser lets the office speak.';
      cancelSynth(); silent(item, seconds);
    }, 5000);
  }

  function begun(item, seconds) {
    if (item.begun) return;
    item.begun = true;
    clearTimeout(item.guard);
    // If no end event comes (it happens), move on anyway.
    item.guard = setTimeout(() => { if (current === item) { cancelSynth(); finish(item); } }, seconds * 2500 + 4000);
    if (!item.job.started) { item.job.started = true; safe(item.job.onStart); }
    if (current !== item) return;                         // onStart called stop()
    let i = 0;
    item.tick = setInterval(() => { if (i < item.words.length) word(item, item.words[i++]); }, item.wordMs);
  }

  function word(item, text) { if (text) safe(item.job.onWord, text, item.job.word++); }

  function wordAt(text, index) {
    const i = Math.max(0, index | 0);
    const end = text.indexOf(' ', i);
    return text.slice(i, end < 0 ? text.length : end);
  }

  // The same timeline with no sound: used when muted, unsupported or refused.
  function silent(item, seconds) {
    begun(item, seconds);
    if (current !== item) return;
    clearTimeout(item.guard);
    item.guard = setTimeout(() => { if (current === item) finish(item); }, seconds * 1000);
  }

  function finish(item) {
    clearTimeout(item.guard); clearInterval(item.tick);
    if (current === item) current = null;
    if (--item.job.left <= 0) item.job.end();
    pump();
    // On iPhone the voice can keep hold of the sound system after its last word: tell it to let go.
    // A slow brain sends its sentences one by one with gaps, so this also runs between two sentences
    // of one reply: the time is noted, so the next sentence (pump) and the microphone (listen) both
    // keep clear of this cancel.
    if (isIOS && synth && !current && queue.length === 0) {
      try { synth.cancel(); } catch { /* ignore */ }
      lastCancel = Date.now();
      speechFreeAt = Math.max(speechFreeAt, lastCancel + SPEECH_END_SETTLE_MS);
      keep.clear();
    }
  }

  function stop() {
    const item = current;
    current = null;
    const jobs = new Set();
    if (item) { clearTimeout(item.guard); clearInterval(item.tick); jobs.add(item.job); }
    for (const q of queue) jobs.add(q.job);
    queue.length = 0;
    // Cancel only when there is something to cancel: on iPhone a cancel() in the same touch that
    // starts the microphone is one of the things that can leave it deaf. A piece that ran without
    // sound was never given to the browser. On iOS a piece whose end event went missing (it happens)
    // is not cancelled either, once the browser says it is no longer speaking.
    let busy = false;
    try { busy = !!synth && (synth.speaking || synth.pending); } catch { busy = !!synth; }
    if (synth && (busy || (item && item.audible && !(isIOS && item.begun)))) cancelSynth();
    for (const job of jobs) job.end();
  }

  let unlocked = false;
  function unlock() {
    setAudio();
    blocked = false; speakError = '';
    if (!synth) return;
    // Never touch the speech engine while the microphone is on or its last words are still awaited
    // (the release of the talk button is a touch too).
    if (session || (busyRec && Date.now() < busyUntil)) return;   // (a recogniser that never says it ended does not block this for ever)
    try {
      if (synth.paused) synth.resume();
      if (!unlocked && !current && !synth.speaking) {      // an empty utterance inside the touch is enough for iOS
        const u = new w.SpeechSynthesisUtterance('');
        u.volume = 0;
        synth.speak(u);
      }
      unlocked = true;
    } catch { /* ignore */ }
    voices();
  }

  function setMuted(value) {
    value = !!value;
    if (value === muted) return;
    muted = value;
    try { w.localStorage?.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* private mode */ }
    if (muted) stop();                                     // whatever is being said stops; later lines run silently
    changed();
  }

  function describe(personId) {
    if (!synth) return 'No voice in this browser';
    const pick = voices()[PEOPLE[personId] ? personId : 'wout'];
    return pick.voice ? `${pick.name} (${pick.lang})` : 'The device\'s own voice';
  }

  // True when a voice picked for one of the people is spoken by an online service.
  function usesOnlineVoice() {
    if (!synth) return false;
    const picks = voices();
    for (const id in PEOPLE) { const pick = picks[id]; if (pick && pick.voice && pick.voice.localService === false) return true; }
    return false;
  }

  // ---------------------------------------------------------------- listening
  let session = null;        // at most one microphone session at a time
  let micProblem = '';       // set when the microphone is refused or missing: canListen turns false
  let listenError = '';      // a softer problem with the last attempt
  let quickRefusals = 0;     // refusals that came at once, with nothing ever heard
  let retryListen = false;   // the last listen() was refused that way: worth one more try from a real gesture

  function deadSession() { return { stop: () => Promise.resolve(''), cancel() {} }; }

  function listen({ onPartial, onError, lang = 'en-US' } = {}) {
    // If a reply is being spoken, it is cut off here. On iPhone the microphone then hears nothing
    // if it starts in the same instant, so give the speech a moment to let go of the sound first.
    // The wait goes by the clock (speechFreeAt), so it also holds when the caller stopped the speech
    // itself just before calling listen().
    stop();                                                // never talk and listen at the same time
    if (session) session.cancel();
    if (!Rec || micProblem) return deadSession();
    listenError = '';
    retryListen = false;

    let done = '';           // final words from recognisers that have already ended
    let cur = '';            // final words from the live recogniser
    let interim = '';        // its not yet final words
    let rec = null, live = false, held = true, closed = false, fatal = false, cancelled = false;
    let restarts = 0, quick = 0, barren = 0, startedAt = 0, stopTimer = 0, restartTimer = 0, last = '', soft = false;
    let best = '';           // the last transcript that was not empty: given back if the end result is empty
    let resolveDone;
    const finished = new Promise(r => { resolveDone = r; });
    const heard = () => join(join(done, cur), interim).replace(/\s+/g, ' ').trim();
    const emit = () => { const t = heard(); if (t) best = t; if (t !== last) { last = t; safe(onPartial, t); } };

    function close() {
      if (closed) return;
      closed = true; held = false;
      clearTimeout(stopTimer); clearTimeout(restartTimer);
      const r = rec; rec = null;
      if (r && live) {                                     // make sure the microphone is off
        try { r.abort(); } catch { /* ignore */ }
        if (busyRec === r) busyUntil = Date.now() + REC_END_WAIT_MS;   // its end event is still to come
      }
      live = false;
      micOffAt = Date.now();
      if (session === api) session = null;
      resolveDone(cancelled ? '' : heard() || best);
    }

    function begin() {
      if (closed || !held) return;
      // One recogniser at a time: wait until the one before has really ended (its end event), or
      // until it has had long enough, and leave a short gap after that.
      const now = Date.now();
      if (busyRec) {
        if (!busyUntil) busyUntil = now + REC_END_WAIT_MS;
        if (now < busyUntil) { restartTimer = setTimeout(begin, 80); return; }
        busyRec = null; busyUntil = 0; recEndedAt = 0;     // it never said so: go on without it
      }
      const gap = recEndedAt + REC_GAP_MS - now;
      if (gap > 0) { restartTimer = setTimeout(begin, gap); return; }
      const r = rec = new Rec();
      let errCode = '';
      dbg.starts++;
      r.lang = lang; r.interimResults = true; r.maxAlternatives = 1;
      // Chrome on Android repeats itself in continuous mode, so take one phrase at a time there.
      // iOS too: continuous mode there is slow to give final words and slow to end after stop().
      try { r.continuous = !isAndroid && !isIOS; } catch { /* ignore */ }
      r.onresult = e => {
        if (r !== rec || closed) return;
        dbg.results++;
        let f = '', i = '';
        const list = e.results || [];
        for (let k = 0; k < list.length; k++) {            // rebuild from all results: safe when events come out of order
          const t = list[k]?.[0]?.transcript || '';
          if (!list[k].isFinal) i = join(i, t.trim());
          else if (f && t.trim().toLowerCase().startsWith(f.toLowerCase())) f = t.trim();   // a repeat that grew
          else f = join(f, t.trim());
        }
        if (!f && !i && (cur || interim)) return;          // a late empty result must not wipe what was heard
        cur = f; interim = i;
        if (f || i) quickRefusals = 0;
        emit();
      };
      r.onerror = e => {
        if (r !== rec || closed) return;
        const code = e?.error || '';
        errCode = String(code);
        dbg.lastError = String(code).slice(0, 40) + (e && e.message ? ' ' + String(e.message).slice(0, 60) : '');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          fatal = true;
          // A refusal that comes at once is usually not the owner saying no: the browser wanted a
          // real gesture (pointerdown is not one on touch screens, nor is our restart timer). Forgive
          // it once and let the UI try again from pointerup or click. A second one in a row, or a
          // slow one (the owner answered the question with "Don't allow"), is final. This also holds
          // after the microphone has worked before: a later press must get the same second chance.
          const quick = Date.now() - startedAt < QUICK_REFUSAL_MS;
          if (quick && restarts > 0 && heard()) {
            // Only the start-again from our timer was refused, after words were heard: the session
            // ends with those words. The next press starts from a touch as usual, so this neither
            // counts against the microphone nor moves the next start to the release.
            soft = true;
          } else if (quick && quickRefusals === 0) {
            quickRefusals = 1;
            soft = true;
            retryListen = true;
            listenError = 'The microphone did not start. Tap the button to try again.';
          } else {
            micProblem = 'The microphone is not allowed for this page. You can type instead.';
          }
        } else if (code === 'audio-capture') {
          fatal = true;
          micProblem = 'No microphone was found. You can type instead.';
        } else if (code === 'network') {
          fatal = true;
          listenError = 'Speech to text needs a connection and could not get one. You can type instead.';
        } else if (code === 'language-not-supported') {
          fatal = true;
          listenError = 'This browser cannot turn English speech into text here. You can type instead.';
        }
        // 'no-speech' and 'aborted' are normal: silence, or we stopped it ourselves.
        if (micProblem) changed();
      };
      r.onaudiostart = () => { dbg.audio++; };
      r.onspeechstart = () => { dbg.speech++; };
      r.onend = () => {
        dbg.ends++; dbg.lastMs = Date.now() - startedAt;
        // The real end, also of a recogniser this session has already let go of: the next one may start.
        if (busyRec === r) { busyRec = null; busyUntil = 0; }
        recEndedAt = micOffAt = Date.now();
        if (r !== rec) return;
        live = false; rec = null;
        const got = !!(cur || interim);
        done = join(join(done, cur), interim); cur = ''; interim = '';   // keep what was heard, final or not
        if (!fatal && Date.now() - startedAt >= QUICK_REFUSAL_MS) quickRefusals = 0;   // it ran: the microphone is allowed
        if (closed) return;
        quick = Date.now() - startedAt < 400 ? quick + 1 : 0;
        // Ended with an error other than plain silence and without a word: three of those in a row
        // and it will not get better by trying again from a timer.
        barren = !got && errCode && errCode !== 'no-speech' ? barren + 1 : 0;
        if (held && !fatal && restarts < 40 && quick < 3 && barren < 3) {
          // The browser ended it by itself (iOS does after a short silence) while the button is still
          // held: start again and keep adding to the same transcript.
          restarts++;
          restartTimer = setTimeout(begin, REC_GAP_MS);
          return;
        }
        // A forgiven refusal of a restart, after words were already heard, is not a failure: the
        // session just ends, and stop() on release still returns those words.
        const failed = held && (fatal || quick >= 3 || barren >= 3) && !(soft && heard());
        if (held && !fatal && quick >= 3) listenError = 'The microphone keeps switching off. You can type instead.';
        else if (held && !fatal && barren >= 3) listenError = 'The microphone stopped by itself. Tap the button to try again.';
        close();
        if (failed) safe(onError, micProblem || listenError);
      };
      setAudio();
      dbg.audioAtStart = audioSession ? String(audioSession.type || '').slice(0, 20) : '';
      try { r.start(); live = true; startedAt = Date.now(); busyRec = r; busyUntil = 0; }
      catch (err) {
        dbg.startError = String((err && err.name) || '') + ' ' + String((err && err.message) || '').slice(0, 80);
        rec = null; fatal = true;
        listenError = 'The microphone could not start. You can type instead.';
        close(); safe(onError, listenError);
      }
    }

    const api = {
      stop() {
        if (closed) return finished;
        held = false;
        clearTimeout(restartTimer);
        if (!rec || !live) { close(); return finished; }   // between two recognisers: nothing more will come
        try { rec.stop(); } catch { /* ignore */ }
        clearTimeout(stopTimer);
        stopTimer = setTimeout(close, 1500);               // the last words normally arrive well before this
        return finished;
      },
      cancel() { cancelled = true; close(); },
      // page hidden: microphone off now, but keep what was heard for a later stop()
      _hide() { close(); },
    };
    session = api;
    const wait = speechFreeAt - Date.now();
    if (wait > 0) { dbg.waited++; restartTimer = setTimeout(begin, wait); }
    else begin();
    return closed ? deadSession() : api;
  }

  // ---------------------------------------------------------------- page life
  if (w.addEventListener) {
    const quiet = () => { if (session) session._hide(); stop(); };
    w.addEventListener('pagehide', quiet);
    w.document?.addEventListener?.('visibilitychange', () => { if (w.document.hidden) quiet(); });
  }

  // ---------------------------------------------------------------- public
  // Counters for the settings sheet's "For fixing problems" lines: there is no console on a phone.
  const dbg = { starts: 0, results: 0, lastError: '', ends: 0, audio: 0, speech: 0, lastMs: 0, startError: '', waited: 0,
    audioSets: 0, audioChanges: 0, gpuLost: 0, audioAtStart: '' };
  const speakReason = () => (!synth ? 'This browser cannot speak out loud. Replies are shown as text.' : speakError);
  const listenReason = () => (!Rec ? 'This browser cannot turn speech into text. You can type instead.' : micProblem || listenError);

  return {
    get canSpeak() { return !!synth; },
    get canListen() { return !!Rec && !micProblem; },
    get retryListen() { return retryListen && !!Rec && !micProblem; },
    get muted() { return muted; },
    get usesOnlineVoice() { return usesOnlineVoice(); },
    get speaking() { return !!current || queue.length > 0; },
    get reason() { return listenReason() || speakReason(); },
    get speakReason() { return speakReason(); },
    get listenReason() { return listenReason(); },
    get debug() {
      let voices = 0;
      try { voices = synth ? synth.getVoices().length : 0; } catch { /* ignore */ }
      // What the sound system says right now. 'none' = this browser has no navigator.audioSession.
      let audioType = 'none', audioState = '';
      try { if (audioSession) { audioType = String(audioSession.type || '').slice(0, 20); audioState = String(audioSession.state || '').slice(0, 20); } } catch { /* ignore */ }
      return Object.assign({ hasRecognition: !!Rec, micProblem: micProblem || '', listenError: listenError || '', voices, canSpeak: !!synth, muted,
        audioType, audioState, unlocked }, dbg);
    },
    privacyNote: 'Your browser turns your speech into text. To do that it may send the sound to its maker, such as Apple or Google.',
    unlock, speak, stop, listen, setMuted, describe, refreshAudio,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

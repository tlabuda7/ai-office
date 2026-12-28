// Chat: everything on screen for talking with the three people. The talk bar, the speech bubbles
// over their heads, the settings sheet and the first-visit hint. The markup and the styles are in
// index.html; this file fills them in and moves them.
//
//   import { initChat } from './chat.js';
//   const chat = initChat({ people, camera, canvas, select, onSelect, director, brain, voice });
//
//     people     [{ id, name, role, head }]  from buildCharacters(); head is an Object3D at the neck
//     camera     the THREE camera of the scene
//     canvas     the scene canvas (bubbles are placed over it)
//     select     main.js's select(personOrNull). Chat calls it for open() and close().
//     onSelect   onSelect(fn): main.js calls fn(personOrNull) after EVERY selection change, whoever
//                made it (a tap on the canvas, or chat itself through select). May return a function
//                that removes the listener.
//     director   createDirector() result, or null/undefined (only=... URL modes): chat still works
//     brain      createBrain() result (src/brain/index.js)
//     voice      createVoice() result (src/voice.js)
//
//   chat.say(id, text)   as if the owner typed text to that person (selects them first)
//   chat.open(id)        select that person and open the talk bar
//   chat.close()         end the conversation and clear the selection
//   chat.update()        call once per frame, after the camera and the people have moved: places the
//                        bubbles. It only writes transforms and builds no objects.
//   chat.destroy()       remove every listener and bubble
//   chat.active          id of the person being talked to, or null
//   chat.barTop          y in CSS pixels above which the screen is free of the talk bar (main.js
//                        lifts the camera so the selected person stays above it)
//
// What happens: selecting someone engages them (director.engage) and slides the talk bar up. Holding
// the big button listens (voice.listen) and sends what was heard on release; a short tap keeps
// listening until the next tap. The keyboard button swaps the big button for a text field. A message
// goes to brain.reply(); the answer grows in a bubble over the person's head and is spoken sentence
// by sentence (voice.speak). Talking again, switching person or closing stops the answer at once.
// Lines the people say to each other (director 'say') show as small bubbles.
//
// The microphone is on only while the button is held (at most LISTEN_MAX_MS), or after a short tap
// until the next tap. In that second case it switches itself off, sending nothing, after
// LATCH_QUIET_MS without a new word.
//
// SAFETY: this page is public. Text from the owner, from speech recognition and from the model
// reaches the page ONLY through textContent and text nodes. Never parse such text as HTML in this file,
// and never put such text in an address.
//
// localStorage: ai-office.chat.ambientVoice '1' | '0'   speak their own chats out loud (default off)
//               ai-office.chat.hinted       '1'         the first-visit hint has done its job
//               ai-office.chat.alive        {"v":1,"live":true,"brain":"<model id or empty>","n":0}
//                 live is true while the page is on screen and false once it was put away in the
//                 normal way. Still true at the next start = the phone threw the page away while it
//                 was in use, which is what it does when memory runs out. brain is the brain that was
//                 loading or running then; n counts such restarts in a row. Checked on every read.
//
// MEMORY: a big brain can be more than the phone has room for. The phone does not say so: it
// restarts the page, or takes the graphics memory back, and with that the microphone can go quiet.
// So (see "Restarts and memory" below): a brain that was in use when the page was thrown away is
// switched off instead of started again, the owner is told in plain words to pick a smaller one,
// and the code shown with "I did not catch that" says what the sound system and the page reported.

const MAX_INPUT = 500;          // longest message, in characters
const HEAD_UP = 0.36;           // metres from the neck pivot to just above the hair
const TAIL = 12;                // pixels between the head point and the bubble
const EDGE = 8;                 // pixels kept free at the screen edges
const TAP_MS = 350;             // a press shorter than this keeps the microphone on until the next tap
const LISTEN_MAX_MS = 45000;    // the microphone never stays on longer than this
const LATCH_QUIET_MS = 15000;   // with no finger on the button: off after this long without a new word
const FAR_PX = 45;              // fewer pixels per metre than this: the people are small, so their own chats get a small bubble
const KEY_AMBIENT = 'ai-office.chat.ambientVoice';
const KEY_HINTED = 'ai-office.chat.hinted';
const KEY_ALIVE = 'ai-office.chat.alive';
const CUT_GRACE_MS = 600;       // a press that cut a reply off: the microphone starts this much later, so a tap may last longer

const $ = id => document.getElementById(id);
const readFlag = key => { try { return localStorage.getItem(key) === '1'; } catch (err) { return false; } };
const writeFlag = (key, on) => { try { localStorage.setItem(key, on ? '1' : '0'); } catch (err) { /* storage is optional */ } };
const tidy = text => String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_INPUT);

// Stands in for a missing voice: no sound, but the timing still runs.
const NO_VOICE = {
  canSpeak: false, canListen: false, muted: true, reason: 'This browser has no voice.', speakReason: 'This browser has no voice.',
  unlock() {}, stop() {}, setMuted() {}, describe: () => 'No voice in this browser', onChange: () => () => {},
  speak(id, text, o) { return new Promise(r => setTimeout(() => { if (o && o.onEnd) o.onEnd(); r(); }, 400 + String(text).length * 50)); },
  listen: () => ({ stop: () => Promise.resolve(''), cancel() {} }),
};

// Index just after the last finished sentence in text, looking from `from`. A sentence counts as
// finished when its end mark is followed by a space, so "3.5" and a reply still being written are safe.
function sentenceEnd(text, from) {
  const re = /[.!?…]+["'’”)\]]*\s+/g;
  re.lastIndex = from;
  let end = from, m;
  while ((m = re.exec(text))) end = m.index + m[0].length;
  return end;
}

export function initChat({ people = [], camera, canvas, select, onSelect, director = null, brain, voice } = {}) {
  voice = voice || NO_VOICE;
  const cleanups = [];
  const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); };
  const byId = {};
  for (const p of people) byId[p.id] = p;
  const nameOf = id => (byId[id] && byId[id].name) || (brain && brain.persona && brain.persona(id) || {}).name || id;
  const mood = (id, m) => { if (director && id) { try { director.setMood(id, m); } catch (err) { /* the routine is optional */ } } };

  const el = {
    hint: $('hint'), said: $('said'), bubbles: $('bubbles'),
    talk: $('talk'), name: $('talk-name'), role: $('talk-role'), close: $('talk-close'), line: $('talk-line'), note: $('talk-note'),
    mic: $('talk-mic'), keys: $('talk-keys'), toMic: $('talk-tomic'), input: $('talk-input'), send: $('talk-send'),
    gear: $('settings-btn'), sheet: $('sheet'), back: $('sheet-back'), sheetClose: $('sheet-close'),
    brainStatus: $('brain-status'), meter: $('brain-meter'), about: $('brain-about'), models: $('brain-models'), why: $('brain-why'),
    wifi: $('brain-wifi'), stop: $('brain-stop'), remove: $('brain-remove'),
    swVoice: $('sw-voice'), voiceList: $('voice-list'), voiceWhy: $('voice-why'), voiceOnline: $('voice-online'), swAmbient: $('sw-ambient'),
    forget: $('forget-chats'), forgetDone: $('forget-done'),
  };
  document.body.classList.add('chat-on');

  let activeId = null;            // who the owner is talking to
  let turn = null;                // the answer in progress: { id, ctrl, said, saidText, pending, finished, talking }
  let typing = !voice.canListen;  // the bar shows the text field instead of the big button
  let lastSaid = '';              // the owner's last message to the active person
  let noteTimer = 0;
  let destroyed = false;

  // ---------- Restarts and memory ----------

  const modelIds = (() => { try { return brain.models().map(m => String(m.id)); } catch (err) { return []; } })();
  const labelOf = id => { try { const m = brain.models().find(x => x.id === id); return m ? String(m.label).toLowerCase() : ''; } catch (err) { return ''; } };
  // Everything read back is checked: other pages of the same site address can write this key.
  function readAlive() {
    try {
      const raw = localStorage.getItem(KEY_ALIVE);
      if (!raw || raw.length > 300) return null;
      const o = JSON.parse(raw);
      if (!o || typeof o !== 'object' || o.v !== 1 || typeof o.live !== 'boolean') return null;
      const n = Number.isInteger(o.n) && o.n >= 0 && o.n < 100 ? o.n : 0;
      return { live: o.live, brain: typeof o.brain === 'string' && modelIds.includes(o.brain) ? o.brain : '', n };
    } catch (err) { return null; }
  }
  const before = readAlive();
  const restarted = !!(before && before.live);             // the page was thrown away while on screen
  const restarts = restarted ? before.n + 1 : 0;           // how often in a row
  const crashedBrain = restarted ? before.brain : '';      // the brain in use at that moment, if any
  let aliveBrain = '', aliveRaw = '';
  function writeAlive() {
    const live = !destroyed && !document.hidden;
    const raw = JSON.stringify({ v: 1, live, brain: live ? aliveBrain : '', n: live ? restarts : 0 });
    if (raw === aliveRaw) return;
    aliveRaw = raw;
    try { localStorage.setItem(KEY_ALIVE, raw); } catch (err) { /* storage is optional */ }
  }
  // Put away in the normal way (another tab, another app, a reload by the owner): not a crash.
  const putAway = () => { aliveRaw = JSON.stringify({ v: 1, live: false, brain: '', n: 0 }); try { localStorage.setItem(KEY_ALIVE, aliveRaw); } catch (err) { /* storage is optional */ } };
  listen(window, 'pagehide', putAway);
  listen(window, 'pageshow', writeAlive);
  listen(document, 'visibilitychange', () => { if (document.hidden) putAway(); else writeAlive(); });
  writeAlive();

  // What the owner is told. Plain words, and what to do about it.
  let crashNote = '';             // shown in settings until a brain is started or removed
  let memoryNote = '';            // shown once in the talk bar
  if (crashedBrain) {
    const label = labelOf(crashedBrain) || 'chosen';
    const smallest = modelIds[0] === crashedBrain;
    crashNote = `The phone restarted this page while the ${label} brain was in use, most likely because it ran out of memory. `
      + `So that brain was not started again. ${smallest ? 'You can try it once more, or carry on with simple replies.' : 'Pick a smaller brain: it needs less memory.'}`;
    memoryNote = `The phone restarted this page, most likely for lack of memory. The ${label} brain is switched off: ${smallest ? 'see settings.' : 'pick a smaller one in settings.'}`;
  }
  let gpuLost = 0;                // times the picture (and the graphics memory) was taken away on this visit
  let misses = 0;                 // recordings in a row in which nothing was heard
  const bigBrain = () => {        // label of the running brain when it is not the smallest one, else ''
    try { const st = brain.status(); return st.engine === 'local' && st.state === 'ready' && st.modelId && st.modelId !== modelIds[0] ? labelOf(st.modelId) : ''; } catch (err) { return ''; }
  };
  if (canvas) {
    // On an iPhone the picture, a brain and the sound all go through one helper. When the phone takes
    // that helper's memory back the picture is lost first, and this is the only sign the page gets.
    listen(canvas, 'webglcontextlost', () => {
      gpuLost++;
      if (typeof voice.refreshAudio === 'function') { try { voice.refreshAudio(); } catch (err) { /* optional */ } }
      const big = bigBrain();
      if (big && activeId && !session) setNote(`The phone ran short of memory just now. If talking stops working, pick a smaller brain than the ${big} one in settings.`, 12000);
    });
  }

  // ---------- Speech bubbles ----------

  const bubbles = [];             // one per person, reused for answers and for their own chats
  const bubbleOf = {};
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
    for (const e of entries) {
      const b = e.target.__bubble;
      if (!b) continue;
      const box = e.borderBoxSize && e.borderBoxSize[0];
      b.w = box ? box.inlineSize : e.target.offsetWidth;
      b.h = box ? box.blockSize : e.target.offsetHeight;
    }
  }) : null;
  for (const person of people) {
    if (!person || !person.head || !el.bubbles) continue;
    const node = document.createElement('div');
    node.className = 'bubble';
    const txt = document.createElement('span');
    txt.className = 'txt';
    const dots = document.createElement('span');
    dots.className = 'dots';
    for (let i = 0; i < 3; i++) dots.appendChild(document.createElement('i'));
    const tail = document.createElement('span');
    tail.className = 'tail';
    node.append(tail, txt, dots);
    el.bubbles.appendChild(node);
    const b = { id: person.id, person, node, txt, tail, w: 0, h: 0, on: false, ambient: false, hideAt: 0, placed: false, x: NaN, y: NaN, tx: NaN, noTail: false, far: false };
    node.__bubble = b;
    if (sizes) sizes.observe(node);
    bubbles.push(b);
    bubbleOf[person.id] = b;
  }

  function showBubble(id, text, { ambient = false, thinking = false, seconds = 0 } = {}) {
    const b = bubbleOf[id];
    if (!b) return;
    if (b.ambient !== ambient) { b.ambient = ambient; b.node.classList.toggle('ambient', ambient); }
    b.node.classList.toggle('thinking', thinking);
    // Measured at once when the words change (not every frame), so a growing bubble is never placed
    // with its old size and pushed over the screen edge for a frame.
    if (b.txt.textContent !== text || !b.w) { b.txt.textContent = text; b.w = b.node.offsetWidth; b.h = b.node.offsetHeight; b.x = NaN; }
    if (b.on && b.placed && camera) place(b, camera.matrixWorldInverse.elements, camera.projectionMatrix.elements);   // a wider bubble must not stick out until the next frame
    b.hideAt = seconds ? performance.now() + seconds * 1000 : 0;
    if (!b.on) { b.on = true; b.placed = false; b.x = NaN; }   // made visible by update(), once it is in place
  }
  function hideBubble(id, afterSeconds = 0) {
    const b = bubbleOf[id];
    if (!b || !b.on) return;
    if (afterSeconds > 0) { b.hideAt = performance.now() + afterSeconds * 1000; return; }
    b.on = false; b.placed = false; b.hideAt = 0;
    b.node.classList.remove('on');
  }

  // Screen size and the room the talk bar takes, kept up to date outside the frame loop.
  let W = window.innerWidth, H = window.innerHeight, barTop = H;
  let topEdge = EDGE;             // bubbles stay below this (lower when iOS slides the page up for the keyboard)
  function measure() {
    W = canvas ? canvas.clientWidth || window.innerWidth : window.innerWidth;
    H = canvas ? canvas.clientHeight || window.innerHeight : window.innerHeight;
    // The keyboard is the part of the page the visual viewport no longer shows at the bottom. A
    // zoomed page shrinks the visual viewport in the same way, and is not a keyboard.
    const vv = window.visualViewport;
    const plain = vv && Math.abs((vv.scale || 1) - 1) < 0.01;
    const keyboard = plain ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    topEdge = EDGE + (plain ? Math.max(0, Math.min(vv.offsetTop || 0, H / 2)) : 0);
    document.documentElement.style.setProperty('--kb', (keyboard > 60 ? keyboard : 0) + 'px');
    if (keyboard > 60 && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);   // the page must not slide up under the keyboard
    barTop = activeId && el.talk ? H - el.talk.offsetHeight - 14 - (keyboard > 60 ? keyboard : 0) : H - EDGE;
    for (const b of bubbles) b.x = NaN;
  }
  listen(window, 'resize', measure);
  listen(window, 'orientationchange', measure);
  if (window.visualViewport) { listen(window.visualViewport, 'resize', measure); listen(window.visualViewport, 'scroll', measure); }
  const barSize = typeof ResizeObserver === 'function' && el.talk ? new ResizeObserver(measure) : null;
  if (barSize) barSize.observe(el.talk);

  // Called every frame. Projects each head to the screen and moves its bubble there, kept inside
  // the screen and above the talk bar. Plain number work on the matrices: nothing is created.
  function update() {
    if (destroyed || !camera) return;
    const now = performance.now();
    // After a render these are up to date (the renderer refreshes matrixWorldInverse).
    const v = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements;
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i];
      if (!b.on) continue;
      if (b.hideAt && now > b.hideAt) { hideBubble(b.id); continue; }
      place(b, v, p);
    }
  }
  function place(b, v, p) {
    {
      if (!b.w) return;                                     // not measured yet
      const m = b.person.head.matrixWorld.elements;
      const x = m[12], y = m[13] + HEAD_UP, z = m[14];
      const vx = v[0] * x + v[4] * y + v[8] * z + v[12];
      const vy = v[1] * x + v[5] * y + v[9] * z + v[13];
      const vz = v[2] * x + v[6] * y + v[10] * z + v[14];
      const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
      if (cw <= 0.0001) return;                             // behind the camera: leave it where it was
      // Their own chats get a smaller bubble while the people are small on screen (the wide view),
      // so one line does not cover the whole room. The size observer picks up the new size.
      const far = b.ambient && p[5] * H * 0.5 / cw < FAR_PX;
      if (far !== b.far) { b.far = far; b.node.classList.toggle('far', far); b.w = b.node.offsetWidth; b.h = b.node.offsetHeight; }
      const sx = ((p[0] * vx + p[4] * vy + p[8] * vz + p[12]) / cw * 0.5 + 0.5) * W;
      const sy = (0.5 - (p[1] * vx + p[5] * vy + p[9] * vz + p[13]) / cw * 0.5) * H;
      let left = sx - b.w / 2, top = sy - TAIL - b.h;
      const maxLeft = W - EDGE - b.w, maxTop = barTop - b.h - TAIL;
      if (left > maxLeft) left = maxLeft;
      if (left < EDGE) left = EDGE;
      let noTail = false;
      if (top > maxTop) { top = maxTop; noTail = true; }    // the head is behind the talk bar
      if (top < topEdge) { top = topEdge; noTail = true; }  // no room above the head
      let tx = sx - left;
      if (tx < 18) { noTail = noTail || tx < -30; tx = 18; }
      if (tx > b.w - 18) { noTail = noTail || tx > b.w + 30; tx = b.w - 18; }
      left = Math.round(left * 2) / 2; top = Math.round(top * 2) / 2; tx = Math.round(tx);
      if (left !== b.x || top !== b.y) { b.x = left; b.y = top; b.node.style.transform = `translate3d(${left}px,${top}px,0)`; }
      if (tx !== b.tx) { b.tx = tx; b.tail.style.transform = `translateX(${tx}px) rotate(45deg)`; }
      if (noTail !== b.noTail) { b.noTail = noTail; b.node.classList.toggle('no-tail', noTail); }
      if (!b.placed) { b.placed = true; b.node.classList.add('on'); }
    }
  }

  // ---------- The talk bar ----------

  // Role plus where the answers come from, so it is clear whether a downloaded brain is in use.
  function roleText(id) {
    let source = 'scripted replies';
    try {
      const st = brain.status();
      if (st.engine === 'claude') source = 'Claude';
      else if (st.engine === 'local' && st.state === 'ready') {
        const m = brain.models().find(x => x.id === st.modelId);
        source = (m ? m.label.toLowerCase() : 'downloaded') + ' brain';
      } else if (st.state === 'downloading' || st.state === 'loading') source = 'brain getting ready';
    } catch (err) { /* keep the default */ }
    return ((byId[id] && byId[id].role) || '') + ' · ' + source;
  }

  // A short code for the last listening attempt, shown with "I did not catch that" so a picture
  // of the screen is enough to see what the microphone did.
  function micCode() {
    const v = voice && voice.debug;
    if (!v) return '';
    // After the old part: the sound mode when the microphone started and what the sound system says
    // now (pr = play-and-record, which is what it must be), how often the mode had to be set (x) and
    // how often the system changed it (c), r = restarts of the page by the phone in a row before this
    // visit, g = times the graphics memory was lost on this visit, b = the brain in use.
    const short = t => (t === 'play-and-record' ? 'pr' : String(t || '-').slice(0, 12));
    let b = '-';
    try { const st = brain.status(); b = st.engine === 'claude' ? 'claude' : st.engine === 'local' && st.state === 'ready' ? labelOf(st.modelId) || 'on' : st.state === 'downloading' || st.state === 'loading' ? 'starting' : '-'; } catch (err) { /* keep - */ }
    return ` [t${v.starts} e${v.ends} s${v.audio} v${v.speech} h${v.results} ${v.lastMs}ms w${v.waited} ${v.lastError || '-'} ${v.startError || '-'}`
      + ` au:${short(v.audioAtStart)}>${short(v.audioType)}/${String(v.audioState || '-').slice(0, 12)} x${v.audioSets || 0} c${v.audioChanges || 0} r${restarts} g${gpuLost} b:${b}]`;
  }

  function setNote(text, forMs = 0) {
    clearTimeout(noteTimer);
    if (el.note.textContent !== text) el.note.textContent = text;
    if (forMs) noteTimer = setTimeout(restNote, forMs);
  }
  // What the small line under the controls says when nothing special is going on.
  function restNote() {
    clearTimeout(noteTimer);
    const text = typing ? (voice.canListen ? '' : voice.listenReason || voice.reason || '') : 'Hold to talk';
    if (el.note.textContent !== text) el.note.textContent = text;
  }
  // The line above the controls: the owner's last message, small.
  function showLast() {
    el.line.textContent = '';
    if (!lastSaid) return;
    const who = document.createElement('b');
    who.textContent = 'You: ';
    el.line.append(who, document.createTextNode(lastSaid));
  }
  function setTyping(on, focus) {
    typing = on || !voice.canListen;
    el.talk.classList.toggle('typing', typing);
    el.talk.classList.toggle('no-mic', !voice.canListen);
    restNote();
    if (typing && focus) { try { el.input.focus({ preventScroll: true }); } catch (err) { el.input.focus(); } }
    measure();
  }

  // ---------- Selection ----------

  function onSelection(person) {
    const id = person && byId[person.id] ? person.id : null;
    if (id === activeId) return;
    if (activeId) leave(activeId);
    activeId = id;
    if (!id) {
      el.talk.classList.remove('on');
      if (el.talk.contains(document.activeElement)) document.activeElement.blur();
      el.talk.inert = true;
      measure();
      return;
    }
    if (el.hint && !el.hint.classList.contains('gone')) { el.hint.classList.add('gone'); writeFlag(KEY_HINTED, true); }
    if (director) { try { director.engage(id); } catch (err) { /* optional */ } }
    hideBubble(id);                                        // whatever they were saying to a colleague
    el.name.textContent = nameOf(id);
    el.role.textContent = roleText(id);
    lastSaid = '';
    showLast();
    el.input.value = '';
    el.talk.inert = false;
    el.talk.classList.add('on');
    setTyping(typing, false);
    if (memoryNote) { setNote(memoryNote, 15000); memoryNote = ''; }   // once, where the owner is looking
  }

  // The conversation with this person is over.
  function leave(id) {
    stopListening(false);
    interrupt();
    hideBubble(id);
    if (director) { try { director.release(id); } catch (err) { /* optional */ } }
  }

  function open(id) {
    const person = byId[id];
    if (!person || destroyed) return false;
    if (activeId !== id) {
      if (typeof select === 'function') select(person);
      onSelection(person);                                 // harmless if select already told us
    }
    return true;
  }
  function close() {
    if (!activeId) return;
    if (typeof select === 'function') select(null);
    onSelection(null);
  }

  // ---------- Sending and answering ----------

  // Stop the answer in progress: no more text, no more sound.
  function interrupt() {
    const t = turn;
    turn = null;
    if (t) { t.ctrl.abort(); mood(t.id, null); }
    voice.stop();
  }

  function send(id, raw) {
    const text = tidy(raw);
    if (!text || id !== activeId || destroyed) return;
    interrupt();
    const t = turn = { id, ctrl: new AbortController(), said: 0, saidText: '', pending: 0, finished: false, talking: false, full: '' };
    const live = () => turn === t;
    lastSaid = text;
    showLast();
    restNote();
    showBubble(id, '', { thinking: true });
    mood(id, 'thinking');

    const speak = part => {
      t.pending++;
      voice.speak(id, part, { onStart() { if (live() && !t.talking) { t.talking = true; mood(id, 'talking'); } } })
        .then(() => { t.pending--; settle(); }, () => { t.pending--; settle(); });
    };
    // Show the text so far and speak every sentence that is now complete (all of it when final).
    const grow = (soFar, final) => {
      if (!live() || !soFar) return;
      t.full = soFar;
      showBubble(id, soFar);
      if (!soFar.startsWith(t.saidText)) return;           // the text was reworded behind us: do not repeat
      const end = final ? soFar.length : sentenceEnd(soFar, t.said);
      if (end <= t.said) return;
      const part = soFar.slice(t.said, end);
      t.said = end; t.saidText = soFar.slice(0, end);
      if (part.trim()) speak(part.trim());
    };
    // Everything written and spoken: back to rest, and the bubble stays a while to be read.
    const settle = () => {
      if (!live() || !t.finished || t.pending > 0) return;
      turn = null;
      mood(id, null);
      if (t.full) hideBubble(id, Math.min(12, 3 + t.full.length * 0.045));
      else hideBubble(id);
    };

    let activity = '';
    try { activity = director ? director.activityOf(id) || '' : ''; } catch (err) { activity = ''; }
    let job;
    try { job = brain.reply(id, text, { activity, onText: soFar => grow(soFar, false), signal: t.ctrl.signal }); }
    catch (err) { job = Promise.resolve(''); }
    Promise.resolve(job).then(out => out, () => '').then(out => {
      if (!live()) return;                                 // closed, switched or asked again meanwhile
      t.finished = true;
      if (typeof out === 'string' && out) {
        grow(out, true);
        el.said.textContent = `${nameOf(id)}: ${out}`;     // for screen readers, once, when complete
      }
      settle();
    });
  }

  function say(id, text) {
    if (!open(id)) return;
    send(id, text);
  }

  // ---------- Hold to talk ----------

  let session = null;             // the voice.listen() session while the microphone is on
  let held = false;               // a finger is on the big button
  let down = false;               // the big button is pressed (also when the microphone did not start)
  let latched = false;            // listening without a finger on the button (after a short tap)
  let pressedAt = 0;
  let listenTimer = 0;
  let listenStart = 0;
  let cutReply = false;           // the current press cut speech off, so its microphone started a little late

  // The microphone's time limit. Held: it sends at LISTEN_MAX_MS. Not held (latched): it switches
  // off and sends nothing after LATCH_QUIET_MS without a new word, so a brush against the button
  // never leaves it on for long. Called again on every new word.
  function armListenTimer() {
    clearTimeout(listenTimer);
    if (!session) return;
    const left = LISTEN_MAX_MS - (performance.now() - listenStart);
    if (!latched || left <= LATCH_QUIET_MS) { listenTimer = setTimeout(() => stopListening(true), Math.max(0, left)); return; }
    listenTimer = setTimeout(() => {
      stopListening(false);
      showLast();
      setNote('Listening stopped. Tap the button to talk.', 5000);
    }, LATCH_QUIET_MS);
  }
  function latch(note) {
    latched = true;
    setNote(note);
    armListenTimer();
  }

  function startListening() {
    if (!activeId || session) return;
    if (!voice.canListen) { setTyping(true, false); return; }
    const id = activeId;
    // A reply that is still being written or spoken is stopped here (with a big brain that is the
    // usual case: it answers slowly). When speech was cut off, voice.listen() holds the microphone
    // back for a moment so the speech can let go of the sound (its "waited" counter goes up), which
    // is why such a press gets a longer "tap" (see letGo).
    const waitedBefore = voice.debug ? voice.debug.waited : 0;
    cutReply = false;
    interrupt();
    hideBubble(id);
    // No voice.unlock() here: on iPhone the speech engine must not be touched in the same touch
    // that starts the microphone. Speech was already unlocked by the tap that opened this person.
    el.line.textContent = '';
    let mine = null, failed = false;
    mine = session = voice.listen({
      onPartial(text) { if (mine && session === mine) { el.line.textContent = tidy(text); if (latched) armListenTimer(); } },
      onError(message) {
        failed = true;
        if (mine && session !== mine) return;              // an older session: not ours to report
        stopListening(false);
        showLast();
        if (!voice.canListen) setTyping(true, false);
        else setNote(tidy(message) || 'Listening stopped. Try again.', 5000);
      },
    });
    if (failed) { session = null; return; }                // it could not even start
    cutReply = !!voice.debug && voice.debug.waited > waitedBefore;
    el.talk.classList.add('listening');
    el.mic.setAttribute('aria-pressed', 'true');
    mood(id, 'listening');
    setNote('Listening. Let go to send');
    listenStart = performance.now();
    armListenTimer();
  }

  function stopListening(sendIt) {
    const s = session;
    session = null; held = false; latched = false;
    clearTimeout(listenTimer);
    el.talk.classList.remove('listening');
    el.mic.classList.remove('down');
    el.mic.setAttribute('aria-pressed', 'false');
    if (!s) return;
    const id = activeId;
    if (!sendIt) { s.cancel(); mood(id, null); restNote(); return; }
    setNote('One moment');
    Promise.resolve(s.stop()).then(text => text, () => '').then(text => {
      if (activeId !== id || session || destroyed) return;   // gone, or talking again already
      const heard = tidy(text);
      restNote();
      if (heard) { misses = 0; send(id, heard); return; }
      mood(id, null);
      showLast();
      misses++;
      if (!voice.canListen) { setTyping(true, false); return; }
      // Twice in a row with a big brain running: say what is most likely going on and what helps.
      const big = misses >= 2 ? bigBrain() : '';
      const words = big
        ? `I did not catch that again. The ${big} brain may leave the phone too little memory for the microphone: reload the page, or pick a smaller brain in settings.`
        : gpuLost || restarted
          ? 'I did not catch that. The phone ran short of memory earlier: if this keeps happening, reload the page and pick a smaller brain.'
          : 'I did not catch that. Hold the button and try again.';
      setNote(words + micCode(), big || gpuLost || restarted ? 20000 : 12000);
    });
  }

  listen(el.mic, 'pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault();
    if (latched) { stopListening(true); return; }           // the second tap sends
    // A press while one is still "held" means its release never reached us: treat it as the tap that sends.
    if (held && session) { stopListening(true); return; }
    down = true;
    el.mic.classList.add('down');
    try { el.mic.setPointerCapture(e.pointerId); } catch (err) { /* not essential */ }
    // After a refusal that voice.js forgave, the microphone is started from the release instead
    // (see letGo): the browser may want a finished tap, and a press is not one on a touch screen.
    if (voice.retryListen) return;
    held = true;
    pressedAt = performance.now();
    startListening();
  });
  const letGo = e => {
    const wasDown = down;
    down = false;
    if (!held) {
      el.mic.classList.remove('down');
      // The browser refused the microphone on the press. voice.js forgives that once: try again
      // now, from the release, and keep listening until the next tap.
      if (wasDown && !session && e.type === 'pointerup' && voice.retryListen) { startListening(); if (session) latch('Listening. Tap to send'); }
      return;
    }
    held = false;
    el.mic.classList.remove('down');
    if (!session) return;
    // A short tap, or a press the system took away (the microphone question on iOS does that):
    // keep listening, the next tap sends.
    // After cutting a reply off the microphone starts a little later, so a slightly longer press is
    // still a tap there: it would otherwise send before anything could be heard.
    if (e.type !== 'pointerup' || performance.now() - pressedAt < TAP_MS + (cutReply ? CUT_GRACE_MS : 0)) { latch('Listening. Tap to send'); return; }
    stopListening(true);
  };
  listen(el.mic, 'pointerup', letGo);
  listen(el.mic, 'pointercancel', letGo);
  listen(el.mic, 'lostpointercapture', letGo);   // after a pointerup this does nothing (held is already false)
  listen(el.mic, 'contextmenu', e => e.preventDefault());   // a long press is not a right click
  listen(el.mic, 'keydown', e => {
    if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return;
    e.preventDefault();
    if (session) stopListening(true);
    else { startListening(); if (session) latch('Listening. Press again to send'); }
  });

  listen(el.keys, 'click', () => { stopListening(false); setTyping(true, true); });
  listen(el.toMic, 'click', () => { el.input.blur(); setTyping(false, false); });
  listen(el.close, 'click', close);
  const sendTyped = () => {
    const text = tidy(el.input.value);
    if (!text || !activeId) return;
    el.input.value = '';
    voice.unlock();
    send(activeId, text);
  };
  listen(el.send, 'click', sendTyped);
  listen(el.input, 'keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendTyped(); } });

  // iOS only lets a page speak after a touch has ended on it, so every tap anywhere counts.
  // voice.unlock() leaves the speech engine alone while the microphone is on or its last words are
  // still on their way, so the release of the talk button is safe here.
  const unlock = () => voice.unlock();
  listen(document, 'touchend', unlock, { capture: true, passive: true });
  listen(document, 'click', unlock, { capture: true, passive: true });
  listen(document, 'visibilitychange', () => { if (document.hidden) stopListening(false); });
  listen(document, 'keydown', e => {
    if (e.key !== 'Escape') return;
    if (sheetOpen) closeSheet(); else if (activeId) close();
  });

  // ---------- Their own chats ----------

  let ambientVoice = readFlag(KEY_AMBIENT);
  if (director && typeof director.on === 'function') {
    const off = director.on('say', line => {
      if (destroyed || !line || !bubbleOf[line.id] || line.id === activeId) return;
      const text = tidy(line.text);
      if (!text) return;
      const seconds = Math.min(12, Math.max(1.5, Number(line.seconds) || 3));
      showBubble(line.id, text, { ambient: true, seconds });
      // Out loud only when asked for in settings, and never over a conversation with the owner.
      if (ambientVoice && !voice.muted && !turn && !session && !voice.speaking) voice.speak(line.id, text);
    });
    if (typeof off === 'function') cleanups.push(off);
  }

  // ---------- Settings sheet ----------

  let sheetOpen = false;
  let canRun = null;              // { ok, reason } once known
  let lastFocus = null;

  function renderBrain(st) {
    st = st || brain.status();
    const busy = st.state === 'downloading' || st.state === 'loading';
    const ready = st.state === 'ready';
    // Started again by the owner (or by anything else): the note about the restart has done its job.
    if (crashNote && (busy || ready)) crashNote = '';
    const plain = st.state === 'idle' && /^Simple replies for now/.test(st.detail || '');   // the paragraph below says it better
    const status = crashNote ? crashNote + (plain || !st.detail ? '' : ' ' + st.detail) : st.detail || '';
    if (el.brainStatus.textContent !== status) el.brainStatus.textContent = status;
    el.brainStatus.hidden = plain && !crashNote;
    el.gear.classList.toggle('busy', busy);
    el.meter.hidden = !busy;
    if (busy) {
      const percent = Math.round(st.progress * 100);
      el.meter.classList.toggle('unsure', st.state === 'loading');
      el.meter.setAttribute('aria-valuenow', String(percent));
      el.meter.firstElementChild.style.transform = `scaleX(${st.progress})`;
    }
    const claude = st.engine === 'claude' || brain.models().length === 0;   // nothing to download here
    el.about.hidden = ready || busy || claude;
    el.models.hidden = ready || busy || claude;
    el.wifi.hidden = ready || busy || claude;
    el.stop.hidden = !busy;
    // Whenever anything is kept on the device (a brain, half a download, or just the choice of one)
    // there is a button to delete it, also after Stop or a failed download.
    el.remove.hidden = claude || !(ready || st.stored || st.modelId);
    const removeLabel = ready ? 'Remove the brain from this device' : 'Delete what was downloaded';
    if (el.remove.textContent !== removeLabel) el.remove.textContent = removeLabel;
    const blocked = canRun && !canRun.ok;
    el.why.hidden = claude || ready || busy || !blocked || !canRun.reason || canRun.reason === st.detail;
    if (blocked) el.why.textContent = canRun.reason;
    for (const button of el.models.querySelectorAll('button')) {
      button.disabled = !canRun || !canRun.ok;
      // The chosen brain is already on the device (stopped, or it did not start): no new download.
      const label = st.stored && st.modelId === button.dataset.model ? 'Start' : 'Download';
      if (button.textContent !== label) button.textContent = label;
    }
  }

  function buildModels() {
    el.models.textContent = '';
    for (const m of brain.models()) {
      const li = document.createElement('li');
      const words = document.createElement('div');
      const title = document.createElement('b');
      title.textContent = `${m.label} · about ${m.sizeMB} MB`;
      const note = document.createElement('span');
      note.textContent = m.note || '';
      words.append(title, note);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn go';
      button.textContent = 'Download';
      button.dataset.model = m.id;
      button.setAttribute('aria-label', `Download the ${String(m.label).toLowerCase()} brain, about ${m.sizeMB} MB`);
      button.disabled = true;                              // until canRunLocal() has answered
      button.addEventListener('click', () => { voice.unlock(); brain.load(m.id); });
      li.append(words, button);
      el.models.appendChild(li);
    }
  }

  function checkDevice() {
    Promise.resolve(brain.canRunLocal()).then(r => r, () => ({ ok: false, reason: 'This browser cannot run a brain on the device.' }))
      .then(r => { if (destroyed) return; canRun = { ok: !!(r && r.ok), reason: String((r && r.reason) || '') }; renderBrain(); });
  }

  function renderVoice() {
    el.swVoice.setAttribute('aria-checked', String(!voice.muted && voice.canSpeak !== false));
    el.swVoice.disabled = voice.canSpeak === false;
    el.swAmbient.setAttribute('aria-checked', String(ambientVoice));
    const why = voice.speakReason || '';
    el.voiceWhy.hidden = !why;
    el.voiceWhy.textContent = why;
    el.voiceList.textContent = '';
    for (const p of people) {
      const li = document.createElement('li');
      const who = document.createElement('b');
      who.textContent = p.name || p.id;
      li.append(who, document.createTextNode(String(voice.describe(p.id) || '')));
      el.voiceList.appendChild(li);
    }
    if (el.voiceOnline) el.voiceOnline.hidden = voice.muted || voice.canSpeak === false || !usesOnlineVoice();
    if (activeId && !session) setTyping(typing, false);    // the microphone may have been refused meanwhile
  }
  // True when a voice picked for one of the people is spoken by an online service (voice.js only
  // falls back to those when the device has no English voice of its own): the owner is told.
  function usesOnlineVoice() {
    if (typeof voice.usesOnlineVoice === 'boolean') return voice.usesOnlineVoice;
    try {
      const list = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
      return people.some(p => {
        const picked = String(voice.describe(p.id) || '');
        return list.some(v => v.localService === false && picked.startsWith(`${v.name} (`));
      });
    } catch (err) { return false; }
  }

  // Plain facts about this browser, for reporting problems from a phone. Text only.
  function renderDiag() {
    const node = document.getElementById('diag');
    if (!node) return;
    const ua = navigator.userAgent || '';
    const browser = /CriOS/.test(ua) ? 'Chrome on iPhone' : /FxiOS/.test(ua) ? 'Firefox on iPhone' : /EdgiOS/.test(ua) ? 'Edge on iPhone'
      : /iPhone|iPad/.test(ua) ? 'Safari on iPhone' : /Android/.test(ua) ? 'Android' : 'Computer';
    const os = (ua.match(/OS (\d+[_.]\d+)/) || ua.match(/Android (\d+)/) || [])[1] || '?';
    const v = voice && voice.debug ? voice.debug : {};
    const st = brain.status();
    const lines = [
      `Browser: ${browser}, system ${String(os).replace('_', '.')}`,
      `Speech to text: ${v.hasRecognition ? 'offered' : 'not offered'}; tries ${v.starts || 0}; ended ${v.ends || 0}; sound ${v.audio || 0}; voice ${v.speech || 0}; heard ${v.results || 0}; last ${v.lastMs || 0} ms; waited ${v.waited || 0}`,
      `Speech to text errors: ${v.lastError || 'none'}; ${v.startError || 'no start error'}${v.micProblem ? '; blocked' : ''}${v.listenError ? '; ' + v.listenError : ''}`,
      `Speaking: ${v.canSpeak ? 'offered' : 'not offered'}; voices ${v.voices || 0}; ${v.muted ? 'muted' : 'on'}`,
      `Sound mode: ${v.audioType || 'none'}${v.audioState ? ', ' + v.audioState : ''}; at last recording ${v.audioAtStart || '-'}; set ${v.audioSets || 0}; changed by the system ${v.audioChanges || 0}; unlocked ${v.unlocked ? 'yes' : 'no'}`,
      `Memory: page restarted by the phone ${restarted ? 'yes, ' + restarts + ' in a row' : 'no'}${crashedBrain ? ' (with the ' + labelOf(crashedBrain) + ' brain)' : ''}; graphics lost ${gpuLost}; misses in a row ${misses}`,
      'Page version: 28 December, i',
      `Graphics for a brain (WebGPU): ${navigator.gpu ? 'yes' : 'no'}`,
      `Inside Claude: ${window.claude ? 'yes' : 'no'}; Claude voice ${v.claudeVoice ? 'yes' : 'no'}; Claude listening ${v.claudeDictation ? 'yes' : 'no'}`,
      `Brain: ${st.engine}, ${st.state}${st.modelId ? ', ' + st.modelId : ''}`,
    ];
    node.textContent = lines.join('\n');
    node.style.whiteSpace = 'pre-line';
  }

  function openSheet() {
    renderDiag();
    if (sheetOpen) return;
    sheetOpen = true;
    lastFocus = document.activeElement;
    stopListening(false);
    renderBrain();
    renderVoice();
    checkDevice();
    el.sheet.inert = false;
    el.sheet.classList.add('on');
    el.back.classList.add('on');
    el.sheet.scrollTop = 0;
    el.sheetClose.focus({ preventScroll: true });
  }
  function closeSheet() {
    if (!sheetOpen) return;
    sheetOpen = false;
    el.sheet.classList.remove('on');
    el.back.classList.remove('on');
    el.sheet.inert = true;
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true }); else el.gear.focus({ preventScroll: true });
  }
  listen(el.gear, 'click', openSheet);
  listen(el.sheetClose, 'click', closeSheet);
  listen(el.back, 'click', closeSheet);
  // Keep the Tab key inside the open sheet.
  listen(el.sheet, 'keydown', e => {
    if (e.key !== 'Tab') return;
    const stops = Array.from(el.sheet.querySelectorAll('button:not([disabled])')).filter(b => b.offsetParent !== null);
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  listen(el.stop, 'click', () => { brain.unload(); });
  listen(el.remove, 'click', () => {
    interrupt();
    if (activeId) hideBubble(activeId);
    el.remove.disabled = true;
    crashNote = '';
    const done = () => { el.remove.disabled = false; if (!destroyed) checkDevice(); };   // the status line says how it went
    Promise.resolve().then(() => brain.forget()).then(done, done);
  });
  listen(el.swVoice, 'click', () => { voice.setMuted(!voice.muted); if (!voice.muted) voice.unlock(); renderVoice(); });
  listen(el.swAmbient, 'click', () => { ambientVoice = !ambientVoice; writeFlag(KEY_AMBIENT, ambientVoice); renderVoice(); });
  let forgetTimer = 0;
  listen(el.forget, 'click', () => {
    interrupt();
    for (const b of bubbles) if (!b.ambient) hideBubble(b.id);
    for (const id of ['wout', 'jess', 'enow']) brain.reset(id);
    lastSaid = '';
    showLast();
    if (el.said) el.said.textContent = '';
    el.forgetDone.textContent = ' Forgotten.';
    clearTimeout(forgetTimer);
    forgetTimer = setTimeout(() => { el.forgetDone.textContent = ''; }, 4000);
  });

  let lastState = '', stalledSaid = false;
  const onBrain = st => {
    if (destroyed) return;
    renderBrain(st);
    if (activeId) el.role.textContent = roleText(activeId);
    // For the restart check: which brain is loading or running right now.
    aliveBrain = (st.state === 'ready' && st.engine === 'local') || st.state === 'loading' || st.state === 'downloading' ? String(st.modelId || '') : '';
    writeAlive();
    // A running brain that stops (the phone took its memory, or it failed twice) and a brain that
    // was not started because it never finished last time: say so where the owner is looking.
    const dropped = lastState === 'ready' && st.state === 'error';
    const stalled = !!st.stalled && !stalledSaid;
    if (st.stalled) stalledSaid = true;
    lastState = st.state;
    if (!dropped && !stalled) return;
    const label = labelOf(st.modelId);
    const smaller = st.modelId && st.modelId !== modelIds[0] ? ' Pick a smaller one in settings: it needs less memory.' : ' See settings.';
    const words = dropped ? `The ${label ? label + ' ' : ''}brain stopped, most likely for lack of memory. Simple replies for now.${smaller}`
      : `The ${label ? label + ' ' : ''}brain did not finish last time, so it was not started.${smaller}`;
    if (activeId && !session) setNote(words, 15000); else memoryNote = words;
  };
  cleanups.push(brain.onStatus(onBrain));
  if (typeof voice.onChange === 'function') cleanups.push(voice.onChange(() => { if (!destroyed) renderVoice(); }));

  // ---------- Start ----------

  buildModels();
  renderBrain();
  renderVoice();
  el.talk.inert = true;
  el.sheet.inert = true;
  if (el.hint && (readFlag(KEY_HINTED) || !people.length)) el.hint.classList.add('gone');
  if (typeof onSelect === 'function') { const off = onSelect(onSelection); if (typeof off === 'function') cleanups.push(off); }
  measure();
  // A brain downloaded on an earlier visit starts by itself; this never downloads anything.
  // Not the one that was in use when the phone threw the page away: starting it again would end
  // the same way, over and over. It is switched off like the Stop button does (files and choice are
  // kept, and it stays off on later visits too) until the owner starts it or removes it.
  try {
    try { lastState = brain.status().state; } catch (err) { /* not known yet */ }
    if (crashedBrain && typeof brain.unload === 'function') Promise.resolve(brain.unload()).catch(() => {}).then(() => { if (!destroyed) renderBrain(); });
    else Promise.resolve(brain.resume()).catch(() => {});
  } catch (err) { /* stays on simple replies */ }

  function destroy() {
    if (destroyed) return;
    if (activeId) { const id = activeId; leave(id); activeId = null; }
    destroyed = true;
    putAway();
    clearTimeout(noteTimer); clearTimeout(listenTimer); clearTimeout(forgetTimer);
    for (const off of cleanups) { try { if (typeof off === 'function') off(); } catch (err) { /* keep going */ } }
    if (sizes) sizes.disconnect();
    if (barSize) barSize.disconnect();
    for (const b of bubbles) b.node.remove();
    el.talk.classList.remove('on');
    el.sheet.classList.remove('on');
    el.back.classList.remove('on');
    document.body.classList.remove('chat-on');
  }

  return { say, open, close, update, destroy, get active() { return activeId; }, get barTop() { return barTop; } };
}

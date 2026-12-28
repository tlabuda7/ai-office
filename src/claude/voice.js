// Voice for when the office runs as a page inside Claude. Replies are spoken in Claude's own voices
// (the "tts" capability) and, where Claude offers it, the owner's speech is turned into text by
// Claude ("dictation": computer browsers today, not phones). Same shape as createVoice() in
// ../voice.js, which it wraps and falls back to for anything Claude does not offer here.
//
//   createClaudeVoice(base) -> voice        base is createVoice()
//
// Where Claude's dictation is not offered, the browser's own speech-to-text (../voice.js) listens,
// which needs the page's "speech" capability; if that is refused too, the text field opens.

const VOICES = {
  wout: { voice: 'rounded', rate: 0.95 },
  jess: { voice: 'airy', rate: 1.08 },
  enow: { voice: 'buttery', rate: 1.0 },
};
const WORD_MS = 280;        // rhythm for the talking animation; Claude's voice sends no word events

const safe = (fn, ...args) => { if (typeof fn === 'function') { try { fn(...args); } catch (err) { console.warn('voice: a callback failed', err); } } };
const join = (a, b) => (a && b ? a + ' ' + b : a || b || '');

export function createClaudeVoice(base) {
  let tts = null, dictation = null, refused = false, micError = '';
  let speaking = 0, lineNo = 0;
  const starts = new Map();   // line id -> function to call when that line begins
  const listeners = new Set();
  const changed = () => { for (const fn of Array.from(listeners)) safe(fn); };
  let cur = null;             // the listening session in progress

  try {
    Promise.resolve(window.claude.use('tts')).then(t => {
      if (!t || typeof t.add !== 'function') return;
      tts = t;
      try { t.onLine(({ id }) => { const begin = starts.get(id); if (begin) begin(); }); } catch (err) { /* timers cover it */ }
      changed();
    }).catch(() => {});
    Promise.resolve(window.claude.use('dictation')).then(d => {
      if (!d || typeof d.start !== 'function') return;
      dictation = d;
      d.onPartial(({ text }) => { if (cur && !cur.closed) { cur.partial = String(text || ''); cur.emit(); } });
      d.onFinal(({ text }) => { if (cur && !cur.closed) { cur.finals = join(cur.finals, String(text || '').trim()); cur.partial = ''; cur.emit(); } });
      changed();
    }).catch(() => {});
  } catch (err) { /* stays on the browser's own speech */ }

  function speak(personId, text, handlers = {}) {
    const { onStart, onEnd, onWord } = handlers;
    const words = String(text || '').trim().slice(0, 1900);
    if (!tts || base.muted || !words) return base.speak(personId, text, handlers);
    const pick = VOICES[personId] || VOICES.wout;
    const id = 'line' + (++lineNo);
    let started = false, ended = false, tick = 0, word = 0, late = 0;
    const begin = () => {
      if (started || ended) return;
      started = true;
      clearTimeout(late);
      safe(onStart);
      tick = setInterval(() => safe(onWord, '', word++), WORD_MS);
    };
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(late); clearInterval(tick);
      starts.delete(id);
      speaking = Math.max(0, speaking - 1);
      safe(onEnd);
    };
    starts.set(id, begin);
    speaking++;
    late = setTimeout(begin, 1500);                         // in case no "line started" event comes
    let job;
    try { job = tts.add([{ text: words, voice: pick.voice, rate: pick.rate, id, language: 'en' }]); }
    catch (err) { job = Promise.reject(err); }
    return Promise.resolve(job).then(() => { begin(); end(); }, err => {
      if (err && err.code === 'not_granted') { tts = null; changed(); }
      end();
    });
  }

  function stop() {
    if (tts) { try { Promise.resolve(tts.stop()).catch(() => {}); } catch (err) { /* nothing was playing */ } }
    base.stop();
  }

  function dead() { return { stop: () => Promise.resolve(''), cancel() {} }; }

  function listen({ onPartial, onError } = {}) {
    // Where Claude does not offer listening (phones today), the browser's own speech-to-text is used.
    if (!dictation) { if (tts) { try { Promise.resolve(tts.stop()).catch(() => {}); } catch (err) { /* nothing was playing */ } } return base.listen({ onPartial, onError }); }
    stop();
    if (cur) cur.close();
    if (refused) return dead();
    micError = '';
    let last = '';
    const me = cur = {
      finals: '', partial: '', closed: false,
      emit() { const t = join(me.finals, me.partial).trim(); if (t !== last) { last = t; safe(onPartial, t); } },
      close() { me.closed = true; if (cur === me) cur = null; },
    };
    // Straight from the press, nothing awaited before it: Claude asks the viewer once.
    let job;
    try { job = dictation.start(); } catch (err) { job = Promise.reject(err); }
    Promise.resolve(job).catch(err => {
      if (me.closed) return;
      if (err && err.code === 'not_granted') { refused = true; micError = 'The microphone is not allowed here. You can type instead.'; }
      else micError = 'The microphone did not start. Tap the button to try again.';
      me.close();
      changed();
      safe(onError, micError);
    });
    return {
      async stop() {
        if (me.closed) return join(me.finals, me.partial).trim();
        try { await dictation.stop(); } catch (err) { /* it had already stopped */ }
        const heard = (me.finals || me.partial).trim();
        me.close();
        return heard;
      },
      cancel() { if (me.closed) return; me.close(); try { Promise.resolve(dictation.stop()).catch(() => {}); } catch (err) { /* ignore */ } },
    };
  }

  const listenReason = () => (dictation ? micError : base.listenReason);

  return {
    get canSpeak() { return !!tts || base.canSpeak; },
    get canListen() { return dictation ? !refused : base.canListen; },
    get retryListen() { return dictation ? false : base.retryListen; },
    get muted() { return base.muted; },
    get usesOnlineVoice() { return false; },
    get speaking() { return speaking > 0 || base.speaking; },
    get reason() { return listenReason() || base.speakReason; },
    get speakReason() { return tts ? '' : base.speakReason; },
    get listenReason() { return listenReason(); },
    get debug() { return Object.assign({}, base.debug, { claudeVoice: !!tts, claudeDictation: !!dictation }); },
    get privacyNote() { return tts || dictation ? 'Here, Claude speaks the replies where it can. Otherwise your browser speaks and listens.' : base.privacyNote; },
    unlock() { if (!tts) base.unlock(); },
    speak, stop, listen,
    setMuted(value) { if (value) stop(); base.setMuted(value); changed(); },
    describe: id => (tts ? `Claude voice (${(VOICES[id] || VOICES.wout).voice})` : base.describe(id)),
    onChange(fn) { listeners.add(fn); const off = base.onChange(fn); return () => { listeners.delete(fn); if (typeof off === 'function') off(); }; },
  };
}

// A step-by-step microphone check for the settings sheet. It talks to the browser's speech-to-text
// directly, not through voice.js, so its result shows what the phone itself does: does it hear the
// first time, does it still hear after the page has spoken, and does the raw microphone give sound.
//
//   initMicTest(container, { voice })     builds the button and the result lines inside container
//
// Each step starts from its own tap, because phones only start the microphone or a voice from a tap.
// SAFETY: what was heard is shown with textContent only and is not kept or sent anywhere.

const LISTEN_MS = 5000;

export function initMicTest(box, { voice } = {}) {
  if (!box) return;
  const w = window;
  const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
  const synth = w.speechSynthesis;
  const session = w.navigator && w.navigator.audioSession;

  const button = document.createElement('button');
  button.type = 'button'; button.className = 'btn';
  const say = document.createElement('p'); say.className = 'soft';
  const out = document.createElement('p'); out.className = 'soft'; out.style.whiteSpace = 'pre-line';
  box.append(button, say, out);

  const lines = [];
  const show = () => { out.textContent = lines.join('\n'); };
  const quiet = () => { try { if (voice) voice.stop(); } catch (err) { /* nothing was playing */ } };

  function listenOnce(label, type) {
    return new Promise(resolve => {
      if (!Rec) { lines.push(`${label}: this browser has no speech-to-text`); return resolve(); }
      const t0 = Date.now(), ev = [];
      let text = '', done = false, r;
      const mark = name => ev.push(name + '@' + (Date.now() - t0));
      const end = () => {
        if (done) return; done = true;
        clearTimeout(stopAt); clearTimeout(giveUp);
        lines.push(`${label}: ${text ? 'HEARD "' + text.slice(0, 60) + '"' : 'HEARD NOTHING'}${type ? ' (sound mode ' + type + ')' : ''}\n   ${ev.join(' ') || 'no events'}`);
        resolve();
      };
      if (type && session) { try { session.type = type; } catch (err) { mark('modefail'); } }
      try {
        r = new Rec();
        r.lang = 'en-US'; r.continuous = false; r.interimResults = true;
        r.onstart = () => mark('start');
        r.onaudiostart = () => mark('sound');
        r.onspeechstart = () => mark('voice');
        r.onresult = e => {
          let s = '';
          for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript;
          text = s.trim(); mark('words');
          say.textContent = 'Hearing: ' + text.slice(0, 80);
        };
        r.onerror = e => mark('error:' + String((e && e.error) || '?').slice(0, 24));
        r.onend = () => { mark('end'); end(); };
        r.start();
      } catch (err) { mark('threw:' + String((err && err.name) || '?').slice(0, 24)); return end(); }
      const stopAt = setTimeout(() => { try { r.stop(); } catch (err) { /* already over */ } }, LISTEN_MS);
      const giveUp = setTimeout(() => { mark('noend'); try { r.abort(); } catch (err) { /* ignore */ } end(); }, LISTEN_MS + 2500);
    });
  }

  function speakOnce() {
    return new Promise(resolve => {
      if (!synth || !w.SpeechSynthesisUtterance) { lines.push('Voice: this browser cannot speak'); return resolve(); }
      const t0 = Date.now(); let done = false, began = -1;
      const end = how => { if (done) return; done = true; clearTimeout(giveUp); lines.push(`Voice: ${how}; began ${began} ms; took ${Date.now() - t0} ms`); resolve(); };
      const giveUp = setTimeout(() => end('never finished'), 9000);
      try {
        const u = new w.SpeechSynthesisUtterance('This is the office speaking. One, two, three.');
        u.lang = 'en-US';
        u.onstart = () => { began = Date.now() - t0; };
        u.onend = () => end('spoke');
        u.onerror = e => end('error ' + String((e && e.error) || '?').slice(0, 24));
        synth.speak(u);
      } catch (err) { end('threw'); }
    });
  }

  async function rawMic() {
    const md = w.navigator && w.navigator.mediaDevices;
    const AC = w.AudioContext || w.webkitAudioContext;
    if (!md || !md.getUserMedia || !AC) { lines.push('Raw microphone: not offered'); return; }
    let stream, ctx;
    try {
      stream = await md.getUserMedia({ audio: true });
      ctx = new AC();
      try { await ctx.resume(); } catch (err) { /* stays as it is */ }
      const an = ctx.createAnalyser(); an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      let peak = 0;
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        an.getByteTimeDomainData(buf);
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
        await new Promise(r => setTimeout(r, 50));
      }
      lines.push(`Raw microphone: loudest ${Math.round(peak / 1.28)} of 100 (${peak > 6 ? 'it hears sound' : 'silent'})`);
    } catch (err) {
      lines.push('Raw microphone: ' + String((err && err.name) || 'failed').slice(0, 30));
    } finally {
      try { if (stream) stream.getTracks().forEach(t => t.stop()); } catch (err) { /* ignore */ }
      try { if (ctx) ctx.close(); } catch (err) { /* ignore */ }
    }
  }

  // ---------- Three ways to keep the microphone alive after the page has spoken ----------
  // On the owner's iPhone the plain test showed: once the page has spoken, speech-to-text and the
  // raw microphone both get silence. Each way below is tried on a freshly loaded page (the
  // microphone only recovers on a reload); results are kept for this tab so one picture shows all.
  const KEY = 'ai-office.mictest';
  const saved = () => {
    try { const v = JSON.parse(w.sessionStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(-12).map(x => x.slice(0, 400)) : []; }
    catch (err) { return []; }
  };
  const keep = line => { try { const all = saved(); all.push(String(line).slice(0, 400)); w.sessionStorage.setItem(KEY, JSON.stringify(all.slice(-12))); } catch (err) { /* shown anyway */ } };
  const setMode = type => { try { if (session) session.type = type; return session ? session.type : 'none'; } catch (err) { return 'failed'; } };
  let stream = null;
  async function openMic() {
    try { stream = await w.navigator.mediaDevices.getUserMedia({ audio: true }); lines.push('Microphone held open: yes'); }
    catch (err) { lines.push('Microphone held open: ' + String((err && err.name) || 'failed').slice(0, 30)); }
  }
  const closeMic = () => { try { if (stream) stream.getTracks().forEach(t => t.stop()); } catch (err) { /* ignore */ } stream = null; };

  const SAY = 'say "one two three four five" now';
  const WAYS = {
    A: { name: 'A, microphone mode set before anything', prepare: async () => { lines.push('Mode set: ' + setMode('play-and-record')); }, before: async () => {} },
    B: { name: 'B, microphone held open throughout', prepare: openMic, before: async () => {} },
    C: { name: 'C, voice told to let go afterwards', prepare: async () => { lines.push('Nothing to prepare'); }, before: async () => { try { synth.cancel(); } catch (err) { /* ignore */ } lines.push('Let go, mode: ' + setMode('play-and-record')); } },
  };
  let way = null, at = -1, running = false;
  const stepsFor = k => [
    { label: 'Step 1 of 4: tap to prepare', busy: 'Preparing', run: () => WAYS[k].prepare() },
    { label: 'Step 2 of 4: tap, then count out loud', busy: 'Listening for 5 seconds: ' + SAY, run: () => listenOnce('First listen', '') },
    { label: 'Step 3 of 4: tap to hear a voice', busy: 'You should hear a voice now', run: speakOnce },
    { label: 'Step 4 of 4: tap, then count out loud again', busy: 'Listening for 5 seconds: ' + SAY, run: async () => { WAYS[k].before(); await listenOnce('Listen after the voice', ''); } },
  ];

  const picks = document.createElement('div');
  const pickButtons = Object.keys(WAYS).map(k => {
    const bn = document.createElement('button');
    bn.type = 'button'; bn.className = 'btn'; bn.textContent = 'Test ' + k;
    bn.addEventListener('click', () => { if (running) return; quiet(); closeMic(); way = k; at = -1; lines.length = 0; lines.push('Test ' + WAYS[k].name); render(); });
    picks.appendChild(bn);
    return bn;
  });
  box.insertBefore(picks, button);
  const history = document.createElement('p'); history.className = 'soft'; history.style.whiteSpace = 'pre-line';
  box.appendChild(history);

  function render() {
    const steps = way ? stepsFor(way) : [];
    const finished = way && at >= steps.length - 1;
    button.hidden = !way || finished;
    button.disabled = running;
    if (way && !finished) button.textContent = running ? 'Working' : steps[at + 1].label;
    for (const bn of pickButtons) bn.disabled = running;
    if (!running) say.textContent = !way ? 'Three tests: A, B and C. Reload the page before each one, then tap its button and follow the steps. After the third, send a picture of the results.'
      : finished ? 'Done. Now reload the page and run the next test. After all three, send a picture.' : '';
    show();
    const past = saved();
    history.textContent = past.length ? 'Results so far:\n' + past.join('\n') : '';
  }
  button.addEventListener('click', () => {
    if (running || !way) return;
    const steps = stepsFor(way);
    at++; running = true;
    say.textContent = steps[at].busy;
    render();
    Promise.resolve().then(steps[at].run).catch(() => { lines.push('A step failed unexpectedly'); }).then(() => {
      running = false;
      if (at >= steps.length - 1) {
        closeMic();
        const last = lines[lines.length - 1] || '';
        keep(`${way}: ${/HEARD "/.test(last) ? 'WORKS, heard after the voice' : 'no, nothing after the voice'} | first: ${lines.some(l => /^First listen: HEARD "/.test(l)) ? 'heard' : 'NOT heard'} | ${last.split('\n')[1] || ''}`.trim());
      }
      render();
    });
  });
  render();
}

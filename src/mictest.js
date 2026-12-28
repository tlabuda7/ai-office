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

  const SAY = 'say "one two three four five" now';
  const steps = [
    { label: 'Step 1 of 5: tap, then count out loud', busy: 'Listening for 5 seconds: ' + SAY, run: () => listenOnce('1 First listen', '') },
    { label: 'Step 2 of 5: tap to hear a voice', busy: 'You should hear a voice now', run: speakOnce },
    { label: 'Step 3 of 5: tap, then count out loud again', busy: 'Listening for 5 seconds: ' + SAY, run: () => listenOnce('3 Listen after the voice', '') },
    { label: 'Step 4 of 5: tap, then count out loud once more', busy: 'Listening for 5 seconds: ' + SAY, run: () => listenOnce('4 Listen, microphone mode forced', session ? 'play-and-record' : '') },
    { label: 'Step 5 of 5: tap, then keep talking', busy: 'Measuring the microphone for 3 seconds: keep talking', run: rawMic },
  ];
  let at = -1, running = false;
  const idle = () => {
    button.disabled = false;
    button.textContent = at < 0 ? 'Test the microphone' : at >= steps.length - 1 ? 'Test again' : steps[at + 1].label;
    say.textContent = at >= steps.length - 1 ? 'Done. Send a picture of the lines below.' : at < 0 ? 'Five short steps, about half a minute. Each one starts when you tap.' : '';
  };
  button.addEventListener('click', () => {
    if (running) return;
    if (at >= steps.length - 1) { at = -1; lines.length = 0; show(); idle(); return; }
    if (at < 0) { quiet(); lines.length = 0; lines.push(`Sound mode control: ${session ? 'yes, now ' + session.type : 'no'}`); }
    at++; running = true;
    const step = steps[at];
    button.disabled = true; button.textContent = 'Working'; say.textContent = step.busy;
    Promise.resolve().then(step.run).catch(() => { lines.push('Step ' + (at + 1) + ': failed unexpectedly'); }).then(() => { running = false; show(); idle(); });
  });
  idle();
}

// The director: the small office life of the three people, and what happens when the viewer
// talks to one of them. It only decides who does what and when; characters.js does the moving.
//
//   const director = createDirector({ cast, L })      cast is what buildCharacters() returned
//
//   director.update(t, dt)      call every frame, before cast.update
//   director.engage(id)         the viewer tapped this person: they stop where they are and attend
//                               to the viewer. Safe to call twice. main.js select(person) must be
//                               called as well: it is what tells the person where the camera is.
//   director.release(id)        the conversation is over: after a short beat they go back to work
//   director.setMood(id, mood)  'listening' | 'thinking' | 'talking' | null: body language
//   director.activityOf(id)     plain words for what they are doing, or were doing just before
//                               being engaged: "typing at her desk", "getting water at the cooler"
//   director.on('say', fn)      fn({ id, text, seconds }) when someone says a line to a colleague
//                               during a chat. Returns a function that removes the listener.
//   director.setPaused(bool)    freeze or resume the routine (people who are released still go
//                               back to their desks). The routine also pauses while the tab is hidden.
//   director.paused             true while frozen by setPaused
//   director.debug()            a snapshot for tests: [{ id, act, text, engaged }]
//   director.play(what, id, otherId)   start one thing now (tests and demos), see play() below
//
// The routine: everyone mostly types at their desk. Every 10 to 20 seconds one person who is at
// their desk starts something else: water at the cooler, a look out of the window or at the task
// board, a stretch or a moment of thought in their chair, or a short chat with a colleague at the cooler or on the rug. Each place takes
// one person at a time (a chat takes two), so nobody queues or collides.
//
// URL parameter: routine=fast makes things start about five times sooner and shortens the stays;
// routine=off starts paused.

// ---------- What they say to each other ----------
// A chat is a list of [speaker, line]: 0 is the one who started it, 1 the colleague. `pair` names
// who it is written for (first = speaker 0); chats without a pair suit anyone. Fixed text only: no
// model is involved. Wout plans and keeps things calm, Jess is quick and direct, Enow is careful
// and curious. The office makes a piano learning app.
const CHATS = [
  { pair: ['wout', 'jess'], lines: [[0, 'How is the metronome behaving today?'], [1, 'It drifts after two minutes. I think I know why.'], [0, 'Good. Tell me when you are sure, not before.'], [1, 'Give me an hour.']] },
  { pair: ['wout', 'jess'], lines: [[0, 'I moved the beta invites to next week.'], [1, 'Thank you. This week was never going to work.'], [0, 'I know. I can read a board.']] },
  { pair: ['wout', 'enow'], lines: [[0, 'The latency test, is it honest yet?'], [1, 'Honest, yes. Flattering, no.'], [0, 'I prefer honest.'], [1, 'Then you will like the numbers. Mostly.']] },
  { pair: ['wout', 'enow'], lines: [[0, 'Do you need anything from me today?'], [1, 'Ten quiet minutes and a second opinion on the lesson order.'], [0, 'You can have both after lunch.']] },
  { pair: ['wout', 'enow'], lines: [[0, 'I am trying to drink more water and less coffee.'], [1, 'How is that going?'], [0, 'This is my third coffee.']] },
  { pair: ['jess', 'wout'], lines: [[0, 'Quick one. Can I drop the old chord screen?'], [1, 'Does anyone still use it?'], [0, 'Only me, by accident.'], [1, 'Then yes. Drop it.']] },
  { pair: ['jess', 'wout'], lines: [[0, 'The pricing page reads well now.'], [1, 'It took me four tries.'], [0, 'It shows. In a good way.']] },
  { pair: ['jess', 'enow'], lines: [[0, 'Your sheet music import ate my test file.'], [1, 'Which one?'], [0, 'The waltz with the odd repeats.'], [1, 'Ah. The repeats. Send it over, I will look.']] },
  { pair: ['jess', 'enow'], lines: [[0, 'Left hand mode is nearly there.'], [1, 'Nearly there, or nearly nearly there?'], [0, 'One nearly. I promise.']] },
  { pair: ['jess', 'enow'], lines: [[0, 'I ran along the river this morning.'], [1, 'Before work? Voluntarily?'], [0, 'It clears my head.'], [1, 'I clear mine with breakfast.']] },
  { pair: ['enow', 'jess'], lines: [[0, 'Can I borrow your ears for a second?'], [1, 'Sure. What am I listening for?'], [0, 'A click, right at the end of each note.'], [1, 'Play it at my desk later. I will find it.']] },
  { pair: ['enow', 'jess'], lines: [[0, 'I finally read your notes on the chord trainer.'], [1, 'All of them?'], [0, 'All of them. The last page is the best one.'], [1, 'Nobody ever gets to the last page.']] },
  { pair: ['enow', 'wout'], lines: [[0, 'The scale lessons are done. All five.'], [1, 'Done done?'], [0, 'Done, tested, and written down.'], [1, 'Then I am moving the card myself. With pleasure.']] },
  { pair: ['enow', 'wout'], lines: [[0, 'My sister asked what we do here all day.'], [1, 'What did you tell her?'], [0, 'That we teach pianos to be patient.'], [1, 'That is better than our real slogan.']] },
  { lines: [[0, 'Is the cat allowed on the keyboard?'], [1, 'The cat decides what the cat is allowed.'], [0, 'Fair enough.']] },
  { lines: [[0, 'Do you ever feel like someone is watching us from above?'], [1, 'All the time. I just try to look busy.'], [0, 'Same.']] },
  { lines: [[0, 'The light in here is nice at this hour.'], [1, 'It is. Shame about the screens.']] },
  { lines: [[0, 'Lunch from the noodle place later?'], [1, 'Yes. I was hoping somebody would say that.']] },
  { lines: [[0, 'I think the plant by the door grew again.'], [1, 'It is the only one of us that gets enough sun.']] },
  { lines: [[0, 'How is your day going?'], [1, 'Slowly, but in the right direction.'], [0, 'That is the good kind of slow.']] },
  { lines: [[0, 'I had a tune stuck in my head all morning.'], [1, 'One of ours?'], [0, 'Lesson three. It never leaves.'], [1, 'That means the lesson works.']] },
  { lines: [[0, 'Somebody left the window open again.'], [1, 'That was me. I like the street sounds.'], [0, 'So do I, until the scooters start.']] },
  { lines: [[0, 'Did you see the board? Three cards in Done.'], [1, 'I did. It is a good looking column.']] },
  { lines: [[0, 'I keep meaning to water the fig.'], [1, 'I did it yesterday.'], [0, 'Then it is twice as happy. Thank you.']] },
];

export function createDirector({ cast, L }) {
  const query = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('routine') : null;
  const FAST = query === 'fast' ? 5 : 1;          // how many times sooner things start
  const STAY = FAST > 1 ? 0.5 : 1;                // how long they stay, relative to normal
  let paused = query === 'off';
  let hidden = typeof document !== 'undefined' && document.hidden;
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { hidden = document.hidden; });

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const listeners = { say: [] };

  // One record per person. act is what they are in the middle of:
  //   desk | water | look | stretch | ponder | chat | leaving (a beat, then home) | return | beat | engaged
  const P = {};
  for (const person of cast.people) {
    const her = person.id === 'jess' ? 'her' : 'his';
    P[person.id] = { id: person.id, root: person.root, name: person.name, her, act: 'desk', step: 0, timer: 0, age: 0, engaged: false, chat: null, last: '', text: `typing at ${her} desk`, before: '', quiet: rand(0, 20) };
  }
  const everyone = Object.values(P);
  const spots = {};                                // spot name -> id of whoever has it
  let chat = null;                                 // the one conversation in progress, if any
  let nextIn = rand(3, 7) / FAST;
  const used = [];                                 // recent chats, so they do not repeat

  const take = (p, ...names) => { for (const n of names) spots[n] = p.id; };
  const free = p => { for (const n in spots) if (spots[n] === p.id) delete spots[n]; };
  // A place is free when nobody has it, and nobody who is talking with the viewer happens to be
  // standing right by it (they stop wherever they were, which can be a step short of a place).
  const inTheWay = n => everyone.some(p => p.engaged && !cast.info(p.id).seated && Math.hypot(p.root.position.x - L.spots[n].x, p.root.position.z - L.spots[n].z) < 0.9);
  const isFree = (...names) => names.every(n => !spots[n] && !inTheWay(n));
  const arrived = (p, state) => { const i = cast.info(p.id); return i.state === state && !i.busy; };
  const angle = (from, to) => Math.atan2(L.spots[to].x - L.spots[from].x, L.spots[to].z - L.spots[from].z);
  const start = (p, act, text) => { p.act = act; p.step = 0; p.age = 0; p.quiet = 0; p.text = text; if (act !== 'return' && act !== 'leaving') p.last = act; };

  function goHome(p) {
    free(p);
    cast.setMood(p.id, null);
    cast.setState(p.id, 'typing');
    start(p, 'return', cast.info(p.id).seated ? `typing at ${p.her} desk` : `walking back to ${p.her} desk`);
  }

  // ----- The things they do -----

  function startWater(p) {
    take(p, 'cooler');
    cast.setState(p.id, 'walking', { to: 'cooler', then: 'drinking', thenOpts: { faceAfter: 0.5 } });
    start(p, 'water', 'walking to the water cooler');
  }
  function startLook(p, where) {
    take(p, where);
    const window = where === 'window';
    cast.setState(p.id, 'walking', { to: where, then: 'looking', thenOpts: { variant: Math.random() < 0.5 ? 'back' : 'hips', headPitch: window ? 0.04 : -0.14 } });
    start(p, 'look', window ? 'walking over to the window' : 'walking over to the task board');
    p.where = where;
  }
  function startStretch(p) {
    if (cast.setState(p.id, 'stretching')) start(p, 'stretch', `having a stretch at ${p.her} desk`);
  }
  function startPonder(p) {
    cast.setMood(p.id, 'thinking');
    start(p, 'ponder', `thinking something over at ${p.her} desk`);
    p.timer = rand(4, 6.5);
  }
  function startChat(a, b, place) {
    const cooler = place === 'cooler', sa = cooler ? 'cooler' : 'middle', sb = cooler ? 'coolerLeft' : 'middle2';
    take(a, sa); take(b, sb);
    const options = CHATS.map((c, i) => i).filter(i => !used.includes(i) && (!CHATS[i].pair || (CHATS[i].pair[0] === a.id && CHATS[i].pair[1] === b.id)));
    const index = pick(options.length ? options : CHATS.map((c, i) => i).filter(i => !CHATS[i].pair));
    used.push(index);
    if (used.length > 12) used.shift();
    chat = { a, b, place, lines: CHATS[index].lines, i: 0, timer: 0, talking: false };
    a.chat = b.chat = chat;
    // The one who starts it gets water first when they meet at the cooler.
    cast.setState(b.id, 'walking', { to: sb, then: 'chatting', thenOpts: { faceY: angle(sb, sa) } });
    if (cooler) cast.setState(a.id, 'walking', { to: sa, then: 'drinking', thenOpts: { faceAfter: angle(sa, sb) } });
    else cast.setState(a.id, 'walking', { to: sa, then: 'chatting', thenOpts: { faceY: angle(sa, sb) } });
    start(a, 'chat', `walking over to chat with ${b.name}`);
    start(b, 'chat', `walking over to chat with ${a.name}`);
  }

  // End the conversation. `leaver` (if any) is busy with the viewer; the other one waits a
  // moment, then goes back to work.
  function endChat(leaver) {
    const c = chat;
    if (!c) return;
    chat = null;
    for (const p of [c.a, c.b]) {
      p.chat = null;
      cast.setMood(p.id, null);
      if (p === leaver || p.act !== 'chat') continue;
      start(p, 'leaving', p.text);
      p.timer = leaver ? 1.6 : p === c.a ? 0.9 : 1.7;
    }
  }

  function updateChat(c, dt) {
    const where = c.place === 'cooler' ? 'by the water cooler' : 'in the middle of the room';
    if (!c.talking) {
      // Wait until both have arrived (and the first one has a cup in hand).
      if (!arrived(c.a, c.place === 'cooler' ? 'drinking' : 'chatting') || !arrived(c.b, 'chatting')) return;
      c.talking = true;
      c.timer = c.place === 'cooler' ? 2.6 : 0.6;
      c.a.text = `chatting with ${c.b.name} ${where}`;
      c.b.text = `chatting with ${c.a.name} ${where}`;
      return;
    }
    c.timer -= dt;
    if (c.timer > 0) return;
    if (c.i >= c.lines.length) { endChat(null); return; }
    const [who, text] = c.lines[c.i++];
    const speaker = who === 0 ? c.a : c.b, other = who === 0 ? c.b : c.a;
    const seconds = Math.min(4.6, Math.max(1.7, 1.0 + text.split(' ').length * 0.3));
    cast.setMood(speaker.id, 'talking');
    cast.setMood(other.id, 'listening');
    for (const fn of listeners.say) fn({ id: speaker.id, text, seconds });
    c.timer = seconds + (c.i >= c.lines.length ? 0.9 : 0.45);
  }

  // One frame of one person's activity.
  function act(p, dt) {
    p.age += dt;
    // Something went wrong on the way (it should not): give up and go back to work.
    if (p.age > 75 && p.act !== 'desk' && p.act !== 'engaged') { if (p.chat) endChat(null); goHome(p); return; }
    if (p.act === 'water') {
      if (p.step === 0 && arrived(p, 'drinking')) { p.step = 1; p.timer = rand(7, 10) * STAY; p.text = 'getting water at the cooler'; }
      else if (p.step === 1 && (p.timer -= dt) <= 0) goHome(p);
    } else if (p.act === 'look') {
      if (p.step === 0 && arrived(p, 'looking')) { p.step = 1; p.timer = rand(6, 9) * STAY; p.text = p.where === 'window' ? 'looking out of the window' : 'looking at the task board'; }
      else if (p.step === 1 && (p.timer -= dt) <= 0) goHome(p);
    } else if (p.act === 'stretch') {
      if (cast.info(p.id).state !== 'stretching') start(p, 'desk', `typing at ${p.her} desk`);
    } else if (p.act === 'ponder') {
      if ((p.timer -= dt) <= 0) { cast.setMood(p.id, null); start(p, 'desk', `typing at ${p.her} desk`); }
    } else if (p.act === 'leaving') {
      if ((p.timer -= dt) <= 0) goHome(p);
    } else if (p.act === 'return') {
      const i = cast.info(p.id);
      if (i.seated && !i.busy && i.state === 'typing') start(p, 'desk', `typing at ${p.her} desk`);
      else if (i.seated) p.text = `sitting down at ${p.her} desk`;
    }
  }

  // Start something new for one of the people who are at their desks.
  function schedule() {
    const idle = everyone.filter(p => p.act === 'desk' && !p.engaged && arrived(p, 'typing'));
    if (!idle.length) return false;
    // Whoever has been at their desk longest goes first, most of the time.
    idle.sort((a, b) => b.quiet - a.quiet);
    const p = Math.random() < 0.7 ? idle[0] : pick(idle);
    const options = [];
    const add = (name, weight, run) => { if (p.last !== name || name === 'chat') options.push({ weight, run }); };
    if (isFree('cooler')) add('water', 3, () => startWater(p));
    if (isFree('window')) add('look', 2, () => startLook(p, 'window'));
    if (isFree('board')) add('look', 2, () => startLook(p, 'board'));
    add('stretch', 2.5, () => startStretch(p));
    add('ponder', 2.5, () => startPonder(p));
    const others = idle.filter(o => o !== p);
    if (others.length && !chat) {
      if (isFree('cooler', 'coolerLeft')) add('chat', 3, () => startChat(p, pick(others), 'cooler'));
      if (isFree('middle', 'middle2')) add('chat', 2.5, () => startChat(p, pick(others), 'middle'));
    }
    if (!options.length) return false;
    let r = Math.random() * options.reduce((sum, o) => sum + o.weight, 0);
    for (const o of options) if ((r -= o.weight) <= 0) { o.run(); return true; }
    options[options.length - 1].run();
    return true;
  }

  function update(t, dt) {
    // People the viewer let go always finish their beat and walk back, even while frozen.
    for (const p of everyone) if (p.act === 'beat' && (p.timer -= dt) <= 0) goHome(p);
    const frozen = paused || hidden;
    for (const p of everyone) {
      if (p.act === 'desk') p.quiet += dt;
      else if (p.act === 'return' || !frozen) act(p, dt);
    }
    if (frozen) return;
    if (chat) updateChat(chat, dt);
    if ((nextIn -= dt) <= 0) nextIn = schedule() ? rand(10, 20) / FAST : 2 / FAST;
  }

  function engage(id) {
    const p = P[id];
    if (!p || p.engaged) return;
    p.before = p.text;
    if (p.chat) endChat(p);
    // They keep the place they have (or were walking to) while they talk with the viewer, so
    // nobody else is sent to stand on the same spot. goHome() gives it up after release().
    p.engaged = true;
    p.act = 'engaged';
    cast.setMood(id, null);
    cast.engage(id);
  }

  function release(id) {
    const p = P[id];
    if (!p || !p.engaged) return;
    p.engaged = false;
    cast.release(id);
    p.act = 'beat';
    p.timer = 1.2;
    p.age = 0;
    p.text = p.before;
  }

  // Start one thing now, for tests and demos. what: 'water' | 'window' | 'board' | 'stretch' | 'ponder' |
  // 'chat-cooler' | 'chat-middle' (these two need otherId). Only people at their desks can start.
  function play(what, id, otherId) {
    const p = P[id], q = P[otherId], ready = x => x && x.act === 'desk' && !x.engaged && arrived(x, 'typing');
    if (!ready(p)) return false;
    if (what === 'water' && isFree('cooler')) startWater(p);
    else if ((what === 'window' || what === 'board') && isFree(what)) startLook(p, what);
    else if (what === 'stretch') startStretch(p);
    else if (what === 'ponder') startPonder(p);
    else if (what === 'chat-cooler' && ready(q) && q !== p && !chat && isFree('cooler', 'coolerLeft')) startChat(p, q, 'cooler');
    else if (what === 'chat-middle' && ready(q) && q !== p && !chat && isFree('middle', 'middle2')) startChat(p, q, 'middle');
    else return false;
    return true;
  }

  const MOODS = ['listening', 'thinking', 'talking'];
  return {
    update, engage, release, play,
    setMood(id, mood) { if (P[id]) cast.setMood(id, MOODS.includes(mood) ? mood : null); },
    activityOf(id) { const p = P[id]; return p ? (p.engaged ? p.before : p.text) : ''; },
    on(event, fn) {
      if (!listeners[event] || typeof fn !== 'function') return () => {};
      listeners[event].push(fn);
      return () => { const i = listeners[event].indexOf(fn); if (i >= 0) listeners[event].splice(i, 1); };
    },
    setPaused(value) { paused = !!value; },
    get paused() { return paused; },
    debug() { return everyone.map(p => ({ id: p.id, act: p.act, text: p.text, engaged: p.engaged })); },
  };
}

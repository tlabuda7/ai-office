// The scripted engine: in-character answers without any model. Used until a local model is
// ready, and on devices that cannot run one, so the office is never mute.
//
//   createScripted({ random } = {}) -> scripted
//   scripted.reply(personId, userText, { activity, brain } = {}) -> string
//       activity: what the person was doing ("typing at her desk"), from director.activityOf
//       brain:    'none'         no model yet; fallbacks say how to get one (default)
//                 'busy'         a model is downloading or loading
//                 'unsupported'  this device cannot run a model
//                 'ready'        a model is running (used by the fake engine): fallbacks are
//                                plain small talk and never mention a download
//   scripted.intentOf(userText) -> the name of the matched intent (for tests)
//   scripted.sure(userText) -> true for short questions the script answers better than a small
//       model (sums, date, weather, news, who are you, who are the others)
//   solveMath(text) -> { say, value } | null      exported for tests; a tiny safe parser, no eval
//
// A person never says the same line twice in a row: lines are dealt from a shuffled bag per
// person and intent, and a line equal to that person's previous one is skipped.

// ---------- Lines. w = Wout, j = Jess, e = Enow. {a} is the activity, in the first person. ----------

const LINES = {
  greeting: {
    w: ['Hello up there. Everything is in order down here, more or less.', 'Good day. I am listening.', 'Ah, there you are. What is on the agenda?', 'Hello. You have my full attention, which is rare before coffee.'],
    j: ['Hey! Good timing, I needed a break from this screen.', 'Hi up there! What do you need?', 'Oh hey. Go on, I am all ears.', 'Hello! Quick question or long one? Either is fine.'],
    e: ['Hello, and welcome. It is good to see you up there.', 'Good day to you. How can I help?', 'Ah, hello. I was hoping you would stop by.', 'Hello. Please, take your time, I am here.'],
  },
  how: {
    w: ['I am well, thank you. Nothing is on fire, which is my main measure.', 'Fine, thank you. The list is shorter than this morning.', 'Quite well. Calm office, calm manager.', 'Good, thank you. And you, up there?'],
    j: ['Good! Busy, but the fun kind.', 'Pretty good, yeah. Today is going my way.', 'All good here. A bit over-caffeinated, honestly.', 'Great, thanks. Ask me again after this bug.'],
    e: ['I am well, thank you for asking. A steady day.', 'Very well, thank you. The work is going at a kind pace.', 'I am fine, truly. And how are you keeping?', 'Doing well. Wout has not added to my list yet, so I am happy.'],
  },
  doing: {
    w: ['Just now? I was {a}. All part of the plan.', 'I was {a}. Next step is whatever you need.', 'Before you called, I was {a}. It can wait.', 'I was {a}. Somebody has to.'],
    j: ['I was {a}. Happy to drop it, to be honest.', 'Right now? I was {a}. What do you need?', 'I was {a}, and thinking about a shortcut for it.', 'Oh, I was {a}. Nothing that cannot wait a minute.'],
    e: ['I was {a}. It is a good moment for a pause.', 'Just before you spoke, I was {a}. Nothing urgent.', 'I was {a}, quite peacefully. How can I help?', 'I was {a}. I like to do one thing at a time.'],
  },
  doingPlain: {
    w: ['Keeping things in order. It is mostly lists and patience.', 'The usual. Planning the next step and guarding the task board.', 'Managing, in the literal sense. It is quieter than it sounds.'],
    j: ['Building things, breaking things, fixing them again. A normal day.', 'Chasing a bug. I think I am close.', 'A bit of everything. Mostly typing fast and hoping.'],
    e: ['Working through my list, one careful step at a time.', 'Checking some work twice. The second look is where mistakes hide.', 'Quiet work at my desk. It suits me.'],
  },
  // "What are you working on?" The office makes a piano learning app; the tasks are the cards
  // on the board in office.js (SAMPLE_CARDS) and match the chats in director.js.
  work: {
    w: ['We make an app that teaches people the piano. My part this week is planning the beta invites. The pricing page is done.', 'The beta invites. Who gets one, and when. I moved them to next week, and the board agrees with me.', 'I keep the task board honest. Three cards to do, two in progress, and nobody is panicking.', 'A piano learning app, one card at a time. Mine says plan the beta invites.'],
    j: ['The metronome in our piano app. It drifts after two minutes, and I think I know why.', 'Left hand mode for the piano app. Nearly there. One nearly, I promise.', 'A latency test for the MIDI keyboard. You press a key, the sound should not think about it first.', 'Metronome drift, then left hand mode. I picked the two cards with the most swearing in them.'],
    e: ['Sheet music import, for our piano app. A waltz with odd repeats is teaching me humility.', 'I am teaching our app to read sheet music. The notes are easy. The repeats are not.', 'Sheet music import now, and the chord trainer levels after that. The scale lessons are done and checked twice.', 'We make an app for learning the piano. My card on the board says sheet music import.'],
  },
  who: {
    w: ['I am Wout, the general manager. I keep the lists, the plan and the peace.', 'Wout. I manage this office, which mostly means asking what the next step is.', 'My name is Wout. I organise things here, and I answer to you.'],
    j: ['I am Jess, one of the engineers. I build things fast and fix them faster.', 'Jess! Engineer. If there is a shortcut, I will find it.', 'I am Jess. I do the engineering, and most of the talking.'],
    e: ['I am Enow, an engineer here. I like to understand why a thing works before I trust it.', 'My name is Enow. I build things carefully, and I check them twice.', 'Enow, engineer. I am the patient one, if you ask the others.'],
  },
  others: {
    w: ['There are three of us. Jess is fast, Enow is thorough, and I keep the list.', 'Jess and Enow are the engineers. One sprints, one measures. It works well.', 'My colleagues are Jess and Enow. Good people, both. Do not tell them I said so.'],
    j: ['There is Wout, who runs the place with a list for everything, and Enow, who catches what I miss.', 'Wout is the boss, calm as a pond. Enow is the careful one. I am the fast one.', 'Three of us. Wout plans, Enow checks, and I just get on with it.'],
    e: ['We are three. Wout keeps us organised, and Jess keeps us moving. I try to keep us correct.', 'Wout is our manager, steady and fair. Jess is quick and fun to work with.', 'There is Wout and there is Jess. Between his lists and her speed, I am well looked after.'],
  },
  aboutWout: {
    j: ['Wout? Calm as anything, and he has a list for everything. He is good value.', 'He is a good boss. Never panics. Asks "what is the next step" about nine times a day.', 'Wout keeps us on track. I tease him about the lists, but they work.'],
    e: ['Wout is steady and fair. When he asks a question, it is usually the right one.', 'He is a good manager. He listens first, which is rarer than it should be.', 'Wout keeps the plan clear for us. His jokes are so dry you may miss them.'],
  },
  aboutJess: {
    w: ['Jess is fast and direct. I have learned to ask her for the short version, and I get it.', 'Jess. Very quick, very capable. Sometimes ahead of the plan, which I can live with.', 'She finds shortcuts I did not know existed. Most of them are even allowed.'],
    e: ['Jess is quick and bright, and good company. Now and then I ask her to slow down, kindly.', 'She is the fastest of us. I catch the small things she runs past, and she does not mind.', 'Jess makes the hard parts look easy. I admire that, quietly.'],
  },
  aboutEnow: {
    w: ['Enow is careful and kind. If he says something is wrong, it is wrong.', 'Enow. Precise, patient, and funnier than he lets on.', 'He checks everything twice. It has saved us more than once.'],
    j: ['Enow is the best. He spots what I miss and never makes a fuss about it.', 'He is the careful one. Explains the why, every time. It is rubbing off on me.', 'Enow? Lovely, and sneaky funny. You have to listen for it.'],
  },
  where: {
    w: ['We are in a small office on a back street in Tokyo. You are the one looking down at us. I try to look busy.', 'This is our office, and you watch it from above. I find it keeps us honest.', 'A small room, three desks, one plan. And you, up there.'],
    j: ['Tiny office, Tokyo back street. You are the giant in the sky, no offence.', 'We are the little people in your diorama. It is a pretty good gig.', 'Right here in the office. I can tell when you are watching, you know.'],
    e: ['We are in our little office in Tokyo, and you are watching from above. It is a comfort, actually.', 'This is a small office on a quiet street. You look in on us, and we answer to you.', 'Here, at work. I do not know your name, but I know you are the one we answer to.'],
  },
  owner: {
    w: ['I do not know your name, and I will not guess. You are the one who watches from above, and I report to you.', 'You are the owner, up there. That is all I know, and it is enough to work with.', 'No name on file for you, I am afraid. I only know you look in on us.'],
    j: ['No idea what your name is, sorry! To me you are the giant in the sky.', 'You are the one watching from up there. That makes you the boss of the boss.', 'I do not know your name. I just know when you are looking, I type faster.'],
    e: ['I do not know your name, and it would be rude to invent one. I know you watch over us, and that we answer to you.', 'You are the one who looks in from above. I am glad of it, truly.', 'I cannot see you, but I know you are there. Your name, I am afraid, I was never told.'],
  },
  abilities: {
    w: ['What I can do: talk things through, tell you about the office, and do small sums. For more, I need the bigger brain from the settings in the corner.', 'I can chat, report on the team, and add up numbers. One step at a time.', 'Ask me about the office, my colleagues, or a quick sum. Try me.'],
    j: ['I can chat, tell you what we are up to, crack a joke, and do quick maths. Try me!', 'Small talk, office gossip, sums. For proper thinking, grab the bigger brain from the settings in the corner.', 'Ask me what I am doing, who the others are, or what twelve times seven is. Go on.'],
    e: ['I can keep you company, tell you about our work, and do simple arithmetic carefully. With the bigger brain from the settings, I can do rather more.', 'I am good for a chat, a small sum, and an honest answer about what I do not know.', 'You may ask about the office, my colleagues, or a little sum. I will do my best.'],
  },
  brain: {
    none: {
      w: ['To be clear: right now I work from a short script. The bigger brain is a download in the settings, in the corner.', 'I am running on notes at the moment. Download the bigger brain from the settings and I can think properly.'],
      j: ['Honestly? I am on autopilot right now. Grab the bigger brain from the settings in the corner and I get a lot sharper.', 'Right now I am a few lines of script. The proper brain is one download away, in the settings.'],
      e: ['I should be honest: I am answering from a small script for now. The bigger brain can be downloaded from the settings in the corner.', 'At the moment I only have a few prepared answers. With the download in the settings, I can think for myself.'],
    },
    busy: {
      w: ['The bigger brain is on its way. Until it lands, you get my short notes.', 'It is still loading. Patience, it is on the list.'],
      j: ['My bigger brain is still loading. Nearly there, I think.', 'Download is still going. I can feel it getting closer.'],
      e: ['My bigger brain is still arriving. I will be more useful in a moment.', 'It is loading as we speak. Thank you for your patience.'],
    },
    unsupported: {
      w: ['This device cannot run my bigger brain, so I work from short notes. I keep them tidy.', 'No bigger brain on this device, I am afraid. A recent phone or computer can run it.'],
      j: ['This device cannot run my bigger brain, so you get the short version of me. Still fun, I hope.', 'No big brain here, sorry. It needs a newer browser or device.'],
      e: ['I am afraid this device cannot run my bigger brain. I will do my best with what I have.', 'My fuller mind needs a newer device or browser. For now you have my prepared answers, given with care.'],
    },
    ready: {
      w: ['I run on a small model, right here on your device. Nothing leaves the room.', 'A small brain, but my own, and it runs on this device.'],
      j: ['I am a small model running right on your device. No cloud, nothing leaves the room.', 'Tiny brain, big attitude. It all runs on your device.'],
      e: ['I am a small model that runs on this very device. I will not know everything, and I will say so.', 'My mind is small and it lives on your device. I try to use it carefully.'],
    },
  },
  weather: {
    w: ['The weather, I cannot see it from in here. Tell me what it is doing and I will plan around it.', 'I have no window to your sky, only ours. What is it like out there?', 'No forecast from me, I am afraid. I only know it never rains on my desk.'],
    j: ['No clue, sorry. I cannot see outside this room. Is it nice?', 'I cannot check the weather from in here. Stick your head out a window and tell me.', 'Not a thing I can know. My guess is it is always the same in a diorama.'],
    e: ['I am afraid I cannot know the weather. I have no way to look outside. If you tell me, I will happily talk about it.', 'I cannot see your sky from here. Is it kind today?', 'That I cannot tell you honestly. In here it is always a mild office afternoon.'],
  },
  date: {
    w: ['The date, I cannot know it. Nobody gave me a calendar. Tell me and I will note it.', 'I have no clock I can trust in here. What time do you have?', 'That is outside my reach. In this office it is always a working day.'],
    j: ['No idea, I do not have a clock in here. Your phone knows, though.', 'Cannot tell you, sorry. Time is a bit of a blur in a diorama.', 'I honestly do not know. Tell me and I will act like I knew.'],
    e: ['I am afraid I have no calendar or clock in here. If you tell me the day, I will gladly work from that.', 'I cannot know the date or time by myself. May I ask you instead?', 'That is beyond what I can see. For me it is simply now.'],
  },
  news: {
    w: ['The news, I cannot follow it from in here. I can report on this office, which is calmer.', 'I have no line to the outside world. Tell me what happened and I will take notes.', 'No news reaches this desk. Here, the headline is that the list got shorter.'],
    j: ['No idea, honestly. I cannot see outside this room. Tell me and I will have opinions.', 'I cannot look anything up from here. What happened?', 'Nope, no news feed in the diorama. Fill me in!'],
    e: ['I am afraid I cannot follow the news. I have no connection to the outside. I would be glad to hear it from you.', 'That I cannot know, honestly. I can only tell you the news from this room.', 'I have no way to check. If you tell me, I will listen properly.'],
  },
  joke: {
    w: ['I made a list of all my jokes. It was a short meeting.', 'Why did the manager bring a ladder? To review the high level plan.', 'I told Jess I would be brief. She timed me. It was not brief.', 'My humour is like my filing. Dry, and in order.'],
    j: ['Why do engineers mix up Halloween and Christmas? Because thirty-one in base eight is twenty-five in base ten. Trust me, it is funny.', 'I would tell you a joke about my bug, but it only works on my machine.', 'There are two hard things in my job. Naming things, and counting, and naming things.', 'I told Wout a joke once. He added it to the agenda.'],
    e: ['I asked the water cooler for advice. It said, stay cool. I walked into that one.', 'I checked my joke twice, as I do with everything. It is still not ready.', 'Jess types so fast that her keyboard asked me for a holiday.', 'Why did the engineer cross the room? To check the other side twice.'],
  },
  thanks: {
    w: ['You are welcome. That is one item off the list.', 'With pleasure. Consider it done.', 'Not at all. It is what I am here for.'],
    j: ['Happy to!', 'Any time. That is what I am here for.', 'Easy. Anything else?'],
    e: ['You are most welcome.', 'It is my pleasure, truly.', 'Any time. Thank you for asking so kindly.'],
  },
  bye: {
    w: ['Goodbye. I will keep things in order until you are back.', 'Until next time. The office is in good hands.', 'Goodbye. I will get back to my list.'],
    j: ['See you! I will get back to it.', 'Bye for now. Do not be a stranger.', 'Catch you later. We have got it from here.'],
    e: ['Goodbye, and go well.', 'Until next time. It was good to talk.', 'Take care. I will be here when you return.'],
  },
  compliment: {
    w: ['Thank you. I will add it to the minutes.', 'That is kind. I will share it with the team, in an orderly way.', 'Noted, and appreciated.'],
    j: ['Aw, thanks! I will take that.', 'Thanks! You are not so bad yourself.', 'Ha, thanks. Tell Wout, would you?'],
    e: ['That is kind of you. Thank you.', 'Thank you. I will try to deserve it.', 'You are generous. It makes the work lighter.'],
  },
  sorry: {
    w: ['Understood. We move on to the next step.', 'No harm done. It is noted and closed.', 'Fair enough. Let us start again, calmly.'],
    j: ['All good, already forgotten.', 'Ha, fair. Moving on!', 'It is fine, honestly. What is next?'],
    e: ['That is quite all right. No offence taken.', 'Please, think nothing of it.', 'We all have such days. Shall we carry on?'],
  },
  tasks: {
    w: ['A real task, I see. I must be honest: I can talk, but I cannot do work outside this room.', 'I cannot carry that out from here. I can help you think through the steps, though.', 'That is beyond my desk. Tell me the goal and I will help you break it down.'],
    j: ['I wish! I cannot actually do jobs outside this room. I can talk it through with you.', 'Not from in here, sorry. I am all talk, in the nicest way.', 'Cannot do that one. I can help you think about it, though.'],
    e: ['I am sorry, that is more than I can do from here. I can only talk with you, not act outside this room.', 'I cannot do that for you, and I would rather say so plainly. I am happy to think it through together.', 'That is outside my reach. If you describe it, I will offer what thoughts I have.'],
  },
  breaks: {
    w: ['The water cooler is the real meeting room here. I schedule nothing, and everything gets decided.', 'A break is a planned event in my book. Five minutes, then the next step.', 'I take my coffee seriously and my breaks on time.'],
    j: ['Oh, I am always up for a water cooler run. Best ideas happen there.', 'I am one coffee past sensible today.', 'Breaks are when the bug fixes itself in my head. So really, it is work.'],
    e: ['I do enjoy a quiet walk to the water cooler. It clears the mind.', 'A short break makes the next hour better. I have tested this many times.', 'Water first, then the hard problem. That is my order.'],
  },
  ack: {
    w: ['Good. Then that is settled.', 'Noted.', 'Very well. What is next?'],
    j: ['Cool.', 'Got it.', 'Sweet. What else?'],
    e: ['Very good.', 'I understand.', 'All right. I am here if you need more.'],
  },
  empty: {
    w: ['I did not catch that. Once more, please?', 'Nothing reached me. Could you repeat it?'],
    j: ['Sorry, missed that. Say again?', 'Did not catch a word. One more time?'],
    e: ['Forgive me, I did not hear that. Would you say it again?', 'I am sorry, that did not reach me. Once more?'],
  },
  mathZero: {
    w: ['Dividing by zero is not on my list of permitted actions.', 'By zero? No. Some rules I do not bend.'],
    j: ['Dividing by zero? Nice try. The office would implode.', 'Nope, cannot divide by zero. Nobody can.'],
    e: ['I must gently decline. Dividing by zero has no answer.', 'That one cannot be done, I am afraid. You cannot share something among nobody.'],
  },
  math: {
    w: ['{q} is {v}. Noted.', 'That makes {v}.', 'Let me see. {q} gives {v}.', 'The answer is {v}. I checked the column twice.'],
    j: ['{v}. Easy.', '{q}? That is {v}.', 'Quick one. {v}.', 'I reckon that is {v}. Yep, {v}.'],
    e: ['{q} is {v}. I did check it twice.', 'That comes to {v}.', 'It is {v}, and I am quite sure of it.', 'Let me work it through. {q} gives {v}.'],
  },
  // Fallbacks when nothing matched. "hint" tells the owner how to get the bigger brain.
  hint: {
    w: ['That one is beyond my notes. My bigger brain is not downloaded yet. You can get it from the settings in the corner.', 'I would like to answer that properly. For that I need the bigger brain, from the settings in the corner.', 'Good question, wrong brain. The larger one is a download in the settings. Until then, I keep to simple things.'],
    j: ['Ooh, that is past my little script. My bigger brain is not downloaded yet. It is in the settings, in the corner.', 'I have got nothing smart for that yet. Download my bigger brain from the settings and ask me again.', 'Honestly, no idea. I am on autopilot until you grab the bigger brain from the settings in the corner.'],
    e: ['I wish I could answer that well. My bigger brain is not downloaded yet. You will find it in the settings, in the corner.', 'That deserves a better answer than I can give right now. The bigger brain in the settings would let me think it through.', 'I am sorry, that is beyond my prepared answers. If you download the bigger brain from the settings, I can do it justice.'],
  },
  deflect: {
    w: ['I will put that on the list for when I can think it over properly.', 'That is a question for the bigger brain. In the meantime, ask me about the office or a quick sum.', 'I have no good answer to that yet. I prefer to say so.'],
    j: ['Not sure about that one! Ask me what I am working on, or try me with a sum.', 'That is above my pay grade for now.', 'Pass! But I am great at office gossip and times tables.'],
    e: ['I would rather not guess at that. Ask me about our work, or a small sum, and I will be on firm ground.', 'I do not have a good answer yet, and I will not pretend otherwise.', 'That is a little beyond me at the moment. Is there something simpler I can help with?'],
  },
  busy: {
    w: ['My bigger brain is still loading. Ask me again in a moment and I will do better.', 'One moment more. The bigger brain is on its way, and that question deserves it.'],
    j: ['Hang on, my bigger brain is still loading. Ask me again in a sec.', 'Nearly there! The download is still going. Try me again shortly.'],
    e: ['My bigger brain is still arriving. If you ask again in a moment, I can answer properly.', 'Please bear with me. The larger brain is loading, and I would rather answer that one well.'],
  },
  unsupported: {
    w: ['That is beyond my notes, and this device cannot run my bigger brain. I can do small talk, the office, and sums.', 'I cannot answer that one here. This device only gives me the short script.', 'No good answer from me on this device, I am afraid. Try me on something simpler.'],
    j: ['That is past my script, and this device cannot run my bigger brain. Sorry! Try a sum or ask about the team.', 'No idea, and I cannot load the big brain on this device. Ask me something easy?', 'I have got nothing for that one here. A newer device would fix me.'],
    e: ['I am sorry, I cannot answer that. This device cannot run my bigger brain, so I only have a few prepared answers.', 'That is beyond me on this device, I am afraid. I can still keep you company.', 'I would rather be honest: without the bigger brain, which this device cannot run, I do not know.'],
  },
  ready: {
    w: ['Understood. My view: take it one step at a time, and start with the smallest one.', 'Let me put it simply. It depends on what should be done at the end. What is the goal?', 'I see. I would write it down first, then decide. Things look calmer on paper.', 'That is a fair point. I will give it some thought between two lists.'],
    j: ['Ha, good one. I reckon the short answer is yes, with a few buts.', 'Okay, thinking out loud. I would try the simple thing first and see what breaks.', 'Not sure, honestly! But it sounds like a problem with a shortcut in it.', 'Love that. Tell me more, but give me the short version.'],
    e: ['That is a good question. I think the reason matters more than the answer, so let us start there.', 'If I may, I would look at it from the other side first. It often shows the mistake.', 'I am not certain, and I would rather say so. Here is what I do know: small steps are easier to check.', 'I see what you mean. Let me think of a plain example, and we can test it together.'],
  },
};

// ---------- Intent matching. Order matters: the first match wins. ----------

const OTHER_NAMES = { wout: /\bw(ou|oo|al)t\b/, jess: /\bjess(ica|ie)?\b/, enow: /\b(enow|eno|inow)\b/ };

const INTENTS = [
  ['bye', /^(bye|goodbye|good ?night|see (you|ya)|later|cheerio|catch you|that'?s all|that is all|i'?m off|talk (to you )?later)\b|\b(bye|goodbye)\b/],
  ['thanks', /\b(thanks|thank you|thank u|cheers|much appreciated|appreciate it)\b/],
  ['joke', /\b(joke|make me laugh|something funny|be funny|pun)\b/],
  ['weather', /\b(weather|rain(ing|y)?|sunny|snow(ing)?|temperature|forecast|umbrella|(hot|cold|warm) (outside|out|today))\b/],
  ['date', /\b(what('?s| is) the (date|time|day)|what (day|time|year|month)|which (day|year|month)|today'?s date|time is it|the date today)\b/],
  ['news', /\b(news|headlines?|stock market|stocks|who won|the score|election|latest on)\b/],
  ['work', /\b(what (are|were) you (working on|making|building|busy with)|what do you (make|build|work on)|what does (the|this) (office|team|company) (do|make|build)|working on|how'?s work|how is work|how'?s the (project|app|work) going|your (project|tasks?|work)|the (project|product|app|task board|board|piano|metronome|beta))\b/],
  ['doing', /\b(what (are|were) you (doing|up to|typing)|what'?s up|whats up|wyd|what are you (guys|all) doing|are you busy|what you doing|what'?re you doing)\b/],
  ['others', /\b(the others|your colleagues?|co-?workers?|your team|the team|who else|everyone else|who works|the other two|your friends|who are they)\b/],
  ['who', /\b(who are you|your name|what are you|about yourself|introduce yourself|what do you do|your job|your role|who is this)\b/],
  ['owner', /\b(who am i|can you see me|do you know (me|who i am)|my name|what am i|am i watching|who is watching|watching you)\b/],
  ['where', /\b(where are you|where is this|where am i|this place|tokyo|your office|the office|where do you (work|live))\b/],
  ['abilities', /\b(what can you do|can you help|help me|how (do|does) (this|you|it) work|what (should|can|could) i ask|what do you know|what are you good at)\b/],
  ['brain', /\b(brain|model|download|smarter|artificial|a robot|a bot|a program|an ai|are you (real|alive|human)|chatbot)\b/],
  ['how', /\b(how are you|how'?s it going|how is it going|how are things|how do you feel|how are you feeling|you ok(ay)?|you good|how have you been|how'?s your day|how is your day|how you doing|how are you doing)\b/],
  ['greeting', /^(hi|hello|hey|yo|hiya|howdy|g'?day|good (morning|afternoon|evening|day)|morning|evening|greetings|konnichiwa|bonjour|hallo)\b/],
  ['compliment', /\b(good job|well done|nice work|great work|good work|awesome|love (you|it|that)|you('re| are) (the best|great|funny|smart|cool|nice|kind|amazing)|clever|brilliant|legend|good one|nice one)\b/],
  ['sorry', /\b(sorry|apologi[sz]e|my bad|stupid|dumb|useless|idiot|shut up|boring|annoying)\b/],
  ['tasks', /\b(write|code|program|fix|build|deploy|e-?mail|search|google|look up|remind me|schedule|translate|summari[sz]e)\b/],
  ['breaks', /\b(coffee|tea|water|lunch|hungry|snack|cooler|a break|tired|sleepy|nap)\b/],
  ['ack', /^(yes|yeah|yep|yup|no|nope|nah|ok|okay|sure|right|cool|fine|nice|great|good|hm+|lol|ha(ha)+|oh|i see|got it|alright|all right)$/],
];

function normalise(text) {
  return String(text == null ? '' : text).toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'+\-*/^%.,()=×÷ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Words only, for intent matching (keeps apostrophes).
function wordsOnly(text) {
  return normalise(text).replace(/[^a-z0-9' -]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchIntent(personId, text) {
  const t = wordsOnly(text);
  if (!t) return 'empty';
  // A question about a named colleague beats the general patterns, except hello and goodbye.
  for (const other of Object.keys(OTHER_NAMES)) {
    if (other !== personId && OTHER_NAMES[other].test(t) && !/^(bye|goodbye)\b/.test(t)) {
      return 'about' + other[0].toUpperCase() + other.slice(1);
    }
  }
  for (const [name, re] of INTENTS) if (re.test(t)) return name;
  // Asked about themselves by name ("where is Jess?" said to Jess).
  if (OTHER_NAMES[personId] && OTHER_NAMES[personId].test(t)) return 'who';
  return 'fallback';
}

// ---------- Arithmetic: a tiny tokenizer and recursive-descent parser. Never eval. ----------

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);   // "constructor" is not a number word
const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

// "twenty one" -> "21", "three hundred and five" -> "305". Other words are left alone.
function numberWordsToDigits(text) {
  const words = text.split(' ');
  const out = [];
  let total = 0, current = 0, active = false;
  const flush = () => { if (active) out.push(String(total + current)); total = 0; current = 0; active = false; };
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/-/g, ' ').trim();
    const parts = w.split(' ');
    let consumed = true;
    for (const p of parts) {
      if (own(UNITS, p)) { current += UNITS[p]; active = true; }
      else if (own(TENS, p)) { current += TENS[p]; active = true; }
      else if (p === 'hundred' && active) { current *= 100; }
      else if (p === 'thousand' && active) { total += current * 1000; current = 0; }
      else if (p === 'million' && active) { total += current * 1000000; current = 0; }
      else { consumed = false; break; }
    }
    if (consumed) continue;
    // "and" inside a number: "three hundred and five"
    if (w === 'and' && active && i + 1 < words.length && (own(UNITS, words[i + 1]) || own(TENS, words[i + 1]))) continue;
    flush();
    out.push(words[i]);
  }
  flush();
  return out.join(' ');
}

function toMathText(text) {
  let s = normalise(text);
  s = s.replace(/(\d),(?=\d{3}\b)/g, '$1');                 // 1,000 -> 1000
  s = s.replace(/[,=]/g, ' ');
  s = numberWordsToDigits(s);
  s = s.replace(/\b(a|one) half of\b|\bhalf of\b/g, ' 0.5 * ');
  s = s.replace(/\b(the )?square root of\b|\bsqrt\b/g, ' √ ');   // a symbol, so the last letter of a word like "number" is never taken for it
  s = s.replace(/(\d)\s*(percent|%) of\b/g, '$1 / 100 * ');
  s = s.replace(/\b(multiplied by|times)\b|×/g, ' * ');
  s = s.replace(/(\d)\s*x\s*(?=\d)/g, '$1 * ');
  s = s.replace(/\b(divided by|over)\b|÷/g, ' / ');
  s = s.replace(/\b(plus|added to|add)\b/g, ' + ');
  s = s.replace(/\b(minus|take away|subtract|less)\b/g, ' - ');
  s = s.replace(/\bto the power of\b/g, ' ^ ');
  s = s.replace(/\bsquared\b/g, ' ^ 2 ').replace(/\bcubed\b/g, ' ^ 3 ');
  return s.replace(/\s+/g, ' ').trim();
}

function tokenize(expr) {
  const tokens = [];
  const re = /\s*(\d+(?:\.\d+)?|\.\d+|[-+*/^()√])/y;
  let m, pos = 0;
  while (pos < expr.length) {
    re.lastIndex = pos;
    m = re.exec(expr);
    if (!m) { if (/^\s*$/.test(expr.slice(pos))) break; return null; }
    tokens.push(m[1]);
    pos = re.lastIndex;
  }
  return tokens;
}

function parse(tokens) {
  let i = 0, depth = 0;
  const peek = () => tokens[i];
  const fail = () => { throw new Error('parse'); };
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') { const op = tokens[i++]; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  function term() {
    let v = power();
    while (peek() === '*' || peek() === '/') { const op = tokens[i++]; const r = power(); v = op === '*' ? v * r : v / r; }
    return v;
  }
  function power() {
    const base = unary();
    if (peek() === '^') { i++; const e = power(); if (Math.abs(e) > 64) fail(); return Math.pow(base, e); }
    return base;
  }
  function unary() {
    if (++depth > 40) fail();
    let v;
    if (peek() === '-') { i++; v = -unary(); }
    else if (peek() === '+') { i++; v = unary(); }
    else if (peek() === '√') { i++; v = Math.sqrt(unary()); }
    else v = primary();
    depth--;
    return v;
  }
  function primary() {
    const t = tokens[i++];
    if (t === '(') { const v = expr(); if (tokens[i++] !== ')') fail(); return v; }
    if (t === undefined || !/^[\d.]/.test(t)) fail();
    return parseFloat(t);
  }
  const value = expr();
  if (i !== tokens.length) fail();
  return value;
}

const SPOKEN_OPS = { '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by', '^': 'to the power of', '√': 'the square root of' };

function formatNumber(v) {
  const rounded = Math.round(v * 10000) / 10000;
  if (Math.abs(rounded) >= 1e15) return rounded.toExponential(3);
  const [whole, frac] = String(Math.abs(rounded)).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (rounded < 0 ? 'minus ' : '') + grouped + (frac ? '.' + frac : '');
}

// Finds a sum in the text and works it out. Returns { say, value, zero } or null.
// say: the sum in spoken words ("12 times 7"), value: the formatted answer.
export function solveMath(text) {
  const mathText = toMathText(text);
  if (mathText.length > 200) return null;
  // The longest run made only of numbers, operators and brackets.
  const runs = mathText.match(/[-+*/^().√\d ]+/g) || [];
  let best = '';
  for (const run of runs) {
    const r = run.trim();
    if (r.length > best.length && /\d/.test(r) && /[-+*/^√]/.test(r)) best = r;
  }
  if (!best) return null;
  best = best.replace(/^[*/^)+ ]+|[-+*/^(√ ]+$/g, '');
  const tokens = tokenize(best);
  if (!tokens || tokens.length < 2 || tokens.length > 40) return null;
  if (!tokens.some(t => /^[\d.]/.test(t)) || !tokens.some(t => /^[-+*/^√]$/.test(t))) return null;
  // Guard against phone numbers, dates and ranges: need an asking phrase, spaces around the
  // operators, or a text that is little more than the sum itself.
  const asked = /\b(what('?s| is| are)|how much|how many|calculate|compute|work out|equals?|sum of|solve)\b/.test(normalise(text));
  const mostlyMath = best.length >= mathText.length * 0.6;
  if (!asked && !mostlyMath) return null;
  if (/^\d+(\s*-\s*\d+)+$/.test(best) && !/\s-\s/.test(best) && !asked) return null;   // 555-1234
  let value;
  try { value = parse(tokens); } catch { return null; }
  if (Number.isNaN(value)) return null;
  const say = tokens.filter(t => t !== '(' && t !== ')').map(t => SPOKEN_OPS[t] || t).join(' ')
    .replace(/ divided by 100 times /g, ' percent of ').replace(/\b0\.5 times /g, 'half of ');
  if (!Number.isFinite(value)) return { say, value: null, zero: true };
  return { say, value: formatNumber(value), zero: false };
}

// ---------- The engine ----------

const KEY = { wout: 'w', jess: 'j', enow: 'e' };

// "typing at her desk" -> "typing at my desk"
function firstPerson(activity) {
  return String(activity).slice(0, 80).replace(/\b(her|his|their)\b/g, 'my').replace(/\b(herself|himself|themselves)\b/g, 'myself').replace(/[.!?]+$/, '');
}

export function createScripted({ random = Math.random } = {}) {
  const bags = new Map();      // "person/intent" -> lines not dealt yet
  const last = new Map();      // person -> the line (template) they said last
  const fallbacks = new Map(); // person -> how many fallbacks so far

  function deal(personId, bagName, lines) {
    const key = personId + '/' + bagName;
    let bag = bags.get(key);
    if (!bag || bag.length === 0) {
      bag = lines.slice();
      for (let i = bag.length - 1; i > 0; i--) {     // shuffle
        const j = Math.floor(random() * (i + 1));
        const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp;
      }
      bags.set(key, bag);
    }
    let line = bag.pop();
    if (line === last.get(personId) && bag.length) { const next = bag.pop(); bag.push(line); line = next; }
    last.set(personId, line);          // the template, before numbers or activities are filled in
    return line;
  }

  function linesFor(personId, intent, brain) {
    const k = KEY[personId];
    if (intent === 'brain') return LINES.brain[brain][k];
    return LINES[intent] && LINES[intent][k];
  }

  function reply(personId, userText, { activity, brain = 'none' } = {}) {
    if (!KEY[personId]) return '';
    if (!LINES.brain[brain]) brain = 'none';
    let intent = matchIntent(personId, userText);
    let line;

    const sum = solveMath(userText);
    if (sum) {
      intent = sum.zero ? 'mathZero' : 'math';
      line = deal(personId, intent, linesFor(personId, intent));
      if (!sum.zero) {
        line = line.replace('{q}', sum.say).replace(/\{v\}/g, sum.value);
        line = line[0].toUpperCase() + line.slice(1);
      }
    } else if (intent === 'doing') {
      // A moment in between ("sitting down at my desk") is not worth reporting.
      if (activity && /^(sitting down|standing up|getting up|walking|going|heading|coming)\b/.test(String(activity))) activity = '';
      if (activity) line = deal(personId, 'doing', linesFor(personId, 'doing')).replace('{a}', firstPerson(activity));
      else line = deal(personId, 'doingPlain', linesFor(personId, 'doingPlain'));
    } else if (intent === 'fallback') {
      const n = fallbacks.get(personId) || 0;
      fallbacks.set(personId, n + 1);
      // With no model: every other fallback explains how to get the bigger brain.
      const bag = brain === 'none' ? (n % 2 === 0 ? 'hint' : 'deflect') : brain;
      line = deal(personId, bag, linesFor(personId, bag));
    } else {
      const lines = linesFor(personId, intent, brain) || linesFor(personId, 'deflect');
      line = deal(personId, intent + (intent === 'brain' ? brain : ''), lines);
    }
    // The capability answer names the download; say something else when that does not apply.
    if (intent === 'abilities' && brain !== 'none' && /bigger brain/.test(line)) {
      line = line.replace(/\s*[^.!?]*bigger brain[^.!?]*[.!?]/, '').trim() || deal(personId, 'deflect', linesFor(personId, 'deflect'));
    }
    return line;
  }

  // True for the few short questions the script answers better than a small model: sums, and
  // the things nobody in the diorama can know. index.js uses it while a model is running.
  const SURE = { math: 1, weather: 1, date: 1, news: 1, who: 1, others: 1, empty: 1 };
  function sure(userText) {
    const text = String(userText == null ? '' : userText);
    if (text.length > 80) return false;                 // a longer thought goes to the model
    const intent = solveMath(text) ? 'math' : matchIntent('', text);
    return own(SURE, intent);
  }

  return { reply, sure, intentOf: text => (solveMath(text) ? 'math' : matchIntent('', text)) };
}

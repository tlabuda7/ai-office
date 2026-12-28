# AI office

A small 3D diorama of an upstairs office on a Tokyo back street, seen from above. Three people work
there: Wout (general manager), Jess (engineer) and Enow (engineer). They live a small office life
(typing, a trip to the water cooler, a look out of the window, a chat with a colleague), and you can
talk to them.

Tap one of them. The view moves in, they stop and look up at you, and a talk bar slides up. Hold the
large button and speak, or type. The reply is shown in a speech bubble and spoken in that person's
voice. They are chatbots and nothing more: they do not run code and cannot touch any repository.

Replies come from a small script at first. In settings you can download a small language model (a
"brain") that then runs in the browser on the device itself. There is no server, no account, no key
and no cost.

Made for a phone held upright and used with one thumb (iPhone Safari first, then Chrome on Android
and desktop browsers).

## Open it

It is a static page: plain ES modules, no build step.

- Hosted: push to GitHub and switch on Pages for the repository root. Every path in the page is
  relative, so it works from a sub-path.
- On your own machine: serve the folder with any static file server and open it on `localhost`
  (opening `index.html` straight from disk does not work, because browsers do not load modules from
  `file:`). Voice input and the brain need `https` or `localhost`.

The brain needs WebGPU (recent Chrome, Edge, or Safari on a recent iPhone or Mac). Without it the page
says so and keeps to the script. Voice uses what the browser has built in; where a browser cannot
listen, the talk bar offers typing only.

## What leaves the device, and when

- **Opening the page**: only the page's own files are fetched, from wherever it is hosted. No fonts,
  scripts, analytics or anything else from other sites. A Content-Security-Policy in `index.html`
  enforces this.
- **Pressing Download in settings** (and only then): the model files come from `huggingface.co` and
  its file servers, and one small file from `raw.githubusercontent.com`. Those sites see the device's
  network address, as with any download. The files are kept in the browser's storage and reused on
  later visits. Settings has a button to delete them, also after a stopped or failed download.
- **Talking to the brain**: nothing leaves the device. The model runs in the browser.
- **Speaking into the microphone**: the browser turns speech into text, and to do that it may send the
  sound to its maker (Apple, Google). That is the browser's own service, not this page's. The
  microphone is on only while the button is held, or after a short tap until the next tap; in that
  case it switches itself off after 15 seconds of silence. Typing avoids it altogether.
- **Hearing replies**: spoken with a voice on the device. If the device has no English voice of its
  own, an online voice of the browser may be used, and the reply text then goes to that voice's
  maker. Settings says so when that is the case, and voice can be switched off.
- **Kept on the device** (browser storage, never sent): settings, the last few exchanges with each
  person, and the downloaded model. "Forget our chats" in settings clears the conversations.

The page refuses to start inside a frame on another site.

One thing to know about GitHub Pages: every project site of one account shares the same origin
(`name.github.io`). The browser storage used here (settings, conversations, the downloaded model) and
the microphone permission are therefore shared with the account's other project sites. Everything
read back from storage is checked, and nothing secret is kept there. "Remove the brain" deletes the
whole model cache, including a model another of your pages may have stored with the same library.

## URL parameters (for development)

Added to the address after `?`, joined with `&`. None of them is ever shown on the page.

| Parameter | What it does |
| --- | --- |
| `routine=fast` | the office routine happens about five times sooner |
| `routine=off` | everyone stays at their desk |
| `brain=scripted` | never use a model, script only |
| `brain=fake` | a pretend model with a pretend download, for working on the interface. Only on `localhost` |
| `brainfail=download`, `reply` or `device` | with `brain=fake`: try the failure cases. Only on `localhost` |
| `only=office,street,characters` | build only these parts of the scene |
| `az`, `el`, `zoom` | starting camera angle (radians) and zoom |
| `tx`, `ty`, `tz` | starting point the camera looks at |
| `nomerge=1` | skip the merge of static meshes |

In the browser console, `__office` gives handles for poking at things (for example
`__office.chat.say('jess', 'hello')`).

## Files

| File | What is in it |
| --- | --- |
| `index.html` | the markup, and the Content-Security-Policy with notes on each rule |
| `styles.css` | all styles |
| `src/boot.js` | first file loaded: starts `main.js`, unless the page is framed |
| `src/main.js` | renderer, camera, touch controls, tap to select. `select(person)` is the single entry point for selection |
| `src/layout.js` | where everything is (`L`, `LIGHTS`) |
| `src/kit.js` | modelling helpers and the material cache |
| `src/lighting.js` | every real light |
| `src/office.js`, `src/street.js` | the room and the street |
| `src/characters.js` | the three rigged people and their animations |
| `src/director.js` | the office routine: who does what, and when |
| `src/chat.js` | talk bar, speech bubbles, settings sheet |
| `src/voice.js` | speaking and listening with the browser's own speech features |
| `src/brain/` | the replies: `personas.js` (who they are), `scripted.js` (the script), `local.js`, `host.js` and `worker.js` (the model), `speakable.js` (tidying text for speech), `fake.js` (the pretend model), `index.js` (the one interface the rest uses) |
| `vendor/three/` | three.js 0.170, only the files used, see its `README.md` |
| `vendor/web-llm/` | WebLLM, which runs the model, see its `README.md` |
| `tools/shot.mjs` | phone-sized screenshots in headless Chromium |

Each module starts with a comment that states its interface.

## Screenshots

```
node tools/shot.mjs out.png "brain=scripted&routine=off"
node tools/shot.mjs out.png "" --tap=200,400 --wait=3000
node tools/shot.mjs out.png "" --desktop
```

Needs Playwright where Node can find it; it is not a dependency of the page. The tool serves the
project on `127.0.0.1` for the length of the run and prints console errors, draw calls and triangles.

## Rules of the house

- The page is public. No secrets, keys or personal details in the repository.
- Text from the owner or from the model goes onto the page as text only (`textContent`), never as
  HTML, and never into an address.
- No build step, relative paths only, nothing loaded from other sites except the model download.
- If you add a `<style>` block, a `style=""` attribute or an inline script, the
  Content-Security-Policy will block it. Put styles in `styles.css` and scripts in `src/`.

## Licences

three.js (MIT) and WebLLM (Apache-2.0) keep their own licences, in `vendor/three/LICENSE` and
`vendor/web-llm/LICENSE`. The models are downloaded from their publishers under their own terms. No
licence has been chosen yet for the project's own code.

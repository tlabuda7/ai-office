# AI office

A 3D diorama of a small office on a Tokyo back street. Three AI agents will appear as the characters; this is step 1, the static scene.

- `index.html`, `src/`: the page. Plain ES modules, no build step. Three.js loads from a CDN.
- `src/layout.js`: where everything is. `src/kit.js`: modelling helpers. `src/lighting.js`: all real lights.
- `src/office.js`, `src/street.js`, `src/characters.js`: the models.
- `tools/shot.mjs`: phone-sized screenshots in headless Chromium (`npm install` first; needs Playwright).

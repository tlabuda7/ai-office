// Screenshot the scene in headless Chromium at a phone-sized viewport.
//
//   node tools/shot.mjs <out.png> [query] [--desktop] [--tap=x,y] [--wait=ms]
//
// Examples:
//   node tools/shot.mjs out/a.png                          whole scene, default camera
//   node tools/shot.mjs out/b.png "only=office&zoom=0.5&az=0.9&el=0.8&tx=-2&ty=3.5&tz=-3"
//   node tools/shot.mjs out/c.png "" --tap=200,400         tap the screen at a point first
//   node tools/shot.mjs out/d.png "brain=fake&routine=fast" --wait=8000
//
// The query is the page's URL parameters (see the header of src/main.js). Prints console errors,
// draw calls and triangles. Everything the page needs is in the project (three.js is vendored), so
// no network is used. The page is served from a throwaway server on 127.0.0.1 that only hands out
// the project's own files. Needs Playwright (npm install).

import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out, query = ''] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const flag = name => process.argv.find(a => a.startsWith(`--${name}`))?.split('=')[1];
if (!out) { console.error('usage: node tools/shot.mjs <out.png> [query] [--desktop] [--tap=x,y]'); process.exit(1); }

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm' };
// A small static server for the project folder, for this machine only (127.0.0.1). It serves
// regular files inside the project and nothing else: no folders, no dot-files or dot-folders
// (.git), no node_modules, and nothing outside the project.
const server = http.createServer((req, res) => {
  const deny = () => { res.writeHead(404); res.end(); };
  let rel;
  try { rel = decodeURIComponent(req.url.split('?')[0]); } catch (err) { return deny(); }
  if (rel === '/') rel = '/index.html';
  const file = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  if (!file.startsWith(root + path.sep)) return deny();
  const parts = path.relative(root, file).split(path.sep);
  if (parts.some(part => part.startsWith('.') || part === 'node_modules')) return deny();
  let stat;
  try { stat = fs.statSync(file); } catch (err) { return deny(); }
  if (!stat.isFile()) return deny();
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const port = server.address().port;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const desktop = process.argv.includes('--desktop');
const page = await browser.newPage({
  viewport: desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 },
  deviceScaleFactor: desktop ? 1 : 2, hasTouch: !desktop,
});
const problems = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
await page.goto(`http://127.0.0.1:${port}/?${query}`);
await page.waitForFunction(() => window.__office, null, { timeout: 60000 });
const state = await page.evaluate(() => ({ ready: window.__office.ready, error: window.__office.error }));
if (!state.ready) problems.push(`scene failed: ${state.error}`);
await page.waitForTimeout(1200);
const tap = flag('tap');
if (tap) { const [x, y] = tap.split(',').map(Number); await page.touchscreen?.tap(x, y).catch(() => page.mouse.click(x, y)); }
await page.waitForTimeout(Number(flag('wait') || (tap ? 1500 : 300)));
const info = state.ready ? await page.evaluate(() => {
  const o = window.__office, r = o.renderer.info.render;
  return { drawCalls: r.calls, triangles: r.triangles, people: o.people.map(p => p.id), card: document.getElementById('card').className + ' ' + document.getElementById('card-name').textContent };
}) : null;
await page.screenshot({ path: out });
console.log(JSON.stringify({ out, info, problems }, null, 2));
await browser.close();
server.close();

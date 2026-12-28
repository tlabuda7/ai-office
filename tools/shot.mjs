// Screenshot the scene in headless Chromium at a phone-sized viewport.
//
//   node tools/shot.mjs <out.png> [query] [--desktop] [--tap=x,y] [--wait=ms]
//
// Examples:
//   node tools/shot.mjs /tmp/a.png                          whole scene, default camera
//   node tools/shot.mjs /tmp/b.png "only=office&zoom=0.5&az=0.9&el=0.8&tx=-2&ty=3.5&tz=-3"
//   node tools/shot.mjs /tmp/c.png "" --tap=200,400         tap the screen at a point first
//
// Prints console errors, draw calls, triangles and frame time. The page loads three.js from a CDN
// that this machine cannot reach, so those requests are answered from node_modules instead.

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

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(0);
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
await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', route => {
  const rel = new URL(route.request().url()).pathname.replace('/npm/three@0.170.0/', '');
  route.fulfill({ path: path.join(root, 'node_modules/three', rel), contentType: 'text/javascript' });
});
await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));

await page.goto(`http://localhost:${port}/?${query}`);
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

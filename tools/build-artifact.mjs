// Make the copy of the page that runs inside Claude (as an artifact), in dist/artifact.
//
//   node tools/build-artifact.mjs
//
// It is the same page, minus two things: the Content-Security-Policy <meta> (Claude's own page
// host sets the policy there, and ours would block Claude's page runtime) and the local-model
// library (Claude answers there, so nothing is downloaded). Prints the list of files to publish.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'artifact');
fs.rmSync(out, { recursive: true, force: true });

const files = [];
function copy(rel) {
  const from = path.join(root, rel);
  if (fs.statSync(from).isDirectory()) { for (const name of fs.readdirSync(from)) copy(path.join(rel, name)); return; }
  if (!/\.(js|css|html)$/.test(rel) && !/LICENSE$/.test(rel)) return;
  const to = path.join(out, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let body = fs.readFileSync(from);
  if (rel === 'index.html') {
    const html = body.toString('utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/i, '');
    if (/Content-Security-Policy"/i.test(html.replace(/<!--[\s\S]*?-->/g, ''))) throw new Error('the policy <meta> is still there');
    body = Buffer.from(html);
  }
  if (rel === path.join('src', 'boot.js')) {
    // This copy only ever runs inside Claude's frame, so it does not wait to see Claude's runtime.
    const js = body.toString('utf8').replace(/const insideClaude = [^;]*;/, 'const insideClaude = true;');
    if (!js.includes('const insideClaude = true;')) throw new Error('boot.js: the frame check was not found');
    body = Buffer.from(js);
  }
  fs.writeFileSync(to, body);
  files.push(rel.split(path.sep).join('/'));
}
for (const rel of ['index.html', 'styles.css', 'src', path.join('vendor', 'three')]) copy(rel);
console.log(JSON.stringify(files.map(f => ({ as: f, path: path.join(out, f) }))));

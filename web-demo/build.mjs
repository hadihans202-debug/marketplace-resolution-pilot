import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { evaluatePilot } from '../src/evaluation.mjs';
import { handoffHtml } from '../src/handoff.mjs';

const root = new URL('../', import.meta.url);
const output = new URL('site/', root);
const dependency = 'web-demo/node_modules/sql.js/';
for (const directory of ['engine/', 'vendor/']) await mkdir(new URL(directory, output), { recursive: true });

const files = {
  'pilot.css': 'public/pilot.css',
  'pilot.mjs': 'public/pilot.mjs',
  'transport.mjs': 'web-demo/transport.mjs',
  'sqlite.mjs': 'web-demo/sqlite.mjs',
  'engine/pilot-core.mjs': 'src/pilot-core.mjs',
  'engine/policy.mjs': 'src/policy.mjs',
  'engine/fixtures.mjs': 'src/fixtures.mjs',
  'engine/evaluation.mjs': 'src/evaluation.mjs',
  'vendor/sql-wasm-browser.js': dependency + 'dist/sql-wasm-browser.js',
  'vendor/sql-wasm-browser.wasm': dependency + 'dist/sql-wasm-browser.wasm',
  'vendor/sql-js-LICENSE.txt': dependency + 'LICENSE',
};
await Promise.all(Object.entries(files).map(([target, source]) =>
  copyFile(new URL(source, root), new URL(target, output))));

const source = await readFile(new URL('public/index.html', root), 'utf8');
const entry = '<script type="module" src="./pilot.mjs"></script>';
if (!source.includes(entry)) throw new Error('Shared UI script entry was not found');
const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";
const html = source.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' +
  '<meta http-equiv="Content-Security-Policy" content="' + csp + '">\n<meta name="referrer" content="no-referrer">')
  .replace(entry, '<script src="./vendor/sql-wasm-browser.js"></script>\n' + entry)
  .replace('href="./api/handoff"', 'href="./case-study.html"');
await Promise.all([
  writeFile(new URL('index.html', output), html),
  writeFile(new URL('case-study.html', output), handoffHtml(evaluatePilot())),
]);
console.log('Browser demo built in site/');

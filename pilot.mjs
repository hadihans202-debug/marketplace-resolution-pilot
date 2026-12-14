#!/usr/bin/env node
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { makeServer } from './src/http.mjs';
import { openPilot } from './src/pilot.mjs';
import { demoFixture } from './src/fixtures.mjs';
import { evaluatePilot, projectImpact } from './src/evaluation.mjs';
import { handoffHtml } from './src/handoff.mjs';
import { shadowBatch, shadowCsv } from './src/shadow-batch.mjs';
import { checkOutputPaths } from './src/paths.mjs';
import { createModelShadow } from './src/model-shadow.mjs';

const help = `Marketplace Resolution Pilot

  node pilot.mjs serve [--port 3870] [--db FILE] [--seed] [--model-shadow]
  node pilot.mjs shadow --file FILE [--format json|csv] [--out FILE]
  node pilot.mjs evaluate [--out FILE]
  node pilot.mjs impact [--settings FILE] [--out FILE]
  node pilot.mjs brief [--out FILE]

Use --db :memory: for a disposable demo. Model shadowing is opt-in and needs
OPENAI_API_KEY and PILOT_MODEL in the environment.
`;
const json = value => JSON.stringify(value, null, 2) + '\n';
async function write(value, path) {
  if (path) await writeFile(path, value);
  else process.stdout.write(value);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' }, seed: { type: 'boolean' }, 'model-shadow': { type: 'boolean' },
      port: { type: 'string' }, db: { type: 'string' },
      out: { type: 'string' }, file: { type: 'string' }, format: { type: 'string' }, settings: { type: 'string' },
    },
  });
  const [command, extra] = positionals;
  if (!command || values.help || command === 'help') {
    console.log(help);
    return;
  }
  if (extra) throw new Error('Unexpected argument. Use --help.');
  if (command === 'shadow') {
    if (!values.file) throw new Error('Pass a JSONL file via --file.');
    const format = values.format ?? 'json';
    if (!['json', 'csv'].includes(format)) throw new Error('Choose json or csv.');
    await checkOutputPaths([values.file], [values.out]);
    const result = shadowBatch(await readFile(values.file, 'utf8'));
    await write(format === 'csv' ? shadowCsv(result) : json(result), values.out);
    if (result.summary.mismatches) process.exitCode = 1;
    return;
  }
  const evaluation = evaluatePilot();
  if (command === 'evaluate') {
    await write(json(evaluation), values.out);
    if (evaluation.summary.passed !== evaluation.summary.total) process.exitCode = 1;
    return;
  }
  if (command === 'impact') {
    await checkOutputPaths([values.settings], [values.out]);
    const settings = values.settings ? JSON.parse(await readFile(values.settings, 'utf8')) : {};
    await write(json(projectImpact(evaluation, settings)), values.out);
    return;
  }
  if (command === 'brief') {
    await write(handoffHtml(evaluation), values.out);
    return;
  }
  if (command !== 'serve') throw new Error('Unknown command. Use --help.');
  const port = Number(values.port ?? 3870);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port.');
  const filename = values.db === ':memory:' ? ':memory:' : resolve(values.db ?? 'data/pilot.sqlite');
  if (filename !== ':memory:') await mkdir(dirname(filename), { recursive: true });
  const modelShadow = values['model-shadow'] ? createModelShadow({
    apiKey: process.env.OPENAI_API_KEY, model: process.env.PILOT_MODEL,
  }) : undefined;
  const pilot = openPilot(filename);
  try {
    if (values.seed && !pilot.metrics().total) pilot.seed(demoFixture);
    const server = await makeServer({ pilot, evaluation, impact: projectImpact, handoff: handoffHtml(evaluation), modelShadow });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    console.log('Marketplace Resolution Pilot · http://127.0.0.1:' + server.address().port);
    const stop = () => server.close();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try { await once(server, 'close'); }
    finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } finally {
    pilot.close();
  }
}

main().catch(failure => {
  console.error(failure.message);
  process.exitCode = 2;
});

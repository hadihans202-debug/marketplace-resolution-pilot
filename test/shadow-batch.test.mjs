import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { shadowBatch, shadowCsv } from '../src/shadow-batch.mjs';

const fixture = await readFile(new URL('../examples/shadow-cases.jsonl', import.meta.url), 'utf8');

test('batch uses the pilot routes and exports only intended case fields', () => {
  const report = shadowBatch(fixture);
  assert.deepEqual(report.summary, {total: 3, counts: {auto: 1, review: 1, escalate: 1}, labeled: 3, matches: 3, mismatches: 0});
  assert.match(shadowCsv(report), /duplicate_charge/);
  assert.doesNotMatch(JSON.stringify(report), /Where is my order|C-1|O-1|CH-B/);
});

test('batch reports mismatch, rejects duplicate IDs and neutralizes CSV formulas', () => {
  const record = JSON.parse(fixture.split('\n')[0]);
  record.ticket.id = ' =1+1';
  record.expect = 'review';
  const line = JSON.stringify(record);
  const report = shadowBatch(line);
  assert.equal(report.summary.mismatches, 1);
  assert.match(shadowCsv(report), /"' =1\+1"/);
  assert.throws(() => shadowBatch(line + '\n\n' + line), /Line 3: duplicate ticket ID/);
  assert.throws(() => shadowBatch(line + '\n{'), /Line 2: invalid JSON/);
});

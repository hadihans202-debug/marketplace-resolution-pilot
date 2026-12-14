import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js';
import { createPilot } from '../src/pilot-core.mjs';
import { demoFixture } from '../src/fixtures.mjs';
import { wrapDatabase } from './sqlite.mjs';

test('browser SQLite preserves shadow, supervised refund, idempotency and ownership', async () => {
  const { Database } = await initSqlJs();
  const pilot = createPilot(wrapDatabase(new Database()), () => 'new-case');
  try {
    pilot.seed(demoFixture);
    const summaries = pilot.summaries();
    assert.equal(summaries.find(ticket => ticket.id === 'T-107').orderStatus, null);
    assert.doesNotMatch(JSON.stringify(summaries), /CH-101B|\"audit\"/);
    const preview = pilot.process('T-101', { mode: 'shadow', version: 1 });
    assert.equal(preview.decision.disposition, 'review');
    assert.equal(pilot.detail('T-101').version, 1);
    assert.equal(pilot.metrics().effects, 0);
    const proposal = pilot.process('T-101', { mode: 'live', version: 1 });
    assert.equal(proposal.state, 'pending_review');
    const review = { version: proposal.version, decision: 'approve', actor: 'Reviewer', reason: 'Matching captures' };
    const resolved = pilot.review('T-101', review);
    assert.equal(resolved.effect.chargeId, 'CH-101B');
    assert.equal(resolved.order.charges[0].status, 'captured');
    assert.equal(pilot.review('T-101', review).state, 'resolved');
    assert.equal(pilot.metrics().effects, 1);
    assert.equal(pilot.detail('T-107').order, undefined);
    assert.equal(pilot.process('T-107', { mode: 'live', version: 1 }).state, 'escalated');
  } finally {
    pilot.close();
  }
});

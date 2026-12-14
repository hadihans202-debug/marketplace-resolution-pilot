import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { openPilot } from '../src/pilot.mjs';
import { demoFixture } from '../src/fixtures.mjs';
import { evaluatePilot, projectImpact } from '../src/evaluation.mjs';
import { handoffHtml } from '../src/handoff.mjs';
import { makeServer } from '../src/http.mjs';
import { createModelShadow } from '../src/model-shadow.mjs';

async function setup(context, modelShadow) {
  const pilot = openPilot(':memory:');
  pilot.seed(demoFixture);
  const evaluation = evaluatePilot();
  const server = await makeServer({
    pilot, evaluation, impact: projectImpact, handoff: handoffHtml(evaluation), modelShadow,
    onError(failure) { assert.fail(failure); },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    pilot.close();
  });
  return 'http://127.0.0.1:' + server.address().port;
}
const post = (base, path, value) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value),
});

test('HTTP runs shadow, approval and an idempotent refund with order evidence', async context => {
  const base = await setup(context, async () => ({
    modelSuggestion: { intent: 'status', evidence: 'fixture', agrees: false },
  }));
  const endpoint = '/api/tickets/T-101';
  const before = await (await fetch(base + endpoint)).json();
  const preview = await (await post(base, endpoint + '/process', { version: before.version, mode: 'shadow' })).json();
  assert.equal(preview.shadow, true);
  assert.equal(preview.decision.disposition, 'review');
  assert.equal(preview.modelSuggestion.intent, 'status');
  const unchanged = await (await fetch(base + endpoint)).json();
  assert.equal(unchanged.version, before.version);
  assert.equal(unchanged.state, 'new');
  const pending = await (await post(base, endpoint + '/process', { version: before.version, mode: 'live' })).json();
  assert.equal(pending.state, 'pending_review');
  assert.equal(pending.effect, undefined);
  const review = { version: pending.version, decision: 'approve', actor: 'fixture-operator', reason: 'Verified duplicate.' };
  const applied = await (await post(base, endpoint + '/review', review)).json();
  assert.equal(applied.state, 'resolved');
  assert.deepEqual([applied.effect.type, applied.effect.chargeId], ['refund', 'CH-101B']);
  const replay = await (await post(base, endpoint + '/review', review)).json();
  assert.equal(replay.version, applied.version);
  const dbMetrics = await (await fetch(base + '/api/metrics')).json();
  assert.equal(dbMetrics.effects, 1);
  assert.equal(dbMetrics.refundedMinor, 3400);
});

test('HTTP rejects cross-origin writes and withholds another customer order even on export', async context => {
  const base = await setup(context);
  const source = await fetch(base);
  assert.equal(source.status, 200);
  const denied = await fetch(base + '/api/tickets/T-107/process', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://outside.example' },
    body: '{"version":1,"mode":"live"}',
  });
  assert.equal(denied.status, 403);
  const ticket = await (await fetch(base + '/api/tickets/T-107/export')).json();
  assert.equal(ticket.order, undefined);
  assert.doesNotMatch(JSON.stringify(ticket), /CH-107|picked_up/);
  const actual = await (await post(base, '/api/tickets/T-107/process', { version: ticket.version, mode: 'live' })).json();
  assert.equal(actual.state, 'escalated');
  assert.equal(actual.order, undefined);
});

test('consulting handoff uses verified synthetic results and shows modeled assumptions', async context => {
  const base = await setup(context);
  const report = await (await fetch(base + '/api/handoff')).text();
  assert.match(report, /56 \/ 56/);
  assert.match(report, /Payback/);
  assert.match(report, /Fictional marketplace/);
  const impact = await (await post(base, '/api/impact', { ramp: 0 })).json();
  assert.equal(impact.monthlyHours, 0);
  assert.equal(impact.paybackMonths, null);
  assert.equal((await post(base, '/api/impact', { ramp: 1.2 })).status, 422);
});

test('optional model shadow uses redacted inputs and rejects unsupported excerpts', async () => {
  let input;
  const model = createModelShadow({
    model: 'test-model',
    apiKey: 'test-key',
    async fetcher(_endpoint, options) {
      const payload = JSON.parse(options.body);
      input = payload.input;
      assert.equal(payload.store, false);
      assert.equal(payload.text.format.strict, true);
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{
        type: 'output_text', text: JSON.stringify({ intent: 'refund', evidence: '[email] I was charged twice' }),
      }] }] });
    },
  });
  const outcome = await model('user@example.test I was charged twice', { action: { type: 'refund' } });
  assert.equal(input, '[email] I was charged twice');
  assert.equal(outcome.modelSuggestion.agrees, true);
  const unverified = await model('Where is my order?', { action: { type: 'status' } });
  assert.equal(unverified.modelStatus, 'unverified');
});


test('summary queue limits order data and reads full evidence only on ticket detail', async context => {
  const base = await setup(context);
  const { items } = await (await fetch(base + '/api/tickets?view=summary')).json();
  const first = items.find(ticket => ticket.id === 'T-101');
  assert.equal(first.orderStatus, 'delivered');
  assert.equal(items.find(ticket => ticket.id === 'T-107').orderStatus, null);
  assert.doesNotMatch(JSON.stringify(items), /CH-101B|picked_up|"audit"|"approval"|"effect"/);
  const detail = await (await fetch(base + '/api/tickets/' + first.id)).json();
  assert.equal(detail.audit[0].event, 'received');
  assert.equal(detail.order.charges[1].id, 'CH-101B');
  const full = await (await fetch(base + '/api/tickets')).json();
  assert.deepEqual(full.items[0], detail);
});

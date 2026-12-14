import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPilot } from '../src/pilot.mjs';

const first = { id: 'p1', status: 'captured', amountMinor: 8200 };
const second = { ...first, id: 'p2' };
const order = {
  id: 'O1', customerId: 'A', status: 'delivered', window: 'morning',
  lateMinutes: 30, creditedMinor: 0, revision: 1, charges: [first, second]
};
const ticket = { id: 'T1', customerId: 'A', orderId: 'O1', message: 'I was charged twice.' };
const live = { mode: 'live', version: 1 };
const approve = { version: 2, decision: 'approve', actor: 'Sam', reason: 'Confirmed duplicate.' };
const fixture = { orders: [order], tickets: [ticket] };

function setup(t, orderOverrides = {}, ticketOverrides = {}) {
  const pilot = openPilot();
  t.after(() => pilot.close());
  pilot.seed({ orders: [{ ...order, ...orderOverrides }], tickets: [{ ...ticket, ...ticketOverrides }] });
  return pilot;
}

test('preview remains read-only across repeated calls, including intake audit', t => {
  const p = setup(t);
  const before = p.list();
  const totals = p.metrics();
  for (let i = 0; i < 2; i++) {
    const preview = p.process('T1', { ...live, mode: 'shadow' });
    assert.equal(preview.shadow, true);
    assert.equal(preview.decision.disposition, 'review');
    assert.deepEqual(p.list(), before);
    assert.deepEqual(p.metrics(), totals);
  }
});

test('durable refund touches only the verified capture and tolerates lost responses', t => {
  const dir = mkdtempSync(join(tmpdir(), 'resolution-'));
  const path = join(dir, 'store.db');
  let resumed;
  t.after(() => {
    resumed?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const p = openPilot(path);
  let after;
  try {
    p.seed(fixture);
    const pending = p.process('T1', live);
    assert.equal(pending.state, 'pending_review');
    assert.deepEqual(pending.order, order);
    assert.equal(p.metrics().effects, 0);
    after = p.review('T1', { ...approve, chargeId: 'p1', amountMinor: 1 });
    assert.equal(after.version, 3);
    assert.equal(after.state, 'resolved');
    assert.equal(after.approval.actor, 'Sam');
    assert.deepEqual(after.order.charges, [first, { ...second, status: 'refunded' }]);
    assert.equal(after.effect.amountMinor, 8200);
  } finally { p.close(); }
  resumed = openPilot(path);
  resumed.seed(fixture);
  assert.deepEqual(resumed.detail('T1'), after);
  assert.deepEqual(resumed.review('T1', approve), after);
  assert.deepEqual(resumed.process('T1', live), after);
  assert.equal(resumed.metrics().effects, 1);
  assert.equal(resumed.metrics().refundedMinor, 8200);
});

test('ownership failures cannot expose order facts through any ticket surface', t => {
  const p = setup(t, {}, { customerId: 'B', message: 'Where is my order?' });
  for (const item of [p.list()[0], p.detail('T1'), p.process('T1', { ...live, mode: 'shadow' }), p.process('T1', live)]) {
    assert.equal('order' in item, false);
    assert.doesNotMatch(JSON.stringify(item), /8200|p2|morning|delivered/);
  }
  assert.equal(p.detail('T1').state, 'escalated');
  assert.equal(p.metrics().effects, 0);
});

test('two tickets for one order cannot both refund the same charge', t => {
  const p = setup(t);
  p.intake({ ...ticket, id: 'T2' });
  for (const id of ['T1','T2']) p.process(id, live);
  p.review('T2', approve);
  const before = p.detail('T1');
  assert.throws(() => p.review('T1', approve), { code: 'stale_order' });
  assert.deepEqual(p.detail('T1'), before);
  const rejected = p.review('T1', { ...approve, decision: 'reject', reason: 'Already refunded.' });
  assert.equal(rejected.state, 'escalated');
  assert.equal(p.metrics().effects, 1);
});

test('even an unrelated revision change invalidates a pending approval', t => {
  const p = setup(t);
  p.process('T1', live);
  p.seed({ orders: [{ ...order, revision: 2, lateMinutes: 34 }] });
  assert.throws(() => p.review('T1', approve), { code: 'stale_order' });
  assert.equal(p.detail('T1').approval, undefined);
  assert.equal(p.metrics().effects, 0);
});

test('one capped late credit across separate complaints and delivery retries', t => {
  const message = 'Delivery was late. Please issue a credit.';
  const p = setup(t, { charges: [first] }, { message });
  const applied = p.process('T1', live);
  assert.equal(applied.effect.amountMinor, 500);
  assert.deepEqual(p.process('T1', live), applied);
  p.intake({ ...ticket, id: 'T2', message });
  assert.equal(p.process('T2', live).state, 'escalated');
  assert.equal(p.metrics().creditedMinor, 500);
  assert.equal(p.metrics().autoResolved, 1);
});

test('revision and reason are mandatory, rejection records no effect', t => {
  const p = setup(t);
  assert.throws(() => p.process('T1', { ...live, version: 99 }), { code: 'stale_version' });
  p.process('T1', live);
  assert.throws(() => p.review('T1', { ...approve, version: 1 }), { code: 'stale_version' });
  assert.throws(() => p.review('T1', { ...approve, reason: ' ' }), { code: 'invalid_input' });
  const rejected = p.review('T1', { ...approve, decision: 'reject', reason: 'Needs manual reconciliation.' });
  assert.deepEqual(rejected.order, order);
  assert.throws(() => p.review('T1', approve), { code: 'stale_version' });
  assert.equal(p.metrics().effects, 0);
});

test('status does not modify order, reschedule only updates window and revision', t => {
  const p = setup(t, { status: 'scheduled' }, { message: 'Where is my order?' });
  assert.equal(p.process('T1', live).order.revision, 1);
  assert.equal(p.metrics().effects, 0);
  const change = { ...ticket, id: 'T2', message: 'Move pickup to evening' };
  assert.deepEqual(p.intake(change), p.intake(change));
  assert.throws(() => p.intake({ ...change, message: 'Different request' }), { code: 'ticket_conflict' });
  const acted = p.process('T2', live);
  assert.deepEqual(acted.order, { ...order, status: 'scheduled', revision: 2, window: 'evening' });
  assert.equal(p.metrics().effects, 1);
});

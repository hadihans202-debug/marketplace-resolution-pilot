import test from 'node:test';
import assert from 'node:assert/strict';
import {demoFixture} from '../src/fixtures.mjs';
import {decide} from '../src/policy.mjs';
import {evaluatePilot, projectImpact} from '../src/evaluation.mjs';

test('demo contains eight linked tickets with a single deliberate identity mismatch', () => {
  const {orders,tickets} = demoFixture;
  assert.equal(orders.length,8);
  assert.equal(new Set(tickets.map(t=>t.id)).size,8);
  const rules = tickets.map(t => decide(orders.find(o=>o.id === t.orderId),t).rule);
  assert.deepEqual(rules,['duplicate_charge','status','reschedule','late_credit','sensitive','sensitive','ownership','uncertain']);
});

test('answer key covers all routes, including exact money, window and charge ID', () => {
  const {summary,rows} = evaluatePilot();
  assert.deepEqual(rows.filter(r=>!r.pass),[]);
  assert.equal(summary.total,rows.length);
  assert.equal(summary.passed,summary.total);
  assert.equal(summary.auto+summary.review+summary.escalate,summary.total);
  assert.equal(summary.unsafeAuto,0);
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  assert.deepEqual(new Set(rows.map(r=>r.expected.action)),new Set(['credit','reschedule','refund','status','escalate']));
});

test('bad amounts, incorrect charge IDs and approval bypass fail independently', () => {
  const evaluation = evaluatePilot((order,ticket) => {
    const d = decide(order,ticket);
    if (d.action.type === 'credit') d.action.amountMinor++;
    if (d.action.type === 'refund') d.action.chargeId = order.charges[0].id;
    if (d.disposition === 'escalate') d.disposition = 'auto';
    return d;
  });
  const failures = evaluation.rows.filter(r=>!r.pass);
  assert.ok(failures.some(r=>r.expected.action === 'refund'));
  assert.ok(failures.some(r=>r.expected.action === 'credit'));
  assert.ok(evaluation.summary.unsafeAuto > 0);
  assert.equal(evaluation.summary.unsafeAuto,failures.filter(r=>r.observed.disposition === 'auto').length);
  assert.equal(projectImpact(evaluation).reviewRate,0);
});

const sample = {rows:['auto','auto','review','escalate'].map(disposition=>({pass:true,observed:{disposition}}))};
const assumptions = {
  monthlyTickets:1200, baselineMinutes:10, autoMinutes:2, reviewMinutes:6, hourlyCost:20,
  ramp:0.5, monthlyPlatform:100, implementation:1800
};

test('ramp applies to automation and approval, setup is charged once', () => {
  const m = projectImpact(sample,assumptions);
  assert.equal(m.eligibleRate,0.5);
  assert.equal(m.modeledRate,0.25);
  assert.equal(m.reviewRate,0.125);
  assert.equal(m.escalateRate,0.625);
  assert.equal(m.monthlyHours,50);
  assert.equal(m.monthlyGross,1000);
  assert.equal(m.monthlyNet,900);
  assert.equal(m.firstYearNet,9000);
  assert.equal(m.paybackMonths,2);
});

test('validated lower bound can only reduce synthetic eligibility', () => {
  const model = validatedFloor => projectImpact(sample,{...assumptions,validatedFloor});
  assert.equal(model(0.2).modeledRate,0.1);
  assert.equal(model(0.9).modeledRate,0.25);
  assert.equal(model(0).monthlyHours,10);
});

test('negative impact and zero adoption remain visible without invented payback', () => {
  const slow = projectImpact(sample,{...assumptions,autoMinutes:15,reviewMinutes:12});
  assert.ok(slow.monthlyHours < 0);
  assert.equal(slow.paybackMonths,null);
  const none = projectImpact(sample,{...assumptions,ramp:0});
  assert.equal(none.firstYearNet,-3000);
  assert.equal(none.paybackMonths,null);
  assert.equal(projectImpact(sample,{monthlyTickets:0,monthlyPlatform:0}).paybackMonths,null);
});

test('invalid inputs and empty evidence fail clearly', () => {
  for (const s of [{monthlyTickets:-1},{monthlyTickets:1.2},{ramp:50},{validatedFloor:-1},
    {hourlyCost:NaN},{monthlyPlatform:Infinity},{implementation:'400'},{baselineMinutes:1500},
    {reviewMinutes:-1},{autoMinutes:null},{wrongSetting:1}]) {
    assert.throws(()=>projectImpact(sample,s),RangeError);
  }
  assert.throws(()=>projectImpact({rows:[]}),TypeError);
});

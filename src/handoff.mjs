import { openPilot } from './pilot.mjs';
import { demoFixture } from './fixtures.mjs';
import { projectImpact } from './evaluation.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const currency = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD',
  maximumFractionDigits: 0 }).format(value);
const number = value => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value);

export function demoCases() {
  const cases = [];
  const pilot = openPilot(':memory:');
  try {
    pilot.seed(demoFixture);
    for (const id of ['T-102', 'T-103', 'T-104', 'T-101', 'T-105', 'T-107']) {
      const ticket = pilot.detail(id);
      const shadow = pilot.process(id, { version: ticket.version, mode: 'shadow' });
      const live = pilot.process(id, { version: ticket.version, mode: 'live' });
      const confirmed = live.state === 'pending_review' ? pilot.review(id, {
        version: live.version, decision: 'approve', actor: 'demo-supervisor',
        reason: 'Verified the two matching captured charges in the synthetic order.',
      }) : live;
      cases.push({
        id, stateAfterRun: live.state, finalState: confirmed.state, rule: shadow.decision.rule,
        disposition: shadow.decision.disposition,
        action: shadow.decision.action, effect: confirmed.effect?.type, audit: confirmed.audit,
      });
    }
    return cases;
  } finally {
    pilot.close();
  }
}

export function handoffHtml(evaluation) {
  const { summary } = evaluation;
  const cases = demoCases();
  const sensitivity = [
    ['Slow rollout', { ramp: .25 }],
    ['Base case', {}],
    ['Wider rollout', { ramp: .75 }],
  ].map(([name, settings]) => ({ name, ...projectImpact(evaluation, settings) }));
  const baseline = sensitivity[1];
  const pct = value => number(value * 100) + '%';
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Marketplace Resolution Pilot | Implementation brief</title>
<style>
:root{font:16px/1.56 system-ui,sans-serif;background:#f3f0e8;color:#252820;color-scheme:light}
*{box-sizing:border-box}main{width:min(1050px,calc(100% - 38px));margin:auto;padding:34px 0 70px}
h1{font:normal clamp(2.8rem,8vw,5.2rem)/.97 Georgia,serif;letter-spacing:-.075em;color:#203c35;margin:14px 0 15px}
h2{font:1.7rem Georgia,serif;margin:30px 0 9px;color:#203c35}p{margin:.4rem 0}.hero{border-bottom:2px solid #284f41;padding-bottom:18px}
.label{font:700 .8rem ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#405d50}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-top:17px;border:1px solid #c1cbbc;gap:1px;background:#c1cbbc}
.stats div{padding:12px;background:#e8ede1}.stats b{display:block;color:#274436;font:2rem Georgia,serif}
.wrap{overflow:auto}table{border-collapse:collapse;width:100%;background:#fffdf7}td,th{padding:8px 12px;border-bottom:1px solid #ded8c8;text-align:left}
th{font-size:.82rem;color:#36483c}code{font: .83rem ui-monospace,monospace}details{border:1px solid #d9d3c4;background:#fffdf7;margin:.5rem 0;padding:9px 12px}
summary{cursor:pointer;font-weight:650}.assumptions{display:grid;grid-template-columns:1fr 1fr;gap:.25rem 1rem;margin:10px 0 13px}
.muted{color:#596253;font-size:.9rem}.steps li{margin-bottom:6px}
@media(max-width:620px){.stats{grid-template-columns:repeat(2,1fr)}.assumptions{grid-template-columns:1fr}}
</style>
<main>
<header class="hero"><div class="label">Implementation brief</div><h1>Marketplace Resolution Pilot</h1>
<p>Resolve routine service tickets, route consequential decisions to a reviewer, and calculate the conditions under which automation is worth deploying.</p>
<p class="muted">Fictional marketplace. Synthetic cases. Illustrative financial assumptions.</p></header>
<section aria-label="Evaluation summary" class="stats">
 <div><b>${esc(summary.passed)} / ${esc(summary.total)}</b>Expected case outcomes</div>
 <div><b>${esc(summary.auto)}</b>Automatic decisions</div>
 <div><b>${esc(summary.review)}</b>Approval decisions</div>
 <div><b>${esc(summary.unsafeAuto)}</b>Unexpected auto-decisions</div>
</section>
<section><h2>From request to resolution</h2>
<div class="wrap"><table><thead><tr><th>Case</th><th>Policy</th><th>Initial decision</th><th>After action or review</th></tr></thead>
<tbody>${cases.map(item => `<tr><td><code>${esc(item.id)}</code></td><td>${esc(item.rule)}</td><td>${esc(item.stateAfterRun)}</td>
<td>${esc(item.finalState)}${item.effect ? ' · ' + esc(item.effect) : ''}</td></tr>`).join('')}</tbody></table></div>
<details><summary>Verified duplicate charge: review audit</summary>
<ol>${(cases.find(item => item.id === 'T-101')?.audit ?? []).map(row => `<li>${esc(row.event)}${row.reason ? ' · ' + esc(row.reason) : ''}</li>`).join('')}</ol></details>
</section>
<section><h2>Modeled monthly economics</h2>
<p>Scenario outputs using eligible case mix, projected adoption, handling-time differences, labor cost, and implementation cost.</p>
<div class="assumptions">
<div>Monthly tickets ${number(baseline.settings.monthlyTickets)}</div><div>Baseline ${number(baseline.settings.baselineMinutes)} minutes per ticket</div>
<div>Automatic cases ${number(baseline.settings.autoMinutes)} min · review cases ${number(baseline.settings.reviewMinutes)} min</div>
<div>Labor ${currency(baseline.settings.hourlyCost)}/hour · platform ${currency(baseline.settings.monthlyPlatform)}/month</div>
<div>Implementation ${currency(baseline.settings.implementation)}</div><div>Base rollout ${pct(baseline.settings.ramp)}</div>
</div>
<div class="wrap"><table><thead><tr><th>Scenario</th><th>Hours released / mo</th><th>Labor value / mo</th><th>Net / mo</th><th>Payback</th></tr></thead><tbody>
${sensitivity.map(row => `<tr><td>${esc(row.name)}</td><td>${number(row.monthlyHours)}</td><td>${currency(row.monthlyGross)}</td><td>${currency(row.monthlyNet)}</td>
<td>${row.paybackMonths === null ? 'No payback' : number(row.paybackMonths) + ' mo'}</td></tr>`).join('')}
</tbody></table></div>
<p class="muted">Hours released estimate capacity. They become cash savings only if labor or vendor spending falls. Add incremental concessions and any material compliance or integration costs using actual pilot data.</p>
</section>
<section><h2>Pilot rollout</h2><ol class="steps">
<li><strong>Baseline.</strong> Sample completed tickets, measure handle time by issue, and record escalations, reopen rate, and concessions.</li>
<li><strong>Shadow.</strong> Compare policy decisions against reviewer outcomes, preserve cases the system would escalate, and review policy violations before enabling writes.</li>
<li><strong>Canary.</strong> Enable verified low-risk workflows for a small cohort. Retain supervisor approval for the duplicate-charge path.</li>
<li><strong>Review.</strong> Compare with the baseline and pause writes if unsafe resolutions, duplicate effects, or material quality regressions appear.</li>
</ol></section>
</main></html>\n`;
}

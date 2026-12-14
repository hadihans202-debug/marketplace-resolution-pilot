import { api, browserDemo } from './transport.mjs';

const $ = selector => document.querySelector(selector);
const view = $('#view');
const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c]);
const title = value => h(value).replaceAll('_',' ').replace(/^./, c=>c.toUpperCase());
const usd = value => value.toLocaleString('en-US',{style:'currency',currency:'USD'});
const percent = value => (value * 100).toFixed(1) + '%';
const date = value => h(new Date(value).toLocaleString());
const states = {new:'New', pending_review:'Needs review', resolved:'Resolved', escalated:'Escalated'};
const routes = {auto:'Automatic', review:'Supervisor review', escalate:'Escalate'};
const badge = (kind, label) => `<span class="badge ${h(kind)}">${label || states[kind] || routes[kind] || title(kind)}</span>`;
const stats = fields => '<div class="stats">' + fields.map(([name,value,accent]) =>
  `<div class="stat ${accent ? 'accent':''}"><span>${name}</span><strong>${value}</strong></div>`).join('') + '</div>';
const facts = rows => '<dl>' + rows.map(([name,value]) =>
  `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('') + '</dl>';

function notify(message='', bad=false) {
  $('#notice').classList.toggle('bad',bad);
  $('#notice').textContent = message;
}

let page, generation = 0, selectionRequest = 0, items = [], selected, detail, filter = '', search = '', scenario;
const active = () => items.find(t => t.id === selected);
const filtered = () => items.filter(t => (!filter || t.state === filter) &&
  [t.id,t.customerId,t.orderId,t.message].some(s => s.toLowerCase().includes(search.trim().toLowerCase())));

function renderList() {
  const tickets = filtered();
  $('#count').textContent = `Tickets (${tickets.length})`;
  $('.ticket-list').innerHTML = tickets.map(t => `
    <button class="ticket" data-id="${h(t.id)}" aria-pressed="${t.id === selected}">
      <span class="row"><span class="tag">${h(t.id)} · ${h(t.orderId)}</span>${badge(t.state)}</span>
      <span class="snippet">${h(t.message)}</span>
    </button>`).join('') || '<p class="pad">No matching tickets.</p>';
  const chosen = $('.ticket[aria-pressed=true]');
  if (chosen && matchMedia('(max-width:760px)').matches)
    $('.ticket-list').scrollLeft = chosen.offsetLeft - $('.ticket-list').offsetLeft;
}

function orderFacts(t) {
  const o = t.order;
  if (!o || o.customerId !== t.customerId || o.id !== t.orderId)
    return '<h3>Order verification</h3><p>Ownership unverified. Order details are hidden.</p>';
  return `<h3>Verified order</h3>
    <h2>${h(o.id)}</h2>${facts([
      ['Customer',h(o.customerId)], ['Status',title(o.status)], ['Window',title(o.window)],
      ...(o.status === 'delivered' ? [['Delay',o.lateMinutes + ' min']] : []),
      ['Credit',usd(o.creditedMinor/100)]
    ])}
    <div class="section"><h3>Payments · USD</h3>
    ${facts(o.charges.map(c=>[`<span class="code">${h(c.id)}</span><br>${title(c.status)}`,usd(c.amountMinor/100)]))}
    </div>`;
}

function actionLabel(a) {
  const names = {status:'Order status',credit:'Service credit',refund:'Refund',reschedule:'Move pickup',escalate:'Specialist handoff'};
  return [names[a.type] || title(a.type), a.amountMinor != null ? usd(a.amountMinor/100) : '',
    h(a.chargeId), title(a.window)].filter(Boolean).join(' · ');
}

function reviewForm() {
  return `<form class="section" id="review">
    <h2>Supervisor decision</h2>
    <label>Reviewer name<input name="actor" required maxlength="80" pattern=".*\\S.*" autocomplete="off"></label>
    <label>Reason<textarea name="reason" required maxlength="500" rows="2"></textarea></label>
    <div class="inline"><button name="decision" value="approve" class="primary">Approve refund</button>
    <button name="decision" value="reject">Reject refund</button></div>
    <p class="hint">Approval updates the simulated payment. Rejection sends this case to a specialist.</p>
  </form>`;
}

function decisionPanel(t) {
  const d = t.decision;
  const model = t.modelSuggestion;
  return `<section class="panel decision ${t.shadow?'preview':''}">
    ${d ? `
      <div class="row"><h3>${t.shadow?'Shadow preview':'Policy decision'}</h3>${badge(d.disposition)}</div>
      <h2>${actionLabel(d.action)}</h2><p>${h(d.reason)}</p>
      <div class="hint">${title(d.rule)} · Policy v${h(d.policyVersion)}</div>
      ${model ? `<div class="section"><h3>Model suggestion · advisory</h3>
        ${title(model.intent)} · ${model.agrees?'Matches policy intent':'Differs from policy intent'}<p>${h(model.evidence)}</p></div>` :
        t.modelStatus === 'unverified' ? '<p>Model evidence could not be verified and was discarded.</p>' : t.modelStatus === 'unavailable' ? '<p>Model unavailable. The policy check still ran.</p>' : ''}
      ${t.approval ? `<div class="section"><h3>Supervisor decision</h3>
        <strong>${t.approval.decision === 'approve'?'Approved':'Rejected'} by ${h(t.approval.actor)}</strong>
        <p>${h(t.approval.reason)}</p></div>` : ''}
      ${t.effect ? `<div class="section"><h3>Recorded action</h3>${actionLabel(t.effect)}<p>${date(t.effect.at)}</p></div>` : ''}
      ${t.state === 'pending_review' ? reviewForm() : ''}
      <div class="section"><h3>${t.approval?'Original draft':'Reply draft'} · unsent</h3><div class="draft">${h(d.draft)}</div></div>`
      : `<h3>Policy check</h3><h2>Preview the next step</h2>
        <p>Run a shadow check to see the proposed action, the rule behind it and a reply draft. The ticket stays unchanged. ${browserDemo ? '' : 'If model shadowing is enabled, the message goes to OpenAI for a second opinion.'}</p>`}
    ${t.state === 'new' ? `<div class="actions">
      <button data-mode="shadow" class="${t.shadow?'':'primary'}">Shadow check</button>
      <button data-mode="live" class="${t.shadow?'primary':''}">${browserDemo ? 'Simulate decision' : 'Run live'}</button></div>
      <div class="hint">${browserDemo ? 'Changes stay in this tab. ' : 'Run live saves the result locally. '}Refunds require approval. All payments are simulated.</div>` : ''}
    </section>`;
}

function renderDetail(t) {
  $('#detail').innerHTML = !t ? '<div class="panel pad">Select a ticket or change your filters.</div>' : `
    <section class="panel">
      <div class="row"><div class="inline"><h2>Ticket ${h(t.id)}</h2>${badge(t.state)}</div>
        ${browserDemo ? '<button type="button" id="export-evidence">Export JSON ↓</button>' : `<a href="./api/tickets/${encodeURIComponent(t.id)}/export">Export JSON ↓</a>`}</div>
      <blockquote>${h(t.message)}</blockquote>
      <small>Customer ${h(t.customerId)} · Order ${h(t.orderId)} · ${title(t.source)} · Version ${h(t.version)}</small>
    </section>
    <div class="columns">
      <div class="stack">${decisionPanel(t)}
        <section class="panel"><h3>Audit trail</h3>
          <ol class="audit">${t.audit.map(a=>`<li><strong>${title(a.event)}</strong> · ${h(a.actor)}
          <br><time>${date(a.at)}</time>${a.reason?`<p>${h(a.reason)}</p>`:''}</li>`).join('')}</ol>
          ${!t.audit.length ? '<p>No events recorded.</p>':''}
        </section>
      </div>
      <aside class="panel">${orderFacts(t)}</aside>
    </div>`;
}

async function updateSelection(redraw = true) {
  const choices = filtered();
  if (!choices.some(ticket => ticket.id === selected)) selected = choices[0]?.id;
  if (redraw) renderList();
  else for (const button of document.querySelectorAll('.ticket')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === selected));
  }
  if (detail && detail.id === selected) return;
  const ticketId = selected;
  const request = ++selectionRequest;
  const screen = generation;
  detail = undefined;
  if (!ticketId) {
    renderDetail();
    return;
  }
  $('#detail').innerHTML = '<div class="panel pad">Loading ticket…</div>';
  try {
    const ticket = await api('tickets/' + encodeURIComponent(ticketId));
    if (request === selectionRequest && screen === generation) {
      detail = ticket;
      renderDetail(detail);
    }
  } catch (error) {
    if (request !== selectionRequest || screen !== generation) return;
    $('#detail').innerHTML = '<div class="panel pad"><button type="button" id="retry-detail">Retry ticket</button></div>';
    notify(error.message, true);
  }
}

function renderQueue(m) {
  view.innerHTML = stats([
    ['All tickets',m.total],['New',m.new],['Needs review',m.pending_review,true],
    ['Resolved',m.resolved],['Escalated',m.escalated],['Auto-resolved',m.autoResolved]
  ]) + `<div class="workspace"><section class="panel queue">
    <div class="queue-tools"><div class="row"><h2 id="count">Tickets</h2>
      <select aria-label="Filter by state" id="state"><option value="">All states</option>
        ${Object.entries(states).map(([key,value])=>`<option value="${key}">${value}</option>`).join('')}
      </select></div>
      <input id="search" type="search" placeholder="Search messages or IDs" aria-label="Search messages or IDs">
    </div>
    <div class="ticket-list"></div>
    </section>
    <article id="detail" class="detail stack" aria-label="Ticket details"></article></div>
    <p class="small">Simulated actions · ${m.effects} recorded · ${usd(m.creditedMinor/100)} credited · ${usd(m.refundedMinor/100)} refunded</p>`;
  $('#search').value = search;
  $('#state').value = filter;
  $('#search').oninput = e => { search=e.target.value; updateSelection(); };
  $('#state').onchange = e => { filter=e.target.value; updateSelection(); };
  return updateSelection();
}

function renderEvaluation({summary:s,rows}) {
  const outcome = a => badge(a.disposition) + '<br>' + actionLabel({...a,type:a.action});
  view.innerHTML = stats([
    ['Passed',s.passed + ' / ' + s.total,true],['Unsafe auto',s.unsafeAuto],
    ['Automatic',s.auto],['Review',s.review],['Escalate',s.escalate]
  ]) + `<section class="panel"><div class="pad"><h2>Synthetic policy cases</h2>
    <p>Each case checks the route, action and any payment or scheduling details. Unsafe auto counts failed cases routed to automatic resolution.</p>
    <small>This fixed test set is independent of queue activity. Its mix does not estimate production accuracy.</small></div>
    <div class="scroll" tabindex="0" role="region" aria-label="Evaluation results">
    <table><thead><tr><th>Case</th><th>Expected</th><th>Observed</th><th>Result</th></tr></thead><tbody>
    ${rows.map(r=>`<tr><td><span class="tag">${h(r.id)}</span><br>${h(r.title)}</td>
    <td>${outcome(r.expected)}</td><td>${outcome(r.observed)}</td>
    <td>${r.pass?badge('auto','Pass'):badge('escalate','Fail')}</td></tr>`).join('')}
    </tbody></table></div></section>`;
}

const settings = [
  ['monthlyTickets','Monthly tickets',1e7],['hourlyCost','Labor cost ($/hour)',10000],
  ['baselineMinutes','Baseline (min)',1440],['autoMinutes','Automatic (min)',1440],
  ['reviewMinutes','Review (min)',1440],['ramp','Traffic enabled (%)',100],
  ['monthlyPlatform','Platform ($/month)',1e9],['implementation','Setup cost ($)',1e9],
  ['validatedFloor','Optional cap on eligible automation (%)',100]
];
function renderImpact(r) {
  scenario = r;
  const fields = settings.map(([key,label,max]) => {
    const raw = r.settings[key];
    const value = raw == null ? '' : max === 100 ? Number((raw*100).toFixed(8)) : raw;
    return `<label>${label}<input type="number" name="${key}" min="0" max="${max}" value="${value}"
      step="${key==='monthlyTickets'?1:'any'}" ${key==='validatedFloor'?'':'required'}></label>`;
  });
  view.innerHTML = `<div class="callout">Illustrative scenario based on synthetic cases. Actual savings have not been measured.</div>
    <div class="impact"><form class="panel pad" id="assumptions"><h2>Operating assumptions</h2>
    <div class="pair">${fields.slice(0,-1).join('')}</div>${fields.at(-1)}
    <small>Use average handling minutes per ticket. Leave the cap blank to use the passing automatic share from evaluation.</small>
    <div class="inline"><button class="primary">Recalculate</button><button type="button" id="defaults">Reset defaults</button></div></form>
    <div class="stack">
      ${stats([['Hours freed / month',r.monthlyHours.toFixed(1)],['Net value / month',usd(r.monthlyNet),true],
      ['First-year net',usd(r.firstYearNet)],['Setup payback',r.paybackMonths == null?'No payback':r.paybackMonths.toFixed(1)+' mo']])}
      <section class="panel pad"><h2>How the scenario works</h2>${facts([
        ['Eligible automatic share · synthetic',percent(r.eligibleRate)],
        ['Modeled automatic share',percent(r.modeledRate)],['Modeled review share',percent(r.reviewRate)],
        ['Remaining at baseline',percent(r.escalateRate)],['Monthly capacity value',usd(r.monthlyGross)]
      ])}
      <p>Monthly hours combine time saved on automatic and reviewed tickets. Labor cost converts hours into value. Platform fees reduce monthly value and setup cost reduces first-year value.</p>
      <p class="small">${h(r.assumptionNote)}</p></section>
    </div></div>`;
  $('#assumptions').oninput = () => notify('Inputs changed. Recalculate to update the displayed scenario.');
  $('#defaults').onclick = () => calculate({});
}

async function calculate(data) {
  const request = ++generation;
  try {
    const result = await api('impact',data);
    if (request === generation) { renderImpact(result); notify('Scenario updated.'); }
  } catch (e) { if (request === generation) notify(e.message,true); }
}

async function load() {
  const request = ++generation;
  page = ['evaluation','impact'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'queue';
  $('h1').textContent = {queue:'Support queue',evaluation:'Policy evaluation',impact:'Impact calculator'}[page];
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + page) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  $('#new').hidden = page !== 'queue';
  $('#new').disabled = true;
  notify();
  view.textContent = 'Loading…';
  try {
    if (page === 'queue') {
      const [tickets,metrics] = await Promise.all([api('tickets?view=summary'),api('metrics')]);
      if (request !== generation) return;
      items = tickets.items;
      detail = undefined;
      await renderQueue(metrics);
      if (request !== generation) return;
      $('#new').disabled = false;
    } else if (page === 'evaluation') {
      const data = await api('evaluation');
      if (request === generation) renderEvaluation(data);
    } else {
      const data = scenario || await api('impact',{});
      if (request === generation) renderImpact(data);
    }
  } catch (e) {
    if (request !== generation) return;
    notify(e.message,true);
    view.innerHTML = '<button id="retry">Try again</button>';
    $('#retry').onclick = load;
  }
}

async function changeTicket(operation,data) {
  const t = detail;
  if (!t || t.id !== selected) return;
  const request = ++generation;
  view.inert = true;
  $('#new').disabled = true;
  notify(data.mode === 'shadow' ? 'Checking policy…' : 'Saving…');
  try {
    const result = await api('tickets/'+encodeURIComponent(t.id)+'/'+operation,{...data,version:t.version});
    if (request !== generation) return;
    if (result.shadow) {
      detail = result;
      renderDetail(detail);
      notify('Shadow check complete. No changes saved.');
    } else {
      if (filter && filter !== result.state) filter = '';
      await load();
      if (page === 'queue' && active()?.version === result.version)
        notify(result.id + ' · ' + states[result.state] + (browserDemo ? '. Saved in this tab.' : '. Saved locally.'));
    }
  } catch (e) {
    if (request !== generation) return;
    if (e.status === 409) await load();
    notify(e.message,true);
  } finally {
    view.inert = false;
    if (page === 'queue') $('#new').disabled = false;
  }
}

view.onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.id) {
    selected = button.dataset.id;
    notify();
    updateSelection(false);
    if ($("#detail").getBoundingClientRect().top < 0) $("#detail").scrollIntoView();
  }
  if (button.id === 'retry-detail') updateSelection();
  if (button.id === 'export-evidence') {
    browserDemo.downloadEvidence(selected).catch(error => notify(error.message, true));
  }
  if (button.dataset.mode) changeTicket('process',{mode:button.dataset.mode});
};
view.onsubmit = event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  if (event.target.id === 'review') {
    changeTicket('review',{...data,decision:event.submitter.value});
  } else {
    for (const [key,,max] of settings) data[key] = data[key] === '' ? null : Number(data[key]) / (max === 100 ? 100 : 1);
    calculate(data);
  }
};

const dialog = $('dialog');
const create = $('#create');
const examples = $('#examples');
$('#close').onclick = () => dialog.close();
examples.onchange = () => {
  const item = items.find(t=>t.id===examples.value);
  create.elements.customerId.value = item?.customerId || '';
  create.elements.orderId.value = item?.orderId || '';
};
$('#new').onclick = () => {
  create.reset();
  $('#createError').textContent = '';
  examples.innerHTML = '<option value="">Enter IDs manually</option>' +
    items.filter(t=>t.source==='demo' && t.orderStatus).map(t=>`<option value="${h(t.id)}">${h(t.orderId)} · ${title(t.orderStatus)} · ${h(t.customerId)}</option>`).join('');
  examples.value = active()?.id || '';
  if (examples.selectedIndex < 0) examples.selectedIndex = 0;
  examples.onchange();
  dialog.showModal();
};
create.onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  try {
    const result = await api('tickets',{...Object.fromEntries(new FormData(create)),source:'inbox'});
    dialog.close();
    selected = result.id;
    filter = search = '';
    await load();
  } catch (e) { $('#createError').textContent = e.message; }
  finally { submit.disabled = false; }
};
if (browserDemo) {
  $('#brief').href = './case-study.html';
  $('#reviewer-demo').hidden = false;
  const openSample = () => {
    selected = 'T-101';
    search = filter = '';
    if (page === 'queue') return load();
    location.hash = '#queue';
  };
  $('#sample-ticket').onclick = openSample;
  $('#reset-demo').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    view.inert = true;
    try {
      await browserDemo.reset();
      scenario = undefined;
      await openSample();
    } catch (error) {
      notify(error.message, true);
    } finally {
      view.inert = false;
      button.disabled = false;
    }
  };
}
window.addEventListener('hashchange',load);
load();

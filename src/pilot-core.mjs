import { decide, owns } from './policy.mjs';

function check(ok, status, code, message) {
  if (!ok) throw Object.assign(new Error(message), { status, code });
}

function field(value, label, max = 100) {
  check(typeof value === 'string' && value.trim() && value.length <= max && !value.includes('\0'),
    400, 'invalid_input', 'Expected ' + label + ' to be 1–' + max + ' characters.');
  return value.trim();
}

function checkVersion(ticket, version) {
  check(ticket.version === version, 409, 'stale_version', 'Ticket changed. Refresh before continuing.');
}

export function createPilot(db, randomUUID) {
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, revision INTEGER NOT NULL, facts TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY, customerId TEXT NOT NULL, orderId TEXT NOT NULL,
      message TEXT NOT NULL, source TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new',
      version INTEGER NOT NULL DEFAULT 1, decision TEXT, orderRevision INTEGER
    );
    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY, ticketId TEXT NOT NULL REFERENCES tickets(id),
      event TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_ticket ON audit(ticketId, seq);
    CREATE TABLE IF NOT EXISTS approvals (
      ticketId TEXT PRIMARY KEY REFERENCES tickets(id), decision TEXT NOT NULL,
      actor TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS effects (
      ticketId TEXT PRIMARY KEY REFERENCES tickets(id), orderId TEXT NOT NULL REFERENCES orders(id),
      type TEXT NOT NULL, amountMinor INTEGER, chargeId TEXT, window TEXT, at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_credit ON effects(orderId) WHERE type='credit';
    CREATE UNIQUE INDEX IF NOT EXISTS one_refund ON effects(orderId, chargeId) WHERE type='refund';
  `);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const now = () => new Date().toISOString();

  function transaction(fn, write = true) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function log(id, event, actor, reason) {
    run('INSERT INTO audit(ticketId,event,actor,reason,at) VALUES(?,?,?,?,?)',
      id, event, actor, reason, now());
  }

  function read(id) {
    const row = get('SELECT * FROM tickets WHERE id=?', field(id, 'ticket ID'));
    check(row, 404, 'not_found', 'Ticket not found.');
    const order = JSON.parse(get('SELECT facts FROM orders WHERE id=?', row.orderId)?.facts ?? 'null');
    const approval = get('SELECT decision,actor,reason,at FROM approvals WHERE ticketId=?', row.id);
    const effect = get('SELECT type,amountMinor,chargeId,window,at FROM effects WHERE ticketId=?', row.id);
    return {
      ...row, decision: JSON.parse(row.decision),
      ...(owns(order, row) && { order }),
      audit: all('SELECT event,actor,reason,at FROM audit WHERE ticketId=? ORDER BY seq', row.id),
      ...(effect && { effect: Object.fromEntries(Object.entries(effect).filter(([, v]) => v !== null)) }),
      ...(approval && { approval: { ...approval } })
    };
  }

  function insert(input) {
    const ticket = {
      id: field(input?.id ?? randomUUID(), 'ticket ID'),
      customerId: field(input?.customerId, 'customer ID'),
      orderId: field(input?.orderId, 'order ID'),
      message: field(input?.message, 'message', 2000),
      source: field(input?.source ?? 'inbox', 'source', 50)
    };
    check(/^[A-Za-z0-9_-]+$/.test(ticket.id), 400, 'invalid_input', 'Use letters, digits, underscores or hyphens for ticket IDs.');
    const existing = get('SELECT * FROM tickets WHERE id=?', ticket.id);
    if (existing) {
      check(Object.keys(ticket).every(k => ticket[k] === existing[k]), 409, 'ticket_conflict',
        'This ticket ID already belongs to a different request.');
    } else {
      run('INSERT INTO tickets(id,customerId,orderId,message,source) VALUES(?,?,?,?,?)',
        ticket.id, ticket.customerId, ticket.orderId, ticket.message, ticket.source);
      log(ticket.id, 'received', 'intake', 'Request received via ' + ticket.source + '.');
    }
    return read(ticket.id);
  }

  function seed({ orders = [], tickets = [] }) {
    return transaction(() => {
      for (const order of orders) {
        check(Number.isSafeInteger(order.revision) && order.revision > 0 &&
          field(order.id, 'order ID') === order.id && field(order.customerId, 'customer ID') === order.customerId,
          400, 'invalid_order', 'Invalid order identity or revision.');
        const prior = get('SELECT facts FROM orders WHERE id=?', order.id);
        check(!prior || JSON.parse(prior.facts).customerId === order.customerId,
          409, 'owner_conflict', 'Order ownership is immutable.');
        run(`INSERT INTO orders VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET
          revision=excluded.revision, facts=excluded.facts WHERE excluded.revision > orders.revision`,
          order.id, order.revision, JSON.stringify(order));
      }
      tickets.forEach(insert);
    });
  }

  function apply(ticket, action) {
    const { order, id } = ticket;
    switch (action.type) {
      case 'reschedule': order.window = action.window; break;
      case 'credit': order.creditedMinor = action.amountMinor; break;
      case 'refund': order.charges.find(c => c.id === action.chargeId).status = 'refunded'; break;
      default: throw new Error('Unsupported order mutation.');
    }
    order.revision++;
    const update = run('UPDATE orders SET revision=?,facts=? WHERE id=? AND revision=?',
      order.revision, JSON.stringify(order), order.id, order.revision - 1);
    check(update.changes === 1, 409, 'stale_order', 'Order changed. Review the latest details.');
    const effect = run(`INSERT INTO effects VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
      id, order.id, action.type, action.amountMinor ?? null, action.chargeId ?? null, action.window ?? null, now());
    check(effect.changes === 1, 409, 'effect_conflict', 'This action has already been applied.');
    log(id, 'applied', 'simulator', 'Recorded a simulated ' + action.type + '.');
  }

  function process(id, { version, mode } = {}) {
    check(mode === 'shadow' || mode === 'live', 400, 'invalid_mode', 'Choose shadow or live mode.');
    return transaction(() => {
      const ticket = read(id);
      if (ticket.state !== 'new') return mode === 'shadow' ? { ...ticket, shadow: true } : ticket;
      checkVersion(ticket, version);
      const decision = decide(ticket.order, ticket);
      if (mode === 'shadow') return { ...ticket, decision, shadow: true };
      const state = { auto: 'resolved', review: 'pending_review', escalate: 'escalated' }[decision.disposition];
      run('UPDATE tickets SET state=?, version=version+1, decision=?, orderRevision=? WHERE id=?',
        state, JSON.stringify(decision), ticket.order?.revision ?? null, ticket.id);
      log(ticket.id, 'planned', 'policy', decision.rule + ' · ' + decision.reason);
      if (decision.disposition === 'auto' && decision.action.type !== 'status') apply(ticket, decision.action);
      log(ticket.id, state, 'policy', decision.draft);
      return read(ticket.id);
    }, mode === 'live');
  }

  function review(id, { version, decision, actor, reason } = {}) {
    check(decision === 'approve' || decision === 'reject', 400, 'invalid_decision', 'Choose approve or reject.');
    actor = field(actor, 'reviewer', 80);
    reason = field(reason, 'reason', 500);
    return transaction(() => {
      const ticket = read(id);
      if (ticket.approval?.decision === decision && ticket.approval.actor === actor &&
          ticket.approval.reason === reason) return ticket;
      checkVersion(ticket, version);
      check(ticket.state === 'pending_review', 409, 'not_pending', 'This ticket is not awaiting review.');
      if (decision === 'approve') {
        const current = decide(ticket.order, ticket);
        check(ticket.order?.revision === ticket.orderRevision && current.disposition === 'review' &&
          current.action.type === 'refund' && JSON.stringify(current) === JSON.stringify(ticket.decision),
          409, 'stale_order', 'Order or policy changed. Reject this proposal and request a new review.');
      }
      run('INSERT INTO approvals VALUES(?,?,?,?,?)', ticket.id, decision, actor, reason, now());
      log(ticket.id, decision === 'approve' ? 'approved' : 'rejected', actor, reason);
      if (decision === 'approve') apply(ticket, ticket.decision.action);
      const state = decision === 'approve' ? 'resolved' : 'escalated';
      run('UPDATE tickets SET state=?,version=version+1 WHERE id=?', state, ticket.id);
      log(ticket.id, state, 'policy', decision === 'approve' ? 'Simulated refund complete.' : 'Referred to a specialist.');
      return read(ticket.id);
    });
  }

  function summaries() {
    return all(`SELECT t.id,t.customerId,t.orderId,t.message,t.source,t.state,t.version,
      CASE WHEN t.source = 'demo' AND json_extract(o.facts,'$.customerId') = t.customerId
        THEN json_extract(o.facts,'$.status') END AS orderStatus
      FROM tickets t LEFT JOIN orders o ON o.id = t.orderId ORDER BY t.rowid`);
  }

  function metrics() {
    const totals = get(`SELECT COUNT(*) AS total,
      COUNT(*) FILTER (WHERE state='new') AS new,
      COUNT(*) FILTER (WHERE state='pending_review') AS pending_review,
      COUNT(*) FILTER (WHERE state='resolved') AS resolved,
      COUNT(*) FILTER (WHERE state='escalated') AS escalated,
      COUNT(*) FILTER (WHERE state='resolved' AND json_extract(decision,'$.disposition')='auto') AS autoResolved
      FROM tickets`);
    const ledger = get(`SELECT COUNT(*) AS effects,
      coalesce(sum(amountMinor) FILTER (WHERE type='credit'),0) AS creditedMinor,
      coalesce(sum(amountMinor) FILTER (WHERE type='refund'),0) AS refundedMinor FROM effects`);
    return { ...totals, ...ledger };
  }

  return {
    seed, process, review,
    intake: input => transaction(() => insert(input)),
    detail: id => transaction(() => read(id), false),
    list: () => transaction(() => all('SELECT id FROM tickets ORDER BY rowid').map(row => read(row.id)), false),
    summaries,
    metrics: () => transaction(metrics, false),
    close: () => db.close()
  };
}

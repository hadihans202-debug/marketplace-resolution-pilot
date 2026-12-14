import { decide, policyVersion } from './policy.mjs';

const MAX_ROWS = 10_000;
const dispositions = ['auto', 'review', 'escalate'];
const fields = ['line', 'ticketId', 'disposition', 'rule', 'action', 'amountMinor', 'window', 'expected', 'match'];
const hasText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

export function shadowBatch(text) {
  const results = [];
  const ids = new Set();
  const counts = Object.fromEntries(dispositions.map(disposition => [disposition, 0]));
  let labeled = 0;
  let matches = 0;
  for (const [index, raw] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const line = index + 1;
    if (!raw.trim()) continue;
    if (results.length >= MAX_ROWS) throw new Error('Use at most ' + MAX_ROWS + ' cases per batch');
    let record;
    try { record = JSON.parse(raw); }
    catch { throw new Error('Line ' + line + ': invalid JSON'); }
    const { order, ticket, expect } = record ?? {};
    if (!hasText(ticket?.id, 160) || !hasText(ticket.orderId, 160) ||
        !hasText(ticket.customerId, 160) || !hasText(ticket.message, 4000)) {
      throw new Error('Line ' + line + ': ticket needs id, orderId, customerId and a message of up to 4000 characters');
    }
    if (order !== null && (!hasText(order?.id, 160) || !hasText(order.customerId, 160))) {
      throw new Error('Line ' + line + ': order needs id and customerId, or null for a missing order');
    }
    if (expect !== undefined && !dispositions.includes(expect)) {
      throw new Error('Line ' + line + ': expect must be auto, review or escalate');
    }
    if (ids.has(ticket.id)) throw new Error('Line ' + line + ': duplicate ticket ID');
    ids.add(ticket.id);
    const { disposition, rule, action } = decide(order, ticket);
    const match = expect === undefined ? null : expect === disposition;
    counts[disposition]++;
    if (match !== null) labeled++;
    if (match) matches++;
    results.push({
      line, ticketId: ticket.id, disposition, rule, action: action.type,
      amountMinor: action.amountMinor ?? null, window: action.window ?? null,
      expected: expect ?? null, match,
    });
  }
  if (!results.length) throw new Error('Supply at least one JSONL case');
  return { policyVersion, summary: { total: results.length, counts, labeled, matches, mismatches: labeled - matches }, results };
}

export function shadowCsv(report) {
  const cell = value => {
    if (value === null) return '""';
    let data = String(value);
    if (typeof value === 'string' && (/^\s*[=+@-]/u.test(data) || /^[\t\r\n]/u.test(data))) data = "'" + data;
    return '"' + data.replaceAll('"', '""') + '"';
  };
  return [fields.join(','), ...report.results.map(row => fields.map(field => cell(row[field])).join(','))].join('\r\n') + '\r\n';
}

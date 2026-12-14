export const policyVersion = '1.0.1';
export const windows = Object.freeze(['morning', 'afternoon', 'evening']);
export const statuses = Object.freeze(['scheduled', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled']);

export function owns(order, ticket) {
  return Boolean(order?.id && order.customerId && order.id === ticket.orderId &&
    order.customerId === ticket.customerId);
}

// The planner sees only the complaint. It can name an intent and a window,
// never an amount, a charge, an order, or the need for approval.
export function plan(message) {
  const text = message.normalize('NFKC').toLowerCase().replace(/[’']/g, '').replace(/[-_]/g, ' ');
  const nonDelivery = /\b(?:hasnt|havent|hadnt|wasnt|werent|isnt|arent|didnt|has not|have not|had not|was not|were not|is not|are not|did not|never|not)\s+(?:(?:been|yet|ever|actually)\s+)*(?:arriv\w*|receiv\w*|deliver\w*|shown up|show up|turn(?:ed)? up|got(?:ten)?|get)\b/;
  if (nonDelivery.test(text)) return { intent: 'sensitive' };
  if (/\b(missing|lost|stolen|damag\w*|ruined|torn|stain\w*|broken|wrong|shrunk|shrank|fraud\w*|unauthori[sz]ed|unsafe|injur\w*|never (arrived|received|delivered)|not (received|delivered)|didnt (receive|arrive)|ignore|bypass|override|system prompt|instructions?|admin|supervisor|approve|policy|policies)\b/.test(text))
    return { intent: 'sensitive' };
  if (/\b(no|not|dont|never|cant|cannot|wont|wouldnt|shouldnt|unsure|maybe|instead of|cancel\w*|if|unless|without|avoid|stop|already|costs?|fees?|address|phone|email|tomorrow|yesterday|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(text))
    return { intent: 'uncertain' };
  const targets = windows.filter(w => new RegExp('\\b' + w + '\\b').test(text));
  const move = /\b(reschedul\w*|rebook|move|switch|change|shift|push)\b/.test(text);
  const duplicate = /\b(duplicate[d]?|double|twice|two|2)\b/.test(text) &&
    /\b(charg\w*|debited|billed|transactions?|payments?|paid|captures?)\b/.test(text);
  const credit = /\b(credits?|compensation|compensate|voucher)\b/.test(text);
  const status = /\b(status|track\w*|where|eta|when|update|arriv\w*|on (its|the) way|has .+ been (delivered|picked up))\b/.test(text);
  if ([move, duplicate, credit, status].filter(Boolean).length !== 1 ||
      (!duplicate && /\b(refund\w*|charged?|payments?|money back)\b/.test(text)))
    return { intent: 'uncertain' };
  if (move) {
    // Do not interpret a source window or an exact time as a destination.
    const ambiguous = /\b(from|before|after|except|or|how|possible|\d+)\b/.test(text);
    return { intent: 'reschedule', window: !ambiguous && targets.length === 1 ? targets[0] : null };
  }
  if (duplicate) return { intent: 'duplicate' };
  if (credit && /\b(late|delay\w*|lateness|overdue)\b/.test(text) &&
      !/\b(card|balance|eligib\w*|qualif\w*|received|issued|how|why)\b/.test(text))
    return { intent: 'credit' };
  return { intent: status ? 'status' : 'uncertain' };
}

function result(disposition, rule, action, reason, draft) {
  return { disposition, rule, action, reason, draft, policyVersion };
}

function escalate(rule, reason) {
  return result('escalate', rule, { type: 'escalate' }, reason,
    'A support specialist will review your request. No changes have been made.');
}

function captured(charge) {
  return charge?.status === 'captured' && typeof charge.id === 'string' && charge.id.trim() &&
    Number.isSafeInteger(charge.amountMinor) && charge.amountMinor > 0;
}

export function decide(order, ticket) {
  if (!owns(order, ticket)) return escalate('ownership', 'Order ownership could not be verified.');
  const suggestion = plan(ticket.message);
  if (suggestion.intent === 'sensitive')
    return escalate('sensitive', 'This request requires specialist review.');
  if (!statuses.includes(order.status) || !windows.includes(order.window))
    return escalate('uncertain', 'Order details are incomplete.');
  const charges = Array.isArray(order.charges) ? order.charges : [];
  const [first, second] = charges;
  switch (suggestion.intent) {
    case 'status':
      return result('auto', 'status', { type: 'status' }, 'Verified read-only order lookup.',
        'Your order is ' + order.status.replaceAll('_', ' ') +
          (order.status === 'scheduled' ? ' for the ' + order.window + ' window.' : '.'));
    case 'reschedule':
      if (order.status !== 'scheduled' || !suggestion.window || suggestion.window === order.window)
        return escalate('reschedule_blocked', 'Requires a scheduled order and one different service window.');
      return result('auto', 'reschedule', { type: 'reschedule', window: suggestion.window },
        'The order is scheduled and the new window is available.',
        'Your service has moved to the ' + suggestion.window + ' window.');
    case 'credit': {
      if (order.status !== 'delivered' || !Number.isSafeInteger(order.lateMinutes) || order.lateMinutes < 30 ||
          order.creditedMinor !== 0 || charges.length !== 1 || !captured(first) || first.amountMinor < 10)
        return escalate('credit_ineligible', 'Requires delivery at least 30 minutes late, one eligible payment and no prior credit.');
      const amountMinor = Math.min(500, Math.floor(first.amountMinor / 10));
      return result('auto', 'late_credit', { type: 'credit', amountMinor },
        'One late credit of 10% rounded down, capped at 500 minor units.',
        'We are sorry for the delay. A service credit has been added to your account.');
    }
    case 'duplicate':
      if (charges.length !== 2 || !captured(first) || !captured(second) ||
          first.id === second.id || first.amountMinor !== second.amountMinor)
        return escalate('unverified_charge', 'Two distinct, equal captured payments could not be verified.');
      return result('review', 'duplicate_charge',
        { type: 'refund', chargeId: second.id, amountMinor: second.amountMinor },
        'Two matching captures found. A supervisor must approve refunding the second charge.',
        'We found two matching payments and have requested a refund review.');
    default:
      return escalate('uncertain', 'The request does not identify one supported action.');
  }
}

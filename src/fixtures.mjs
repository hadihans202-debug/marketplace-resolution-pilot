/** Fictional laundry pickup orders. All amounts are USD cents. */
function order(number, status, amount, extras = {}) {
  return {
    id: 'O-' + number, customerId: 'C-' + number, status, window: 'morning',
    revision: 1, lateMinutes: 0, creditedMinor: 0,
    charges: [{id: 'CH-' + number, amountMinor: amount, status: 'captured'}],
    ...extras
  };
}

const orders = [
  order(101, 'delivered', 3400, {charges: [
    {id: 'CH-101A', amountMinor: 3400, status: 'captured'},
    {id: 'CH-101B', amountMinor: 3400, status: 'captured'}
  ]}),
  order(102, 'out_for_delivery', 2800, {window: 'afternoon'}),
  order(103, 'scheduled', 2250),
  order(104, 'delivered', 4250, {lateMinutes: 46, window: 'evening'}),
  order(105, 'delivered', 3300),
  order(106, 'delivered', 2900),
  order(107, 'picked_up', 2500),
  order(108, 'scheduled', 3100, {window: 'afternoon'})
];

const tickets = [
  'I was charged twice for this pickup. Please refund the duplicate charge.',
  'Where is my order?',
  'Please reschedule my pickup to the evening.',
  'My delivery was late. Can I get a credit?',
  'One of my shirts is missing.',
  'My jacket was damaged.',
  'Where is my order?',
  'I need help with my pickup.'
].map((message, index) => ({
  id: 'T-' + (101 + index), orderId: orders[index].id,
  customerId: index === 6 ? 'C-999' : orders[index].customerId,
  message, source: 'demo'
}));

export const demoFixture = {orders, tickets};

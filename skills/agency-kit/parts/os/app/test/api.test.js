const test = require('node:test'), assert = require('node:assert/strict');
const { load } = require('./load'), { makeEnv, lead, csv } = require('./fakes');

const boot = opts => {
  const env = makeEnv(opts), A = load(env.globals);
  A.now_ = () => new Date('2026-12-12T07:00:00Z');
  const call = (n, p) => JSON.parse(A.api(n, JSON.stringify(p || {})));
  return { env, A, call };
};
const client = { name: 'Riya', business: 'Glow Clinic', email: 'riya@glow.example', lead_id: 'L-0001' };

test('first open asks for setup, then works', () => {
  const { call } = boot();
  assert.equal(call('getState').data.needsSetup, true);
  assert.equal(call('setup').ok, true);
  assert.equal(call('getState').data.funnel.counts.Total, 0);
  assert.equal(call('getState').data.agency.name, 'Demo Agency');
});

test('only listed actions run', () => {
  const { call } = boot();
  call('setup');
  for (const n of ['deleteRows', 'constructor', '__proto__', 'nope']) assert.equal(call(n).ok, false);
});

test('test and live are never mixed', () => {
  const { call } = boot();
  call('setup');
  call('importLeads', { csv: csv(lead()) });
  const o = call('createOrder', { client, type: 'Paid work', package: 'P', quantity: 2, amount: 1000, dueNow: 1000, currency: 'INR' }).data.orderId;
  call('markPaid', { orderId: o, date: '2026-12-12', method: 'UPI', amount: 1000, reference: 'U1' });
  let s = call('getState').data;
  assert.equal(s.money.cash, 1000);
  assert.equal(s.orders.length, 1);
  assert.equal(s.funnel.counts.Client, 1);
  call('saveSettings', { mode: 'live' });
  s = call('getState').data;
  assert.equal(s.money.cash, 0);
  assert.equal(s.orders.length, 0);
  assert.equal(s.funnel.counts.Client, 0);
  assert.equal(s.payments.length, 0);
});

test('a broken Leads tab does not take the dashboard down', () => {
  const { env, call } = boot();
  call('setup');
  env.books.book1.deleteSheet(env.books.book1.getSheetByName('Leads'));
  const r = call('getState');
  assert.equal(r.ok, true);
  assert.match(r.data.leadsError, /Leads/);
});

test('settings: only known keys, values checked', () => {
  const { call } = boot();
  call('setup');
  assert.equal(call('saveSettings', { counter_receipt_live: 1 }).ok, false);
  assert.equal(call('saveSettings', { mode: 'prod' }).ok, false);
  assert.equal(call('saveSettings', { opening_date: 'soon' }).ok, false);
  assert.equal(call('saveSettings', { opening_balance: '2500' }).ok, true);
  assert.equal(call('getState').data.money.cash, 2500);
});

test('meetings: upcoming ones only, soonest first', () => {
  const { call } = boot();
  call('setup');
  call('importLeads', { csv: csv(lead(), lead({ business: 'B', email: 'b@b.example', phone: '', website: '' }), lead({ business: 'C', email: 'c@c.example', phone: '', website: '' })) });
  call('updateLead', { leadId: 'L-0001', meeting: '2026-12-15T15:30', meet_link: 'https://meet.example/abc' });
  call('updateLead', { leadId: 'L-0002', meeting: '2026-12-14T09:00' });
  call('updateLead', { leadId: 'L-0003', meeting: '2026-12-01T09:00' });
  const s = call('getState').data;
  assert.deepEqual(s.meetings.map(m => [m.business, m.when]), [['B', '2026-12-14 09:00'], ['Glow Clinic', '2026-12-15 15:30']]);
  assert.equal(s.funnel.counts.Meeting, 3);
  assert.equal(s.leads[0].status, 'Meeting booked');
});

test('an action answers with the fresh numbers, so the page needs no second trip', () => {
  const { call } = boot();
  call('setup');
  const r = call('addExpense', { date: '2026-12-12', category: 'Ads', amount: 100 });
  assert.equal(r.state.money.cash, -100);
  assert.equal(call('addExpense', { date: 'x', category: 'Ads', amount: 1 }).state, undefined);
});

test('the Money screen gets the revenue split, and it always adds up', () => {
  const { call } = boot();
  call('setup');
  const make = (amount, email) => call('createOrder', { client: { name: 'A', email }, type: 'Paid work', package: 'P', quantity: 2, amount, dueNow: amount, currency: 'INR' }).data.orderId;
  call('markPaid', { orderId: make(5000, 'a@x.example'), date: '2026-12-12', method: 'UPI', amount: 2500, reference: 'U1' });
  make(800, 'b@x.example'); // a draft is not revenue yet
  call('addExpense', { date: '2026-12-12', category: 'Ads', amount: 160 });
  const r = call('getState').data.money.revenue;
  assert.deepEqual(r, { total: { INR: 5000, USD: 0 }, received: 2500, toReceive: { INR: 2500, USD: 0 }, expenses: 160, fees: 0, left: 2340 });
});

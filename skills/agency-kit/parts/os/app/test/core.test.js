const test = require('node:test'), assert = require('node:assert/strict');
const { load, plain } = require('./load');
const C = load({});
const eq = (a, b) => assert.deepEqual(plain(a), b);

const order = o => Object.assign({ id: 'DEMO-0001', type: 'Paid work', status: 'Invoiced', amount: 9999, currency: 'INR' }, o);
const pay = p => Object.assign({ order_id: 'DEMO-0001', kind: 'payment', currency: 'INR', fee_base: 0 }, p);

test('money adds up in paise', () => {
  assert.equal(C.addMoney([0.1, 0.2]), 0.3);
  assert.equal(C.addMoney([4999.5, 4999.5]), 9999);
  assert.equal(C.toMinor(1.005), 101);
});

test('part payment, then the rest', () => {
  const p1 = pay({ amount: 4999.5 }), p2 = pay({ amount: 4999.5 });
  eq(C.orderTotals(order(), [p1]), { received: 4999.5, balance: 4999.5 });
  assert.equal(C.paymentStatus(order(), []), 'Invoiced');
  assert.equal(C.paymentStatus(order(), [p1]), 'Part-paid');
  assert.equal(C.paymentStatus(order(), [p1, p2]), 'Paid');
  eq(C.orderTotals(order(), [p1, p2]), { received: 9999, balance: 0 });
});

test('payments of other orders are ignored', () => {
  eq(C.orderTotals(order(), [pay({ order_id: 'DEMO-0002', amount: 500 })]), { received: 0, balance: 9999 });
});

test('a refund leaves nothing owed', () => {
  const ps = [pay({ amount: 9999 }), pay({ kind: 'refund', amount: -9999 })];
  assert.equal(C.paymentStatus(order(), ps), 'Refunded');
  eq(C.orderTotals(order({ status: 'Refunded' }), ps), { received: 0, balance: 0 });
});

test('manual amounts are checked against the balance', () => {
  assert.equal(C.checkManualAmount(5000, 9999), '');
  assert.equal(C.checkManualAmount(9999, 9999), '');
  assert.match(C.checkManualAmount(10000, 9999), /more than/);
  assert.match(C.checkManualAmount(0, 9999), /amount/i);
  assert.match(C.checkManualAmount(-5, 9999), /amount/i);
  assert.match(C.checkManualAmount('abc', 9999), /amount/i);
});

test('P&L by month: fees are their own line, refunds hit the refund month', () => {
  const payments = [
    pay({ date: '2026-12-10', amount: 10000, gross_base: 10000, fee_base: 236, net_base: 9764 }),
    pay({ date: '2027-01-05', kind: 'refund', amount: -10000, gross_base: -10000, fee_base: 0, net_base: -10000 }),
  ];
  const other = [{ date: '2026-12-11', in_base: 299 }];
  const expenses = [{ date: '2026-12-12', amount_base: 500 }];
  const m = plain(C.moneyByMonth(payments, other, expenses, '2026-12', '2027-01'));
  eq(m[0], { month: '2026-12', orders: 10000, other: 299, fees: 236, expenses: 500, profit: 9563, cashIn: 10063, cashOut: 500 });
  eq(m[1], { month: '2027-01', orders: -10000, other: 0, fees: 0, expenses: 0, profit: -10000, cashIn: 0, cashOut: 10000 });
});

test('entries before the opening date never change the balance', () => {
  const open = { balance: 1000, date: '2026-12-01' };
  const payments = [pay({ date: '2026-11-30', net_base: 700 }), pay({ date: '2026-12-01', net_base: 100 })];
  assert.equal(C.cashBalance(open, payments, [{ date: '2026-12-02', in_base: 50 }], [{ date: '2026-12-03', amount_base: 30 }]), 1120);
});

test('money owed: only invoiced and part-paid orders, currencies apart', () => {
  const orders = [order(), order({ id: 'B', status: 'Draft' }), order({ id: 'C', status: 'Cancelled' }), order({ id: 'D', status: 'Refunded' }),
    order({ id: 'E', currency: 'USD', amount: 250, status: 'Part-paid' })];
  eq(C.receivables(orders, [pay({ order_id: 'E', amount: 100, currency: 'USD' })]), { INR: 9999, USD: 150 });
});

const lead = l => Object.assign({ id: '1', priority: 'A', status: 'Sent', sentAt: '2026-12-11 16:27' }, l);
test('funnel counts every stage a lead reached', () => {
  const leads = [
    lead({ id: '1' }),
    lead({ id: '2', status: 'New', sentAt: '' }),
    lead({ id: '3', status: 'Bounced', replyAt: '2026-12-11 17:00', replyType: 'bounce' }),
    lead({ id: '4', replyType: 'out_of_office' }),
    lead({ id: '5', status: 'Needs you', replyAt: '2026-12-11 17:00', replyType: 'question' }),
    lead({ id: '6', status: 'Meeting booked', replyAt: '2026-12-11 17:00', replyType: 'meeting_time' }),
    lead({ id: '7', status: 'Replied' }),
    lead({ id: '8', status: 'Brand new status' }),
  ];
  const clients = [{ id: 'C1', lead_id: '6' }, { id: 'C2', lead_id: '7' }];
  const orders = [order({ client_id: 'C1', status: 'Paid' }), order({ id: 'T', client_id: 'C2', type: 'Trial', status: 'Trial', amount: 0 })];
  const f = plain(C.funnel(leads, clients, orders, [pay({ amount: 9999 })], C.DEFAULT_STAGES));
  eq(f.counts, { Total: 8, Contacted: 7, Replied: 3, Meeting: 2, Trial: 2, Client: 1 });
  eq(f.unmapped, ['Brand new status']);
  assert.equal(f.stageById['7'], 'Trial');
});

test('an unpaid order does not make a client', () => {
  const f = C.funnel([lead()], [{ id: 'C1', lead_id: '1' }], [order({ client_id: 'C1' })], [], C.DEFAULT_STAGES);
  assert.equal(f.counts.Client, 0);
});

test('retainers roll into the next month', () => {
  assert.equal(C.nextPeriod('2026-12'), '2027-01');
  assert.equal(C.nextPeriod('2026-09'), '2026-10');
  const o = order({ status: 'Paid', period: '2026-12' });
  assert.equal(C.renewalsDue([o], '2026-12-25').length, 0);
  assert.equal(C.renewalsDue([o], '2026-12-26').length, 1);
  assert.equal(C.renewalsDue([o, order({ id: 'N', status: 'Draft', period: '2027-01', renewed_from: 'DEMO-0001' })], '2026-12-28').length, 0);
  assert.equal(C.renewalsDue([order({ status: 'Paid', period: '' })], '2026-12-28').length, 0);
});

test('dates are checked', () => {
  assert.equal(C.isDate('2026-12-12'), true);
  assert.equal(C.isDate('2026-02-30'), false);
  assert.equal(C.isDate('12/12/2026'), false);
});

test('formatting and escaping', () => {
  assert.equal(C.fmtMoney(123456.5, 'INR'), 'INR 1,23,456.50');
  assert.equal(C.fmtMoney(1250, 'USD'), 'USD 1,250.00');
  assert.equal(C.esc('<img src=x onerror="a">&\''), '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;');
});

test('active clients: paid, with work left or this month\'s retainer', () => {
  const orders = [
    order({ id: 'A', client_id: '1', quantity: 2, status: 'Paid' }), order({ id: 'B', client_id: '2', quantity: 1, status: 'Paid' }),
    order({ id: 'C', client_id: '3', quantity: 1, status: 'Paid', period: '2026-12' }), order({ id: 'D', client_id: '4', quantity: 5 }),
    order({ id: 'E', client_id: '5', quantity: 5, status: 'Refunded' }),
  ];
  const ps = ['A', 'B', 'C', 'E'].map(id => pay({ order_id: id, amount: 9999 }));
  const ds = ['A', 'B', 'C'].map(id => ({ order_id: id }));
  assert.equal(C.activeClients(orders, ps, ds, '2026-12'), 2);
});

test('dates read naturally in client mail', () => {
  assert.equal(C.niceDate('2026-12-05'), '5 Dec 2026');
  assert.equal(C.niceDate('2027-01'), 'Jan 2027');
});

test('revenue splits into received and still to come, and expenses come off what was received', () => {
  // Two half-paid orders, one cancelled, five expenses.
  const orders = [order({ id: 'V', amount: 6000, status: 'Part-paid' }), order({ id: 'S', amount: 4000, status: 'Part-paid' }), order({ id: 'X', amount: 9999, status: 'Cancelled' })];
  const paid = (id, n, fee) => pay({ order_id: id, amount: n, gross_base: n, fee_base: fee || 0, net_base: n - (fee || 0) });
  const payments = [paid('V', 3000), paid('S', 2000)], expenses = [100, 200, 300, 400, 50].map(amount_base => ({ amount_base }));
  eq(C.revenueSummary(payments, [], expenses, C.receivables(orders, payments)),
    { total: { INR: 10000, USD: 0 }, received: 5000, toReceive: { INR: 5000, USD: 0 }, expenses: 1050, fees: 0, left: 3950 });
  // Other income counts as received, fees come off, dollars still owed stay in dollars.
  eq(C.revenueSummary([paid('V', 2500, 59)], [{ in_base: 299.5 }], [{ amount_base: 100 }], { INR: 2500, USD: 150 }),
    { total: { INR: 5299.5, USD: 150 }, received: 2799.5, toReceive: { INR: 2500, USD: 150 }, expenses: 100, fees: 59, left: 2640.5 });
  // A refund takes the money back out of revenue.
  eq(C.revenueSummary([paid('V', 2500), paid('V', -2500)], [], [], { INR: 0, USD: 0 }).total, { INR: 0, USD: 0 });
});

test('csv: quotes, commas, line breaks and the Excel mark', () => {
  eq(C.parseCsv('\uFEFFa,b\r\n"x, y","line 1\nline ""2"""\r\n\r\nlast,'), [['a', 'b'], ['x, y', 'line 1\nline "2"'], ['last', '']]);
});

test('the same business is recognised by email, phone, site or Instagram, but not by a shared host', () => {
  const same = (a, b) => C.leadKeys(a).some(k => C.leadKeys(b).includes(k));
  assert.ok(same({ phone: '+91 98765 43210' }, { phone: '098765-43210' }));
  assert.ok(same({ website: 'https://www.glow.example/contact' }, { website: 'glow.example' }));
  assert.ok(same({ instagram: 'https://www.instagram.com/glow/' }, { instagram: 'https://instagram.com/Glow?hl=en' }));
  assert.ok(!same({ website: 'https://facebook.com/a' }, { website: 'https://facebook.com/b' }));
  assert.ok(!same({ website: 'https://mygoogle.example' }, {}) && C.leadKeys({ website: 'https://mygoogle.example' }).length === 1);
});

test('replies are sorted, and anything unclear counts as a real reply', () => {
  const r = (text, from = 'a@b.example', subject = 'Re: hi') => C.replyType(from, subject, text);
  assert.equal(r('Address not found', 'mailer-daemon@googlemail.com'), 'bounce');
  assert.equal(r('I am out of the office until Monday'), 'out_of_office');
  assert.equal(r('STOP'), 'stop');
  assert.equal(r('Please remove me from your list'), 'stop');
  assert.equal(r('No thanks, we are all set'), 'no');
  for (const s of ['Sure, send it over', 'We had to stop posting last month, can you help?', 'How much is it?']) assert.equal(r(s), 'reply', s);
  assert.equal(C.ownWords('Yes please\n\nOn Mon, 14 Dec 2026 at 11:00, Sam <sam@x.example> wrote:\n> Not for you? Reply "stop"'), 'Yes please');
});

test('tasks repeat from today, not from weeks ago', () => {
  assert.equal(C.nextDue('2026-12-01', 'daily', '2026-12-12'), '2026-12-13');
  assert.equal(C.nextDue('2026-11-30', 'weekly', '2026-12-12'), '2026-12-14');
  assert.equal(C.nextDue('2026-10-28', 'monthly', '2026-12-12'), '2026-12-28');
  assert.equal(C.firstDue({ repeat: 'weekly', day: 1 }, '2026-12-12'), '2026-12-14');
  assert.equal(C.firstDue({ repeat: 'weekly', day: 6 }, '2026-12-12'), '2026-12-12');
  assert.equal(C.firstDue({ repeat: 'monthly', day: 1 }, '2026-12-12'), '2027-01-01');
});

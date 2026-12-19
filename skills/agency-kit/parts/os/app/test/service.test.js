const test = require('node:test'), assert = require('node:assert/strict');
const { load, plain } = require('./load'), { makeEnv } = require('./fakes');

function boot({ live = false, send = false, keys = true, opts, agency } = {}) {
  const env = makeEnv(opts), A = load(env.globals, agency);
  A.now_ = () => new Date('2026-12-12T07:00:00Z');
  A.setupDb();
  if (keys) for (const m of ['test', 'live']) A.saveRazorpayKeys({ mode: m, keyId: `rzp_${m}_abc`, keySecret: env.rz.secret });
  A.saveSettings({ upi_id: 'owner@upi', bank_details: 'Bank of Test\nA/C 123', bank_details_intl: 'SWIFT TESTINBB', mode: live ? 'live' : 'test', send_to_clients: send ? 'ON' : 'OFF' });
  const rows = t => { A.resetCache_(); return plain(A.readTable(t)); };
  const order = (o = {}) => A.createOrder(Object.assign({
    client: { name: 'Riya', business: 'Glow Clinic', email: 'riya@glow.example', country: 'India', source: 'Outreach', lead_id: 'L-0001' },
    type: 'Paid work', package: 'Basic', quantity: 8, amount: 9999, dueNow: o.amount || 9999, currency: 'INR', period: '2026-12',
  }, o)).orderId;
  const get = id => rows('Orders').find(o => o.id === id);
  return { env, A, rows, order, get };
}
const upi = (orderId, o) => Object.assign({ orderId, date: '2026-12-12', method: 'UPI', amount: 9999, reference: 'UTR1' }, o);

test('full link flow: invoice, payment found, receipt, once only', () => {
  const { env, A, rows, order, get } = boot({ live: true, send: true });
  const id = order();
  A.sendInvoice({ orderId: id });
  const o = get(id), link = env.rz.links[o.link_id];
  assert.equal(o.status, 'Invoiced');
  assert.equal(link.amount, 999900);
  assert.deepEqual(link.notify, { sms: false, email: false });
  assert.equal(link.reminder_enable, false);
  const inv = env.mails[0];
  assert.equal(inv.to, 'riya@glow.example');
  for (const s of [link.short_url, 'owner@upi', 'Bank of Test', id, '9,999.00']) assert.ok(inv.htmlBody.includes(s), s);
  assert.ok(inv.inlineImages.upiqr);
  env.rz.payLink(o.link_id);
  A.checkPayments();
  A.checkPayments();
  const [p, ...more] = rows('Payments');
  assert.equal(more.length, 0);
  assert.equal(get(id).status, 'Paid');
  assert.deepEqual([p.gross_base, p.fee_base, p.net_base, p.method, p.date], [9999, 235.98, 9763.02, 'Razorpay', '2026-12-12']);
  assert.equal(env.mails.length, 2);
  assert.equal(env.mails[1].to, 'riya@glow.example');
  assert.equal(env.mails[1].attachments[0].type, 'application/pdf');
  assert.ok(env.mails[1].attachments[0].data.includes('RCPT-0001'));
});

test('split order: half by link, rest by UPI, two receipts', () => {
  const { env, A, rows, order, get } = boot({ live: true, send: true });
  const id = order({ dueNow: 4999.5 });
  A.sendInvoice({ orderId: id });
  env.rz.payLink(get(id).link_id);
  A.checkPayments();
  assert.equal(get(id).status, 'Part-paid');
  A.sendInvoice({ orderId: id });
  const second = env.rz.links[get(id).link_id];
  assert.equal(second.amount, 499950);
  assert.equal(Object.keys(env.rz.links).length, 2);
  A.markPaid(upi(id, { amount: 4999.5 }));
  assert.equal(get(id).status, 'Paid');
  assert.equal(second.status, 'cancelled');
  assert.deepEqual(rows('Payments').map(p => p.receipt_no), ['RCPT-0001', 'RCPT-0002']);
  assert.equal(env.mails.length, 4);
});

test('link already paid, then Mark paid: recorded once, Mark paid refused', () => {
  const { env, A, rows, order, get } = boot();
  const id = order();
  A.sendInvoice({ orderId: id });
  env.rz.payLink(get(id).link_id);
  assert.throws(() => A.markPaid(upi(id)), /already paid/i);
  assert.equal(rows('Payments').length, 1);
  assert.equal(rows('Payments')[0].method, 'Razorpay');
});

test('mail failure keeps the money and retries the receipt without repeating it', () => {
  const { env, A, rows, order } = boot();
  const id = order();
  env.mailFails = true;
  assert.match(A.markPaid(upi(id)).warning, /receipt/i);
  assert.equal(rows('Payments').length, 1);
  assert.equal(rows('Payments')[0].receipt_sent_at, '');
  env.mailFails = false;
  A.checkPayments();
  A.checkPayments();
  assert.equal(env.mails.length, 1);
  assert.equal(rows('Payments')[0].receipt_no, 'TEST-0001');
});

test('test mode never mails a client, even with the switch ON', () => {
  const { env, A, order } = boot({ send: true });
  const id = order();
  A.sendInvoice({ orderId: id });
  A.markPaid(upi(id));
  assert.deepEqual(env.mails.map(m => m.to), ['owner@example.com', 'owner@example.com']);
  assert.ok(env.mails.every(m => m.subject.startsWith('[PREVIEW]')));
});

test('live with the switch OFF: preview to the owner, order stays Draft', () => {
  const { env, A, order, get } = boot({ live: true });
  const id = order();
  const r = A.sendInvoice({ orderId: id });
  assert.equal(env.mails[0].to, 'owner@example.com');
  assert.equal(get(id).status, 'Draft');
  assert.equal(r.preview, true);
  A.saveSettings({ send_to_clients: 'ON' });
  A.sendInvoice({ orderId: id });
  assert.equal(env.mails[1].to, 'riya@glow.example');
  assert.equal(get(id).status, 'Invoiced');
  assert.equal(Object.keys(env.rz.links).length, 1, 'same link reused');
});

test('Razorpay refuses the link: nothing sent, can send without it', () => {
  const { env, A, order, get } = boot();
  env.rz.fail = (p, m) => p === '/payment_links' && m === 'post';
  const id = order({ currency: 'USD', amount: 250 });
  assert.throws(() => A.sendInvoice({ orderId: id }), e => e.code === 'LINK_FAILED' && /Razorpay says no/.test(e.message));
  assert.equal(env.mails.length, 0);
  assert.equal(get(id).status, 'Draft');
  A.sendInvoice({ orderId: id, skipLink: true });
  const html = env.mails[0].htmlBody;
  assert.ok(html.includes('SWIFT TESTINBB'));
  assert.ok(!html.includes('owner@upi'));
  assert.ok(!html.includes('rzp.io'));
});

test('works before Razorpay exists: UPI and bank only', () => {
  const { env, A, order, get } = boot({ keys: false });
  const id = order();
  A.sendInvoice({ orderId: id });
  assert.equal(get(id).status, 'Invoiced');
  assert.equal(env.rz.calls.length, 0);
});

test('one broken order does not stop the others', () => {
  const { env, A, order, get, rows } = boot();
  const a = order(), b = order({ package: 'Second' });
  A.sendInvoice({ orderId: a });
  A.sendInvoice({ orderId: b });
  env.rz.payLink(get(b).link_id);
  const broken = get(a).link_id;
  env.rz.fail = p => p.includes(broken);
  A.checkPayments();
  assert.equal(get(b).status, 'Paid');
  assert.equal(get(a).status, 'Invoiced');
  assert.ok(rows('Log').some(l => l.type === 'Error' && l.ref === a));
});

test('a fee that arrives late is filled in later', () => {
  const { env, A, order, get, rows } = boot();
  env.rz.feeDelay = true;
  const id = order();
  A.sendInvoice({ orderId: id });
  const pid = env.rz.payLink(get(id).link_id);
  A.checkPayments();
  assert.equal(rows('Payments')[0].fee_base, '');
  env.rz.payments[pid].fee = 23600;
  A.checkPayments();
  assert.equal(rows('Payments')[0].fee_base, 236);
  assert.equal(rows('Payments')[0].net_base, 9763);
});

test('bad Mark paid input is refused', () => {
  const { A, order, rows } = boot();
  const id = order();
  assert.throws(() => A.markPaid(upi(id, { amount: 10000 })), /more than/);
  assert.throws(() => A.markPaid(upi(id, { reference: ' ' })), /reference/i);
  assert.throws(() => A.markPaid(upi(id, { date: '2026-12-13' })), /future/i);
  assert.throws(() => A.markPaid(upi(id, { date: 'x' })), /date/i);
  assert.throws(() => A.markPaid(upi(id, { method: 'Barter' })), /how they paid/i);
  A.markPaid(upi(id, { amount: 5000 }));
  assert.throws(() => A.markPaid(upi(id, { amount: 4999, reference: 'utr1 ' })), /already recorded/i);
  assert.equal(rows('Payments').length, 1);
});

test('USD by bank uses the typed rate, or the day rate', () => {
  const { A, order, rows } = boot();
  const usd = { currency: 'USD', amount: 250 };
  A.markPaid(upi(order(usd), { method: 'Bank', amount: 250, fxRate: 88.5, reference: 'W1' }));
  A.markPaid(upi(order(usd), { method: 'Bank', amount: 250, reference: 'W2' }));
  assert.deepEqual(rows('Payments').map(p => p.gross_base), [22125, 22500]);
});

test('USD without any exchange rate is refused, not guessed', () => {
  const { env, A, order, rows } = boot();
  env.fx = 0;
  const id = order({ currency: 'USD', amount: 250 });
  assert.throws(() => A.markPaid(upi(id, { method: 'Bank', amount: 250 })), /exchange rate/i);
  assert.equal(rows('Payments').length, 0);
});

test('USD link uses the rupee amount Razorpay reports', () => {
  const { env, A, order, get, rows } = boot();
  const id = order({ currency: 'USD', amount: 250 });
  A.sendInvoice({ orderId: id });
  env.rz.payLink(get(id).link_id, { base_amount: 2275000, base_currency: 'INR', fee: 68250 });
  A.checkPayments();
  const p = rows('Payments')[0];
  assert.deepEqual([p.gross_base, p.fx_rate, p.fee_base, p.net_base], [22750, 91, 682.5, 22067.5]);
});

test('refund and cancel rules', () => {
  const { A, order, get, rows } = boot();
  const a = order(), b = order({ package: 'B' });
  A.markPaid(upi(a, { amount: 5000 }));
  assert.throws(() => A.cancelOrder({ orderId: a }), /Refund/);
  const refund = { orderId: a, amount: 5000, date: '2026-12-12', reason: 'changed mind' };
  assert.throws(() => A.refundOrder({ ...refund, amount: 6000 }), /more than/);
  A.refundOrder(refund);
  assert.equal(get(a).status, 'Refunded');
  assert.equal(rows('Payments')[1].net_base, -5000);
  assert.throws(() => A.refundOrder(refund), /Nothing/);
  A.cancelOrder({ orderId: b });
  assert.equal(get(b).status, 'Cancelled');
  assert.throws(() => A.sendInvoice({ orderId: b }), /Cancelled/);
  assert.throws(() => A.refundOrder({ ...refund, orderId: b }), /Nothing/);
});

test('cancelling an order closes its link', () => {
  const { env, A, order, get } = boot();
  const id = order();
  A.sendInvoice({ orderId: id });
  A.cancelOrder({ orderId: id });
  assert.equal(env.rz.links[get(id).link_id].status, 'cancelled');
});

test('a trial has deliveries but no money steps', () => {
  const { env, A, order, get, rows } = boot();
  const id = order({ type: 'Trial', amount: 500, quantity: 1 });
  assert.equal(get(id).amount, 0);
  assert.equal(get(id).status, 'Trial');
  assert.throws(() => A.sendInvoice({ orderId: id }), /Trial/);
  assert.throws(() => A.markPaid(upi(id)), /Trial/);
  A.addDelivery({ orderId: id, date: '2026-12-12', title: 'Reel 1', link: 'https://x.example/1' });
  assert.equal(rows('Deliveries').length, 1);
  assert.equal(env.mails.length, 0);
});

test('renew copies the retainer once', () => {
  const { A, order, get } = boot();
  const id = order();
  const n = A.renewOrder({ orderId: id }).orderId;
  assert.deepEqual([get(n).period, get(n).status, get(n).amount, get(n).renewed_from, get(n).link_id], ['2027-01', 'Draft', 9999, id, '']);
  assert.throws(() => A.renewOrder({ orderId: id }), /already/);
  assert.throws(() => A.renewOrder({ orderId: order({ period: '' }) }), /monthly/);
});

test('same lead, same client row', () => {
  const { order, rows } = boot();
  order();
  order({ package: 'Two' });
  assert.equal(rows('Clients').length, 1);
});

test('resending a receipt keeps its number', () => {
  const { env, A, order, rows } = boot();
  A.markPaid(upi(order()));
  A.resendReceipt({ paymentId: rows('Payments')[0].id });
  assert.equal(env.mails.length, 2);
  assert.equal(rows('Payments')[0].receipt_no, 'TEST-0001');
});

test('clearing test data leaves live rows alone', () => {
  const { A, order, rows } = boot();
  A.markPaid(upi(order()));
  A.addExpense({ date: '2026-12-12', category: 'ads', amount: 10 });
  A.saveSettings({ mode: 'live' });
  order({ package: 'Real' });
  A.addExpense({ date: '2026-12-12', category: 'ads', amount: 20 });
  A.clearTestData();
  for (const tab of ['Clients', 'Orders', 'Expenses']) {
    assert.equal(rows(tab).length, 1, tab);
    assert.equal(rows(tab)[0].mode, 'live');
  }
  assert.equal(rows('Payments').length, 0);
});

test('hostile names stay text in mail', () => {
  const { env, A, order } = boot();
  A.sendInvoice({ orderId: order({ client: { name: '<script>x</script>', business: '=1+1', email: 'a@b.example' } }) });
  assert.ok(!env.mails[0].htmlBody.includes('<script>'));
});

test('bad orders are refused', () => {
  const { order } = boot();
  assert.throws(() => order({ client: { name: 'A', business: 'B', email: 'nope' } }), /email/i);
  assert.throws(() => order({ amount: -1 }), /amount/i);
  assert.throws(() => order({ dueNow: 10000 }), /more than/i);
  assert.throws(() => order({ currency: 'EUR' }), /currency/i);
  assert.throws(() => order({ quantity: -1 }), /quantity/i);
});

test('secrets: checked, stored privately, never shown', () => {
  const { env, A, rows } = boot();
  assert.throws(() => A.saveRazorpayKeys({ mode: 'test', keyId: 'rzp_live_abc', keySecret: 'x' }), /test key/i);
  assert.throws(() => A.saveRazorpayKeys({ mode: 'test', keyId: 'rzp_test_abc', keySecret: 'wrong' }), /Authentication/);
  const all = JSON.stringify([rows('Settings'), rows('Log'), A.getState()]);
  assert.ok(!all.includes(env.rz.secret));
});

test('a date typed by hand in the sheet still counts in the right month', () => {
  const { env, A, rows } = boot();
  A.addExpense({ date: '2026-12-12', category: 'ads', amount: 10 });
  const s = env.books.book1.getSheetByName('Expenses');
  s.rows[1][s.rows[0].indexOf('date')] = new Date('2026-12-09T18:30:00Z'); // midnight 10 Dec in India
  assert.equal(rows('Expenses')[0].date, '2026-12-10');
});

test('an existing client gets linked when their lead is picked later', () => {
  const { order, rows } = boot();
  const c = { name: 'Riya', business: 'Glow Clinic', email: 'Riya@glow.example' };
  order({ client: c });
  order({ client: { ...c, lead_id: 'L-0001' }, package: 'Two' });
  assert.equal(rows('Clients').length, 1);
  assert.equal(rows('Clients')[0].lead_id, 'L-0001');
});

test('check now says so when another check is running', () => {
  const { env, A } = boot();
  env.globals.LockService.getScriptLock = () => ({ tryLock: () => false, waitLock() {}, releaseLock() {} });
  assert.match(JSON.parse(A.api('checkNow')).error, /already running/);
});

test('an agency that works in dollars and euros has no rupees, UPI or Razorpay anywhere', () => {
  const { env, A, order, rows } = boot({ keys: false, agency: { currencies: ['USD', 'EUR'], prefix: 'NL', unit: 'page', units: 'pages' } });
  A.saveSettings({ pay_link: 'https://paypal.example/me' });
  env.fx = 1.1;
  const a = order({ currency: 'USD', amount: 900 }), b = order({ currency: 'EUR', amount: 100, package: 'B' });
  assert.equal(a, 'TEST-NL-0001');
  A.sendInvoice({ orderId: a });
  const html = env.mails[0].htmlBody;
  assert.ok(html.includes('https://paypal.example/me') && html.includes('USD 900.00') && html.includes('8 pages'));
  assert.ok(!/UPI|INR|Razorpay/.test(html));
  A.markPaid(upi(b, { method: 'PayPal', amount: 100, reference: 'PP1' }));
  assert.equal(rows('Payments')[0].gross_base, 110);
  assert.throws(() => A.markPaid(upi(a, { amount: 900, reference: 'X' })), /how they paid/i);
  A.resetCache_();
  assert.deepEqual(plain(A.getState().money.owed), { USD: 900, EUR: 0 });
});

// The actions: orders, invoices, payments, receipts, refunds, deliveries and the 10-minute check.

// ---------- small checks ----------

function text_(v, label, required) {
  var s = String(v == null ? '' : v).trim();
  if (required && !s) throw new Error('Fill in: ' + label + '.');
  return s.slice(0, 1000);
}

function pastDate_(v) {
  if (!isDate(v)) throw new Error('Enter a valid date.');
  if (v > today_()) throw new Error('The date is in the future.');
  return v;
}

function money_(v, label) {
  if (!isFinite(Number(v)) || toMinor(v) <= 0) throw new Error('Enter an ' + (label || 'amount') + ' above zero.');
  return round2(v);
}

function currency_(v) {
  if (AGENCY.currencies.indexOf(v) < 0) throw new Error('The currency must be ' + AGENCY.currencies.join(' or ') + '.');
  return v;
}

function link_(v) {
  var s = text_(v);
  if (s && !/^https:\/\/\S+$/i.test(s)) throw new Error('The link must start with https://');
  return s;
}

// Base currency per 1 unit of the foreign one on a date. Returns 0 when the rate service has no answer.
function dayRate_(currency, date) {
  var key = 'fx_' + currency + '_' + date, cache = CacheService.getScriptCache(), hit = cache.get(key);
  if (hit) return Number(hit);
  try {
    var res = UrlFetchApp.fetch('https://api.frankfurter.dev/v1/' + date + '?base=' + currency + '&symbols=' + BASE, { muteHttpExceptions: true });
    var rate = res.getResponseCode() === 200 ? Number(JSON.parse(res.getContentText()).rates[BASE]) : 0;
    if (rate > 0) cache.put(key, String(rate), 21600);
    return rate > 0 ? rate : 0;
  } catch (e) {
    return 0;
  }
}

function rateFor_(currency, date, typed) {
  if (currency === BASE) return 1;
  var rate = Number(typed) > 0 ? Number(typed) : dayRate_(currency, date);
  if (!(rate > 0)) throw new Error('Could not get the exchange rate. Type the rate yourself.');
  return rate;
}

function fxRate(p) {
  return { rate: dayRate_(currency_(p.currency), pastDate_(p.date)) };
}

// ---------- orders ----------

function createOrder(p) {
  var mode = getSettings().mode;
  var trial = p.type === 'Trial';
  var currency = currency_(p.currency || BASE);
  var amount = trial ? 0 : money_(p.amount);
  var dueNow = trial ? 0 : money_(p.dueNow || p.amount);
  if (toMinor(dueNow) > toMinor(amount)) throw new Error('The first payment is more than the order total.');
  var quantity = Number(p.quantity);
  if (!(quantity >= 0) || quantity % 1 !== 0) throw new Error('The quantity must be 0 or more.');
  var period = text_(p.period);
  if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('The month must look like 2026-12.');
  var pack = text_(p.package, 'package', true);
  var client = saveClient_(p.client || {}, currency, mode);
  var order = insertRow('Orders', {
    id: nextId('order_' + mode, mode === 'live' ? AGENCY.prefix : 'TEST-' + AGENCY.prefix),
    client_id: client.id, type: trial ? 'Trial' : 'Paid work', package: pack, quantity: quantity,
    amount: amount, due_now: dueNow, currency: currency, period: period, status: trial ? 'Trial' : 'Draft', mode: mode,
    link_seq: 0, notes: text_(p.notes), created_at: stamp_()
  });
  logEvent('Order', order.id, (trial ? 'Trial' : 'Order') + ' created for ' + (client.business || client.name));
  return { orderId: order.id };
}

// The same lead or email in the same mode is the same client.
function saveClient_(c, currency, mode) {
  var data = {
    name: text_(c.name, 'client name', true), business: text_(c.business), email: text_(c.email, 'client email', true),
    phone: text_(c.phone), country: text_(c.country), currency: currency
  };
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(data.email)) throw new Error('That email address does not look right.');
  var leadId = text_(c.lead_id);
  var same = readTable('Clients').filter(function (r) {
    return r.mode === mode && ((leadId && String(r.lead_id) === leadId) || String(r.email).toLowerCase() === data.email.toLowerCase());
  })[0];
  if (same) {
    if (leadId && !same.lead_id) data.lead_id = leadId;
    return updateRow('Clients', same.id, data);
  }
  data.id = nextId('client', 'C');
  data.source = text_(c.source) || (leadId ? 'Outreach' : 'Other');
  data.lead_id = leadId;
  data.mode = mode;
  data.created_at = stamp_();
  return insertRow('Clients', data);
}

function paidWork_(orderId) {
  var order = findRow_('Orders', orderId);
  if (order.type === 'Trial') throw new Error('This is a free Trial, so there is nothing to pay.');
  if (order.status === 'Cancelled' || order.status === 'Refunded') throw new Error('This order is ' + order.status + '.');
  return order;
}

function cancelOrder(p) {
  var order = findRow_('Orders', p.orderId);
  syncLink_(order);
  if (paymentsOf(order, readTable('Payments')).length) throw new Error('This order has a payment. Use Refund instead.');
  if (order.status === 'Cancelled') throw new Error('This order is already cancelled.');
  closeLink_(order);
  updateRow('Orders', order.id, { status: 'Cancelled' });
  logEvent('Order', order.id, 'Cancelled');
  return {};
}

function renewOrder(p) {
  var old = findRow_('Orders', p.orderId);
  if (old.type === 'Trial' || !/^\d{4}-\d{2}$/.test(old.period)) throw new Error('Only monthly orders can be renewed.');
  var done = readTable('Orders').some(function (o) { return o.renewed_from === old.id && o.status !== 'Cancelled'; });
  if (done) throw new Error('This order has already been renewed.');
  var order = insertRow('Orders', {
    id: nextId('order_' + old.mode, old.mode === 'live' ? AGENCY.prefix : 'TEST-' + AGENCY.prefix),
    client_id: old.client_id, type: old.type, package: old.package, quantity: old.quantity, amount: old.amount, due_now: old.amount,
    currency: old.currency, period: nextPeriod(old.period), status: 'Draft', mode: old.mode, link_seq: 0,
    renewed_from: old.id, created_at: stamp_()
  });
  logEvent('Order', order.id, 'Renewed from ' + old.id);
  return { orderId: order.id };
}

// ---------- payment links ----------

function hasOpenLink_(order) { return !!order.link_id && order.link_status === 'open'; }

function needKeys_(order) {
  var keys = razorpayKeys_(order.mode);
  if (!keys) throw new Error('The Razorpay ' + order.mode + ' keys are missing in Settings.');
  return keys;
}

// Asks Razorpay about an open link and records anything paid on it.
function syncLink_(order) {
  if (!hasOpenLink_(order)) return;
  var keys = needKeys_(order);
  var link = fetchLink_(keys, order.link_id);
  [].concat(link.payments || []).forEach(function (lp) {
    if (lp.status !== 'captured') return;
    if (findPayment_(lp.payment_id)) return;
    recordLinkPayment_(order, fetchPayment_(keys, lp.payment_id));
  });
  if (['paid', 'cancelled', 'expired'].indexOf(link.status) >= 0) updateRow('Orders', order.id, { link_status: link.status });
}

function closeLink_(order) {
  if (!hasOpenLink_(order)) return;
  cancelLink_(needKeys_(order), order.link_id);
  updateRow('Orders', order.id, { link_status: 'cancelled' });
}

function feeBase_(rp) {
  return rp.fee === null || rp.fee === undefined ? '' : rp.fee / 100;
}

function recordLinkPayment_(order, rp) {
  var date = Utilities.formatDate(new Date(rp.created_at * 1000), TZ, 'yyyy-MM-dd');
  var amount = rp.amount / 100;
  var base = rp.currency !== BASE && rp.base_amount && rp.base_currency === BASE ? rp.base_amount / 100 : null;
  recordPayment_(order, {
    date: date, method: 'Razorpay', amount: amount, currency: rp.currency,
    fx_rate: base ? Math.round(base / amount * 10000) / 10000 : rateFor_(rp.currency, date),
    gross_base: base, fee_base: feeBase_(rp), reference: rp.id
  });
}

// ---------- invoice ----------

function sendInvoice(p) {
  var order = paidWork_(p.orderId);
  syncLink_(order);
  var totals = orderTotals(order, readTable('Payments'));
  if (totals.balance <= 0) throw new Error('This order is already paid in full.');
  var client = findRow_('Clients', order.client_id);
  var due = totals.received > 0 ? totals.balance : Math.min(order.due_now || order.amount, order.amount);
  prepareLink_(order, client, due, p.skipLink);
  var who = sendInvoiceMail_(order, client, due, totals.received);
  var patch = { invoice_sent_at: stamp_(), invoice_sent_to: who.preview ? 'Preview only' : who.to };
  // A live preview has not reached the client, so nothing is owed yet.
  if (order.status === 'Draft' && !(who.preview && order.mode === 'live')) patch.status = 'Invoiced';
  updateRow('Orders', order.id, patch);
  logEvent('Invoice', order.id, (who.preview ? 'Preview sent to you' : 'Sent to ' + who.to) + ', ' + fmtMoney(due, order.currency));
  return { preview: who.preview, to: who.to };
}

function prepareLink_(order, client, due, skip) {
  var keys = razorpayKeys_(order.mode);
  var reusable = hasOpenLink_(order) && toMinor(order.link_amount) === toMinor(due) && !skip;
  if (reusable) return;
  closeLink_(order);
  if (!keys || skip) return;
  var seq = (Number(order.link_seq) || 0) + 1, link;
  updateRow('Orders', order.id, { link_seq: seq });
  try {
    link = createLink_(keys, order, client, due, order.id + '-' + seq);
  } catch (e) {
    var err = new Error(e.message);
    err.code = 'LINK_FAILED';
    throw err;
  }
  updateRow('Orders', order.id, { link_id: link.id, link_url: link.short_url, link_amount: due, link_status: 'open' });
}

// ---------- payments and receipts ----------

function sameRef_(a, b) { return String(a).trim().toUpperCase() === String(b).trim().toUpperCase(); }

function findPayment_(reference) {
  return readTable('Payments').filter(function (p) { return sameRef_(p.reference, reference); })[0];
}

function recordPayment_(order, p) {
  var gross = p.gross_base === null || p.gross_base === undefined ? round2(p.amount * p.fx_rate) : p.gross_base;
  var payment = insertRow('Payments', {
    id: nextId('payment', 'P'), order_id: order.id, kind: 'payment', date: p.date, method: p.method, amount: p.amount,
    currency: p.currency, fx_rate: p.fx_rate, gross_base: gross, fee_base: p.fee_base,
    net_base: addMoney([gross, -(Number(p.fee_base) || 0)]), reference: String(p.reference).trim(), mode: order.mode, created_at: stamp_()
  });
  var all = readTable('Payments'), patch = { status: paymentStatus(order, all) };
  if (patch.status === 'Paid') patch.paid_at = p.date;
  updateRow('Orders', order.id, patch);
  logEvent('Payment', order.id, p.method + ' ' + fmtMoney(p.amount, p.currency) + ' received');
  var received = orderTotals(order, all).received;
  if (toMinor(received) > toMinor(order.amount)) {
    logEvent('Error', order.id, 'Paid more than the order total: ' + fmtMoney(addMoney([received, -order.amount]), order.currency) + ' extra');
  }
  return trySendReceipt_(payment);
}

// Never throws: the money is already recorded, and the 10-minute check tries again.
function trySendReceipt_(payment) {
  try {
    sendReceipt_(payment);
    return true;
  } catch (e) {
    if (payment.receipt_error !== e.message) {
      updateRow('Payments', payment.id, { receipt_error: e.message });
      logEvent('Error', payment.order_id, 'Receipt not sent yet: ' + e.message);
    }
    return false;
  }
}

function sendReceipt_(payment) {
  var order = findRow_('Orders', payment.order_id), client = findRow_('Clients', order.client_id);
  if (!payment.receipt_no) {
    updateRow('Payments', payment.id, {
      receipt_no: nextId('receipt_' + payment.mode, payment.mode === 'live' ? 'RCPT' : 'TEST')
    });
  }
  // The balance as it stood after this payment, so a resent receipt reads the same.
  var mine = paymentsOf(order, readTable('Payments')), upTo = mine.slice(0, mine.indexOf(payment) + 1);
  var received = addMoney(upTo.map(function (x) { return x.amount; }));
  var who = sendReceiptMail_(order, client, payment, { balance: Math.max(0, addMoney([order.amount, -received])) });
  updateRow('Payments', payment.id, {
    receipt_sent_at: stamp_(), receipt_sent_to: who.preview ? 'Preview only' : who.to, receipt_error: ''
  });
  logEvent('Receipt', order.id, payment.receipt_no + (who.preview ? ' preview sent to you' : ' sent to ' + who.to));
  return who;
}

function resendReceipt(p) {
  var payment = findRow_('Payments', p.paymentId);
  if (payment.kind !== 'payment') throw new Error('Refunds have no receipt.');
  var who = sendReceipt_(payment);
  return { preview: who.preview, to: who.to };
}

function markPaid(p) {
  var order = paidWork_(p.orderId);
  if (PAY_METHODS.indexOf(p.method) < 0) throw new Error('Choose how they paid: ' + PAY_METHODS.join(', ') + '.');
  var date = pastDate_(p.date);
  var reference = text_(p.reference, 'transaction reference', true);
  if (findPayment_(reference)) throw new Error('A payment with this reference is already recorded.');
  syncLink_(order);
  var balance = orderTotals(order, readTable('Payments')).balance;
  if (balance <= 0) throw new Error('This order is already paid. The Razorpay payment has been recorded.');
  var problem = checkManualAmount(p.amount, balance);
  if (problem) throw new Error(problem);
  var rate = rateFor_(order.currency, date, p.fxRate);
  var warnings = [];
  try {
    closeLink_(order);
  } catch (e) {
    warnings.push('The payment link could not be closed (' + e.message + '). Cancel it in Razorpay so nobody pays twice.');
    logEvent('Error', order.id, 'Payment link still open: ' + e.message);
  }
  var sent = recordPayment_(order, {
    date: date, method: p.method, amount: round2(p.amount), currency: order.currency, fx_rate: rate, fee_base: 0, reference: reference
  });
  if (!sent) warnings.push('The payment is saved, but the receipt did not go out. It will be tried again within 10 minutes.');
  return { warning: warnings.join(' ') };
}

function refundOrder(p) {
  var order = findRow_('Orders', p.orderId);
  syncLink_(order);
  var mine = paymentsOf(order, readTable('Payments'));
  var received = orderTotals(order, mine).received;
  if (received <= 0) throw new Error('Nothing has been received on this order.');
  if (mine.some(function (x) { return x.kind === 'refund'; })) throw new Error('This order has already been refunded.');
  var amount = money_(p.amount);
  if (toMinor(amount) > toMinor(received)) throw new Error('That is more than the ' + received + ' received.');
  var date = pastDate_(p.date), reason = text_(p.reason, 'reason', true);
  closeLink_(order);
  var rate = addMoney(mine.map(function (x) { return x.gross_base; })) / received;
  var gross = round2(amount * rate);
  var id = nextId('payment', 'P');
  insertRow('Payments', {
    id: id, order_id: order.id, kind: 'refund', date: date, method: 'Refund', amount: -amount, currency: order.currency,
    fx_rate: Math.round(rate * 10000) / 10000, gross_base: -gross, fee_base: 0, net_base: -gross, reference: 'REFUND-' + id,
    reason: reason, mode: order.mode, created_at: stamp_()
  });
  updateRow('Orders', order.id, { status: 'Refunded' });
  logEvent('Refund', order.id, fmtMoney(amount, order.currency) + ': ' + reason);
  return {};
}

// ---------- the 10-minute check (runs on a timer) ----------

function checkPayments() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try {
    resetCache_();
    readTable('Orders').filter(hasOpenLink_).forEach(function (order) {
      guarded_(order.id, function () { syncLink_(order); });
    });
    readTable('Payments').forEach(function (p) {
      if (p.kind !== 'payment') return;
      if (p.method === 'Razorpay' && p.fee_base === '') guarded_(p.order_id, function () { fillFee_(p); });
      if (!p.receipt_sent_at) trySendReceipt_(p);
    });
    SpreadsheetApp.flush();
    return true;
  } finally {
    lock.releaseLock();
  }
}

function guarded_(ref, fn) {
  try {
    fn();
  } catch (e) {
    var known = readTable('Log').slice(-200).some(function (l) { return l.type === 'Error' && l.ref === ref && l.message === e.message; });
    if (!known) logEvent('Error', ref, e.message);
  }
}

function fillFee_(p) {
  var fee = feeBase_(fetchPayment_(needKeys_(p), p.reference));
  if (fee !== '') updateRow('Payments', p.id, { fee_base: fee, net_base: addMoney([p.gross_base, -fee]) });
}

// ---------- deliveries, expenses, other income ----------

function addDelivery(p) {
  var order = findRow_('Orders', p.orderId);
  if (order.status === 'Cancelled') throw new Error('This order is Cancelled.');
  insertRow('Deliveries', {
    id: nextId('delivery', 'D'), order_id: order.id, date: pastDate_(p.date), title: text_(p.title, 'title', true),
    link: link_(p.link), mode: order.mode
  });
  logEvent('Delivery', order.id, text_(p.title));
  return {};
}

function addExpense(p) {
  insertRow('Expenses', {
    id: nextId('expense', 'E'), date: pastDate_(p.date), category: text_(p.category, 'category', true),
    amount_base: money_(p.amount), note: text_(p.note), mode: getSettings().mode
  });
  return {};
}

function addOtherIncome(p) {
  var currency = currency_(p.currency || BASE), date = pastDate_(p.date), amount = money_(p.amount);
  var rate = rateFor_(currency, date, p.fxRate);
  insertRow('Other income', {
    id: nextId('other', 'I'), date: date, source: text_(p.source, 'source', true), amount: amount, currency: currency,
    fx_rate: rate, in_base: round2(amount * rate), note: text_(p.note), mode: getSettings().mode
  });
  return {};
}

function deleteEntry(p) {
  if (['Deliveries', 'Expenses', 'Other income'].indexOf(p.tab) < 0) throw new Error('That cannot be deleted here.');
  var row = findRow_(p.tab, p.id);
  deleteRows(p.tab, function (r) { return r.id === row.id; });
  logEvent('Deleted', row.id, p.tab + ': ' + (row.title || row.category || row.source) + ' ' + row.date + ' ' + (row.amount_base || row.in_base || ''));
  return {};
}

// ---------- settings ----------

var SETTING_CHECKS = {
  mode: function (v) { return v === 'test' || v === 'live'; },
  send_to_clients: function (v) { return v === 'ON' || v === 'OFF'; },
  business_name: function (v) { return v.length > 0; },
  upi_id: function (v) { return v === '' || /^[\w.\-]+@[\w.\-]+$/.test(v); },
  pay_link: function (v) { return v === '' || /^https:\/\/\S+$/.test(v); },
  bank_details: null, bank_details_intl: null, packages: null, expense_categories: null,
  outreach: function (v) { return v === 'ON' || v === 'OFF'; },
  daily_limit: function (v) { return /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 50; },
  followup_1: null, followup_2: null, postal_address: null,
  morning_mail: function (v) { return v === 'ON' || v === 'OFF'; },
  opening_balance: function (v) { return v !== '' && isFinite(Number(v)); },
  opening_date: function (v) { return isDate(v); },
  extra_stages: function (v) {
    return v.split('\n').every(function (l) { return !l.trim() || STAGES.indexOf(l.split('=').pop().trim()) >= 0; });
  }
};

function saveSettings(p) {
  var keys = Object.keys(p), clean = {};
  keys.forEach(function (k) {
    if (!Object.prototype.hasOwnProperty.call(SETTING_CHECKS, k)) throw new Error('Unknown setting: ' + k);
    var v = String(p[k] == null ? '' : p[k]).trim();
    if (SETTING_CHECKS[k] && !SETTING_CHECKS[k](v)) throw new Error('Check this setting: ' + k.replace(/_/g, ' ') + '.');
    clean[k] = k === 'opening_balance' ? round2(v) : v;
  });
  var next = getSettings();
  keys.forEach(function (k) { next[k] = clean[k]; });
  if (next.outreach === 'ON' && !next.postal_address) throw new Error('Add your postal address first. Cold email laws in many countries require it in every message.');
  keys.forEach(function (k) { saveSetting(k, clean[k]); });
  if ('mode' in clean) logEvent('Settings', '', 'Mode: ' + clean.mode);
  if ('outreach' in clean) logEvent('Settings', '', 'Outreach sending: ' + clean.outreach);
  if ('send_to_clients' in clean) logEvent('Settings', '', 'Emails to clients: ' + clean.send_to_clients);
  return {};
}

function stageMap_() {
  var map = {};
  Object.keys(DEFAULT_STAGES).forEach(function (k) { map[k] = DEFAULT_STAGES[k]; });
  String(getSettings().extra_stages).split('\n').forEach(function (line) {
    var i = line.lastIndexOf('=');
    if (i > 0) map[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  return map;
}

function clearTestData() {
  // Links first, so no forgotten test link is left open.
  readTable('Orders').filter(function (o) { return o.mode === 'test' && hasOpenLink_(o); }).forEach(function (o) {
    guarded_(o.id, function () { closeLink_(o); });
  });
  var n = 0;
  ['Clients', 'Orders', 'Payments', 'Deliveries', 'Other income', 'Expenses'].forEach(function (tab) {
    n += deleteRows(tab, function (r) { return r.mode === 'test'; });
  });
  logEvent('Settings', '', 'Test data cleared: ' + n + ' rows');
  return { rows: n };
}

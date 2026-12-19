// Pure rules: money, order status, funnel, P&L. No Google calls in this file.

var STAGES = ['New', 'Contacted', 'Replied', 'Meeting', 'Trial', 'Client'];

// What each lead status means for the funnel. Extra statuses can be mapped in Settings.
var DEFAULT_STAGES = {
  'New': 'New',
  'Sending': 'Contacted',
  'Sent': 'Contacted',
  'Follow-up sent': 'Contacted',
  'Contacted by hand': 'Contacted',
  'Closed - no reply': 'Contacted',
  'Bounced': 'Contacted',
  'Needs you': 'Replied',
  'Replied': 'Replied',
  'Not interested': 'Replied',
  'Opted out': 'Replied',
  'Meeting booked': 'Meeting'
};

// ---------- money ----------

function toMinor(n) {
  var v = Number(n) || 0;
  return Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-6);
}

function round2(n) { return toMinor(n) / 100; }

function addMoney(list) {
  return list.reduce(function (sum, n) { return sum + toMinor(n); }, 0) / 100;
}

function fmtMoney(n, currency) {
  var parts = Math.abs(round2(n)).toFixed(2).split('.');
  var whole = currency === 'INR'
    ? parts[0].replace(/(\d)(?=(\d\d)+\d$)/g, '$1,')
    : parts[0].replace(/\B(?=(\d{3})+$)/g, ',');
  return currency + ' ' + (n < 0 ? '-' : '') + whole + '.' + parts[1];
}

// ---------- orders ----------

function paymentsOf(order, payments) {
  return payments.filter(function (p) { return p.order_id === order.id; });
}

function orderTotals(order, payments) {
  var received = addMoney(paymentsOf(order, payments).map(function (p) { return p.amount; }));
  var closed = ['Cancelled', 'Refunded', 'Trial'].indexOf(order.status) >= 0;
  return { received: received, balance: closed ? 0 : Math.max(0, addMoney([order.amount, -received])) };
}

function paymentStatus(order, payments) {
  var mine = paymentsOf(order, payments);
  if (!mine.length) return order.status;
  if (mine.some(function (p) { return p.kind === 'refund'; })) return 'Refunded';
  var received = addMoney(mine.map(function (p) { return p.amount; }));
  return received >= round2(order.amount) ? 'Paid' : 'Part-paid';
}

// Returns '' when fine, otherwise the message to show.
function checkManualAmount(amount, balance) {
  if (!isFinite(Number(amount)) || toMinor(amount) <= 0) return 'Enter an amount above zero.';
  if (toMinor(amount) > toMinor(balance)) return 'That is more than the ' + round2(balance) + ' still owed on this order.';
  return '';
}

// Kept per currency: an unpaid foreign invoice has no exchange rate yet.
function receivables(orders, payments) {
  var out = {};
  AGENCY.currencies.forEach(function (c) { out[c] = 0; });
  orders.forEach(function (o) {
    if (o.status !== 'Invoiced' && o.status !== 'Part-paid') return;
    out[o.currency] = addMoney([out[o.currency] || 0, orderTotals(o, payments).balance]);
  });
  return out;
}

// ---------- P&L and cash ----------

function monthsBetween(from, to) {
  var list = [];
  for (var m = from; m <= to; m = nextPeriod(m)) list.push(m);
  return list;
}

function moneyByMonth(payments, other, expenses, fromMonth, toMonth) {
  return monthsBetween(fromMonth, toMonth).map(function (month) {
    var inMonth = function (r) { return String(r.date).slice(0, 7) === month; };
    var sum = function (rows, key) { return addMoney(rows.map(function (r) { return r[key]; })); };
    var ps = payments.filter(inMonth);
    var orders = sum(ps, 'gross_base');
    var fees = sum(ps, 'fee_base');
    var otherSum = sum(other.filter(inMonth), 'in_base');
    var spent = sum(expenses.filter(inMonth), 'amount_base');
    var refunds = -sum(ps.filter(function (p) { return p.kind === 'refund'; }), 'gross_base');
    return {
      month: month,
      orders: orders,
      other: otherSum,
      fees: fees,
      expenses: spent,
      profit: addMoney([orders, otherSum, -fees, -spent]),
      cashIn: addMoney([orders, refunds, otherSum, -fees]),
      cashOut: addMoney([spent, refunds])
    };
  });
}

// All time. total = received + still to receive. Foreign money still owed stays in its own currency until it is paid.
function revenueSummary(payments, other, expenses, owed) {
  var sum = function (rows, key) { return addMoney(rows.map(function (r) { return r[key]; })); };
  var received = addMoney([sum(payments, 'gross_base'), sum(other, 'in_base')]);
  var spent = sum(expenses, 'amount_base'), fees = sum(payments, 'fee_base');
  var total = {};
  Object.keys(owed).forEach(function (c) { total[c] = owed[c]; });
  total[BASE] = addMoney([received, owed[BASE] || 0]);
  return {
    total: total,
    received: received, toReceive: owed, expenses: spent, fees: fees,
    left: addMoney([received, -spent, -fees])
  };
}

// Anything dated before the opening date is already inside the opening balance.
function cashBalance(opening, payments, other, expenses, untilMonth) {
  var counts = function (r) {
    return r.date >= opening.date && (!untilMonth || String(r.date).slice(0, 7) <= untilMonth);
  };
  return addMoney([opening.balance]
    .concat(payments.filter(counts).map(function (p) { return p.net_base; }))
    .concat(other.filter(counts).map(function (o) { return o.in_base; }))
    .concat(expenses.filter(counts).map(function (e) { return -e.amount_base; })));
}

// ---------- funnel ----------

function leadReach(lead, stageMap) {
  var reach = Math.max(0, STAGES.indexOf(stageMap[lead.status]));
  if (lead.sentAt) reach = Math.max(reach, 1);
  var realReply = lead.replyAt && ['bounce', 'out_of_office'].indexOf(lead.replyType) < 0;
  if (realReply) reach = Math.max(reach, 2);
  if (lead.meeting) reach = Math.max(reach, 3);
  return reach;
}

function funnel(leads, clients, orders, payments, stageMap) {
  var real = leads;
  var paidOrder = {};
  payments.forEach(function (p) { if (p.kind === 'payment') paidOrder[p.order_id] = true; });
  var byLead = {};
  clients.forEach(function (c) {
    if (c.lead_id === '' || c.lead_id == null) return;
    orders.forEach(function (o) {
      if (o.client_id !== c.id || o.status === 'Cancelled') return;
      var reach = o.type === 'Trial' ? 4 : paidOrder[o.id] ? 5 : 0;
      byLead[c.lead_id] = Math.max(byLead[c.lead_id] || 0, reach);
    });
  });
  var counts = { Total: real.length };
  STAGES.slice(1).forEach(function (s) { counts[s] = 0; });
  var stageById = {}, unmapped = [];
  real.forEach(function (l) {
    if (l.status && !stageMap[l.status] && unmapped.indexOf(l.status) < 0) unmapped.push(l.status);
    var reach = Math.max(leadReach(l, stageMap), byLead[l.id] || 0);
    stageById[l.id] = STAGES[reach];
    for (var i = 1; i <= reach; i++) counts[STAGES[i]]++;
  });
  return { counts: counts, stageById: stageById, unmapped: unmapped };
}

// ---------- dates and retainers ----------

function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

function nextPeriod(period) {
  var y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
  return m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0');
}

function addDays(date, n) {
  return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}

// 0 = Sunday
function weekday(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); }

// ---------- tasks ----------

var REPEATS = ['', 'daily', 'weekly', 'monthly'];

// t.day is a weekday for weekly tasks (0 = Sunday) and a day of the month for monthly ones.
function firstDue(t, today) {
  if (t.repeat === 'weekly' && t.day !== undefined) return addDays(today, (Number(t.day) - weekday(today) + 7) % 7);
  if (t.repeat === 'monthly' && t.day) {
    var d = today.slice(0, 8) + String(Math.min(28, t.day)).padStart(2, '0');
    return d >= today ? d : nextPeriod(today.slice(0, 7)) + d.slice(7);
  }
  return t.due || today;
}

// The next date after today, so a task left for three weeks does not come back three times.
function nextDue(due, repeat, today) {
  var next = due;
  do {
    if (repeat === 'monthly') next = nextPeriod(next.slice(0, 7)) + '-' + String(Math.min(28, Number(next.slice(8)))).padStart(2, '0');
    else next = addDays(next, repeat === 'weekly' ? 7 : 1);
  } while (next <= today);
  return next;
}

// ---------- leads ----------

// Reads a CSV file: quoted cells, commas and line breaks inside quotes, and the mark Excel puts first.
function parseCsv(text) {
  var rows = [], row = [], cell = '', quoted = false, s = String(text).replace(/^\uFEFF/, '');
  for (var i = 0; i < s.length; i++) {
    var c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (v) { return v !== ''; }); });
}

function hostOf(url) {
  var m = /^(?:https?:\/\/)?(?:www\.)?([^\/?#]+)/i.exec(String(url || '').trim());
  return m ? m[1].toLowerCase() : '';
}

// Two leads are the same business if any of these match. Shared hosts say nothing about who it is.
function leadKeys(l) {
  var keys = [], host = hostOf(l.website), phone = String(l.phone || '').replace(/\D/g, '').slice(-9);
  if (l.email) keys.push('mail:' + String(l.email).trim().toLowerCase());
  if (phone.length >= 7) keys.push('tel:' + phone);
  if (host && !/(^|\.)(facebook|instagram|linktr|google|wixsite|youtube|linkedin)\./.test(host)) keys.push('web:' + host);
  var ig = /instagram\.com\/([\w.]+)/i.exec(l.instagram || '');
  if (ig) keys.push('ig:' + ig[1].toLowerCase());
  return keys;
}

function isEmail(s) { return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(s); }

// What a reply means. Rules only, and anything unclear goes to the owner: nobody gets an automatic answer.
function replyType(from, subject, text) {
  if (/mailer-daemon|postmaster/i.test(from)) return 'bounce';
  if (/out of (the )?office|automatic reply|auto[- ]?reply|autoreply|on (annual |parental |maternity )?leave|on vacation/i.test(subject + ' ' + text.slice(0, 200))) return 'out_of_office';
  if (/unsubscribe|remove me|take me off|stop (emailing|contacting|mailing|sending)|do not (email|contact)|don't (email|contact)|^\W*stop\b/i.test(text)) return 'stop';
  if (/not interested|no,? thank(s| you)|no need|we('re| are) (all set|good)/i.test(text.slice(0, 300))) return 'no';
  return 'reply';
}

// Only what they wrote, without the quoted email below it.
function ownWords(text) {
  return String(text).split(/\r?\n(?:>|On .{5,120}wrote:|-{2,} ?Original|From: )/)[0].trim().slice(0, 1000);
}

function daysBetween(from, to) {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
}

// Monthly orders ending within 5 days (or ended in the last 15) that have no renewal yet.
function renewalsDue(orders, today) {
  return orders.filter(function (o) {
    if (!/^\d{4}-\d{2}$/.test(o.period || '')) return false;
    if (['Invoiced', 'Part-paid', 'Paid'].indexOf(o.status) < 0) return false;
    if (orders.some(function (n) { return n.renewed_from === o.id && n.status !== 'Cancelled'; })) return false;
    var left = daysBetween(today, nextPeriod(o.period) + '-01') - 1;
    return left <= 5 && left >= -15;
  });
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// Has paid on an open order, and either work is still owed or the retainer month is not over.
function activeClients(orders, payments, deliveries, month) {
  var ids = {};
  orders.forEach(function (o) {
    if (o.status !== 'Paid' && o.status !== 'Part-paid') return;
    if (!paymentsOf(o, payments).length) return;
    var delivered = deliveries.filter(function (d) { return d.order_id === o.id; }).length;
    if (delivered < Number(o.quantity) || (o.period && o.period >= month)) ids[o.client_id] = true;
  });
  return Object.keys(ids).length;
}

// '2026-12-05' -> '5 Dec 2026', '2026-12' -> 'Dec 2026'
function niceDate(s) {
  var p = String(s).split('-');
  var name = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(p[1]) - 1];
  return (p[2] ? Number(p[2]) + ' ' : '') + name + ' ' + p[0];
}

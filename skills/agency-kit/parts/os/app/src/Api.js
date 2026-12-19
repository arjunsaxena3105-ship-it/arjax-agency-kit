// The web app: serves the dashboard and runs the actions it asks for.

function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle(AGENCY.name + ' OS')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

function actions_() {
  return {
    setup: setupDb,
    createOrder: createOrder, sendInvoice: sendInvoice, markPaid: markPaid, refundOrder: refundOrder, cancelOrder: cancelOrder,
    renewOrder: renewOrder, resendReceipt: resendReceipt, addDelivery: addDelivery, addExpense: addExpense,
    addOtherIncome: addOtherIncome, deleteEntry: deleteEntry, saveSettings: saveSettings, saveRazorpayKeys: saveRazorpayKeys,
    clearTestData: clearTestData, importLeads: importLeads, updateLead: updateLead, approveLeads: approveLeads,
    previewOutreach: previewOutreach, addTask: addTask, finishTask: finishTask
  };
}

// Always answers with a JSON string: {ok, data} or {ok, error, code}.
function api(name, json) {
  var lock = null;
  try {
    var p = JSON.parse(json || '{}');
    resetCache_();
    if (name === 'getState') return reply_(getState());
    if (name === 'fxRate') return reply_(fxRate(p));
    if (name === 'checkNow') {
      if (!checkPayments()) throw new Error('A check is already running. Try again in a minute.');
      return reply_({});
    }
    var actions = actions_();
    if (!Object.prototype.hasOwnProperty.call(actions, name)) throw new Error('Unknown action.');
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var data = actions[name](p);
    SpreadsheetApp.flush();
    var state;
    // The action is done by now, so a problem here must not look like a failed action.
    try { state = getState(); } catch (e) { state = undefined; }
    return JSON.stringify({ ok: true, data: data || {}, state: state });
  } catch (e) {
    return JSON.stringify({ ok: false, error: e.message, code: e.code || '' });
  } finally {
    if (lock) lock.releaseLock();
  }
}

function reply_(data) { return JSON.stringify({ ok: true, data: data || {} }); }

function getState() {
  if (!isSetUp_()) return { needsSetup: true, agency: AGENCY };
  var s = getSettings(), today = today_(), month = today.slice(0, 7);
  // One mode at a time: test and live rows are never added together.
  var only = function (tab) { return readTable(tab).filter(function (r) { return r.mode === s.mode; }); };
  var clients = only('Clients'), orders = only('Orders'), payments = only('Payments'), deliveries = only('Deliveries');
  var other = only('Other income'), expenses = only('Expenses');
  var leads = [], leadsError = '';
  try { leads = readLeads(); } catch (e) { leadsError = 'Could not read the Leads tab: ' + e.message; }
  var f = funnel(leads, clients, orders, payments, stageMap_());

  var opening = { balance: Number(s.opening_balance) || 0, date: s.opening_date };
  var dated = payments.concat(other, expenses).map(function (r) { return String(r.date).slice(0, 7); });
  var first = dated.concat([month, opening.date.slice(0, 7)]).sort()[0];
  var months = moneyByMonth(payments, other, expenses, first, month);
  months.forEach(function (m) {
    m.balance = m.month >= opening.date.slice(0, 7) ? cashBalance(opening, payments, other, expenses, m.month) : null;
  });

  return {
    today: today,
    agency: AGENCY,
    payMethods: PAY_METHODS,
    leadStatuses: LEAD_STATUSES,
    owner: Session.getEffectiveUser().getEmail(),
    sheetUrl: book_().getUrl(),
    settings: publicSettings_(s),
    razorpay: { test: !!razorpayKeys_('test'), live: !!razorpayKeys_('live') },
    leads: leads.map(function (l) { l.stage = f.stageById[l.id]; return l; }),
    leadsError: leadsError,
    funnel: f,
    meetings: meetings_(leads),
    tasks: readTable('Tasks').filter(function (t) { return t.status === 'open'; }),
    clients: clients,
    orders: orders.map(function (o) {
      var t = orderTotals(o, payments), row = {};
      Object.keys(o).forEach(function (k) { row[k] = o[k]; });
      row.received = t.received;
      row.balance = t.balance;
      row.delivered = deliveries.filter(function (d) { return d.order_id === o.id; }).length;
      return row;
    }).reverse(),
    payments: payments.slice().reverse(),
    deliveries: deliveries.slice().reverse(),
    otherIncome: other.slice().reverse(),
    expenses: expenses.slice().reverse(),
    money: { cash: cashBalance(opening, payments, other, expenses), owed: receivables(orders, payments),
      revenue: revenueSummary(payments, other, expenses, receivables(orders, payments)), months: months, month: months[months.length - 1] },
    activeClients: activeClients(orders, payments, deliveries, month),
    renewals: renewalsDue(orders, today).map(function (o) { return o.id; }),
    log: readTable('Log').slice(-40).reverse()
  };
}

function publicSettings_(s) {
  var out = {};
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { out[k] = s[k]; });
  return out;
}

// Meetings are typed on the lead as '2026-12-14 15:30', in the agency's own time zone.
function meetings_(leads) {
  var today = today_();
  return leads.filter(function (l) { return /^\d{4}-\d\d-\d\d/.test(l.meeting) && l.meeting.slice(0, 10) >= today; })
    .map(function (l) { return { business: l.business, when: l.meeting, link: l.meetLink, leadId: l.id }; })
    .sort(function (a, b) { return a.when < b.when ? -1 : 1; });
}

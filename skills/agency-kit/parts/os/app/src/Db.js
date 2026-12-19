// Storage: one Google Sheet that setup creates in the owner's Drive.

var TABLES = {
  'Leads': ['id', 'business', 'name', 'niche', 'area', 'country', 'email', 'phone', 'website', 'instagram', 'priority', 'saw',
    'subject', 'body', 'approved', 'status', 'sent_at', 'thread_id', 'message_id', 'followup_due', 'followups', 'reply_at', 'reply_type', 'reply',
    'next_step', 'meeting', 'meet_link', 'notes', 'added_at'],
  'Tasks': ['id', 'title', 'due', 'repeat', 'status', 'done_at'],
  'Clients': ['id', 'name', 'business', 'email', 'phone', 'country', 'currency', 'source', 'lead_id', 'mode', 'created_at'],
  'Orders': ['id', 'client_id', 'type', 'package', 'quantity', 'amount', 'due_now', 'currency', 'period', 'status', 'mode',
    'link_id', 'link_url', 'link_amount', 'link_status', 'link_seq', 'invoice_sent_at', 'invoice_sent_to', 'paid_at',
    'renewed_from', 'notes', 'created_at'],
  'Payments': ['id', 'order_id', 'kind', 'date', 'method', 'amount', 'currency', 'fx_rate', 'gross_base', 'fee_base', 'net_base',
    'reference', 'reason', 'mode', 'receipt_no', 'receipt_sent_at', 'receipt_sent_to', 'receipt_error', 'created_at'],
  'Deliveries': ['id', 'order_id', 'date', 'title', 'link', 'mode'],
  'Other income': ['id', 'date', 'source', 'amount', 'currency', 'fx_rate', 'in_base', 'note', 'mode'],
  'Expenses': ['id', 'date', 'category', 'amount_base', 'note', 'mode'],
  'Settings': ['key', 'value'],
  'Log': ['at', 'type', 'ref', 'message']
};

var DEFAULT_SETTINGS = {
  mode: 'test',
  send_to_clients: 'OFF',
  business_name: AGENCY.name,
  upi_id: '',
  pay_link: '',
  bank_details: '',
  bank_details_intl: '',
  opening_balance: 0,
  opening_date: AGENCY.opening_date,
  packages: AGENCY.packages,
  expense_categories: 'Software\nHardware\nAds\nFreelancer\nOther',
  extra_stages: '',
  outreach: 'OFF',
  daily_limit: 20,
  postal_address: '',
  followup_1: 'Hi {name},\n\nJust checking you saw my note about {business}. The free sample offer is still open. Shall I go ahead?',
  followup_2: 'Hi {name},\n\nThis is my last note, so I do not fill your inbox. If it is useful later, just reply to this email.',
  morning_mail: 'ON'
};

// Sheets are read once per run. Every entry point starts with resetCache_().
var cache_ = { book: null, tables: {} };
function resetCache_() { cache_ = { book: null, tables: {} }; }

function now_() { return new Date(); }
function today_() { return Utilities.formatDate(now_(), TZ, 'yyyy-MM-dd'); }
function stamp_() { return Utilities.formatDate(now_(), TZ, 'yyyy-MM-dd HH:mm'); }

function isSetUp_() {
  return !!PropertiesService.getScriptProperties().getProperty('OS_SHEET_ID');
}

function setupDb() {
  var props = PropertiesService.getScriptProperties();
  if (!isSetUp_()) {
    var created = SpreadsheetApp.create(AGENCY.name + ' OS');
    props.setProperty('OS_SHEET_ID', created.getId());
  }
  var book = book_();
  Object.keys(TABLES).forEach(function (tab) {
    if (book.getSheetByName(tab)) return;
    var sheet = book.insertSheet(tab);
    sheet.getRange(1, 1, 1, TABLES[tab].length).setValues([TABLES[tab].map(cell_)]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  var blank = book.getSheetByName('Sheet1');
  if (blank) book.deleteSheet(blank);
  var have = getSettings(true);
  Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
    if (!(key in have)) insertRow('Settings', { key: key, value: DEFAULT_SETTINGS[key] });
  });
  if (!readTable('Tasks').length) insertRows('Tasks', AGENCY.tasks.map(function (t) {
    return { id: nextId('task', 'T'), title: t.title, due: firstDue(t, today_()), repeat: t.repeat || '', status: 'open' };
  }));
  var running = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  var need = function (fn) { return running.indexOf(fn) < 0; };
  if (need('checkPayments')) ScriptApp.newTrigger('checkPayments').timeBased().everyMinutes(10).create();
  if (need('checkReplies')) ScriptApp.newTrigger('checkReplies').timeBased().everyHours(1).create();
  if (need('morningMail')) ScriptApp.newTrigger('morningMail').timeBased().atHour(7).everyDays(1).inTimezone(TZ).create();
  if (need('runOutreach')) ScriptApp.newTrigger('runOutreach').timeBased().atHour(11).everyDays(1).inTimezone(TZ).create();
  return { url: book.getUrl() };
}

function book_() {
  if (!cache_.book) {
    var id = PropertiesService.getScriptProperties().getProperty('OS_SHEET_ID');
    if (!id) throw new Error('The OS is not set up yet.');
    cache_.book = SpreadsheetApp.openById(id);
  }
  return cache_.book;
}

// A leading ' makes Sheets keep the text as typed: no formulas, dates or numbers.
function cell_(v) {
  if (v === null || v === undefined || v === '') return '';
  return typeof v === 'number' ? v : "'" + String(v);
}

// Dates typed by hand in the sheet arrive as Date objects.
function value_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : v;
}

function table_(tab) {
  if (!cache_.tables[tab]) {
    var sheet = book_().getSheetByName(tab);
    if (!sheet) throw new Error('The "' + tab + '" tab is missing from the OS spreadsheet.');
    var values = sheet.getDataRange().getValues();
    var headers = values[0].map(String);
    TABLES[tab].forEach(function (h) {
      if (headers.indexOf(h) < 0) throw new Error('Column "' + h + '" is missing from the "' + tab + '" tab.');
    });
    var rows = [];
    values.slice(1).forEach(function (line, i) {
      if (line.every(function (v) { return v === ''; })) return;
      var row = {};
      headers.forEach(function (h, c) { if (h) row[h] = value_(line[c]); });
      rows.push({ n: i + 2, data: row });
    });
    cache_.tables[tab] = { sheet: sheet, headers: headers, rows: rows, last: values.length };
  }
  return cache_.tables[tab];
}

function readTable(tab) {
  return table_(tab).rows.map(function (r) { return r.data; });
}

function insertRow(tab, obj) {
  var t = table_(tab);
  var n = ++t.last; // counted here: asking the sheet after every write is slow
  t.sheet.getRange(n, 1, 1, t.headers.length).setValues([t.headers.map(function (h) { return cell_(obj[h]); })]);
  var data = {};
  t.headers.forEach(function (h) { data[h] = obj[h] === null || obj[h] === undefined ? '' : obj[h]; });
  t.rows.push({ n: n, data: data });
  return data;
}

// Many rows in one write. One write per row is far too slow for 200 leads.
function insertRows(tab, list) {
  if (!list.length) return;
  var t = table_(tab);
  t.sheet.getRange(t.last + 1, 1, list.length, t.headers.length).setValues(list.map(function (obj) {
    return t.headers.map(function (h) { return cell_(obj[h]); });
  }));
  delete cache_.tables[tab];
}

function updateRow(tab, id, patch) {
  var t = table_(tab), key = TABLES[tab][0];
  var row = t.rows.filter(function (r) { return r.data[key] === id; })[0];
  if (!row) throw new Error(id + ' was not found in ' + tab + '.');
  Object.keys(patch).forEach(function (h) {
    if (t.headers.indexOf(h) < 0) throw new Error('Unknown column ' + h + ' in ' + tab + '.');
    row.data[h] = patch[h] === null || patch[h] === undefined ? '' : patch[h];
  });
  t.sheet.getRange(row.n, 1, 1, t.headers.length).setValues([t.headers.map(function (h) { return cell_(row.data[h]); })]);
  return row.data;
}

function deleteRows(tab, shouldDelete) {
  var t = table_(tab);
  var gone = t.rows.filter(function (r) { return shouldDelete(r.data); });
  gone.reverse().forEach(function (r) { t.sheet.deleteRow(r.n); });
  delete cache_.tables[tab];
  return gone.length;
}

function findRow_(tab, id) {
  var row = readTable(tab).filter(function (r) { return r[TABLES[tab][0]] === id; })[0];
  if (!row) throw new Error(id + ' was not found.');
  return row;
}

function getSettings(storedOnly) {
  var out = {};
  if (!storedOnly) Object.keys(DEFAULT_SETTINGS).forEach(function (k) { out[k] = DEFAULT_SETTINGS[k]; });
  readTable('Settings').forEach(function (r) { out[r.key] = r.value; });
  return out;
}

function saveSetting(key, value) {
  var stored = getSettings(true);
  if (key in stored) {
    if (stored[key] === value) return;
    updateRow('Settings', key, { value: value });
  } else insertRow('Settings', { key: key, value: value });
}

function nextId(counter, prefix) {
  var key = 'counter_' + counter;
  var n = (Number(getSettings()[key]) || 0) + 1;
  saveSetting(key, n);
  return prefix + '-' + String(n).padStart(4, '0');
}

function logEvent(type, ref, message) {
  insertRow('Log', { at: stamp_(), type: type, ref: ref, message: String(message).slice(0, 500) });
}

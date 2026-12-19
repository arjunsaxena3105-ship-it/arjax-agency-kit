// In-memory stand-ins for the Google services and Razorpay, strict where the real ones bite.
class Sheet {
  constructor(name, rows = []) { this.name = name; this.rows = rows; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map(r => r.length)); }
  setFrozenRows() { return this; }
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.rows.length), Math.max(1, this.getLastColumn())); }
  deleteRow(n) { this.guard(); this.rows.splice(n - 1, 1); }
  guard() {}
  getRange(r, c, nr = 1, nc = 1) {
    const s = this;
    const read = () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.rows[r - 1 + i] || [])[c - 1 + j] ?? ''));
    const range = {
      getValues: read,
      getDisplayValues: () => read().map(row => row.map(String)),
      setValues(vals) {
        s.guard();
        if (vals.length !== nr || vals.some(v => v.length !== nc)) throw new Error('setValues size mismatch');
        vals.forEach((row, i) => row.forEach((v, j) => {
          // Real Sheets would turn these into formulas, numbers or dates unless they start with '
          if (typeof v === 'string' && v !== '') {
            if (v[0] !== "'") throw new Error('unquoted text written: ' + v);
            v = v.slice(1);
          } else if (v !== '' && typeof v !== 'number') throw new Error('bad cell type: ' + typeof v);
          while (s.rows.length < r + i) s.rows.push([]);
          const line = s.rows[r - 1 + i];
          while (line.length < c + j) line.push('');
          line[c - 1 + j] = v;
        }));
        return range;
      },
      setFontWeight: () => range,
    };
    return range;
  }
}

class Book {
  constructor(id, name, sheets) { this.id = id; this.name = name; this.sheets = sheets; }
  getId() { return this.id; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
}

function makeRazorpay() {
  const rz = { links: {}, payments: {}, calls: [], fail: null, secret: 'SECRET_tst_123', feeDelay: false, n: 0 };
  rz.payLink = (linkId, extra = {}) => {
    const l = rz.links[linkId];
    if (l.status !== 'created') throw new Error('link is ' + l.status);
    const id = 'pay_' + (++rz.n), at = Math.floor(Date.parse('2026-12-12T06:00:00Z') / 1000);
    rz.payments[id] = Object.assign({ id, amount: l.amount, currency: l.currency, status: 'captured', fee: rz.feeDelay ? null : Math.round(l.amount * 0.0236), created_at: at }, extra);
    l.status = 'paid';
    l.payments = [{ payment_id: id, amount: l.amount, status: 'captured', created_at: at }];
    return id;
  };
  rz.handle = (url, opt) => {
    const path = url.replace('https://api.razorpay.com/v1', ''), method = (opt.method || 'get').toLowerCase();
    const body = opt.payload ? JSON.parse(opt.payload) : null;
    rz.calls.push({ path, method, body });
    const err = (code, d) => ({ code, body: { error: { description: d } } });
    if (!Buffer.from(opt.headers.Authorization.slice(6), 'base64').toString().endsWith(':' + rz.secret)) return err(401, 'Authentication failed');
    if (rz.fail && rz.fail(path, method, body)) return err(400, 'Razorpay says no');
    let m;
    if (path.startsWith('/payment_links?')) return { code: 200, body: { payment_links: [] } };
    if (path === '/payment_links' && method === 'post') {
      if (Object.values(rz.links).some(l => l.reference_id === body.reference_id)) return err(400, 'reference_id already exists');
      if (!Number.isInteger(body.amount)) return err(400, 'amount must be an integer');
      const id = 'plink_' + (++rz.n);
      rz.links[id] = Object.assign({ id, status: 'created', short_url: 'https://rzp.io/i/' + id, payments: [] }, body);
      return { code: 200, body: rz.links[id] };
    }
    if ((m = path.match(/^\/payment_links\/(\w+)\/cancel$/))) {
      const l = rz.links[m[1]];
      if (l.status !== 'created') return err(400, 'link is ' + l.status);
      l.status = 'cancelled';
      return { code: 200, body: l };
    }
    if ((m = path.match(/^\/payment_links\/(\w+)$/))) return rz.links[m[1]] ? { code: 200, body: rz.links[m[1]] } : err(400, 'no such link');
    if ((m = path.match(/^\/payments\/(\w+)$/))) return { code: 200, body: rz.payments[m[1]] };
    return err(404, 'unknown path ' + path);
  };
  return rz;
}

// Gmail, as far as the OS uses it. env.gmail.reply() plays a person answering.
function makeGmail(owner) {
  const g = { sent: [], inbox: [], fail: null, down: false, n: 0 };
  const dec = s => Buffer.from(s, 'base64url').toString('utf8');
  g.reply = (threadId, text, o = {}) => g.inbox.unshift({
    id: 'in' + (++g.n), threadId, snippet: text.slice(0, 80),
    payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: o.from || 'them@x.example' }, { name: 'Subject', value: o.subject || 'Re: hi' }],
      parts: [{ mimeType: 'text/plain', body: { data: Buffer.from(text).toString('base64url') } }, { mimeType: 'text/html', body: {} }] },
  });
  g.api = { Users: { Messages: {
    send(m, who) {
      if (who !== 'me') throw new Error('wrong mailbox');
      const [head, body] = dec(m.raw).split('\r\n\r\n'), h = Object.fromEntries(head.split('\r\n').map(l => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 2)]));
      if (g.fail && g.fail(h.to)) throw new Error('Gmail says no');
      const id = 'm' + (++g.n), threadId = m.threadId || 't' + g.n;
      g.sent.push({ id, threadId, to: h.to, head, replyTo: h['in-reply-to'], subject: Buffer.from(h.subject.slice(10, -2), 'base64').toString('utf8'), body: Buffer.from(body, 'base64').toString('utf8') });
      return { id, threadId };
    },
    list() { if (g.down) throw new Error('Gmail is down'); return g.inbox.length ? { messages: g.inbox.map(({ id, threadId }) => ({ id, threadId })) } : {}; },
    get(who, id) {
      const own = g.sent.find(m => m.id === id);
      return own ? { payload: { headers: [{ name: 'Message-Id', value: '<' + id + '@mail>' }] } } : g.inbox.find(m => m.id === id);
    },
  } } };
  return g;
}

// The CSV the lead finder writes.
exports.csv = (...rows) => {
  const cols = ['business', 'name', 'niche', 'area', 'country', 'email', 'phone', 'website', 'instagram', 'priority', 'saw', 'subject', 'body'];
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return '\uFEFF' + [cols, ...rows.map(r => cols.map(c => r[c]))].map(l => l.map(q).join(',')).join('\r\n');
};
exports.lead = o => Object.assign({ business: 'Glow Clinic', name: 'Riya', niche: 'Clinic', area: 'Pune', country: 'India', email: 'riya@glow.example', phone: '+91 98765 43210', website: 'https://glow.example', priority: 'A', subject: 'A thought for Glow Clinic', body: 'Hi Riya,\n\nNo booking link on your site.' }, o);

exports.makeEnv = function ({ owner = 'owner@example.com' } = {}) {
  const env = { mails: [], props: {}, books: {}, triggers: [], mailFails: false, fx: 90, rz: makeRazorpay(), gmail: makeGmail(owner), books_created: 0 };
  const blob = (data, type, name) => ({ data, type, name, getDataAsString: () => Buffer.from(data).toString('utf8'), getAs(t) { return blob(data, t, name); }, setName(n) { this.name = n; return this; } });
  const cache = {};
  env.globals = {
    SpreadsheetApp: {
      openById(id) { if (!env.books[id]) throw new Error('no access to ' + id); return env.books[id]; },
      create(name) { env.books_created++; const b = new Book('book' + env.books_created, name, [new Sheet('Sheet1')]); env.books[b.id] = b; return b; },
      flush() {},
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => env.props[k] ?? null, setProperty: (k, v) => { env.props[k] = String(v); } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => owner }) },
    ScriptApp: {
      getProjectTriggers: () => env.triggers,
      newTrigger: fn => {
        const t = { getHandlerFunction: () => fn }, b = { timeBased: () => b, create: () => env.triggers.push(t) };
        for (const k of ['everyMinutes', 'everyHours', 'everyDays', 'atHour', 'inTimezone']) b[k] = v => { t[k] = v; return b; };
        return b;
      },
    },
    MailApp: { sendEmail(m) { if (env.mailFails) throw new Error('mail quota'); env.mails.push(m); } },
    UrlFetchApp: {
      fetch(url, opt = {}) {
        if (url.startsWith('https://api.frankfurter.dev/')) {
          if (!env.fx) throw new Error('fx down');
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ rates: { [new URL(url).searchParams.get('symbols')]: env.fx } }) };
        }
        if (!url.startsWith('https://api.razorpay.com/v1/')) throw new Error('unexpected host ' + url);
        const r = env.rz.handle(url, opt);
        return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body) };
      },
    },
    Utilities: {
      formatDate: (d, tz, f) => { const s = new Date(d).toLocaleString('sv-SE', { timeZone: tz }); return f === 'yyyy-MM-dd' ? s.slice(0, 10) : s.slice(0, 16); },
      Charset: { UTF_8: 'utf8' },
      base64EncodeWebSafe: s => Buffer.from(s, 'utf8').toString('base64url'),
      base64DecodeWebSafe: s => [...Buffer.from(s, 'base64url')],
      base64Encode: s => Buffer.from(s).toString('base64'),
      base64Decode: s => [...Buffer.from(s, 'base64')],
      newBlob: blob,
    },
    HtmlService: {},
    Gmail: env.gmail.api,
  };
  return env;
};

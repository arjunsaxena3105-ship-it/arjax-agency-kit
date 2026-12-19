const test = require('node:test'), assert = require('node:assert/strict');
const { load, plain } = require('./load'), { makeEnv } = require('./fakes');
const boot = opts => { const env = makeEnv(opts); const A = load(env.globals); A.setupDb(); return { env, A }; };

test('awkward text survives the round trip exactly', () => {
  const { A } = boot();
  const row = { id: 'C-1', name: '=HYPERLINK("x")', phone: '+919999999999', created_at: '2026-12-12', business: "'quoted'", country: '007' };
  A.insertRow('Clients', row);
  A.resetCache_();
  const got = plain(A.readTable('Clients')[0]);
  for (const k in row) assert.equal(got[k], row[k], k);
});

test('setup twice makes one spreadsheet and one of each timer', () => {
  const { env, A } = boot();
  A.setupDb();
  assert.equal(env.books_created, 1);
  assert.deepEqual(env.triggers.map(t => t.getHandlerFunction()), ['checkPayments', 'checkReplies', 'morningMail', 'runOutreach']);
  assert.equal(env.triggers[0].everyMinutes, 10);
  assert.deepEqual([env.triggers[2].atHour, env.triggers[2].inTimezone], [7, 'Asia/Kolkata']);
});

test('safe defaults', () => {
  const s = boot().A.getSettings();
  assert.equal(s.mode, 'test');
  assert.equal(s.send_to_clients, 'OFF');
  assert.equal(s.outreach, 'OFF');
  assert.equal(s.opening_date, '2026-12-01');
});

test('counters never repeat', () => {
  const { A } = boot();
  assert.deepEqual([A.nextId('order_live', 'DEMO'), A.nextId('order_live', 'DEMO'), A.nextId('order_test', 'TEST-DEMO')], ['DEMO-0001', 'DEMO-0002', 'TEST-DEMO-0001']);
});

test('columns moved by hand still read and write correctly', () => {
  const { env, A } = boot();
  A.insertRow('Expenses', { id: 'E1', date: '2026-12-12', amount_base: 500, category: 'ads' });
  const s = env.books.book1.getSheetByName('Expenses');
  s.rows = s.rows.map(r => [...r].reverse());
  A.resetCache_();
  A.updateRow('Expenses', 'E1', { amount_base: 600 });
  A.resetCache_();
  const e = A.readTable('Expenses')[0];
  assert.equal(e.amount_base, 600);
  assert.equal(e.category, 'ads');
});

test('a change writes the row once, and unchanged settings are not written', () => {
  const { env, A } = boot();
  A.insertRow('Expenses', { id: 'E1', date: '2026-12-12', amount_base: 500, category: 'ads', note: 'n' });
  let writes = 0;
  const count = tab => { const s = env.books.book1.getSheetByName(tab), g = s.guard; s.guard = () => { writes++; g.call(s); }; };
  count('Expenses'); count('Settings');
  A.updateRow('Expenses', 'E1', { amount_base: 600, note: '' });
  assert.equal(writes, 1);
  A.resetCache_();
  assert.equal(A.readTable('Expenses')[0].amount_base, 600);
  assert.equal(A.readTable('Expenses')[0].note, '');
  assert.equal(A.readTable('Expenses')[0].category, 'ads');
  A.saveSetting('mode', 'test');
  assert.equal(writes, 1);
});

test('starter tasks are added once, on their own days', () => {
  const env = makeEnv(), A = load(env.globals, { tasks: [{ title: 'Review new leads', repeat: 'weekly', day: 1 }, { title: 'Check money', repeat: 'monthly', day: 1 }] });
  A.now_ = () => new Date('2026-12-12T07:00:00Z');
  A.setupDb(); A.resetCache_(); A.setupDb(); A.resetCache_();
  assert.deepEqual(plain(A.readTable('Tasks')).map(t => [t.title, t.due]), [['Review new leads', '2026-12-14'], ['Check money', '2027-01-01']]);
});

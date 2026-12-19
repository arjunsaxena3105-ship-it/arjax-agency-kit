const test = require('node:test'), assert = require('node:assert/strict');
const { load, plain } = require('./load'), { makeEnv, lead, csv } = require('./fakes');

// 14 Dec 2026 is a Monday.
function boot({ live = true, on = true, leads = [lead()], approve = true, limit } = {}) {
  const env = makeEnv(), A = load(env.globals);
  const at = d => { A.now_ = () => new Date(d + 'T07:00:00Z'); };
  at('2026-12-14');
  A.setupDb();
  A.saveSettings({ postal_address: '1 High Street, Pune', mode: live ? 'live' : 'test', outreach: on ? 'ON' : 'OFF', daily_limit: String(limit || 20) });
  A.importLeads({ csv: csv(...leads) });
  const rows = () => { A.resetCache_(); return plain(A.readTable('Leads')); };
  if (approve) A.approveLeads({ ids: rows().map(l => l.id) });
  return { env, A, at, rows, sent: env.gmail.sent };
}
const many = n => Array.from({ length: n }, (_, i) => lead({ business: 'B' + i, email: `b${i}@x.example`, phone: '', website: '', priority: 'CBA'[i % 3] }));

test('import: repeats, bad emails and empty rows are handled, and nothing is overwritten', () => {
  const { A, rows } = boot({ approve: false });
  const r = A.importLeads({ csv: csv(lead({ business: 'Glow again', email: 'other@glow.example' }), lead({ business: 'New', email: 'nope', phone: '020 7946 0000', website: '' }), lead({ business: '', email: 'x@y.example', phone: '', website: '' }), lead({ business: 'Nobody', email: '', phone: '', website: '' })) });
  assert.deepEqual(plain(r), { added: 1, repeats: 1, bad: 2 });
  assert.deepEqual(rows().map(l => [l.id, l.business, l.email]), [['L-0001', 'Glow Clinic', 'riya@glow.example'], ['L-0002', 'New', '']]);
  assert.throws(() => A.importLeads({ csv: 'a,b\n1,2' }), /business/);
});

test('an approved email goes out once, signed, with an address and a way out', () => {
  const { A, rows, sent } = boot();
  assert.equal(A.runOutreach(), 1);
  assert.equal(A.runOutreach(), 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'riya@glow.example');
  assert.equal(sent[0].subject, 'A thought for Glow Clinic');
  for (const s of ['Hi Riya,', 'Sam', 'Demo Agency', '1 High Street, Pune', 'Reply "stop"']) assert.ok(sent[0].body.includes(s), s);
  assert.deepEqual([rows()[0].status, rows()[0].followup_due], ['Sent', '2026-12-18']);
});

test('nothing is sent unless it is live, on, approved and a weekday', () => {
  for (const o of [{ live: false }, { on: false }, { approve: false }]) {
    const { A, sent } = boot(o);
    A.runOutreach();
    assert.equal(sent.length, 0, JSON.stringify(o));
  }
  const w = boot();
  w.at('2026-12-19');
  w.A.runOutreach();
  assert.equal(w.sent.length, 0);
});

test('outreach cannot be switched on without a postal address', () => {
  const { A } = boot({ on: false });
  assert.throws(() => A.saveSettings({ postal_address: '', outreach: 'ON' }), /postal address/i);
});

test('emails with gaps or brackets cannot be approved, and an edit takes approval back', () => {
  const { A, rows } = boot({ approve: false, leads: [lead({ body: 'Hi [name]' })] });
  assert.throws(() => A.approveLeads({ ids: ['L-0001'] }), /bracket/);
  A.updateLead({ leadId: 'L-0001', body: 'Hi Riya' });
  A.approveLeads({ ids: ['L-0001'] });
  A.updateLead({ leadId: 'L-0001', notes: 'called' });
  assert.equal(rows()[0].approved, 'yes');
  A.updateLead({ leadId: 'L-0001', body: 'Hi Riya, different' });
  assert.equal(rows()[0].approved, '');
});

test('the daily limit holds, and A leads go first', () => {
  const { A, rows, sent, at } = boot({ leads: many(9), limit: 4 });
  A.runOutreach();
  assert.equal(sent.length, 4);
  assert.equal(rows().filter(l => l.status === 'Sent' && l.priority === 'A').length, 3);
  at('2026-12-15');
  A.runOutreach();
  assert.equal(sent.length, 8);
});

test('two follow-ups in the same thread, then it stops', () => {
  const { A, rows, sent, at } = boot();
  A.runOutreach();
  for (const d of ['2026-12-15', '2026-12-17']) { at(d); A.runOutreach(); }
  assert.equal(sent.length, 1);
  at('2026-12-18'); A.runOutreach();
  assert.equal(sent[1].threadId, sent[0].threadId);
  assert.equal(sent[1].replyTo, '<' + sent[0].id + '@mail>');
  assert.ok(sent[1].subject === 'Re: A thought for Glow Clinic' && sent[1].body.startsWith('Hi Riya,'));
  at('2026-12-21'); A.runOutreach();
  assert.equal(sent.length, 3);
  assert.equal(rows()[0].status, 'Closed - no reply');
  at('2027-01-11'); A.runOutreach();
  assert.equal(sent.length, 3);
});

test('a reply stops the follow-ups and reaches the owner, and nobody is answered automatically', () => {
  const { env, A, rows, sent, at } = boot();
  A.runOutreach();
  env.gmail.reply(sent[0].threadId, 'Sure, tell me more\n\nOn Mon, 14 Dec 2026, Sam wrote:\n> Reply "stop"');
  at('2026-12-18');
  A.runOutreach(); // reads the replies by itself before any follow-up
  assert.equal(sent.length, 1);
  assert.deepEqual([rows()[0].status, rows()[0].reply], ['Needs you', 'Sure, tell me more']);
  assert.equal(env.mails.length, 1);
  assert.equal(env.mails[0].to, 'owner@example.com');
});

test('stop, no, bounce and out of office', () => {
  for (const [text, from, want] of [['stop', '', 'Opted out'], ['Not interested', '', 'Not interested'], ['Address not found', 'mailer-daemon@google.example', 'Bounced'], ['Automatic reply: back Monday', '', 'Sent']]) {
    const { env, A, rows, sent } = boot();
    A.runOutreach();
    env.gmail.reply(sent[0].threadId, text, { from });
    A.checkReplies();
    assert.equal(rows()[0].status, want, text);
    assert.equal(env.mails.length, 0);
  }
});

test('when Gmail cannot be read, no follow-up goes out', () => {
  const { env, A, sent, at } = boot();
  A.runOutreach();
  env.gmail.down = true;
  at('2026-12-18');
  A.runOutreach();
  assert.equal(sent.length, 1);
  env.gmail.down = false;
  A.runOutreach();
  assert.equal(sent.length, 2);
});

test('a refused address does not stop the rest, and is not retried without a new approval', () => {
  const { env, A, rows, sent } = boot({ leads: many(3) });
  env.gmail.fail = to => to.startsWith('b1@');
  A.runOutreach();
  assert.equal(sent.length, 2);
  const bad = rows().find(l => l.email === 'b1@x.example');
  assert.deepEqual([bad.status, bad.approved], ['New', '']);
});

test('a hostile subject or address cannot add mail headers', () => {
  const { A, sent } = boot({ leads: [lead({ subject: 'Hi\r\nBcc: all@x.example' })] });
  A.runOutreach();
  assert.ok(!/\nBcc:/i.test(sent[0].head));
  assert.equal(sent[0].subject, 'Hi Bcc: all@x.example');
});

test('tasks: repeating ones move on, single ones close', () => {
  const { A } = boot();
  A.addTask({ title: 'Call Riya', due: '2026-12-14' });
  A.addTask({ title: 'Review leads', due: '2026-12-07', repeat: 'weekly' });
  A.finishTask({ taskId: 'T-0001' });
  A.finishTask({ taskId: 'T-0002' });
  A.resetCache_();
  assert.deepEqual(plain(A.readTable('Tasks')).map(t => [t.status, t.due]), [['done', '2026-12-14'], ['open', '2026-12-21']]);
  assert.throws(() => A.finishTask({ taskId: 'T-0001' }), /already done/);
  assert.throws(() => A.addTask({ title: 'x', repeat: 'yearly' }), /repeat/);
});

test('the morning email goes to the owner only and lists what is waiting', () => {
  const { env, A, sent } = boot({ leads: [lead(), lead({ business: 'Second <b>', email: 's@s.example', phone: '', website: '' })], approve: false });
  A.addTask({ title: 'Call Riya', due: '2026-12-10' });
  A.updateLead({ leadId: 'L-0001', status: 'Needs you' });
  const id = A.createOrder({ client: { name: 'Z', business: 'Zed', email: 'z@z.example' }, type: 'Paid work', package: 'P', quantity: 4, amount: 500, currency: 'INR' }).orderId;
  A.markPaid({ orderId: id, date: '2026-12-14', method: 'Bank', amount: 200, reference: 'R1' });
  env.mails.length = 0;
  assert.equal(A.morningMail(), true);
  const m = env.mails[0];
  assert.equal(m.to, 'owner@example.com');
  for (const s of ['Call Riya (since 10 Dec 2026)', 'Glow Clinic', 'Zed owes INR 300.00', 'Zed: 4 videos left', '1 email is waiting for your approval', 'INR 200.00']) assert.ok(m.htmlBody.includes(s), s);
  assert.equal(sent.length, 0);
  A.saveSettings({ morning_mail: 'OFF' });
  assert.equal(A.morningMail(), false);
});

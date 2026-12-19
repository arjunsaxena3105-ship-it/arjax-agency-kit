// Tasks, and the one email a day that says what needs doing.

function addTask(p) {
  var due = text_(p.due) || today_(), repeat = text_(p.repeat);
  if (!isDate(due)) throw new Error('Enter a valid date.');
  if (REPEATS.indexOf(repeat) < 0) throw new Error('A task can repeat daily, weekly or monthly.');
  insertRow('Tasks', { id: nextId('task', 'T'), title: text_(p.title, 'task', true), due: due, repeat: repeat, status: 'open' });
  return {};
}

// A repeating task moves to its next date instead of closing.
function finishTask(p) {
  var task = findRow_('Tasks', p.taskId);
  if (task.status !== 'open') throw new Error('This task is already done.');
  updateRow('Tasks', task.id, task.repeat ? { due: nextDue(task.due, task.repeat, today_()), done_at: stamp_() } : { status: 'done', done_at: stamp_() });
  return {};
}

// [heading, lines] for each part of the day that has something in it.
function morningLists_(st) {
  var who = function (o) {
    var c = st.clients.filter(function (x) { return x.id === o.client_id; })[0] || {};
    return c.business || c.name || o.client_id;
  };
  var left = function (o) { return Number(o.quantity) - o.delivered; };
  var ready = st.leads.filter(function (l) { return l.status === 'New' && l.email && l.body && l.approved !== 'yes' && !/[\[\]{}]/.test(l.subject + l.body); }).length;
  return [
    ['Today', st.tasks.filter(function (t) { return t.due <= st.today; }).map(function (t) { return t.title + (t.due < st.today ? ' (since ' + niceDate(t.due) + ')' : ''); })],
    ['Meetings today', st.meetings.filter(function (m) { return m.when.slice(0, 10) === st.today; }).map(function (m) { return m.when.slice(11) + ' ' + m.business; })],
    ['Waiting for your answer', st.leads.filter(function (l) { return l.status === 'Needs you'; }).map(function (l) { return l.business + (l.reply ? ': "' + l.reply.slice(0, 120) + '"' : ''); })],
    ['Not paid yet', st.orders.filter(function (o) { return (o.status === 'Invoiced' || o.status === 'Part-paid') && o.balance > 0; }).map(function (o) { return who(o) + ' owes ' + fmtMoney(o.balance, o.currency); })],
    ['Work to deliver', st.orders.filter(function (o) { return ['Paid', 'Part-paid', 'Trial'].indexOf(o.status) >= 0 && left(o) > 0; }).map(function (o) { return who(o) + ': ' + left(o) + ' ' + (left(o) === 1 ? AGENCY.unit : AGENCY.units) + ' left'; })],
    ['Ending soon', st.orders.filter(function (o) { return st.renewals.indexOf(o.id) >= 0; }).map(function (o) { return who(o) + ': renew for ' + niceDate(nextPeriod(o.period)); })],
    ['Outreach', ready ? [ready + (ready === 1 ? ' email is' : ' emails are') + ' waiting for your approval'] : []],
    ['Money', ['Received in ' + niceDate(st.today.slice(0, 7)) + ': ' + fmtMoney(addMoney([st.money.month.orders, st.money.month.other]), BASE)]]
  ].filter(function (x) { return x[1].length; });
}

// Runs by itself every morning. It only ever goes to the owner.
function morningMail() {
  return locked_(function () {
    if (getSettings().morning_mail !== 'ON') return false;
    var st = getState(), html = morningLists_(st).map(function (x) {
      var more = x[1].length > 12 ? '<li>and ' + (x[1].length - 12) + ' more</li>' : '';
      return heading_(x[0]) + '<ul style="margin:0;padding-left:20px">' + x[1].slice(0, 12).map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + more + '</ul>';
    }).join('');
    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(), subject: 'Your day, ' + niceDate(st.today), name: AGENCY.name + ' OS',
      htmlBody: page_('Your day', niceDate(st.today), html), body: 'Please open this email in an app that shows HTML.'
    });
    return true;
  });
}

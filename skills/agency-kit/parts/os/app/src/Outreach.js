// Leads and email outreach. Nothing is sent unless the owner approved that lead's email, the OS is live
// and outreach is switched on. Replies are never answered automatically: they go to the owner.

var LEAD_NAMES = { sent_at: 'sentAt', followup_due: 'followupDue', reply_at: 'replyAt', reply_type: 'replyType', next_step: 'nextStep', meet_link: 'meetLink' };
var WAITING = ['Sent', 'Follow-up sent', 'Closed - no reply', 'Sending'];
var LEAD_STATUSES = ['New', 'Contacted by hand', 'Replied', 'Needs you', 'Meeting booked', 'Not interested', 'Opted out'];
var FOLLOWUP_DAYS = [4, 3]; // the first follow-up on day 4, the last one 3 days later

// For the dashboard. The private mail ids stay behind.
function readLeads() {
  return readTable('Leads').map(function (row) {
    var lead = {};
    Object.keys(row).forEach(function (k) {
      if (k !== 'thread_id' && k !== 'message_id') lead[LEAD_NAMES[k] || k] = String(row[k]);
    });
    return lead;
  });
}

// ---------- getting leads in ----------

function importLeads(p) {
  var grid = parseCsv(p.csv || ''), head = (grid.shift() || []).map(function (h) { return h.trim().toLowerCase().replace(/\s+/g, '_'); });
  if (head.indexOf('business') < 0) throw new Error('This file has no "business" column. Use the CSV the lead finder makes.');
  if (grid.length > 1000) throw new Error('Import at most 1,000 leads at a time.');
  var seen = {}, fresh = [], repeats = 0, bad = 0, n = Number(getSettings().counter_lead) || 0;
  readTable('Leads').concat(readTable('Clients')).forEach(function (l) { leadKeys(l).forEach(function (k) { seen[k] = true; }); });
  var take = ['business', 'name', 'niche', 'area', 'country', 'email', 'phone', 'website', 'instagram', 'priority', 'saw', 'subject', 'body', 'notes'];
  grid.forEach(function (line) {
    var lead = {};
    take.forEach(function (k) { var i = head.indexOf(k); lead[k] = i < 0 ? '' : String(line[i] || '').trim().slice(0, 4000); });
    if (lead.email && !isEmail(lead.email)) lead.email = '';
    var keys = leadKeys(lead);
    if (!lead.business || !keys.length) { bad++; return; }
    if (keys.some(function (k) { return seen[k]; })) { repeats++; return; }
    keys.forEach(function (k) { seen[k] = true; });
    lead.id = 'L-' + String(++n).padStart(4, '0');
    lead.status = 'New';
    lead.added_at = stamp_();
    fresh.push(lead);
  });
  insertRows('Leads', fresh);
  if (fresh.length) saveSetting('counter_lead', n);
  logEvent('Leads', '', fresh.length + ' added, ' + repeats + ' already known, ' + bad + ' without a name or contact');
  return { added: fresh.length, repeats: repeats, bad: bad };
}

function updateLead(p) {
  var lead = findRow_('Leads', p.leadId), patch = {};
  ['name', 'email', 'phone', 'subject', 'next_step', 'notes'].forEach(function (k) { if (p[k] !== undefined) patch[k] = text_(p[k]); });
  if (p.body !== undefined) patch.body = String(p.body).replace(/\r\n/g, '\n').trim().slice(0, 4000);
  if (p.meet_link !== undefined) patch.meet_link = link_(p.meet_link);
  if (patch.email && !isEmail(patch.email)) throw new Error('That email address does not look right.');
  if (p.meeting !== undefined) {
    var when = text_(p.meeting).replace('T', ' ');
    if (when && !(isDate(when.slice(0, 10)) && /^ \d\d:\d\d$/.test(when.slice(10)))) throw new Error('Enter the meeting date and time.');
    patch.meeting = when;
  }
  if (p.status && p.status !== lead.status) {
    if (LEAD_STATUSES.indexOf(p.status) < 0) throw new Error('Unknown status.');
    patch.status = p.status;
  } else if (patch.meeting && patch.meeting !== lead.meeting) patch.status = 'Meeting booked';
  if (patch.status === 'Contacted by hand' && !lead.sent_at) patch.sent_at = stamp_();
  if (['Replied', 'Needs you', 'Not interested', 'Meeting booked'].indexOf(patch.status) >= 0 && !lead.reply_at) patch.reply_at = stamp_();
  // Words changed after approval were never approved.
  if (['email', 'subject', 'body'].some(function (k) { return patch[k] !== undefined && patch[k] !== String(lead[k]); })) patch.approved = '';
  updateRow('Leads', lead.id, patch);
  return {};
}

function whyNotReady_(lead) {
  if (lead.status !== 'New') return 'it was already contacted';
  if (!isEmail(String(lead.email))) return 'it has no email address';
  if (!lead.subject || !lead.body) return 'the email is not written';
  if (/[\[\]{}]/.test(lead.subject + lead.body)) return 'the email still has a [bracket] to fill in';
  return '';
}

function approveLeads(p) {
  var done = 0, problems = [];
  [].concat(p.ids || []).slice(0, 200).forEach(function (id) {
    var lead = findRow_('Leads', id), why = p.off ? '' : whyNotReady_(lead);
    if (why) { problems.push(lead.business + ': ' + why); return; }
    updateRow('Leads', id, { approved: p.off ? '' : 'yes' });
    done++;
  });
  if (!done && problems.length) throw new Error(problems[0] + '.');
  return { done: done, warning: problems.slice(0, 5).join('. ') };
}

// ---------- sending ----------

function outreachOn_() {
  var s = getSettings();
  return s.mode === 'live' && s.outreach === 'ON' && !!s.postal_address;
}

function footer_(s) {
  return '\n\n' + AGENCY.owner + '\n' + s.business_name + '\n' + s.postal_address + '\n\nNot for you? Reply "stop" and I will not write again.';
}

function fill_(text, lead) {
  return String(text).replace(/\{name\}/g, lead.name || 'there').replace(/\{business\}/g, lead.business);
}

function oneLine_(s) { return String(s).replace(/[\r\n]+/g, ' ').trim(); }

function rawMail_(to, subject, body, replyTo) {
  var b64 = function (s) { return Utilities.base64Encode(s, Utilities.Charset.UTF_8); };
  var head = ['To: ' + oneLine_(to), 'Subject: =?UTF-8?B?' + b64(oneLine_(subject)) + '?=', 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'];
  if (replyTo) head.push('In-Reply-To: ' + oneLine_(replyTo), 'References: ' + oneLine_(replyTo));
  return Utilities.base64EncodeWebSafe(head.join('\r\n') + '\r\n\r\n' + b64(body).replace(/(.{76})/g, '$1\r\n'));
}

function header_(message, name) {
  var h = ((message.payload || {}).headers || []).filter(function (x) { return x.name.toLowerCase() === name; })[0];
  return h ? h.value : '';
}

// The row says "Sending" before Gmail is called. If the run dies in between, the lead is not emailed twice.
function sendNew_(lead, s) {
  updateRow('Leads', lead.id, { status: 'Sending' });
  SpreadsheetApp.flush();
  var sent;
  try {
    sent = Gmail.Users.Messages.send({ raw: rawMail_(lead.email, lead.subject, lead.body + footer_(s)) }, 'me');
  } catch (e) {
    updateRow('Leads', lead.id, { status: 'New', approved: '', next_step: 'Not sent: ' + e.message });
    throw e;
  }
  updateRow('Leads', lead.id, { status: 'Sent', sent_at: stamp_(), thread_id: sent.threadId, message_id: sent.id, followups: 0, followup_due: addDays(today_(), FOLLOWUP_DAYS[0]) });
}

function sendFollowup_(lead, s) {
  var n = (Number(lead.followups) || 0) + 1, last = n >= FOLLOWUP_DAYS.length;
  var first = Gmail.Users.Messages.get('me', lead.message_id, { format: 'metadata', metadataHeaders: ['Message-ID'] });
  // Moved on first, for the same reason as above.
  updateRow('Leads', lead.id, { status: last ? 'Closed - no reply' : 'Follow-up sent', followups: n, followup_due: last ? '' : addDays(today_(), FOLLOWUP_DAYS[n]) });
  SpreadsheetApp.flush();
  var raw = rawMail_(lead.email, 'Re: ' + lead.subject, fill_(n === 1 ? s.followup_1 : s.followup_2, lead) + footer_(s), header_(first, 'message-id'));
  Gmail.Users.Messages.send({ raw: raw, threadId: lead.thread_id }, 'me');
}

// Runs by itself once a day. Weekdays only, follow-ups first, never more than the daily limit.
function runOutreach() {
  return locked_(function () {
    if (!outreachOn_()) return 0;
    var today = today_(), s = getSettings(), left = Math.min(50, Number(s.daily_limit) || 20), sent = 0, failed = 0;
    if (weekday(today) === 0 || weekday(today) === 6 || s.outreach_last_run === today) return 0;
    if (!readReplies_()) return 0; // without the replies a follow-up could reach someone who already answered
    saveSetting('outreach_last_run', today);
    var each = function (list, send) {
      list.forEach(function (lead) {
        if (left <= 0 || failed >= 3) return;
        left--;
        try { send(lead, s); sent++; } catch (e) { failed++; logEvent('Error', lead.id, 'Email not sent: ' + e.message); }
      });
    };
    each(readTable('Leads').filter(function (l) { return (l.status === 'Sent' || l.status === 'Follow-up sent') && l.thread_id && l.followup_due && l.followup_due <= today; }), sendFollowup_);
    each(readTable('Leads').filter(function (l) { return l.approved === 'yes' && !whyNotReady_(l); })
      .sort(function (a, b) { return (a.priority || 'Z').localeCompare(b.priority || 'Z'); }), sendNew_);
    if (sent || failed) logEvent('Outreach', '', sent + ' sent' + (failed ? ', ' + failed + ' failed' : ''));
    return sent;
  });
}

function previewOutreach(p) {
  var lead = findRow_('Leads', p.leadId), s = getSettings();
  if (!lead.body) throw new Error('The email is not written yet.');
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(), subject: '[PREVIEW] ' + oneLine_(lead.subject), name: s.business_name,
    body: 'Only you received this. It would go to ' + (lead.email || 'nobody, the address is missing') + '.\n\n' + lead.body + footer_(s)
  });
  return {};
}

// ---------- replies ----------

function checkReplies() {
  return locked_(readReplies_);
}

// Returns false when Gmail could not be read.
function readReplies_() {
  var open = readTable('Leads').filter(function (l) { return l.thread_id && WAITING.indexOf(l.status) >= 0; });
  if (!open.length) return true;
  try {
    var found = Gmail.Users.Messages.list('me', { q: 'in:anywhere -from:me newer_than:4d', maxResults: 300 }).messages || [];
    found.reverse().forEach(function (m) { // oldest first
      var lead = open.filter(function (l) { return l.thread_id === m.threadId; })[0];
      if (lead && WAITING.indexOf(lead.status) >= 0) takeReply_(lead, Gmail.Users.Messages.get('me', m.id, { format: 'full' }));
    });
    return true;
  } catch (e) {
    logEvent('Error', '', 'Could not read replies: ' + e.message);
    return false;
  }
}

function plainText_(part) {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body && part.body.data) {
    var d = part.body.data; // Apps Script may hand this over as bytes or as web-safe text
    return Utilities.newBlob(typeof d === 'string' ? Utilities.base64DecodeWebSafe(d) : d).getDataAsString('UTF-8');
  }
  return (part.parts || []).map(plainText_).filter(Boolean)[0] || '';
}

function takeReply_(lead, message) {
  var text = ownWords(plainText_(message.payload) || message.snippet || ''), type = replyType(header_(message, 'from'), header_(message, 'subject'), text);
  if (type === 'out_of_office') return; // not an answer, so the follow-ups go on
  var status = { bounce: 'Bounced', stop: 'Opted out', no: 'Not interested' }[type] || 'Needs you';
  updateRow('Leads', lead.id, { status: status, reply_at: stamp_(), reply_type: type, reply: text, followup_due: '', next_step: status === 'Needs you' ? 'Answer them in Gmail' : '' });
  logEvent('Reply', lead.id, lead.business + ': ' + status);
  if (status !== 'Needs you') return;
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(), subject: 'Reply from ' + oneLine_(lead.business), name: AGENCY.name + ' OS',
    body: lead.business + ' wrote:\n\n' + text + '\n\nAnswer them in Gmail: https://mail.google.com/mail/u/0/#all/' + lead.thread_id
  });
}

// For everything that runs on a timer.
function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try {
    resetCache_();
    if (!isSetUp_()) return false;
    var result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

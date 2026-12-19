// Invoice and receipt emails. The recipient guard is the only place that decides who gets mail.

var INK = '#14151f', MUTED = '#5d6175', LINE = '#dfe1ee', ACCENT = AGENCY.accent, PAPER = '#f4f4fb';

// A client is mailed only for a live order AND with the switch ON. Everything else goes to the owner.
function recipientFor_(order, client) {
  if (order.mode === 'live' && getSettings().send_to_clients === 'ON') return { to: client.email, preview: false };
  return { to: Session.getEffectiveUser().getEmail(), preview: true };
}

function send_(order, client, subject, html, extra) {
  var who = recipientFor_(order, client);
  var note = who.preview
    ? '<p style="font:14px Arial,sans-serif;background:#fff4c9;color:#14151f;padding:10px 14px;margin:0">Preview. Only you received this. It would go to ' + esc(client.email) + '.</p>'
    : '';
  var mail = {
    to: who.to,
    subject: (who.preview ? '[PREVIEW] ' : '') + subject,
    htmlBody: note + html,
    body: 'Please open this email in an app that shows HTML.',
    name: getSettings().business_name
  };
  Object.keys(extra || {}).forEach(function (k) { mail[k] = extra[k]; });
  MailApp.sendEmail(mail);
  return who;
}

function row_(label, value, strong) {
  return '<tr><td style="padding:9px 0;border-bottom:1px solid ' + LINE + ';color:' + MUTED + '">' + esc(label) + '</td>' +
    '<td style="padding:9px 0;border-bottom:1px solid ' + LINE + ';text-align:right;' + (strong ? 'font-weight:bold;font-size:17px' : '') + '">' + esc(value) + '</td></tr>';
}

function page_(title, number, body) {
  return '<div style="background:' + PAPER + ';padding:24px 12px"><div style="max-width:560px;margin:0 auto;background:#ffffff;padding:32px;font:15px/1.5 Arial,Helvetica,sans-serif;color:' + INK + '">' +
    '<table width="100%" cellpadding="0" cellspacing="0" style="font:inherit"><tr>' +
    '<td style="font-weight:bold;font-size:18px">' + esc(getSettings().business_name) + '</td>' +
    '<td style="text-align:right;color:' + MUTED + '">' + esc(title) + '<br>' + esc(number) + '</td></tr></table>' +
    '<div style="border-top:3px solid ' + ACCENT + ';margin:18px 0 22px"></div>' + body + '</div></div>';
}

function workLine_(order) {
  return order.package + (Number(order.quantity) ? ', ' + order.quantity + ' ' + (Number(order.quantity) === 1 ? AGENCY.unit : AGENCY.units) : '') +
    (order.period ? ' (' + niceDate(order.period) + ')' : '');
}

function table_html_(rows) {
  return '<table width="100%" cellpadding="0" cellspacing="0" style="font:inherit;border-top:1px solid ' + LINE + '">' + rows.join('') + '</table>';
}

function heading_(text) { return '<p style="font-weight:bold;margin:24px 0 6px">' + esc(text) + '</p>'; }

function sendInvoiceMail_(order, client, due, received) {
  var s = getSettings(), extra = {}, ways = '';
  var bank = order.currency === BASE ? s.bank_details : s.bank_details_intl;
  var useUpi = order.currency === 'INR' && s.upi_id;
  if (order.link_url && order.link_status === 'open') {
    ways += heading_('Pay online') +
      '<p style="margin:0 0 6px"><a href="' + esc(order.link_url) + '" style="display:inline-block;background:' + ACCENT + ';color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px">Pay ' + esc(fmtMoney(due, order.currency)) + '</a></p>' +
      '<p style="margin:0;color:' + MUTED + ';font-size:13px">' + esc(order.link_url) + '</p>';
  }
  if (!ways && s.pay_link) {
    ways += heading_('Pay online') + '<p style="margin:0">Pay ' + esc(fmtMoney(due, order.currency)) + ' here: <a href="' + esc(s.pay_link) + '" style="color:' + ACCENT + '">' + esc(s.pay_link) + '</a></p>';
  }
  if (useUpi) {
    var uri = 'upi://pay?pa=' + encodeURIComponent(s.upi_id) + '&pn=' + encodeURIComponent(s.business_name) +
      '&am=' + round2(due).toFixed(2) + '&cu=INR&tn=' + encodeURIComponent(order.id);
    extra.inlineImages = { upiqr: qrGif_(uri) };
    ways += heading_('Pay by UPI') + '<p style="margin:0">UPI ID: <b>' + esc(s.upi_id) + '</b></p>' +
      '<img src="cid:upiqr" width="180" height="180" alt="UPI QR code" style="display:block;margin:8px 0 0">';
  }
  if (bank) ways += heading_('Pay by bank transfer') + '<p style="margin:0">' + esc(bank).replace(/\r?\n/g, '<br>') + '</p>';
  if (!ways) {
    throw new Error('There is no way to pay on this invoice. Add ' + (order.currency === BASE ? 'your bank details' : 'your international bank details') + ' or a payment link in Settings.');
  }
  var rows = [row_('Work', workLine_(order)), row_('Order total', fmtMoney(order.amount, order.currency))];
  if (received > 0) rows.push(row_('Already received', fmtMoney(received, order.currency)));
  rows.push(row_('To pay now', fmtMoney(due, order.currency), true));
  var html = page_('Invoice', order.id,
    '<p style="margin:0 0 16px">Hi ' + esc(client.name) + ',<br>Here is the invoice for ' + esc(client.business || client.name) + '. Pick whichever way to pay suits you.</p>' +
    table_html_(rows) + ways +
    '<p style="margin:24px 0 0;color:' + MUTED + '">Please write ' + esc(order.id) + ' in the payment note. Your receipt comes by email once the payment is recorded.</p>');
  return send_(order, client, 'Invoice ' + order.id + ' from ' + s.business_name, html, extra);
}

function sendReceiptMail_(order, client, payment, totals) {
  var s = getSettings();
  var rows = [
    row_('Date received', niceDate(payment.date)),
    row_('Received from', client.business || client.name),
    row_('For', workLine_(order)),
    row_('Order', order.id),
    row_('Paid by', payment.method),
    row_('Reference', payment.reference),
    row_('Order total', fmtMoney(order.amount, order.currency)),
    row_('Still to pay', fmtMoney(totals.balance, order.currency)),
    row_('Amount received', fmtMoney(payment.amount, payment.currency), true)
  ];
  var html = page_('Receipt', payment.receipt_no, table_html_(rows) +
    '<p style="margin:22px 0 0;color:' + MUTED + '">' + (totals.balance > 0 ? 'Thank you. This is a part payment.' : 'Thank you. This order is paid in full.') + '</p>');
  var pdf = Utilities.newBlob('<html><head><meta charset="utf-8"></head><body style="margin:0">' + html + '</body></html>', 'text/html', payment.receipt_no + '.html')
    .getAs('application/pdf').setName(payment.receipt_no + '.pdf');
  return send_(order, client, 'Receipt ' + payment.receipt_no + ' from ' + s.business_name, html, { attachments: [pdf] });
}

function qrGif_(text) {
  var qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  var data = qr.createDataURL(6, 12).split(',')[1];
  return Utilities.newBlob(Utilities.base64Decode(data), 'image/gif', 'upi-qr.gif');
}

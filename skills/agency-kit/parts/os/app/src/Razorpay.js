// Razorpay Payment Links. Keys live in Script Properties and never leave this file.

function razorpayKeys_(mode) {
  if (AGENCY.currencies.indexOf('INR') < 0) return null;
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('RZP_' + mode + '_ID'), secret = props.getProperty('RZP_' + mode + '_SECRET');
  return id && secret ? { id: id, secret: secret } : null;
}

function razorpay_(keys, method, path, body) {
  var options = {
    method: method,
    headers: { Authorization: 'Basic ' + Utilities.base64Encode(keys.id + ':' + keys.secret) },
    muteHttpExceptions: true
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  var res = UrlFetchApp.fetch('https://api.razorpay.com/v1' + path, options);
  var data = {};
  try { data = JSON.parse(res.getContentText()); } catch (e) { /* handled by the status code below */ }
  if (res.getResponseCode() >= 300) {
    var why = data.error && data.error.description;
    throw new Error('Razorpay: ' + (why || 'error ' + res.getResponseCode()));
  }
  return data;
}

function saveRazorpayKeys(p) {
  var mode = p.mode === 'live' ? 'live' : 'test';
  var id = String(p.keyId || '').trim(), secret = String(p.keySecret || '').trim();
  if (id.indexOf('rzp_' + mode + '_') !== 0) throw new Error('A ' + mode + ' key ID starts with rzp_' + mode + '_. Check you copied the ' + mode + ' key.');
  if (!secret) throw new Error('Paste the key secret too.');
  razorpay_({ id: id, secret: secret }, 'get', '/payment_links?count=1');
  var props = PropertiesService.getScriptProperties();
  props.setProperty('RZP_' + mode + '_ID', id);
  props.setProperty('RZP_' + mode + '_SECRET', secret);
  logEvent('Settings', '', 'Razorpay ' + mode + ' keys saved and checked');
  return {};
}

function createLink_(keys, order, client, amount, referenceId) {
  var customer = { name: client.name, email: client.email };
  if (client.phone) customer.contact = String(client.phone);
  return razorpay_(keys, 'post', '/payment_links', {
    amount: toMinor(amount),
    currency: order.currency,
    accept_partial: false,
    reference_id: referenceId,
    description: (getSettings().business_name + ': ' + order.package + ' (' + order.id + ')').slice(0, 200),
    customer: customer,
    notify: { sms: false, email: false },
    reminder_enable: false
  });
}

function fetchLink_(keys, id) { return razorpay_(keys, 'get', '/payment_links/' + id); }
function cancelLink_(keys, id) { return razorpay_(keys, 'post', '/payment_links/' + id + '/cancel'); }
function fetchPayment_(keys, id) { return razorpay_(keys, 'get', '/payments/' + id); }

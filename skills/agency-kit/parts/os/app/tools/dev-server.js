// Local preview of the dashboard on simulated Google and Razorpay. Nothing is kept when it stops.
// Nothing here touches the real sheet, Gmail or Razorpay. Run: npm run preview
const http = require('http'), fs = require('fs'), path = require('path');
const { load } = require('../test/load'), { makeEnv, lead, csv } = require('../test/fakes');
const SRC = path.join(__dirname, '..', 'src'), PORT = 5180;

const env = makeEnv(), A = load(env.globals, 'own'), run = (n, p) => { const r = JSON.parse(A.api(n, JSON.stringify(p || {}))); if (!r.ok) throw new Error(n + ': ' + r.error); return r.data; };
run('setup');
// Your own lead list if you give one (node tools/dev-server.js leads.csv), made-up businesses if not.
const file = process.argv[2];
if (file) run('importLeads', { csv: fs.readFileSync(file, 'utf8') });
else {
  const names = ['Glow Clinic', 'Northside Dental', 'Maple Realty', 'FitForge Studio', 'Casa Interiors', 'Bright Smile Co', 'Harbour Homes', 'Lotus Wellness'];
  run('importLeads', { csv: csv(...Array.from({ length: 40 }, (_, i) => lead({ business: names[i % 8] + (i > 7 ? ' ' + (i + 1) : ''), name: ['Riya', 'Sam', 'Dev', 'Anna'][i % 4], email: `lead${i + 1}@example.com`, phone: '', website: '', priority: 'ABC'[i % 3] }))) });
  for (let i = 1; i <= 18; i++) run('updateLead', { leadId: 'L-' + String(i).padStart(4, '0'), status: i < 4 ? 'Needs you' : 'Contacted by hand' });
  const soon = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  run('updateLead', { leadId: 'L-0004', meeting: soon + 'T15:30', meet_link: 'https://meet.google.com/example' });
}

const html = () => fs.readFileSync(path.join(SRC, 'Index.html'), 'utf8')
  .replace('<title>', '<meta name="viewport" content="width=device-width, initial-scale=1"><title>') // doGet adds this on Google
  .replace(/<\?!= include\('(\w+)'\) \?>/g, (_, f) => (f === 'App' ? '<script>' + SHIM + '</script>' : '') + fs.readFileSync(path.join(SRC, f + '.html'), 'utf8'));
// Stands in for Google's page-to-script bridge.
const SHIM = `window.google={script:{run:(function mk(ok,bad){return{withSuccessHandler:f=>mk(f,bad),withFailureHandler:f=>mk(ok,f),
api:(n,j)=>{fetch('/api',{method:'POST',body:JSON.stringify([n,j])}).then(r=>r.text()).then(ok,bad)}}})()}};`;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (type, body) => { res.writeHead(200, { 'content-type': type + '; charset=utf-8' }); res.end(body); };
  if (url.pathname === '/api') {
    let b = '';
    req.on('data', d => b += d).on('end', () => send('application/json', A.api(...JSON.parse(b))));
  } else if (url.pathname === '/pay') { // pretend the client paid the newest open link
    const l = Object.values(env.rz.links).filter(x => x.status === 'created').pop();
    send('text/plain', l ? env.rz.payLink(l.id, { created_at: Math.floor(Date.now() / 1000) }) : 'no open link');
  } else if (url.pathname === '/rzfail') { env.rz.fail = url.searchParams.get('on') ? (p, m) => p === '/payment_links' && m === 'post' : null; send('text/plain', 'ok');
  } else if (url.pathname === '/mail') { // the last email, as the client would see it
    const m = env.mails.at(-Number(url.searchParams.get('n') || 1));
    if (!m) return send('text/plain', 'no mail');
    let body = m.htmlBody;
    for (const [k, b] of Object.entries(m.inlineImages || {})) body = body.replace('cid:' + k, 'data:image/gif;base64,' + Buffer.from(b.data).toString('base64'));
    send('text/html', `<title>${m.subject}</title>` + body);
  } else if (url.pathname === '/') send('text/html', html());
  else { res.writeHead(404); res.end(); }
}).listen(PORT, '127.0.0.1', () => console.log('Preview on http://localhost:' + PORT));

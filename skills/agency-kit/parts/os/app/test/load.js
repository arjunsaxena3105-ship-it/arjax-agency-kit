// Runs the Apps Script files in a sandbox, the way Apps Script does: one shared global scope.
const fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = path.join(__dirname, '..', 'src');
// The tests always use this made-up agency, whatever src/Config.js says.
const DEMO = { name: 'Demo Agency', owner: 'Sam', prefix: 'DEMO', timezone: 'Asia/Kolkata', currencies: ['INR', 'USD'], unit: 'video', units: 'videos', trial: 'Free sample',
  accent: '#4a4fe0', packages: 'Starter | 4', opening_date: '2026-12-01', tasks: [] };
exports.load = function (globals, agency = {}) {
  const ctx = vm.createContext(Object.assign({ console }, globals));
  const files = fs.readdirSync(SRC).filter(f => f.endsWith('.js')).sort();
  for (const f of ['Config.js', ...files.filter(f => f !== 'Config.js')]) {
    let code = fs.readFileSync(path.join(SRC, f), 'utf8');
    if (f === 'Config.js' && agency !== 'own') code = code.replace(/var AGENCY = \{[\s\S]*?\n\};/, () => 'var AGENCY = ' + JSON.stringify({ ...DEMO, ...agency }) + ';');
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx;
};
exports.plain = x => JSON.parse(JSON.stringify(x));

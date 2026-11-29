// Differential test: every case runs in the simulator AND in real GNU bash; outputs must match.
const fs = require('fs'), path = require('path');
const { runSim } = require('./sim.js'); const { realRun } = require('./real.js');
const file = process.argv[2] || path.join(__dirname, 'cases.sh');
const only = process.argv[3];
const cases = fs.readFileSync(file, 'utf8').split(/^#---.*$/m).map(s => s.replace(/^\n/, '')).filter(s => s.trim());
let bad = 0;
cases.forEach((c, i) => {
  if (only && !String(i).match(only)) return;
  const s = runSim(c); const r = realRun(c);
  const so = s.out + '[exit ' + s.status + ']', ro = r.out + '[exit ' + r.status + ']';
  if (so !== ro) { bad++; console.log('=== CASE ' + i + ' ===\n' + c.trim() + '\n--- real\n' + ro + '\n--- sim\n' + so + '\n'); }
});
console.log(cases.length + ' cases, ' + bad + ' differences');
process.exitCode = bad ? 1 : 0;

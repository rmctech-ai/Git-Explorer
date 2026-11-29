// Load the simulator in Node and run snippets: node tools/sim.js 'echo hi'
const path = require('path'); const J = f => path.join(__dirname, '..', 'js', f);
require(J('bashcore.js')); const B = require(J('bash.js')); require(J('cmds.js')); require(J('awk.js')); require(J('jq.js')); require(J('seed.js')); require(J('cloud.js')); require(J('git.js'));
function runSim(src, opts) {
  opts = opts || {};
  const vfs = globalThis.makeWorld(B.VFS, { noSys: opts.noSys });
  const sh = new B.Shell({ vfs, home: '/home/raul', user: 'raul', host: 'cloudops' });
  if (opts.setup) sh.run(opts.setup, { in: '', fds: { 1: B.nullSink, 2: B.nullSink } });
  sh.run(src, { in: opts.stdin || '', fds: { 1: sh.term, 2: sh.term } });
  return { out: sh.term.buf, status: sh.status, sh };
}
module.exports = { runSim, B };
if (require.main === module) { const r = runSim(process.argv[2]); process.stdout.write(r.out); if (process.argv[3] !== '-q') console.log('[exit ' + r.status + ']'); }

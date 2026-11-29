// Run a snippet in REAL GNU bash inside a throwaway copy of the practice world.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
require('./sim.js');
const FAKE = ['aws', 'curl', 'wget', 'ping', 'whoami', 'hostname', 'id', 'uname', 'date', 'sleep', 'systemctl', 'sudo', 'crontab', 'logger', 'shellcheck', 'df', 'free', 'uptime', 'ps', 'nproc', 'groups', 'mktemp', 'man'];
let TEMPLATE = null, BIN = null;
function setup() {
  if (TEMPLATE) return;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bx-'));
  TEMPLATE = path.join(base, 'tpl'); BIN = path.join(base, 'bin');
  fs.mkdirSync(BIN);
  const t0 = Date.UTC(2026, 11, 15, 7, 0, 0) / 1000; let n = 0;
  const files = Object.entries(globalThis.SEED_FS).sort((a, b) => a[0] < b[0] ? -1 : 1);
  for (const [p, v] of files) {
    const rp = path.join(TEMPLATE, p);
    if (p.endsWith('/')) { fs.mkdirSync(rp, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(rp), { recursive: true });
    fs.writeFileSync(rp, typeof v === 'string' ? v : v.c); fs.chmodSync(rp, typeof v === 'string' ? 0o644 : v.mode);
  }
  // deterministic mtimes, same order as makeWorld
  const walk = (d) => { const st = t0 + (n++) * 60; fs.utimesSync(d, st, st); if (fs.statSync(d).isDirectory()) fs.readdirSync(d).sort().forEach(k => walk(path.join(d, k))); };
  fs.mkdirSync(path.join(TEMPLATE, 'tmp'), { recursive: true });
  const fakeJs = path.join(__dirname, 'fakecmd.js');
  for (const c of FAKE) fs.writeFileSync(path.join(BIN, c), '#!/bin/sh\nexec ' + JSON.stringify(process.execPath) + ' ' + JSON.stringify(fakeJs) + ' ' + c + ' "$@"\n', { mode: 0o755 });
  // date: real GNU date pinned to the simulator clock
  fs.writeFileSync(path.join(BIN, 'date'), '#!/bin/sh\nfor a in "$@"; do case "$a" in -d*|--date*) exec /bin/date "$@";; esac; done\nexec /bin/date -d "2026-12-15 09:00:00" "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, 'git'), '#!/bin/sh\nn=$(cat /tmp/bx-gitclock 2>/dev/null || echo 0); echo $((n+1)) > /tmp/bx-gitclock\nd=$((1797296400 + n*60))\nGIT_AUTHOR_DATE="$d +0800" GIT_COMMITTER_DATE="$d +0800" exec /usr/bin/git "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
}
function realRun(src, opts) {
  setup(); opts = opts || {};
  // the practice world lives at the REAL /home/raul so absolute paths match the simulator exactly
  const root = '/';
  cp.execFileSync('rm', ['-rf', '/home/raul']);
  cp.execFileSync('cp', ['-a', path.join(TEMPLATE, 'home/raul'), '/home/raul']);
  cp.execFileSync('rm', ['-rf', '/tmp/bx-work', '/tmp/bx-gitclock']);
  const home = '/home/raul';
  const env = { HOME: home, USER: 'raul', LOGNAME: 'raul', PATH: BIN + ':/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC', BX_ROOT: root, LANG: 'C.UTF-8', SHELL: '/bin/bash', GIT_EDITOR: 'true', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const script = (opts.setup ? opts.setup + '\n' : '') + src;
  const r = cp.spawnSync('/bin/bash', ['-c', 'exec -a bash /bin/bash -c "$1" 2>&1', 'sh', script], { cwd: home, env, input: opts.stdin || '', encoding: 'utf8', timeout: 20000 });
  let out = (r.stdout || '') + (r.stderr || '');
  out = norm(out);
  return { out, status: r.status };
}
function norm(out) {
  return out
    .replace(/^bash: -c: line \d+: /gm, 'bash: ').replace(/^bash: line \d+: /gm, 'bash: ')
    .replace(/(^|\n)(\.\/[^\s:]+|[^\s:]+\.sh): line \d+: /g, '$1$2: ');
}
module.exports = { realRun, norm };
if (require.main === module) { const r = realRun(process.argv[2]); process.stdout.write(r.out); console.log('[exit ' + r.status + ']'); }

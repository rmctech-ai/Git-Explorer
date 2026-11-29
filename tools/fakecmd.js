// Used only by the verifier: lets REAL bash call the simulator's cloud tools (aws, curl, ...)
// so the bash glue around them is tested against GNU bash itself.
const fs = require('fs'), path = require('path');
const { B } = require('./sim.js');
const ROOT = '/'; const name = process.argv[2]; const args = process.argv.slice(3);
const vfs = new B.VFS();
function load(real, virt) { for (const e of fs.readdirSync(real, { withFileTypes: true })) { const rp = path.join(real, e.name), vp = virt + '/' + e.name; if (e.isDirectory()) { vfs.mkdirp(vp); load(rp, vp); } else if (e.isFile()) { const st = fs.statSync(rp); vfs.write(vp, fs.readFileSync(rp, 'utf8'), false, st.mode & 0o7777); vfs.get(vp).mtime = st.mtimeMs; } } }
vfs.mkdirp('/home/raul'); load(path.join(ROOT, 'home/raul'), '/home/raul');
const before = new Map(); (function snap(n, p) { if (n.t === 'd') for (const k of Object.keys(n.ch)) snap(n.ch[k], p + '/' + k); else before.set(p, n.c); })(vfs.root, '');
const cwd = process.cwd();
const sh = new B.Shell({ vfs, home: '/home/raul', user: 'raul', host: 'cloudops', cwd });
for (const [k, v] of Object.entries(process.env)) if (/^AWS_/.test(k)) sh.setVar(k, v, { x: true });
let stdin = ''; if (['crontab', 'logger'].includes(name)) { try { stdin = fs.readFileSync(0, 'utf8'); } catch (e) {} }
const o = { w: s => process.stdout.write(s) }, e = { w: s => process.stderr.write(s) };
const st = sh.invoke(name, args, { in: stdin, fds: { 1: o, 2: e } });
(function snap(n, p) { if (n.t === 'd') { for (const k of Object.keys(n.ch)) snap(n.ch[k], p + '/' + k); } else if (before.get(p) !== n.c && p.startsWith('/home/raul')) { const rp = p; fs.mkdirSync(path.dirname(rp), { recursive: true }); fs.writeFileSync(rp, n.c); } })(vfs.root, '');
process.exitCode = st;

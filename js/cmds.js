/* Bash Explorer — core Linux commands for the simulator (GNU coreutils / grep / sed / find behaviour). */
(function (root) {
  'use strict';
  const S = root.BashSim || require('./bash.js');
  const { ShellError } = root.BashCore || require('./bashcore.js');
  const CM = S.COMMANDS;
  const out = (io, s) => io.fds[1].w(s), err = (io, s) => io.fds[2].w(s);
  const cmpC = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  /* ---------- option parsing ---------- */
  // spec: string of flag letters; withArg: letters taking a value. Returns {f:{}, args:[]}
  function opts(args, flags, withArg, longMap) {
    const f = {}; const rest = []; let i = 0;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '--') { rest.push(...args.slice(i + 1)); break; }
      if (a.startsWith('--') && longMap) { const [k, v] = a.slice(2).split(/=(.*)/s); const m = longMap[k]; if (m === undefined) throw new ShellError("unrecognized option '" + a + "'", 2); if (withArg && withArg.includes(m)) f[m] = v != null ? v : args[++i]; else f[m] = true; continue; }
      if (/^-[^-]/.test(a) && a.length > 1 && (!/^-\d+$/.test(a) || flags.includes('#') || flags.includes(a[1]))) {
        if (/^-\d+$/.test(a) && flags.includes('#')) { f['#'] = a.slice(1); continue; }
        for (let j = 1; j < a.length; j++) {
          const c = a[j];
          if (withArg && withArg.includes(c)) { f[c] = a.length > j + 1 ? a.slice(j + 1) : args[++i]; if (f[c] === undefined) throw new ShellError('option requires an argument -- \'' + c + "'", 1); break; }
          if (!flags.includes(c)) throw new ShellError("invalid option -- '" + c + "'", 1);
          f[c] = (f[c] || 0) + 1;
        }
        continue;
      }
      rest.push(a);
    }
    return { f, args: rest };
  }
  const node = (sh, p) => sh.vfs.get(sh.vfs.norm(p, sh.cwd));
  // read inputs: files or stdin. Calls cb(name, text). Returns status.
  function inputs(sh, io, files, cmd, cb) {
    let st = 0;
    if (!files.length) files = ['-'];
    for (const f of files) {
      if (f === '-') { cb('-', io.in || ''); io.in = ''; continue; }
      if (f === '/dev/null') { cb(f, ''); continue; }
      const n = node(sh, f);
      if (!n) { err(io, cmd + ': ' + f + ': No such file or directory\n'); st = 1; continue; }
      if (n.t === 'd') { err(io, cmd + ': ' + f + ': Is a directory\n'); st = 1; continue; }
      cb(f, n.c);
    }
    return st;
  }
  const lines = t => { if (t === '') return []; const a = t.split('\n'); if (a[a.length - 1] === '') a.pop(); return a; };
  const joinL = a => a.length ? a.join('\n') + '\n' : '';

  /* ---------- files & dirs ---------- */
  function modeStr(n) { const m = n.mode; let s = n.t === 'd' ? 'd' : '-'; for (let i = 8; i >= 0; i--) s += (m >> i) & 1 ? 'rwx'[(8 - i) % 3] : '-'; if (m & 0o4000) s = s.slice(0, 3) + (m & 0o100 ? 's' : 'S') + s.slice(4); if (m & 0o2000) s = s.slice(0, 6) + (m & 0o10 ? 's' : 'S') + s.slice(7); if (m & 0o1000) s = s.slice(0, 9) + (m & 1 ? 't' : 'T'); return s; }
  function sizeOf(n) { return n.t === 'd' ? 4096 : new TextEncoder().encode(n.c).length; }
  function lsDate(ms) { const d = new Date(ms); const mon = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()]; return mon + ' ' + String(d.getUTCDate()).padStart(2) + ' ' + String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); }
  function human(n) { if (n < 1024) return String(n); const u = 'KMGT'; let i = -1; let v = n; do { v /= 1024; i++; } while (v >= 1024 && i < 3); return (v < 10 ? (Math.ceil(v * 10) / 10).toFixed(1) : String(Math.ceil(v))) + u[i]; }
  CM.ls = (sh, args, io) => {
    const { f, args: paths } = opts(args, 'laAhrtRd1SF');
    const targets = paths.length ? paths : ['.'];
    const user = sh.user;
    let st = 0;
    let W = { s: 1, l: 1, o: 1, g: 1 };
    const widths = ents => { W = { s: 1, l: 1, o: 1, g: 1 }; for (const [nm, n] of ents) { W.s = Math.max(W.s, (f.h ? human(sizeOf(n)) : String(sizeOf(n))).length); W.l = Math.max(W.l, String(links(n)).length); W.o = Math.max(W.o, (n.owner || user).length); W.g = Math.max(W.g, (n.group || n.owner || user).length); } };
    const links = n => n.t === 'd' ? 2 + Object.values(n.ch).filter(x => x.t === 'd').length : 1;
    const fmt = (name, n) => {
      if (!f.l) return name + (f.F ? (n.t === 'd' ? '/' : n.mode & 0o100 ? '*' : '') : '');
      return modeStr(n) + ' ' + String(links(n)).padStart(W.l) + ' ' + (n.owner || user).padEnd(W.o) + ' ' + (n.group || n.owner || user).padEnd(W.g) + ' ' + (f.h ? human(sizeOf(n)) : String(sizeOf(n))).padStart(W.s) + ' ' + lsDate(n.mtime || sh.clock) + ' ' + name;
    };
    const listDir = (n, dirPath) => {
      let names = Object.keys(n.ch);
      if (!f.a && !f.A) names = names.filter(x => !x.startsWith('.'));
      let ents = names.map(x => [x, n.ch[x]]);
      if (f.a) ents = [['.', n], ['..', n]].concat(ents);
      ents.sort((a, b) => cmpC(a[0], b[0]));
      if (f.t) ents.sort((a, b) => (b[1].mtime || 0) - (a[1].mtime || 0));
      if (f.S) ents.sort((a, b) => sizeOf(b[1]) - sizeOf(a[1]));
      if (f.r) ents.reverse();
      let s = ''; widths(ents);
      if (f.l) s += 'total ' + Math.max(0, ents.filter(e => e[0] !== '.' && e[0] !== '..').reduce((t, e) => t + Math.ceil(sizeOf(e[1]) / 4096) * 4, 0) + (f.a ? 8 : 0)) + '\n';
      s += ents.map(e => fmt(e[0], e[1]) + '\n').join('');
      return s;
    };
    const files = [], dirs = [];
    for (const p of targets) {
      const n = node(sh, p);
      if (!n) { err(io, "ls: cannot access '" + p + "': No such file or directory\n"); st = 2; continue; }
      if (n.t === 'd' && !f.d) dirs.push([p, n]); else files.push([p, n]);
    }
    files.sort((a, b) => cmpC(a[0], b[0])); dirs.sort((a, b) => cmpC(a[0], b[0]));
    widths(files); let s = files.map(e => fmt(e[0], e[1]) + '\n').join('');
    const multi = targets.length > 1 || f.R;
    const walk = (p, n, first) => {
      if (multi) s += (s && !first ? '\n' : s ? '\n' : '') + p + ':\n';
      s += listDir(n, p);
      if (f.R) Object.keys(n.ch).sort(cmpC).forEach(k => { if (n.ch[k].t === 'd' && (f.a || !k.startsWith('.'))) walk(p.replace(/\/$/, '') + '/' + k, n.ch[k], false); });
    };
    dirs.forEach((d, i) => walk(d[0], d[1], i === 0 && !files.length));
    out(io, s);
    return st;
  };
  CM.cat = (sh, args, io) => {
    const { f, args: files } = opts(args, 'nAEbs');
    let n = 0, s = '';
    const st = inputs(sh, io, files, 'cat', (name, t) => {
      if (f.n || f.b || f.E || f.A) { const ls = t.split('\n'); const last = ls.pop(); ls.forEach(l => { const show = f.E || f.A ? l + '$' : l; s += (f.n && !(f.b && l === '') ? String(++n).padStart(6) + '\t' : f.b && l !== '' ? String(++n).padStart(6) + '\t' : '') + show + '\n'; }); if (last) s += (f.n ? String(++n).padStart(6) + '\t' : '') + last; }
      else s += t;
    });
    out(io, s); return st;
  };
  CM.tac = (sh, args, io) => { const st = inputs(sh, io, args, 'tac', (n, t) => out(io, joinL(lines(t).reverse()))); return st; };
  CM.rev = (sh, args, io) => inputs(sh, io, args, 'rev', (n, t) => out(io, joinL(lines(t).map(l => [...l].reverse().join('')))));
  CM.mkdir = (sh, args, io) => {
    const { f, args: ds } = opts(args, 'pv');
    if (!ds.length) { err(io, 'mkdir: missing operand\n'); return 1; }
    let st = 0;
    for (const d of ds) {
      const abs = sh.vfs.norm(d, sh.cwd);
      if (f.p) { if (sh.vfs.get(abs) && sh.vfs.get(abs).t !== 'd') { err(io, "mkdir: cannot create directory '" + d + "': File exists\n"); st = 1; continue; } sh.vfs.mkdirp(abs); continue; }
      if (sh.vfs.get(abs)) { err(io, "mkdir: cannot create directory '" + d + "': File exists\n"); st = 1; continue; }
      const [par, name] = sh.vfs.parent(abs);
      if (!par) { err(io, "mkdir: cannot create directory '" + d + "': No such file or directory\n"); st = 1; continue; }
      par.ch[name] = { t: 'd', ch: {}, mode: 0o755, mtime: sh.clock };
      if (f.v) out(io, "mkdir: created directory '" + d + "'\n");
    }
    return st;
  };
  CM.rmdir = (sh, args, io) => { let st = 0; for (const d of args) { const n = node(sh, d); if (!n) { err(io, "rmdir: failed to remove '" + d + "': No such file or directory\n"); st = 1; continue; } if (Object.keys(n.ch || {}).length) { err(io, "rmdir: failed to remove '" + d + "': Directory not empty\n"); st = 1; continue; } const [p, nm] = sh.vfs.parent(sh.vfs.norm(d, sh.cwd)); delete p.ch[nm]; } return st; };
  CM.touch = (sh, args, io) => {
    const { args: fs } = opts(args, 'acm');
    let st = 0;
    for (const p of fs) {
      const abs = sh.vfs.norm(p, sh.cwd); const n = sh.vfs.get(abs);
      if (n) { n.mtime = (sh.clock += 1000); continue; }
      const [par, nm] = sh.vfs.parent(abs);
      if (!par || par.t !== 'd') { err(io, "touch: cannot touch '" + p + "': No such file or directory\n"); st = 1; continue; }
      par.ch[nm] = { t: 'f', c: '', mode: 0o644, mtime: (sh.clock += 1000) };
    }
    return st;
  };
  CM.rm = (sh, args, io) => {
    const { f, args: ps } = opts(args, 'rRfiv');
    if (!ps.length && !f.f) { err(io, 'rm: missing operand\n'); return 1; }
    let st = 0;
    for (const p of ps) {
      const abs = sh.vfs.norm(p, sh.cwd); const n = sh.vfs.get(abs);
      if (!n) { if (!f.f) { err(io, "rm: cannot remove '" + p + "': No such file or directory\n"); st = 1; } continue; }
      if (n.t === 'd' && !f.r && !f.R) { err(io, "rm: cannot remove '" + p + "': Is a directory\n"); st = 1; continue; }
      if (abs === '/') { err(io, "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n"); st = 1; continue; }
      const [par, nm] = sh.vfs.parent(abs); delete par.ch[nm];
      if (f.v) out(io, "removed '" + p + "'\n");
    }
    return st;
  };
  const deep = n => JSON.parse(JSON.stringify(n));
  function copyMove(sh, args, io, move) {
    const cmd = move ? 'mv' : 'cp';
    const { f, args: ps } = opts(args, move ? 'fivn' : 'rRfivpa');
    if (ps.length < 2) { err(io, cmd + ': missing ' + (ps.length ? "destination file operand after '" + ps[0] + "'" : 'file operand') + '\n'); return 1; }
    const dest = ps.pop(); const dabs = sh.vfs.norm(dest, sh.cwd); const dn = sh.vfs.get(dabs);
    if (ps.length > 1 && (!dn || dn.t !== 'd')) { err(io, cmd + ": target '" + dest + "' is not a directory\n"); return 1; }
    let st = 0;
    for (const src of ps) {
      const sabs = sh.vfs.norm(src, sh.cwd); const sn = sh.vfs.get(sabs);
      if (!sn) { err(io, cmd + ": cannot stat '" + src + "': No such file or directory\n"); st = 1; continue; }
      if (sn.t === 'd' && !move && !f.r && !f.R && !f.a) { err(io, "cp: -r not specified; omitting directory '" + src + "'\n"); st = 1; continue; }
      let tabs = dn && dn.t === 'd' ? dabs.replace(/\/$/, '') + '/' + sabs.split('/').pop() : dabs;
      if (tabs === sabs) { err(io, cmd + ": '" + src + "' and '" + dest + "' are the same file\n"); st = 1; continue; }
      const [tp, tn] = sh.vfs.parent(tabs);
      if (!tp) { err(io, cmd + ": cannot create regular file '" + dest + "': No such file or directory\n"); st = 1; continue; }
      if (f.n && tp.ch[tn]) continue;
      const copy = deep(sn); if (!move && !f.p && !f.a) copy.mtime = (sh.clock += 1000);
      tp.ch[tn] = copy;
      if (move) { const [sp, snm] = sh.vfs.parent(sabs); delete sp.ch[snm]; }
      if (f.v) out(io, (move ? 'renamed ' : '') + "'" + src + "' -> '" + (dn && dn.t === 'd' ? dest.replace(/\/$/, '') + '/' + sabs.split('/').pop() : dest) + "'\n");
    }
    return st;
  }
  CM.cp = (sh, a, io) => copyMove(sh, a, io, false);
  CM.mv = (sh, a, io) => copyMove(sh, a, io, true);
  CM.ln = (sh, args, io) => { const { args: ps } = opts(args, 'sf'); const n = node(sh, ps[0]); if (!n) { err(io, "ln: failed to access '" + ps[0] + "': No such file or directory\n"); return 1; } const abs = sh.vfs.norm(ps[1], sh.cwd); const [p, nm] = sh.vfs.parent(abs); p.ch[nm] = n; return 0; };
  CM.chmod = (sh, args, io) => {
    const { f, args: ps } = opts(args.map(a => /^[-+][rwxXst]+$/.test(a) ? '\u0002' + a : a), 'Rv');
    const list = ps.map(a => a.replace('\u0002', ''));
    if (list.length < 2) { err(io, 'chmod: missing operand\n'); return 1; }
    const mode = list[0]; let st = 0;
    const apply = (n) => {
      if (/^[0-7]+$/.test(mode)) { n.mode = parseInt(mode, 8); return; }
      for (const clause of mode.split(',')) {
        const m = clause.match(/^([ugoa]*)([-+=])([rwxXst]*)$/); if (!m) throw new ShellError("invalid mode: '" + mode + "'", 1);
        let who = m[1] || 'a'; if (who.includes('a')) who = 'ugo';
        let bits = 0;
        for (const p of m[3]) for (const w of who) {
          const sh2 = w === 'u' ? 6 : w === 'g' ? 3 : 0;
          if (p === 'r') bits |= 4 << sh2; if (p === 'w') bits |= 2 << sh2; if (p === 'x' || (p === 'X' && (n.t === 'd' || n.mode & 0o111))) bits |= 1 << sh2;
          if (p === 's') bits |= w === 'u' ? 0o4000 : w === 'g' ? 0o2000 : 0; if (p === 't') bits |= 0o1000;
        }
        if (!m[1] && m[2] !== '=') bits &= ~0o022 | 0o7000 | (m[3].includes('w') ? 0o200 : 0); // umask 022 for bare +w
        if (m[2] === '+') n.mode |= bits; else if (m[2] === '-') n.mode &= ~bits; else { let mask = 0; for (const w of who) mask |= (w === 'u' ? 0o4700 : w === 'g' ? 0o2070 : 0o1007); n.mode = (n.mode & ~mask) | bits; }
      }
    };
    for (const p of list.slice(1)) {
      const n = node(sh, p);
      if (!n) { err(io, "chmod: cannot access '" + p + "': No such file or directory\n"); st = 1; continue; }
      const rec = x => { apply(x); if (f.R && x.t === 'd') Object.values(x.ch).forEach(rec); };
      try { rec(n); } catch (e) { if (e instanceof ShellError) { err(io, 'chmod: ' + e.message + '\n'); return 1; } throw e; }
    }
    return st;
  };
  CM.chown = (sh, args, io) => { const ps = args.filter(a => !a.startsWith('-')); const [ug, ...fs] = ps; const [u, g] = ug.split(':'); for (const p of fs) { const n = node(sh, p); if (!n) { err(io, "chown: cannot access '" + p + "': No such file or directory\n"); return 1; } if (sh.user !== 'root') { err(io, "chown: changing ownership of '" + p + "': Operation not permitted\n"); return 1; } n.owner = u; if (g) n.group = g; } return 0; };
  CM.stat = (sh, args, io) => { const { f, args: ps } = opts(args, 'c', 'c'); let st = 0; for (const p of ps) { const n = node(sh, p); if (!n) { err(io, "stat: cannot statx '" + p + "': No such file or directory\n"); st = 1; continue; } if (f.c) { out(io, f.c.replace(/%([nsaAUF])/g, (m, c) => ({ n: p, s: String(sizeOf(n)), a: (n.mode & 0o7777).toString(8), A: modeStr(n), U: n.owner || sh.user, F: n.t === 'd' ? 'directory' : n.c ? 'regular file' : 'regular empty file' })[c]) + '\n'); } else out(io, '  File: ' + p + '\n  Size: ' + sizeOf(n) + '\nAccess: (' + (n.mode & 0o7777).toString(8).padStart(4, '0') + '/' + modeStr(n) + ')  Uid: ( 1000/' + (n.owner || sh.user) + ')\n'); } return st; };
  CM.basename = (sh, args, io) => { if (!args.length) { err(io, 'basename: missing operand\n'); return 1; } let multi = false; if (args[0] === '-a') { multi = true; args = args.slice(1); } const one = (p, suf) => { let b = p.replace(/\/+$/, '').split('/').pop() || '/'; if (suf && b !== suf && b.endsWith(suf)) b = b.slice(0, -suf.length); return b; }; if (multi) args.forEach(a => out(io, one(a) + '\n')); else out(io, one(args[0], args[1]) + '\n'); return 0; };
  CM.dirname = (sh, args, io) => { if (!args.length) { err(io, 'dirname: missing operand\n'); return 1; } for (const a of args) { const p = a.replace(/\/+$/, ''); const k = p.lastIndexOf('/'); out(io, (k < 0 ? '.' : k === 0 ? '/' : p.slice(0, k).replace(/\/+$/, '') || '/') + '\n'); } return 0; };
  CM.realpath = (sh, args, io) => { for (const a of args.filter(x => !x.startsWith('-'))) out(io, sh.vfs.norm(a, sh.cwd) + '\n'); return 0; };
  CM.readlink = (sh, args, io) => { const ps = args.filter(x => !x.startsWith('-')); for (const a of ps) out(io, sh.vfs.norm(a, sh.cwd) + '\n'); return 0; };
  CM.mktemp = (sh, args, io) => { const d = args.includes('-d'); sh.mkt = (sh.mkt || 0) + 1; const name = '/tmp/tmp.' + ('Xk3' + sh.mkt + 'q9Lm2Zp').slice(0, 10); sh.vfs.mkdirp('/tmp'); if (d) sh.vfs.mkdirp(name); else sh.vfs.write(name, ''); out(io, name + '\n'); return 0; };
  CM.du = (sh, args, io) => { const { f, args: ps } = opts(args, 'shc'); const size = n => n.t === 'd' ? 4 + Object.values(n.ch).reduce((t, x) => t + size(x), 0) : Math.max(4, Math.ceil(sizeOf(n) / 4096) * 4); for (const p of ps.length ? ps : ['.']) { const n = node(sh, p); if (!n) { err(io, "du: cannot access '" + p + "': No such file or directory\n"); return 1; } const k = size(n); out(io, (f.h ? human(k * 1024) : String(k)) + '\t' + p + '\n'); } return 0; };
  CM.df = (sh, args, io) => { out(io, args.includes('-h') ? 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/nvme0n1p1   30G   21G  8.6G  72% /\ntmpfs           1.9G     0  1.9G   0% /dev/shm\n/dev/nvme1n1    100G   91G  9.0G  91% /data\n' : 'Filesystem     1K-blocks     Used Available Use% Mounted on\n/dev/nvme0n1p1  31444972 22011480   9016708  72% /\ntmpfs            1983164        0   1983164   0% /dev/shm\n/dev/nvme1n1   104806400 95373824   9432576  91% /data\n'); return 0; };
  CM.free = (sh, args, io) => { out(io, '               total        used        free      shared  buff/cache   available\nMem:           3.8Gi       1.9Gi       412Mi        12Mi       1.5Gi       1.6Gi\nSwap:             0B          0B          0B\n'); return 0; };
  CM.uptime = (sh, args, io) => { out(io, ' 09:00:00 up 12 days,  3:41,  1 user,  load average: 0.42, 0.37, 0.31\n'); return 0; };
  CM.ps = (sh, args, io) => { out(io, '    PID TTY          TIME CMD\n   4242 pts/0    00:00:00 bash\n   4301 pts/0    00:00:00 ps\n'); if (args.join(' ').includes('aux')) {} return 0; };
  CM.nproc = (sh, a, io) => { out(io, '2\n'); return 0; };
  CM.sleep = (sh, args, io) => { if (!args.length) { err(io, 'sleep: missing operand\n'); return 1; } sh.clock += (parseFloat(args[0]) || 0) * 1000; return 0; };
  CM.whoami = (sh, a, io) => { out(io, sh.user + '\n'); return 0; };
  CM.hostname = (sh, a, io) => { out(io, (a.includes('-I') ? '10.0.1.25 ' : sh.host) + '\n'); return 0; };
  CM.id = (sh, args, io) => { if (args.includes('-u')) { out(io, (sh.user === 'root' ? 0 : 1000) + '\n'); return 0; } if (args.includes('-un') || args.includes('-nu')) { out(io, sh.user + '\n'); return 0; } if (args.includes('-Gn')) { out(io, sh.user + ' sudo docker\n'); return 0; } out(io, sh.user === 'root' ? 'uid=0(root) gid=0(root) groups=0(root)\n' : 'uid=1000(' + sh.user + ') gid=1000(' + sh.user + ') groups=1000(' + sh.user + '),27(sudo),999(docker)\n'); return 0; };
  CM.groups = (sh, a, io) => { out(io, sh.user + ' sudo docker\n'); return 0; };
  CM.uname = (sh, args, io) => { const { f } = opts(args, 'asnrmo'); if (f.a) out(io, 'Linux ' + sh.host + ' 6.8.0-1018-aws #19-Ubuntu SMP x86_64 GNU/Linux\n'); else { const p = []; if (f.s || !Object.keys(f).length) p.push('Linux'); if (f.n) p.push(sh.host); if (f.r) p.push('6.8.0-1018-aws'); if (f.m) p.push('x86_64'); if (f.o) p.push('GNU/Linux'); out(io, p.join(' ') + '\n'); } return 0; };
  CM.env = (sh, args, io) => {
    if (args.length && !args[0].includes('=')) { return sh.invoke(args[0], args.slice(1), io); }
    const vs = []; for (const [k, v] of sh.allVars()) if (v.x && typeof v.v === 'string') vs.push(k + '=' + v.v);
    out(io, vs.sort(cmpC).map(x => x + '\n').join('')); return 0;
  };
  CM.printenv = (sh, args, io) => { if (args.length) { let st = 0; for (const a of args) { const v = sh.findVar(a); if (v && v.x) out(io, v.v + '\n'); else st = 1; } return st; } return CM.env(sh, [], io); };

  /* ---------- text processing ---------- */
  CM.head = (sh, args, io) => headTail(sh, args, io, 'head');
  CM.tail = (sh, args, io) => headTail(sh, args, io, 'tail');
  function headTail(sh, args, io, cmd) {
    const { f, args: files } = opts(args, 'qvf#', 'nc');
    let n = f.n != null ? f.n : f['#'] != null ? f['#'] : '10';
    const fromStart = cmd === 'tail' && /^\+/.test(String(n));
    const neg = cmd === 'head' && /^-/.test(String(n));
    const num = Math.abs(parseInt(String(n).replace(/^\+/, ''), 10));
    if (isNaN(num)) { err(io, cmd + ": invalid number of lines: '" + n + "'\n"); return 1; }
    let s = '';
    const multi = files.length > 1 && !f.q;
    let first = true;
    const st = inputs(sh, io, files, cmd, (name, t) => {
      if (multi) { s += (first ? '' : '\n') + '==> ' + (name === '-' ? 'standard input' : name) + ' <==\n'; }
      first = false;
      if (f.c != null) { const c = parseInt(f.c, 10); s += cmd === 'head' ? t.slice(0, c) : t.slice(-c); return; }
      const ls = t.split('\n'); const trail = ls[ls.length - 1] === ''; if (trail) ls.pop();
      let sel;
      if (cmd === 'head') sel = neg ? ls.slice(0, Math.max(0, ls.length - num)) : ls.slice(0, num);
      else sel = fromStart ? ls.slice(Math.max(0, num - 1)) : num === 0 ? [] : ls.slice(-num);
      const lastIncluded = cmd === 'head' ? (neg ? false : sel.length === ls.length) : true;
      s += sel.join('\n') + (sel.length ? (lastIncluded && !trail ? '' : '\n') : '');
    });
    out(io, s); return st;
  }
  CM.wc = (sh, args, io) => {
    const { f, args: files } = opts(args, 'lwcmL');
    const keys = []; if (f.l) keys.push('l'); if (f.w) keys.push('w'); if (f.m) keys.push('m'); if (f.c) keys.push('c'); if (f.L) keys.push('L');
    const def = !keys.length; if (def) keys.push('l', 'w', 'c');
    const rows = []; const tot = { l: 0, w: 0, c: 0, m: 0, L: 0 }; let st = 0; let hasStdin = false, sizeSum = 0;
    const list = files.length ? files : ['-'];
    for (const fl of list) {
      let t;
      if (fl === '-') { t = io.in || ''; if (io.inFile) sizeSum += new TextEncoder().encode(t).length; else hasStdin = true; io.in = ''; }
      else { const n = node(sh, fl); if (!n) { err(io, 'wc: ' + fl + ': No such file or directory\n'); st = 1; continue; } if (n.t === 'd') { err(io, 'wc: ' + fl + ': Is a directory\n'); rows.push([{ l: 0, w: 0, c: 0, m: 0, L: 0 }, fl]); st = 1; continue; } t = n.c; sizeSum += sizeOf(n); }
      const r = { l: (t.match(/\n/g) || []).length, w: (t.match(/\S+/g) || []).length, c: new TextEncoder().encode(t).length, m: [...t].length, L: Math.max(0, ...t.split('\n').map(x => x.length)) };
      for (const k in tot) tot[k] = k === 'L' ? Math.max(tot.L, r.L) : tot[k] + r[k];
      rows.push([r, fl === '-' && !files.length ? null : fl]);
    }
    if (list.length > 1) rows.push([tot, 'total']);
    let width;
    if (keys.length === 1 && list.length === 1) width = 1;
    else if (hasStdin) width = 7;
    else width = Math.max(1, String(Math.max(sizeSum, tot.c)).length);
    out(io, rows.map(([r, name]) => keys.map(k => String(r[k]).padStart(width)).join(' ') + (name ? ' ' + name : '') + '\n').join(''));
    return st;
  };
  // sort
  function sortKeyParse(spec) {
    const m = spec.match(/^(\d+)(?:\.(\d+))?([bdfgiMhnRrV]*)(?:,(\d+)(?:\.(\d+))?([bdfgiMhnRrV]*))?$/);
    if (!m) return null;
    return { f1: +m[1], c1: m[2] ? +m[2] : 1, opt: (m[3] || '') + (m[6] || ''), f2: m[4] ? +m[4] : null, c2: m[5] ? +m[5] : 0 };
  }
  function fieldsOf(line, sep) {
    if (sep != null) { return line.split(sep).map((x, i, a) => x); }
    // blank-separated with leading blanks attached
    const fs = []; const re = /[ \t]*[^ \t]+|[ \t]+$/g; let m; while ((m = re.exec(line))) fs.push(m[0]); return fs;
  }
  function keyText(line, k, sep) {
    const fs = fieldsOf(line, sep);
    if (sep != null) {
      // compute char offsets
      let pos = [0]; for (let i = 0; i < fs.length; i++) pos.push(pos[i] + fs[i].length + 1);
      if (k.f1 > fs.length) return '';
      let start = pos[k.f1 - 1] + (k.c1 - 1);
      let end = k.f2 == null ? line.length : k.f2 > fs.length ? line.length : (k.c2 ? pos[k.f2 - 1] + k.c2 : pos[k.f2 - 1] + fs[k.f2 - 1].length);
      return line.slice(start, Math.max(start, end));
    }
    let pos = [0]; for (let i = 0; i < fs.length; i++) pos.push(pos[i] + fs[i].length);
    if (k.f1 > fs.length) return '';
    let fstart = pos[k.f1 - 1]; let lead = 0; if (k.opt.includes('b') || k.c1 > 1) { const m = fs[k.f1 - 1].match(/^[ \t]*/); lead = k.opt.includes('b') ? m[0].length : 0; }
    let start = fstart + lead + (k.c1 - 1);
    let end = k.f2 == null ? line.length : k.f2 > fs.length ? line.length : (k.c2 ? pos[k.f2 - 1] + fs[k.f2 - 1].match(/^[ \t]*/)[0].length * 0 + k.c2 : pos[k.f2]);
    return line.slice(start, Math.max(start, end));
  }
  const numPrefix = s => { const m = s.match(/^[ \t]*(-?\d*\.?\d+)/) || s.match(/^[ \t]*(-?\d+)/); return m ? parseFloat(m[1]) : 0; };
  const humanNum = s => { const m = s.trim().match(/^(-?\d*\.?\d+)([KMGTPE]?)/i); if (!m) return 0; return parseFloat(m[1]) * Math.pow(1024, ' KMGTPE'.indexOf((m[2] || ' ').toUpperCase())); };
  function verCmp(a, b) { const re = /(\d+|\D+)/g; const x = a.match(re) || [], y = b.match(re) || []; for (let i = 0; i < Math.max(x.length, y.length); i++) { if (x[i] === undefined) return -1; if (y[i] === undefined) return 1; const nx = /^\d/.test(x[i]), ny = /^\d/.test(y[i]); if (nx && ny) { const d = +x[i] - +y[i]; if (d) return d; } else { const c = cmpC(x[i], y[i]); if (c) return c; } } return 0; }
  function cmpBy(a, b, opt) {
    if (opt.includes('n')) { const d = numPrefix(a) - numPrefix(b); return d; }
    if (opt.includes('h')) return humanNum(a) - humanNum(b);
    if (opt.includes('V')) return verCmp(a, b);
    if (opt.includes('b')) { a = a.replace(/^[ \t]+/, ''); b = b.replace(/^[ \t]+/, ''); }
    if (opt.includes('f')) { a = a.toUpperCase(); b = b.toUpperCase(); }
    return cmpC(a, b);
  }
  CM.sort = (sh, args, io) => {
    let f, files;
    try { ({ f, args: files } = opts(args, 'nrufbhVsc', 'kto', { 'numeric-sort': 'n', reverse: 'r', unique: 'u', 'ignore-case': 'f', 'human-numeric-sort': 'h', 'version-sort': 'V', key: 'k', 'field-separator': 't' })); } catch (e) { err(io, 'sort: ' + e.message + '\n'); return 2; }
    // collect all -k occurrences
    const keys = []; for (let i = 0; i < args.length; i++) { if (args[i] === '-k') keys.push(args[++i]); else if (/^-k./.test(args[i])) keys.push(args[i].slice(2)); else if (/^--key=/.test(args[i])) keys.push(args[i].slice(6)); }
    const ks = keys.map(sortKeyParse);
    const sep = f.t != null ? f.t : null;
    let all = [];
    const st = inputs(sh, io, files, 'sort', (n, t) => { all = all.concat(lines(t)); });
    if (st) return 2;
    const gopt = (f.n ? 'n' : '') + (f.f ? 'f' : '') + (f.b ? 'b' : '') + (f.h ? 'h' : '') + (f.V ? 'V' : '');
    const cmp = (a, b) => {
      if (ks.length) {
        for (const k of ks) {
          const o = /[nfbhVrg]/.test(k.opt) ? k.opt : gopt + (f.r ? 'r' : '');
          let d = cmpBy(keyText(a, k, sep), keyText(b, k, sep), o);
          if (d) return o.includes('r') ? -d : d;
        }
      } else { const d = cmpBy(a, b, gopt); if (d) return f.r ? -d : d; }
      if (f.s || f.u) return 0;
      const d = cmpC(a, b); return f.r ? -d : d;
    };
    all = all.map((l, i) => [l, i]).sort((x, y) => cmp(x[0], y[0]) || x[1] - y[1]).map(x => x[0]);
    if (f.u) { const res = []; for (const l of all) if (!res.length || cmp(res[res.length - 1], l) !== 0) res.push(l); all = res; }
    if (f.o) { sh.vfs.write(sh.vfs.norm(f.o, sh.cwd), joinL(all)); return 0; }
    out(io, joinL(all)); return 0;
  };
  CM.uniq = (sh, args, io) => {
    const { f, args: files } = opts(args, 'cdui', 'f');
    let s = '';
    const st = inputs(sh, io, files.slice(0, 1), 'uniq', (n, t) => {
      const ls = lines(t); const groups = [];
      for (const l of ls) { const g = groups[groups.length - 1]; if (g && (f.i ? g[0].toLowerCase() === l.toLowerCase() : g[0] === l)) g[1]++; else groups.push([l, 1]); }
      for (const [l, c] of groups) { if (f.d && c < 2) continue; if (f.u && c > 1) continue; s += (f.c ? String(c).padStart(7) + ' ' : '') + l + '\n'; }
    });
    out(io, s); return st;
  };
  function parseList(spec) { return spec.split(',').map(p => { const m = p.match(/^(\d*)-(\d*)$/); if (m) return [m[1] ? +m[1] : 1, m[2] ? +m[2] : Infinity]; return [+p, +p]; }); }
  const inList = (list, i) => list.some(([a, b]) => i >= a && i <= b);
  CM.cut = (sh, args, io) => {
    let f, files;
    try { ({ f, args: files } = opts(args, 's', 'dfcb', { delimiter: 'd', fields: 'f', characters: 'c', 'output-delimiter': 'O' })); } catch (e) { err(io, 'cut: ' + e.message + '\n'); return 1; }
    const od = (args.find(a => a.startsWith('--output-delimiter=')) || '').slice(19) || null;
    if (!f.f && !f.c && !f.b) { err(io, 'cut: you must specify a list of bytes, characters, or fields\nTry \'cut --help\' for more information.\n'); return 1; }
    let s = '';
    const st = inputs(sh, io, files, 'cut', (n, t) => {
      for (const l of lines(t)) {
        if (f.c || f.b) { const list = parseList(f.c || f.b); s += [...l].filter((c, i) => inList(list, i + 1)).join('') + '\n'; continue; }
        const d = f.d != null ? f.d : '\t';
        if (d.length !== 1) { err(io, 'cut: the delimiter must be a single character\n'); return; }
        if (!l.includes(d)) { if (!f.s) s += l + '\n'; continue; }
        const list = parseList(f.f); s += l.split(d).filter((x, i) => inList(list, i + 1)).join(od != null ? od : d) + '\n';
      }
    });
    out(io, s); return st;
  };
  function trSet(spec) {
    const chars = []; let i = 0;
    const CLASS = { upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', lower: 'abcdefghijklmnopqrstuvwxyz', digit: '0123456789', space: ' \t\n\r\f\v', blank: ' \t', punct: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~' };
    CLASS.alpha = CLASS.upper + CLASS.lower; CLASS.alnum = CLASS.alpha + CLASS.digit; CLASS.xdigit = '0123456789ABCDEFabcdef';
    const unesc = c => ({ n: '\n', t: '\t', r: '\r', '\\': '\\' })[c] ?? c;
    while (i < spec.length) {
      if (spec.startsWith('[:', i)) { const k = spec.indexOf(':]', i); const nm = spec.slice(i + 2, k); chars.push(...(CLASS[nm] || '')); i = k + 2; continue; }
      let c = spec[i]; if (c === '\\' && i + 1 < spec.length) { c = unesc(spec[i + 1]); i++; }
      if (spec[i + 1] === '-' && i + 2 < spec.length) { let e = spec[i + 2]; let skip = 3; if (e === '\\') { e = unesc(spec[i + 3]); skip = 4; } for (let x = c.charCodeAt(0); x <= e.charCodeAt(0); x++) chars.push(String.fromCharCode(x)); i += skip; continue; }
      chars.push(c); i++;
    }
    return chars;
  }
  CM.tr = (sh, args, io) => {
    const { f, args: sets } = opts(args, 'dscC');
    const input = io.in || ''; io.in = '';
    if (!sets.length) { err(io, 'tr: missing operand\n'); return 1; }
    let a = trSet(sets[0]); const b = sets[1] != null ? trSet(sets[1]) : null;
    if (f.c || f.C) { const all = []; for (let x = 0; x < 256; x++) { const ch = String.fromCharCode(x); if (!a.includes(ch)) all.push(ch); } a = all; }
    let s = '';
    if (f.d) { const set = new Set(a); for (const c of input) if (!set.has(c)) s += c; if (f.s && b) { const sq = new Set(b); let r = ''; for (const c of s) if (!(sq.has(c) && r[r.length - 1] === c)) r += c; s = r; } out(io, s); return 0; }
    if (b) { const map = new Map(); a.forEach((c, i) => map.set(c, b[Math.min(i, b.length - 1)])); for (const c of input) s += map.has(c) ? map.get(c) : c; if (f.s) { const sq = new Set(b); let r = ''; for (const c of s) if (!(sq.has(c) && r[r.length - 1] === c)) r += c; s = r; } }
    else if (f.s) { const sq = new Set(a); for (const c of input) if (!(sq.has(c) && s[s.length - 1] === c)) s += c; }
    else { err(io, "tr: missing operand after '" + sets[0] + "'\nTwo strings must be given when translating.\n"); return 1; }
    out(io, s); return 0;
  };
  CM.nl = (sh, args, io) => { const { f, args: fs } = opts(args, '', 'bws'); let n = 0, s = ''; const st = inputs(sh, io, fs, 'nl', (nm, t) => { for (const l of lines(t)) { if (l === '' && f.b !== 'a') s += '       \n'.slice(0, 7).trimEnd() + '\n'; else s += String(++n).padStart(6) + '\t' + l + '\n'; } }); out(io, s.replace(/^ *\n/gm, '\n')); return st; };
  CM.paste = (sh, args, io) => {
    const { f, args: fs } = opts(args, 's', 'd'); const d = f.d != null ? f.d.replace(/\\t/g, '\t').replace(/\\n/g, '\n') : '\t';
    const cols = []; const st = inputs(sh, io, fs, 'paste', (n, t) => cols.push(lines(t)));
    if (f.s) { out(io, cols.map(c => c.reduce((acc, x, i) => acc + (i ? d[(i - 1) % d.length] : '') + x, '') + '\n').join('')); return st; }
    const n = Math.max(0, ...cols.map(c => c.length)); let s = '';
    for (let i = 0; i < n; i++) s += cols.map(c => c[i] == null ? '' : c[i]).reduce((acc, x, k) => acc + (k ? d[(k - 1) % d.length] : '') + x, '') + '\n';
    out(io, s); return st;
  };
  CM.column = (sh, args, io) => {
    const { f, args: fs } = opts(args, 't', 'so'); const sep = f.s; let rows = [];
    const st = inputs(sh, io, fs, 'column', (n, t) => { rows = rows.concat(lines(t).filter(l => l.trim() !== '').map(l => sep ? l.split(new RegExp('[' + sep.replace(/[\]\\^-]/g, '\\$&') + ']+')) : l.trim().split(/\s+/))); });
    if (!f.t) { out(io, joinL(rows.map(r => r.join(' ')))); return st; }
    const w = []; rows.forEach(r => r.forEach((c, i) => { w[i] = Math.max(w[i] || 0, [...c].length); }));
    out(io, rows.map(r => r.map((c, i) => i === r.length - 1 ? c : c + ' '.repeat(w[i] - [...c].length + 2)).join('') + '\n').join(''));
    return st;
  };
  CM.tee = (sh, args, io) => {
    const { f, args: fs } = opts(args, 'a'); const t = io.in || ''; io.in = '';
    let st = 0;
    for (const p of fs) { if (p === '/dev/null') continue; const abs = sh.vfs.norm(p, sh.cwd); const [par] = sh.vfs.parent(abs); if (!par) { err(io, 'tee: ' + p + ': No such file or directory\n'); st = 1; continue; } sh.vfs.write(abs, t, !!f.a); }
    out(io, t); return st;
  };
  CM.seq = (sh, args, io) => {
    const { f, args: ns } = opts(args.map(a => /^-\d/.test(a) ? '\u0002' + a : a), 'w', 's');
    const nums = ns.map(x => parseFloat(x.replace('\u0002', '')));
    let a = 1, step = 1, b;
    if (nums.length === 1) b = nums[0]; else if (nums.length === 2) [a, b] = nums; else if (nums.length === 3) [a, step, b] = nums; else { err(io, 'seq: missing operand\n'); return 1; }
    const dec = Math.max(...ns.map(x => (x.split('.')[1] || '').length));
    const res = []; if (step === 0) return 1;
    for (let x = a; step > 0 ? x <= b + 1e-9 : x >= b - 1e-9; x += step) { res.push(dec ? x.toFixed(dec) : String(Math.round(x))); if (res.length > 100000) break; }
    if (f.w) { const w = Math.max(...res.map(r => r.length)); for (let i = 0; i < res.length; i++) res[i] = res[i].padStart(w, '0'); }
    out(io, res.length ? res.join(f.s != null ? f.s : '\n') + '\n' : ''); return 0;
  };
  CM.yes = (sh, args, io) => { const s = (args.join(' ') || 'y') + '\n'; out(io, s.repeat(200)); return 0; };

  /* ---------- regex helpers (BRE/ERE → JS) ---------- */
  function breToJs(re, ere) {
    let o = ''; let inBr = false;
    for (let i = 0; i < re.length; i++) {
      const c = re[i];
      if (inBr) {
        if (c === '[' && re[i + 1] === ':') { const k = re.indexOf(':]', i); const nm = re.slice(i + 2, k); o += S.CLS[nm] || ''; i = k + 1; continue; }
        if (c === ']' && !o.endsWith('[') && !o.endsWith('[^')) { inBr = false; o += ']'; continue; }
        if (c === '\\') { o += '\\\\'; continue; }
        if (c === '[' ) { o += '\\['; continue; }
        o += c; continue;
      }
      if (c === '[') { inBr = true; o += '['; if (re[i + 1] === '^') { o += '^'; i++; } if (re[i + 1] === ']') { o += '\\]'; i++; } continue; }
      if (c === '\\') {
        const n = re[++i];
        if (n === undefined) { o += '\\\\'; continue; }
        if (!ere && '(){}|+?'.includes(n)) { o += n; continue; }
        if (n === '<' || n === '>') { o += '\\b'; continue; }
        if ('wWsSbB'.includes(n) || /\d/.test(n)) { o += '\\' + n; continue; }
        if (n === 't') { o += 't'; continue; }
        o += '\\' + n; continue;
      }
      if (!ere && '(){}|+?'.includes(c)) { o += '\\' + c; continue; }
      if (c === '*' && (o === '' || o === '^' || (!ere && o.endsWith('\\(')))) { o += '\\*'; continue; }
      if (ere && c === '{' && !/^\{\d*(,\d*)?\}/.test(re.slice(i))) { o += '\\{'; continue; }
      if (c === '/') { o += '\\/'; continue; }
      o += c;
    }
    return o;
  }
  S.breToJs = breToJs;

  /* ---------- grep ---------- */
  CM.grep = (sh, args, io) => grep(sh, args, io, false);
  CM.egrep = (sh, args, io) => grep(sh, args, io, true);
  function grep(sh, args, io, forceE) {
    let f, rest;
    try { ({ f, args: rest } = opts(args, 'ivnclLoqwxEFrRhHsPz', 'eABCm', { 'ignore-case': 'i', 'invert-match': 'v', count: 'c', 'line-number': 'n', 'only-matching': 'o', quiet: 'q', recursive: 'r', 'files-with-matches': 'l', 'extended-regexp': 'E', 'fixed-strings': 'F', 'word-regexp': 'w', color: 'X', colour: 'X', include: 'I', exclude: 'Y' })); }
    catch (e) { err(io, 'grep: ' + e.message + "\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n"); return 2; }
    const pats = []; for (let i = 0; i < args.length; i++) { if (args[i] === '-e') pats.push(args[++i]); else if (/^-e./.test(args[i])) pats.push(args[i].slice(2)); }
    const include = (args.find(a => a.startsWith('--include=')) || '').slice(10);
    if (!pats.length) { if (!rest.length) { err(io, "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n"); return 2; } pats.push(rest.shift()); }
    const ere = forceE || f.E || f.P;
    const flags = f.i ? 'i' : '';
    const srcs = pats.flatMap(p => p.split('\n')).map(p => f.F ? p.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&') : f.P ? p : breToJs(p, ere));
    let reSrc = srcs.map(s => '(?:' + s + ')').join('|');
    if (f.w) reSrc = '(?<![A-Za-z0-9_])(?:' + reSrc + ')(?![A-Za-z0-9_])';
    if (f.x) reSrc = '^(?:' + reSrc + ')$';
    let re; try { re = new RegExp(reSrc, flags); } catch (e) { err(io, 'grep: Unmatched ( or \\(\n'); return 2; }
    const reG = new RegExp(reSrc, flags + 'g');
    let files = rest;
    if ((f.r || f.R) && !files.length) files = ['.'];
    // expand recursive
    if (f.r || f.R) {
      const exp = [];
      const walk = (p, n) => { if (n.t === 'd') Object.keys(n.ch).sort(cmpC).forEach(k => walk(p === '.' && !rest.length ? k : p.replace(/\/$/, '') + '/' + k, n.ch[k])); else if (!include || new RegExp('^' + root.BashCore.globToRe(include) + '$').test(p.split('/').pop())) exp.push(p); };
      for (const p of files) { const n = node(sh, p); if (!n) { exp.push(p); continue; } walk(p, n); }
      files = exp;
    }
    const showName = !f.h && (f.H || files.length > 1 || f.r || f.R);
    let matched = false, st = 0, s = '';
    const max = f.m != null ? +f.m : Infinity;
    const after = +(f.A || f.C || 0), before = +(f.B || f.C || 0);
    const list = files.length ? files : ['-'];
    for (const fl of list) {
      let t;
      if (fl === '-') { t = io.in || ''; io.in = ''; }
      else { const n = node(sh, fl); if (!n) { if (!f.s) err(io, 'grep: ' + fl + ': No such file or directory\n'); st = 2; continue; } if (n.t === 'd') { if (!f.s) err(io, 'grep: ' + fl + ': Is a directory\n'); continue; } t = n.c; }
      const name = fl === '-' ? '(standard input)' : fl;
      const ls = lines(t); let count = 0; let lastPrinted = -1; let pendingAfter = 0;
      const pre = (i, sepc) => (showName ? name + sepc : '') + (f.n ? (i + 1) + sepc : '');
      for (let i = 0; i < ls.length && count < max; i++) {
        const l = ls[i]; const hit = re.test(l) !== !!f.v;
        if (hit) {
          count++; matched = true;
          if (f.q) return 0;
          if (f.c || f.l || f.L) continue;
          if ((before || after) && lastPrinted >= 0 && i - before > lastPrinted + 1) s += '--\n';
          for (let b = Math.max(lastPrinted + 1, i - before); b < i; b++) s += pre(b, '-') + ls[b] + '\n';
          if (f.o && !f.v) { for (const m of l.matchAll(reG)) if (m[0]) s += pre(i, ':') + m[0] + '\n'; }
          else s += pre(i, ':') + l + '\n';
          lastPrinted = i; pendingAfter = after;
        } else if (pendingAfter > 0 && !(f.c || f.l || f.L || f.q)) { s += pre(i, '-') + l + '\n'; lastPrinted = i; pendingAfter--; }
      }
      if (f.c) s += (showName ? name + ':' : '') + count + '\n';
      if (f.l && count) s += name + '\n';
      if (f.L && !count) s += name + '\n';
    }
    out(io, s);
    if (st === 2 && !f.q) return 2;
    return f.L ? 0 : (matched ? 0 : 1);
  }

  /* ---------- sed ---------- */
  function sedParse(script, ere) {
    const cmds = []; let i = 0; const s = script;
    const ws = () => { while (i < s.length && /[ \t;\n]/.test(s[i])) i++; };
    const readRe = (delim) => { let r = ''; while (i < s.length && s[i] !== delim) { if (s[i] === '\\' && s[i + 1] === delim) { r += delim; i += 2; continue; } if (s[i] === '\\' && s[i + 1] === 'n') { r += '\\n'; i += 2; continue; } if (s[i] === '\\') { r += s[i] + s[i + 1]; i += 2; continue; } r += s[i++]; } i++; return r; };
    const addr = () => {
      if (s[i] === '$') { i++; return { t: 'last' }; }
      const m = s.slice(i).match(/^(\d+)(~(\d+))?/); if (m) { i += m[0].length; return m[2] ? { t: 'step', n: +m[1], st: +m[3] } : { t: 'line', n: +m[1] }; }
      if (s[i] === '/' || s[i] === '\\') { let d = '/'; if (s[i] === '\\') { d = s[i + 1]; i++; } i++; const r = readRe(d); let fl = ''; if (s[i] === 'I') { fl = 'i'; i++; } return { t: 're', re: new RegExp(breToJs(r, ere), fl) }; }
      return null;
    };
    while (i < s.length) {
      ws(); if (i >= s.length) break;
      if (s[i] === '}') { cmds.push({ c: '}' }); i++; continue; }
      const a1 = addr(); let a2 = null;
      if (a1 && s[i] === ',') { i++; a2 = addr(); if (!a2) { const m = s.slice(i).match(/^\+(\d+)/); if (m) { i += m[0].length; a2 = { t: 'rel', n: +m[1] }; } } }
      while (s[i] === ' ') i++;
      let neg = false; if (s[i] === '!') { neg = true; i++; while (s[i] === ' ') i++; }
      const c = s[i++]; const cmd = { a1, a2, neg, c };
      if (c === 's') {
        const d = s[i++]; cmd.re = readRe(d); let rep = '';
        while (i < s.length && s[i] !== d) { if (s[i] === '\\' && i + 1 < s.length) { rep += s[i] + s[i + 1]; i += 2; continue; } if (s[i] === '\n') { rep += '\n'; i++; continue; } rep += s[i++]; }
        i++; cmd.rep = rep; let fl = ''; while (i < s.length && /[gpiI0-9e]/.test(s[i])) fl += s[i++];
        if (s[i] === 'w') { i++; while (s[i] === ' ') i++; let fn = ''; while (i < s.length && s[i] !== '\n' && s[i] !== ';') fn += s[i++]; cmd.wfile = fn; }
        cmd.g = fl.includes('g'); cmd.p = fl.includes('p'); cmd.nth = +(fl.match(/\d+/) || [0])[0] || 0;
        cmd.rx = new RegExp(breToJs(cmd.re, ere), (fl.includes('i') || fl.includes('I') ? 'i' : '') + 'g');
      } else if (c === 'y') { const d = s[i++]; const a = readRe(d); const b = readRe(d); cmd.y = [a.replace(/\\n/g, '\n'), b.replace(/\\n/g, '\n')]; }
      else if (c === 'a' || c === 'i' || c === 'c') { if (s[i] === '\\') i++; if (s[i] === '\n') i++; while (s[i] === ' ' && cmd.c) i++; let t = ''; while (i < s.length && s[i] !== '\n') { if (s[i] === '\\' && s[i + 1] === '\n') { t += '\n'; i += 2; continue; } if (s[i] === '\\' && i + 1 < s.length) { t += s[i + 1] === 't' ? '\t' : s[i + 1]; i += 2; continue; } t += s[i++]; } cmd.text = t; }
      else if (c === 'q' || c === 'Q') { const m = s.slice(i).match(/^\s*(\d+)/); if (m) { cmd.code = +m[1]; i += m[0].length; } }
      else if (c === 'w' || c === 'r') { while (s[i] === ' ') i++; let fn = ''; while (i < s.length && s[i] !== '\n') fn += s[i++]; cmd.file = fn.trim(); }
      else if (c === '{' || c === 'p' || c === 'd' || c === 'n' || c === 'N' || c === '=' || c === 'h' || c === 'H' || c === 'g' || c === 'G' || c === 'x' || c === 'P' || c === 'D' || c === 'l') {}
      else if (c === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
      else throw new ShellError('-e expression #1, char ' + i + ": unknown command: `" + c + "'", 1);
      cmds.push(cmd);
    }
    return cmds;
  }
  function sedRep(rep, m) {
    let o = '';
    let mode = null; // \U \L
    const push = str => { if (mode === 'U') str = str.toUpperCase(); else if (mode === 'L') str = str.toLowerCase(); else if (mode === 'u1') { str = str.charAt(0).toUpperCase() + str.slice(1); mode = null; } else if (mode === 'l1') { str = str.charAt(0).toLowerCase() + str.slice(1); mode = null; } o += str; };
    for (let i = 0; i < rep.length; i++) {
      const c = rep[i];
      if (c === '&') { push(m[0]); continue; }
      if (c === '\\') { const n = rep[++i]; if (/\d/.test(n)) push(m[+n] || ''); else if (n === 'n') push('\n'); else if (n === 't') push('\t'); else if (n === 'U') mode = 'U'; else if (n === 'L') mode = 'L'; else if (n === 'E') mode = null; else if (n === 'u') mode = 'u1'; else if (n === 'l') mode = 'l1'; else push(n); continue; }
      push(c);
    }
    return o;
  }
  CM.sed = (sh, args, io) => {
    const f = {}; const scripts = []; const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-e') { scripts.push(args[++i]); continue; }
      if (a === '-n' || a === '--quiet') { f.n = 1; continue; }
      if (a === '-E' || a === '-r' || a === '--regexp-extended') { f.E = 1; continue; }
      if (/^-i/.test(a) || a.startsWith('--in-place')) { f.i = a.slice(2) || true; continue; }
      if (a === '-s') continue;
      if (/^-[nEr]+$/.test(a)) { if (a.includes('n')) f.n = 1; if (/[Er]/.test(a)) f.E = 1; continue; }
      if (/^-[nE]*i/.test(a)) { f.i = true; if (a.includes('n')) f.n = 1; if (a.includes('E')) f.E = 1; continue; }
      if (/^-[^-]/.test(a) && a.length > 1 && !scripts.length && false) continue;
      files.push(a);
    }
    if (!scripts.length) { if (!files.length) { err(io, 'Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n'); return 1; } scripts.push(files.shift()); }
    let cmds;
    try { cmds = sedParse(scripts.join('\n'), f.E); } catch (e) { if (e instanceof ShellError) { err(io, 'sed: ' + e.message + '\n'); return 1; } err(io, 'sed: -e expression #1, char 0: ' + e.message + '\n'); return 1; }
    // match blocks
    const jump = []; const stack = [];
    cmds.forEach((c, k) => { if (c.c === '{') stack.push(k); else if (c.c === '}') jump[stack.pop()] = k; });
    const runText = (t) => {
      const ls = lines(t); let o = ''; let quit = null; let hold = '';
      const range = new Map();
      for (let li = 0; li < ls.length; li++) {
        let ps = ls[li]; let del = false; const appendQ = [];
        const isLast = () => li === ls.length - 1;
        const matchA = (a) => a.t === 'last' ? isLast() : a.t === 'line' ? li + 1 === a.n : a.t === 'step' ? (a.st ? (li + 1 - a.n) % a.st === 0 && li + 1 >= a.n : li + 1 === a.n) : a.re.test(ps);
        const selected = (c, k) => {
          if (!c.a1) return true;
          if (!c.a2) return matchA(c.a1);
          const r = range.get(k);
          if (r) { // inside range: check end
            if (c.a2.t === 'line' ? li + 1 >= c.a2.n : c.a2.t === 'rel' ? li >= r.start + c.a2.n : matchA(c.a2)) range.delete(k);
            if (c.a2.t === 'line' && li + 1 > c.a2.n) { range.delete(k); return matchA(c.a1) ? (range.set(k, { start: li }), true) : false; }
            return true;
          }
          if (matchA(c.a1)) { if (!(c.a2.t === 'line' && c.a2.n <= li + 1) && !(c.a2.t === 'rel' && c.a2.n === 0)) range.set(k, { start: li }); return true; }
          return false;
        };
        let k = 0;
        cycle: while (k < cmds.length) {
          const c = cmds[k];
          if (c.c === '}') { k++; continue; }
          let sel = selected(c, k); if (c.neg) sel = !sel;
          if (!sel) { k = c.c === '{' ? jump[k] + 1 : k + 1; continue; }
          switch (c.c) {
            case '{': break;
            case 's': {
              let n = 0, did = false;
              c.rx.lastIndex = 0;
              ps = ps.replace(c.rx, (...m) => { n++; const groups = m.slice(0, -2).filter(x => typeof x !== 'object'); const mm = m.slice(0, m.length - (typeof m[m.length - 1] === 'object' ? 3 : 2)); if ((c.nth && n !== c.nth) || (!c.g && !c.nth && n > 1)) return mm[0]; did = true; return sedRep(c.rep, mm); });
              if (did && c.p) o += ps + '\n';
              if (did && c.wfile) sh.vfs.write(sh.vfs.norm(c.wfile, sh.cwd), ps + '\n', true);
              break;
            }
            case 'y': { let r = ''; for (const ch of ps) { const ix = c.y[0].indexOf(ch); r += ix >= 0 ? c.y[1][ix] : ch; } ps = r; break; }
            case 'p': o += ps + '\n'; break;
            case 'P': o += ps.split('\n')[0] + '\n'; break;
            case 'd': del = true; break cycle;
            case 'D': { const nl = ps.indexOf('\n'); if (nl < 0) { del = true; break cycle; } ps = ps.slice(nl + 1); k = 0; continue cycle; }
            case 'q': if (!f.n) o += ps + '\n'; o += appendQ.join(''); quit = c.code || 0; return { o, quit };
            case 'Q': quit = c.code || 0; return { o, quit };
            case '=': o += (li + 1) + '\n'; break;
            case 'a': appendQ.push(c.text + '\n'); break;
            case 'i': o += c.text + '\n'; break;
            case 'c': if (!c.a2 || !range.has(k)) o += c.text + '\n'; del = true; break cycle;
            case 'n': if (!f.n) o += ps + '\n'; o += appendQ.splice(0).join(''); if (li + 1 >= ls.length) { del = true; break cycle; } ps = ls[++li]; break;
            case 'N': if (li + 1 >= ls.length) { break cycle; } ps += '\n' + ls[++li]; break;
            case 'h': hold = ps; break; case 'H': hold += '\n' + ps; break;
            case 'g': ps = hold; break; case 'G': ps += '\n' + hold; break;
            case 'x': { const t2 = ps; ps = hold; hold = t2; break; }
            case 'w': sh.vfs.write(sh.vfs.norm(c.file, sh.cwd), ps + '\n', true); break;
            case 'r': { const n = node(sh, c.file); if (n) appendQ.push(n.c); break; }
            case 'l': o += ps.replace(/\\/g, '\\\\').replace(/\t/g, '\\t') + '$\n'; break;
          }
          k++;
        }
        if (!del && !f.n) o += ps + '\n';
        o += appendQ.join('');
      }
      // keep missing final newline behaviour
      if (t && !t.endsWith('\n') && o.endsWith('\n')) o = o.slice(0, -1);
      return { o, quit };
    };
    if (f.i) {
      let st = 0;
      for (const fl of files) { const n = node(sh, fl); if (!n) { err(io, "sed: can't read " + fl + ': No such file or directory\n'); st = 2; continue; } if (typeof f.i === 'string') sh.vfs.write(sh.vfs.norm(fl + f.i, sh.cwd), n.c); n.c = runText(n.c).o; n.mtime = (sh.clock += 1000); }
      return st;
    }
    let all = '', st = 0;
    if (!files.length) { all = io.in || ''; io.in = ''; }
    for (const fl of files) { if (fl === '-') { all += io.in || ''; io.in = ''; continue; } const n = node(sh, fl); if (!n) { err(io, "sed: can't read " + fl + ': No such file or directory\n'); st = 2; continue; } if (n.t === 'd') { err(io, 'sed: couldn\'t edit ' + fl + ': not a regular file\n'); st = 4; continue; } all += n.c && !n.c.endsWith('\n') && fl !== files[files.length - 1] ? n.c + '\n' : n.c; }
    const r = runText(all); out(io, r.o);
    return r.quit != null ? r.quit : st;
  };

  /* ---------- find ---------- */
  CM.find = (sh, args, io) => {
    let i = 0; const paths = [];
    while (i < args.length && !/^[-!(]/.test(args[i])) paths.push(args[i++]);
    if (!paths.length) paths.push('.');
    const toks = args.slice(i);
    let maxd = Infinity, mind = 0;
    // parse expression
    let k = 0; let hasAction = false;
    const parseOr = () => { let l = parseAnd(); while (toks[k] === '-o' || toks[k] === '-or') { k++; const r = parseAnd(); const a = l; l = (p, n, d) => a(p, n, d) || r(p, n, d); } return l; };
    const parseAnd = () => { let l = parseNot(); while (k < toks.length && toks[k] !== '-o' && toks[k] !== '-or' && toks[k] !== ')') { if (toks[k] === '-a' || toks[k] === '-and') k++; const r = parseNot(); const a = l; l = (p, n, d) => a(p, n, d) && r(p, n, d); } return l; };
    const parseNot = () => { if (toks[k] === '!' || toks[k] === '-not') { k++; const e = parseNot(); return (p, n, d) => !e(p, n, d); } return prim(); };
    const prim = () => {
      const t = toks[k++];
      switch (t) {
        case '(': { const e = parseOr(); k++; return e; }
        case '-name': case '-iname': { const g = toks[k++]; const re = new RegExp('^' + root.BashCore.globToRe(g) + '$', t === '-iname' ? 'i' : ''); return (p) => re.test(p === '/' ? '/' : p.replace(/\/$/, '').split('/').pop()); }
        case '-path': case '-wholename': { const g = toks[k++]; const re = new RegExp('^' + root.BashCore.globToRe(g) + '$'); return (p) => re.test(p); }
        case '-type': { const ty = toks[k++]; return (p, n) => (ty === 'd' ? n.t === 'd' : ty === 'f' ? n.t === 'f' : false); }
        case '-maxdepth': maxd = +toks[k++]; return () => true;
        case '-mindepth': mind = +toks[k++]; return () => true;
        case '-empty': return (p, n) => n.t === 'd' ? !Object.keys(n.ch).length : n.c === '';
        case '-size': { const m = toks[k++].match(/^([-+]?)(\d+)([ckMG]?)$/); const mul = { c: 1, k: 1024, M: 1048576, G: 1073741824, '': 512 }[m[3]]; const v = +m[2]; return (p, n) => { const sz = n.t === 'd' ? 4096 : new TextEncoder().encode(n.c).length; const u = Math.ceil(sz / mul); return m[1] === '+' ? u > v : m[1] === '-' ? u < v : u === v; }; }
        case '-perm': { const pm = toks[k++]; const any = pm[0] === '/'; const all = pm[0] === '-'; const body = pm.replace(/^[-\/]/, ''); const val = /^[0-7]+$/.test(body) ? parseInt(body, 8) : symBits(body); return (p, n) => { const m = n.mode & 0o7777; return any ? (m & val) !== 0 : all ? (m & val) === val : m === val; }; }
        case '-user': { const u = toks[k++]; return (p, n) => (n.owner || sh.user) === u; }
        case '-newer': { const ref = node(sh, toks[k++]); return (p, n) => !!ref && (n.mtime || 0) > (ref.mtime || 0); }
        case '-mtime': case '-mmin': { const v = toks[k++]; return (p, n) => { const age = (sh.clock - (n.mtime || sh.clock)) / (t === '-mtime' ? 86400000 : 60000); const x = +v.replace(/^[-+]/, ''); return v[0] === '+' ? age > x : v[0] === '-' ? age < x : Math.floor(age) === x; }; }
        case '-print': hasAction = true; return (p) => { out(io, p + '\n'); return true; };
        case '-print0': hasAction = true; return (p) => { out(io, p + '\0'); return true; };
        case '-delete': hasAction = true; return (p) => { const abs = sh.vfs.norm(p, sh.cwd); const [par, nm] = sh.vfs.parent(abs); if (par) delete par.ch[nm]; return true; };
        case '-exec': case '-ok': {
          hasAction = true; const cmd = []; while (k < toks.length && toks[k] !== ';' && toks[k] !== '+') cmd.push(toks[k++]); const term = toks[k++];
          if (term === '+') { const batch = []; deferred.push(() => { if (batch.length) { const argv = []; cmd.forEach(c => c === '{}' ? argv.push(...batch) : argv.push(c)); sh.invoke(argv[0], argv.slice(1), io); } }); return (p) => { batch.push(p); return true; }; }
          return (p) => { const argv = cmd.map(c => c.split('{}').join(p)); return sh.invoke(argv[0], argv.slice(1), { in: '', fds: io.fds }) === 0; };
        }
        case '-prune': return () => { pruned = true; return true; };
        case '-true': return () => true; case '-false': return () => false;
        case '-ls': hasAction = true; return (p, n) => { out(io, p + '\n'); return true; };
      }
      throw new ShellError("unknown predicate `" + t + "'", 1);
    };
    const deferred = []; let pruned = false;
    let expr;
    try { expr = toks.length ? parseOr() : () => true; } catch (e) { if (e instanceof ShellError) { err(io, 'find: ' + e.message + '\n'); return 1; } throw e; }
    let st = 0;
    const visit = (p, n, d) => {
      if (d > maxd) return;
      pruned = false;
      if (d >= mind) { const r = expr(p, n, d); if (r && !hasAction) out(io, p + '\n'); }
      if (n.t === 'd' && !pruned && d < maxd) for (const k2 of Object.keys(n.ch).sort(cmpC)) { const c = n.ch[k2]; if (!c) continue; visit((p.endsWith('/') ? p : p + '/') + k2, c, d + 1); }
    };
    for (const p of paths) { const n = node(sh, p); if (!n) { err(io, "find: '" + p + "': No such file or directory\n"); st = 1; continue; } visit(p, n, 0); }
    deferred.forEach(fn => fn());
    return st;
  };
  function symBits(spec) { let bits = 0; for (const cl of spec.split(',')) { const m = cl.match(/^([ugoa]*)[-+=]([rwxst]*)$/); if (!m) continue; let who = m[1] || 'a'; if (who.includes('a')) who = 'ugo'; for (const w of who) for (const p of m[2]) { const sh2 = w === 'u' ? 6 : w === 'g' ? 3 : 0; if (p === 'r') bits |= 4 << sh2; if (p === 'w') bits |= 2 << sh2; if (p === 'x') bits |= 1 << sh2; if (p === 's') bits |= w === 'u' ? 0o4000 : 0o2000; if (p === 't') bits |= 0o1000; } } return bits; }
  CM.xargs = (sh, args, io) => {
    let n = null, I = null, nul = false, delim = null, i = 0, t = false, P = null, r = false;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '-n') n = +args[++i]; else if (/^-n\d+$/.test(a)) n = +a.slice(2);
      else if (a === '-I') I = args[++i]; else if (/^-I./.test(a)) I = a.slice(2); else if (a === '-i') I = '{}';
      else if (a === '-0') nul = true; else if (a === '-d') delim = args[++i];
      else if (a === '-t') t = true; else if (a === '-P') P = args[++i]; else if (a === '-r' || a === '--no-run-if-empty') r = true;
      else break;
    }
    const cmd = args.slice(i); if (!cmd.length) cmd.push('echo');
    const input = io.in || ''; io.in = '';
    let items;
    if (nul) items = input.split('\0').filter(x => x !== '');
    else if (delim) items = input.split(delim.replace('\\n', '\n')).filter((x, k, a) => !(k === a.length - 1 && x === ''));
    else if (I) items = input.split('\n').filter(x => x.trim() !== '').map(x => x.replace(/^\s+/, ''));
    else { items = []; const re = /"([^"]*)"|'([^']*)'|((?:\\.|[^\s"'])+)/g; let m; while ((m = re.exec(input))) items.push(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3].replace(/\\(.)/g, '$1')); }
    let st = 0;
    const exec = argv => { if (t) err(io, argv.join(' ') + '\n'); const s = sh.invoke(argv[0], argv.slice(1), { in: '', fds: io.fds }); if (s === 127) { st = 127; } else if (s !== 0) st = 123; };
    if (I) { for (const it of items) exec(cmd.map(c => c.split(I).join(it))); return st; }
    if (!items.length) { if (!r) exec(cmd); return st; }
    if (n) { for (let k = 0; k < items.length; k += n) exec(cmd.concat(items.slice(k, k + n))); }
    else exec(cmd.concat(items));
    return st;
  };

  /* ---------- hashing / encoding ---------- */
  function utf8(s) { return new TextEncoder().encode(s); }
  function sha256(bytes) {
    const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const l = bytes.length; const padLen = ((l + 9 + 63) >> 6) << 6; const m = new Uint8Array(padLen); m.set(bytes); m[l] = 0x80;
    const bits = l * 8; for (let i = 0; i < 8; i++) m[padLen - 1 - i] = Math.floor(bits / Math.pow(2, 8 * i)) & 255;
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < padLen; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = (m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3];
      for (let i = 16; i < 64; i++) { const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3); const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10); W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0; }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) { const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25); const ch = (e & f) ^ (~e & g); const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0; const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22); const mj = (a & b) ^ (a & c) ^ (b & c); const t2 = (S0 + mj) >>> 0; h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0; }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
  }
  S.sha256 = s => sha256(utf8(s));
  CM.sha256sum = (sh, args, io) => {
    const { f, args: files } = opts(args, 'c');
    if (f.c) {
      let bad = 0, st = 0; let s = '';
      inputs(sh, io, files, 'sha256sum', (nm, t) => {
        for (const l of lines(t)) { const m = l.match(/^([0-9a-f]{64}) [ *](.+)$/); if (!m) continue; const n = node(sh, m[2]); if (!n) { err(io, 'sha256sum: ' + m[2] + ': No such file or directory\n'); s += m[2] + ': FAILED open or read\n'; st = 1; continue; } const ok = sha256(utf8(n.c)) === m[1]; if (!ok) bad++; s += m[2] + ': ' + (ok ? 'OK' : 'FAILED') + '\n'; }
      });
      out(io, s); if (bad) { err(io, 'sha256sum: WARNING: ' + bad + ' computed checksum' + (bad > 1 ? 's' : '') + ' did NOT match\n'); return 1; } return st;
    }
    let s = '';
    const st = inputs(sh, io, files, 'sha256sum', (nm, t) => { s += sha256(utf8(t)) + '  ' + nm + '\n'; });
    out(io, s); return st;
  };
  CM.base64 = (sh, args, io) => {
    const { f, args: files } = opts(args, 'dw', 'w');
    let s = '';
    const st = inputs(sh, io, files, 'base64', (nm, t) => {
      if (f.d) { try { const bin = typeof atob !== 'undefined' ? atob(t.replace(/\s+/g, '')) : Buffer.from(t.replace(/\s+/g, ''), 'base64').toString('binary'); s += new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); } catch (e) { err(io, 'base64: invalid input\n'); } }
      else { const b = utf8(t); let bin = ''; b.forEach(x => bin += String.fromCharCode(x)); const enc = typeof btoa !== 'undefined' ? btoa(bin) : Buffer.from(b).toString('base64'); const w = f.w != null ? +f.w : 76; s += (w ? enc.match(new RegExp('.{1,' + w + '}', 'g')) || [''] : [enc]).join('\n') + '\n'; }
    });
    out(io, s); return st;
  };
  CM.md5sum = (sh, args, io) => { err(io, 'md5sum: use sha256sum — MD5 is broken for security use\n'); return 1; };

  /* ---------- date ---------- */
  function strftime(fmt, ms) {
    const d = new Date(ms); const p2 = n => String(n).padStart(2, '0');
    const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' '); const MONS = 'January February March April May June July August September October November December'.split(' ');
    return fmt.replace(/%([a-zA-Z%])/g, (m, c) => {
      switch (c) {
        case 'Y': return String(d.getUTCFullYear()); case 'm': return p2(d.getUTCMonth() + 1); case 'd': return p2(d.getUTCDate()); case 'e': return String(d.getUTCDate()).padStart(2);
        case 'H': return p2(d.getUTCHours()); case 'M': return p2(d.getUTCMinutes()); case 'S': return p2(d.getUTCSeconds()); case 'I': return p2(d.getUTCHours() % 12 || 12); case 'p': return d.getUTCHours() < 12 ? 'AM' : 'PM';
        case 'F': return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()); case 'T': return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
        case 'R': return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes());
        case 's': return String(Math.floor(ms / 1000)); case 'a': return DAYS[d.getUTCDay()].slice(0, 3); case 'A': return DAYS[d.getUTCDay()];
        case 'b': case 'h': return MONS[d.getUTCMonth()].slice(0, 3); case 'B': return MONS[d.getUTCMonth()]; case 'y': return p2(d.getUTCFullYear() % 100);
        case 'j': return String(Math.floor((ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1).padStart(3, '0'); case 'u': return String(d.getUTCDay() || 7); case 'w': return String(d.getUTCDay());
        case 'Z': return 'UTC'; case 'z': return '+0000'; case 'n': return '\n'; case 't': return '\t'; case '%': return '%';
        case 'D': return p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate()) + '/' + p2(d.getUTCFullYear() % 100);
        case 'V': { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const dn = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dn); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return p2(Math.ceil(((t - y0) / 86400000 + 1) / 7)); }
      }
      return m;
    });
  }
  S.strftime = strftime;
  CM.date = (sh, args, io) => {
    let fmt = '%a %b %e %H:%M:%S %Z %Y'; let ms = sh.clock;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a[0] === '+') fmt = a.slice(1);
      else if (a === '-u' || a === '--utc') {}
      else if (a === '-I' || a === '--iso-8601') fmt = '%F';
      else if (a === '-d' || a.startsWith('--date=')) { const v = a === '-d' ? args[++i] : a.slice(7); ms = parseDate(v, sh.clock); if (ms == null) { err(io, "date: invalid date '" + v + "'\n"); return 1; } }
      else if (/^-d./.test(a)) { ms = parseDate(a.slice(2), sh.clock); }
      else if (a === '-R') fmt = '%a, %d %b %Y %T %z';
    }
    out(io, strftime(fmt, ms) + '\n'); return 0;
  };
  function parseDate(v, now) {
    v = v.trim();
    if (/^@-?\d+$/.test(v)) return +v.slice(1) * 1000;
    if (v === 'now' || v === '') return now; if (v === 'yesterday') return now - 86400000; if (v === 'tomorrow') return now + 86400000;
    let m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    m = v.match(/^([-+]?\d+) (second|minute|hour|day|week|month|year)s?( ago)?$/);
    if (m) { let n = +m[1]; if (m[3]) n = -n; const unit = { second: 1000, minute: 60000, hour: 3600000, day: 86400000, week: 604800000 }[m[2]]; if (unit) return now + n * unit; const d = new Date(now); if (m[2] === 'month') d.setUTCMonth(d.getUTCMonth() + n); else d.setUTCFullYear(d.getUTCFullYear() + n); return d.getTime(); }
    return null;
  }

  /* ---------- misc ---------- */
  CM.diff = (sh, args, io) => {
    const { f, args: fs } = opts(args, 'uqs');
    const a = node(sh, fs[0]), b = node(sh, fs[1]);
    if (!a || !b) { err(io, 'diff: ' + (!a ? fs[0] : fs[1]) + ': No such file or directory\n'); return 2; }
    if (a.c === b.c) return 0;
    if (f.q) { out(io, 'Files ' + fs[0] + ' and ' + fs[1] + ' differ\n'); return 1; }
    const x = lines(a.c), y = lines(b.c);
    // LCS
    const n = x.length, m = y.length; const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const ops = []; let i = 0, j = 0;
    while (i < n || j < m) { if (i < n && j < m && x[i] === y[j]) { ops.push(['=', i, j]); i++; j++; } else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { ops.push(['+', i, j]); j++; } else { ops.push(['-', i, j]); i++; } }
    let s = '';
    for (let k = 0; k < ops.length;) {
      if (ops[k][0] === '=') { k++; continue; }
      const st = k; while (k < ops.length && ops[k][0] !== '=') k++;
      const blk = ops.slice(st, k); const dels = blk.filter(o => o[0] === '-'), adds = blk.filter(o => o[0] === '+');
      const r = (a2, b2) => a2 === b2 ? String(a2) : a2 + ',' + b2;
      const i0 = blk[0][1], j0 = blk[0][2];
      if (dels.length && adds.length) s += r(dels[0][1] + 1, dels[dels.length - 1][1] + 1) + 'c' + r(adds[0][2] + 1, adds[adds.length - 1][2] + 1) + '\n' + dels.map(o => '< ' + x[o[1]] + '\n').join('') + '---\n' + adds.map(o => '> ' + y[o[2]] + '\n').join('');
      else if (dels.length) s += r(dels[0][1] + 1, dels[dels.length - 1][1] + 1) + 'd' + j0 + '\n' + dels.map(o => '< ' + x[o[1]] + '\n').join('');
      else s += i0 + 'a' + r(adds[0][2] + 1, adds[adds.length - 1][2] + 1) + '\n' + adds.map(o => '> ' + y[o[2]] + '\n').join('');
    }
    out(io, s); return 1;
  };
  CM.cmp = (sh, args, io) => { const a = node(sh, args[0]), b = node(sh, args[1]); if (!a || !b) return 2; if (a.c === b.c) return 0; if (!args.includes('-s')) out(io, args[0] + ' ' + args[1] + ' differ\n'); return 1; };
  CM.comm = (sh, args, io) => { const { f, args: fs } = opts(args, '123'); const a = lines((node(sh, fs[0]) || { c: '' }).c), b = lines((node(sh, fs[1]) || { c: '' }).c); let i = 0, j = 0, s = ''; const col = (k, t) => { if (f[k]) return; let pre = ''; for (let c = 1; c < k; c++) if (!f[c]) pre += '\t'; s += pre + t + '\n'; }; while (i < a.length || j < b.length) { if (j >= b.length || (i < a.length && a[i] < b[j])) col(1, a[i++]); else if (i >= a.length || b[j] < a[i]) col(2, b[j++]); else { col(3, a[i]); i++; j++; } } out(io, s); return 0; };
  CM.bash = (sh, args, io) => {
    let i = 0; const flags = [];
    while (i < args.length && /^-[a-z]+$/.test(args[i]) && args[i] !== '-c') flags.push(args[i++]);
    if (args[i] === '-c') { const src = args[i + 1] || ''; const child = sh.child(args.slice(i + 3), args[i + 2] || 'bash'); flags.forEach(fl => { if (fl.includes('x')) child.opts.x = true; if (fl.includes('e')) child.opts.e = true; }); child.run(src, io); sh.steps = child.steps; return child.status; }
    if (args[i] == null) { const src = io.in || ''; io.in = ''; const child = sh.child([], 'bash'); child.run(src, io); return child.status; }
    const file = args[i]; const n = node(sh, file);
    if (!n) { err(io, 'bash: ' + file + ': No such file or directory\n'); return 127; }
    if (flags.some(f => f.includes('n'))) { try { S.parse(n.c); return 0; } catch (e) { err(io, file + ': ' + e.message + '\n'); if (e.lineText != null) err(io, file + ': `' + e.lineText + "'\n"); return 2; } }
    const text = (flags.some(f => f.includes('x')) ? 'set -x\n' : '') + (flags.some(f => f.includes('e')) ? 'set -e\n' : '') + n.c;
    return sh.runScriptText(text, file, args.slice(i + 1), io);
  };
  CM.sh = CM.bash;
  CM.clear = (sh, a, io) => { out(io, '\x1b[CLEAR]'); return 0; };
  CM.man = (sh, args, io) => { out(io, (args[0] || '') + ': open the real manual with `man ' + (args[0] || 'bash') + '` or `' + (args[0] || 'bash') + ' --help` on your Linux machine.\n'); return 0; };
  CM.which = (sh, args, io) => { let st = 0; for (const a of args) { if (CM[a]) out(io, (CM[a].path || '/usr/bin/' + a) + '\n'); else st = 1; } return st; };
  CM.crontab = (sh, args, io) => {
    const cronPath = '/var/spool/cron/' + sh.user;
    if (args[0] === '-l') { const n = sh.vfs.get(cronPath); if (!n || !n.c) { err(io, 'no crontab for ' + sh.user + '\n'); return 1; } out(io, n.c); return 0; }
    if (args[0] === '-r') { const n = sh.vfs.get(cronPath); if (n) n.c = ''; return 0; }
    if (args[0] === '-e') { err(io, 'crontab: (simulator) use `crontab FILE` or `echo "..." | crontab -` instead of the editor\n'); return 1; }
    let text; if (args[0] === '-' || !args.length) { text = io.in || ''; io.in = ''; } else { const n = node(sh, args[0]); if (!n) { err(io, args[0] + ': No such file or directory\n'); return 1; } text = n.c; }
    for (const l of lines(text)) { if (/^\s*(#|$)/.test(l) || /^\s*[A-Z_]+=/.test(l)) continue; const parts = l.trim().split(/\s+/); if (parts[0].startsWith('@')) continue; if (parts.length < 6 || !parts.slice(0, 5).every(p => /^[\d*\/,-]+$|^[a-z]{3}$/i.test(p))) { err(io, '"-":' + (lines(text).indexOf(l) + 1) + ': bad minute\nerrors in crontab file, can\'t install.\n'); return 1; } }
    sh.vfs.mkdirp('/var/spool/cron'); sh.vfs.write(cronPath, text); return 0;
  };
  CM.logger = (sh, args, io) => { const msg = args.filter((a, i) => !a.startsWith('-') && !(i > 0 && args[i - 1] === '-t')).join(' '); const tag = args.includes('-t') ? args[args.indexOf('-t') + 1] : sh.user; sh.vfs.mkdirp('/var/log'); sh.vfs.write('/var/log/syslog', strftime('%b %e %T', sh.clock) + ' ' + sh.host + ' ' + tag + ': ' + msg + '\n', true); return 0; };
  CM.shellcheck = (sh, args, io) => {
    let st = 0;
    for (const fl of args.filter(a => !a.startsWith('-'))) {
      const n = node(sh, fl); if (!n) { err(io, fl + ': No such file or directory\n'); return 2; }
      const ls = n.c.split('\n'); const warns = [];
      ls.forEach((l, i) => {
        const code = l.replace(/#.*$/, '');
        const m = code.match(/(^|[^"'\w$\\{])\$(\{?[A-Za-z_][A-Za-z0-9_]*\}?|@|\*|[1-9])/);
        if (m && !/\[\[/.test(code) && !/^\s*[A-Za-z_]+=\$/.test(code) && !/\(\(/.test(code) && !/^\s*(case|for)\b/.test(code)) {
          const col = code.indexOf(m[0]) + m[1].length;
          warns.push([i + 1, col + 1, 'SC2086', 'info', 'Double quote to prevent globbing and word splitting.']);
        }
        if (/^\s*cd\s+[^|&;]+$/.test(code) && !/\|\|/.test(code)) warns.push([i + 1, code.search(/\S/) + 1, 'SC2164', 'warning', "Use 'cd ... || exit' or 'cd ... || return' in case cd fails."]);
        if (/`[^`]+`/.test(code)) warns.push([i + 1, code.indexOf('`') + 1, 'SC2006', 'style', 'Use $(...) notation instead of legacy backticks `...`.']);
        if (/\bread\s+(?!-r)/.test(code)) warns.push([i + 1, code.search(/\bread\b/) + 1, 'SC2162', 'info', 'read without -r will mangle backslashes.']);
        if (/for\s+\w+\s+in\s+\$\(ls/.test(code)) warns.push([i + 1, code.indexOf('$(ls') + 1, 'SC2045', 'error', 'Iterating over ls output is fragile. Use globs.']);
      });
      if (i0(ls[0])) warns.unshift([1, 1, 'SC2148', 'error', 'Tips depend on target shell and yours is unknown. Add a shebang or a \'shell\' directive.']);
      for (const [ln, col, code, sev, msg] of warns) { out(io, '\nIn ' + fl + ' line ' + ln + ':\n' + ls[ln - 1] + '\n' + ' '.repeat(col - 1) + '^-- ' + code + ' (' + sev + '): ' + msg + '\n'); st = 1; }
    }
    return st;
  };
  const i0 = l => !/^#!/.test(l || '');

  root.BashCmdUtil = { opts, inputs, lines, joinL, node, modeStr, sizeOf, strftime, parseDate };
  if (typeof module !== 'undefined') module.exports = root.BashCmdUtil;
})(typeof window !== 'undefined' ? window : globalThis);

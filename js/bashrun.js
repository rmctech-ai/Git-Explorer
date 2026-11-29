/* Git Explorer — runs your code in the in-browser bash simulator, on a fresh copy of the practice world. */
window.BashRunner = (function () {
  const MAX = 200000;
  function compose(c) {
    // a step command can be a script file (c.f = name, c.c = its content, c.x = the command that runs it)
    if (!c.f) return c.c;
    const body = c.c.endsWith('\n') ? c.c : c.c + '\n';
    return `cat > ${c.f} <<'EOF'\n${body}EOF\n` + (c.mode !== false ? `chmod +x ${c.f}\n` : '') + (c.x || `./${c.f}`);
  }
  function run(code, opts) {
    opts = opts || {};
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const segs = []; let size = 0, cut = false;
    const sink = e => ({ w(s) { if (cut) return; size += s.length; if (size > MAX) { cut = true; s = s.slice(0, Math.max(0, s.length - (size - MAX))) + '\n… output cut at 200 KB'; } const last = segs[segs.length - 1]; if (last && last.e === e) last.s += s; else segs.push({ s, e }); } });
    const out = sink(false), err = sink(true);
    const vfs = window.makeWorld(BashSim.VFS);
    const sh = new BashSim.Shell({ vfs, home: '/home/raul', user: 'raul', host: 'cloudops', term: out, maxSteps: 300000 });
    sh.curErr = err;
    if (opts.setup) sh.run(opts.setup, { in: '', fds: { 1: BashSim.nullSink, 2: BashSim.nullSink } });
    let status;
    try { status = sh.run(code, { in: opts.stdin || '', fds: { 1: out, 2: err } }); }
    catch (e) { err.w('bash simulator: internal error: ' + (e && e.message || e) + '\n(please report this example)\n'); status = 70; }
    const text = segs.map(x => x.s).join('');
    return { out: text, segs, status, sh, ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) };
  }
  function tree(sh) {
    const root = sh.vfs.get('/home/raul'); const lines = ['~ (/home/raul)'];
    const walk = (n, pre) => { const ks = Object.keys(n.ch).sort(); ks.forEach((k, i) => { const c = n.ch[k]; const last = i === ks.length - 1; lines.push(pre + (last ? '└── ' : '├── ') + k + (c.t === 'd' ? '/' : (c.mode & 0o100 ? '*' : ''))); if (c.t === 'd' && k !== '.git') walk(c, pre + (last ? '    ' : '│   ')); }); };
    walk(root, ''); return lines.join('\n');
  }
  return { run, compose, tree };
})();

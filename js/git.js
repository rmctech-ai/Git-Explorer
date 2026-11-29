/* Git Explorer — a Git 2.43-compatible simulator for the in-browser shell.
   Objects are hashed exactly like real Git (SHA-1 over "type len\0content"), so commit IDs match real git
   when the author, committer and dates match. Repository data lives inside the virtual .git folder. */
(function (root) {
  'use strict';
  const S = root.BashSim || require('./bash.js');
  const { ShellError } = root.BashCore || require('./bashcore.js');
  const CM = S.COMMANDS;
  const enc = s => new TextEncoder().encode(s);
  const cmpB = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const BASE_EPOCH = 1797296400; // 2026-12-15 09:00 +0800
  let CFG_OVR = null; // per-invocation "git -c key=value" overrides
  const TZ = '+0800';

  /* ---------------- SHA-1 ---------------- */
  function sha1(bytes) {
    const l = bytes.length; const n = ((l + 9 + 63) >> 6) << 6; const m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    const bits = l * 8; for (let i = 0; i < 8; i++) m[n - 1 - i] = Math.floor(bits / Math.pow(2, 8 * i)) & 255;
    let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
    const w = new Uint32Array(80);
    for (let o = 0; o < n; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = (m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3];
      for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let i = 0; i < 80; i++) {
        let f, k;
        if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999; } else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; } else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; } else { f = b ^ c ^ d; k = 0xCA62C1D6; }
        const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0; e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
    }
    return [h0, h1, h2, h3, h4].map(x => x.toString(16).padStart(8, '0')).join('');
  }
  const hexBytes = h => { const a = new Uint8Array(20); for (let i = 0; i < 20; i++) a[i] = parseInt(h.substr(i * 2, 2), 16); return a; };
  function concat(arrs) { const n = arrs.reduce((t, a) => t + a.length, 0); const o = new Uint8Array(n); let p = 0; for (const a of arrs) { o.set(a, p); p += a.length; } return o; }

  class GitErr extends Error { constructor(msg, code) { super(msg); this.code = code == null ? 128 : code; } }
  const fatal = m => { throw new GitErr('fatal: ' + m, 128); };

  /* ---------------- dates ---------------- */
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(epoch, tz) { const off = (tz[0] === '-' ? -1 : 1) * (parseInt(tz.slice(1, 3), 10) * 60 + parseInt(tz.slice(3), 10)); const d = new Date((epoch + off * 60) * 1000); const p = n => String(n).padStart(2, '0'); return `${DAYS[d.getUTCDay()]} ${MONS[d.getUTCMonth()]} ${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${d.getUTCFullYear()} ${tz}`; }
  function isoDate(epoch, tz) { const off = (tz[0] === '-' ? -1 : 1) * (parseInt(tz.slice(1, 3), 10) * 60 + parseInt(tz.slice(3), 10)); const d = new Date((epoch + off * 60) * 1000); const p = n => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${tz}`; }
  function shortDate(epoch, tz) { return isoDate(epoch, tz).slice(0, 10); }

  /* ---------------- config (ini) ---------------- */
  function parseIni(text) {
    const out = {}; let sec = null;
    for (const raw of (text || '').split('\n')) {
      const l = raw.trim(); if (!l || l[0] === '#' || l[0] === ';') continue;
      let m = l.match(/^\[([A-Za-z0-9.-]+)(?:\s+"(.*)")?\]$/);
      if (m) { sec = m[1].toLowerCase() + (m[2] != null ? '.' + m[2] : ''); continue; }
      m = l.match(/^([A-Za-z0-9-]+)\s*=\s*(.*)$/);
      if (m && sec) out[sec + '.' + m[1].toLowerCase()] = m[2].replace(/^"(.*)"$/, '$1');
      else if (sec && /^[A-Za-z0-9-]+$/.test(l)) out[sec + '.' + l.toLowerCase()] = 'true';
    }
    return out;
  }
  function setIni(text, key, value) {
    // key like section.sub.name or section.name
    const parts = key.split('.'); const name = parts.pop(); const sec = parts[0]; const sub = parts.length > 1 ? parts.slice(1).join('.') : null;
    const header = sub != null ? `[${sec} "${sub}"]` : `[${sec}]`;
    const lines = (text || '').split('\n'); if (lines[lines.length - 1] === '') lines.pop();
    let i = lines.findIndex(l => l.trim().toLowerCase() === header.toLowerCase());
    if (i < 0) { lines.push(header); lines.push(`\t${name} = ${value}`); return lines.join('\n') + '\n'; }
    let j = i + 1;
    for (; j < lines.length && !/^\s*\[/.test(lines[j]); j++) { const m = lines[j].match(/^\s*([A-Za-z0-9-]+)\s*=/); if (m && m[1].toLowerCase() === name.toLowerCase()) { lines[j] = `\t${name} = ${value}`; return lines.join('\n') + '\n'; } }
    lines.splice(j, 0, `\t${name} = ${value}`); return lines.join('\n') + '\n';
  }

  /* ---------------- diff (Myers) ---------------- */
  function splitLines(t) { if (t === '') return { lines: [], noeol: false }; const noeol = !t.endsWith('\n'); const a = t.split('\n'); if (!noeol) a.pop(); return { lines: a, noeol }; }
  function myers(a, b) {
    // returns edit script as array of ['=', ai, bi] | ['-', ai] | ['+', bi]
    const n = a.length, m = b.length, max = n + m; const v = new Map(); v.set(1, 0); const trace = [];
    outer: for (let d = 0; d <= max; d++) {
      trace.push(new Map(v));
      for (let k = -d; k <= d; k += 2) {
        let x; if (k === -d || (k !== d && (v.get(k - 1) || 0) < (v.get(k + 1) || 0))) x = v.get(k + 1) || 0; else x = (v.get(k - 1) || 0) + 1;
        let y = x - k; while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        v.set(k, x); if (x >= n && y >= m) { trace.push(new Map(v)); break outer; }
      }
    }
    // backtrack
    const ops = []; let x = n, y = m;
    for (let d = trace.length - 2; d >= 0; d--) {
      const vv = trace[d]; const k = x - y;
      let pk; if (k === -d || (k !== d && (vv.get(k - 1) || 0) < (vv.get(k + 1) || 0))) pk = k + 1; else pk = k - 1;
      const px = vv.get(pk) || 0; const py = px - pk;
      while (x > px && y > py) { ops.push(['=', x - 1, y - 1]); x--; y--; }
      if (d > 0) { if (x === px) ops.push(['+', y - 1]); else ops.push(['-', x - 1]); }
      x = px; y = py;
    }
    while (x > 0 && y > 0) { ops.push(['=', x - 1, y - 1]); x--; y--; }
    return ops.reverse();
  }
  // slide change groups down when possible (git compacts ambiguous groups toward the end)
  function lineDiff(ta, tb) {
    const A = splitLines(ta), B = splitLines(tb);
    const a = A.lines.map((l, i) => l + (i === A.lines.length - 1 && A.noeol ? '\u0000noeol' : '')), b = B.lines.map((l, i) => l + (i === B.lines.length - 1 && B.noeol ? '\u0000noeol' : ''));
    const ops = myers(a, b);
    return { a, b, ops };
  }
  function numstat(ta, tb) { const { ops } = lineDiff(ta, tb); let add = 0, del = 0; for (const o of ops) { if (o[0] === '+') add++; else if (o[0] === '-') del++; } return { add, del }; }
  function funcLine(lines, before) { for (let i = before; i >= 0; i--) { const l = lines[i]; if (l && /^[A-Za-z_$]/.test(l)) { let s = l.replace(/\u0000noeol$/, '').replace(/\s+$/, ''); if (s.length > 80) s = s.slice(0, 80); return ' ' + s; } } return ''; }
  function hunks(ta, tb, ctx) {
    ctx = ctx == null ? 3 : ctx;
    const { a, b, ops } = lineDiff(ta, tb);
    // positions of changes in ops
    const idx = []; ops.forEach((o, i) => { if (o[0] !== '=') idx.push(i); });
    if (!idx.length) return '';
    const groups = []; let g = [idx[0], idx[0]];
    for (let k = 1; k < idx.length; k++) { if (idx[k] - g[1] - 1 <= ctx * 2) g[1] = idx[k]; else { groups.push(g); g = [idx[k], idx[k]]; } }
    groups.push(g);
    let out = '';
    for (const [s0, e0] of groups) {
      const s = Math.max(0, s0 - ctx), e = Math.min(ops.length - 1, e0 + ctx);
      let aStart = null, bStart = null, aCount = 0, bCount = 0; let body = '';
      // compute start lines
      let ai = 0, bi = 0; for (let i = 0; i < s; i++) { const o = ops[i]; if (o[0] !== '+') ai++; if (o[0] !== '-') bi++; }
      aStart = ai; bStart = bi;
      for (let i = s; i <= e; i++) {
        const o = ops[i];
        const line = o[0] === '+' ? b[o[1]] : a[o[1]];
        const noeol = line.endsWith('\u0000noeol'); const text = noeol ? line.slice(0, -6 - 1) : line;
        if (o[0] === '=') { aCount++; bCount++; body += ' ' + text + '\n'; }
        else if (o[0] === '-') { aCount++; body += '-' + text + '\n'; }
        else { bCount++; body += '+' + text + '\n'; }
        if (noeol) body += '\\ No newline at end of file\n';
      }
      const r = (st, c) => (c === 0 ? st + ',0' : c === 1 ? String(st + 1) : (st + 1) + ',' + c);
      out += `@@ -${r(aStart, aCount)} +${r(bStart, bCount)} @@${funcLine(a, aStart - 1)}\n` + body;
    }
    return out;
  }

  /* ---------------- 3-way merge ---------------- */
  function changes(base, other) {
    // list of {s, e (exclusive in base), lines (replacement)}
    const ops = myers(base, other); const res = []; let cur = null; let bi = 0;
    for (const o of ops) {
      if (o[0] === '=') { if (cur) { res.push(cur); cur = null; } bi = o[1] + 1; continue; }
      if (!cur) cur = { s: bi, e: bi, lines: [] };
      if (o[0] === '-') { cur.e = o[1] + 1; bi = o[1] + 1; } else cur.lines.push(other[o[1]]);
    }
    if (cur) res.push(cur);
    return res;
  }
  function merge3(baseT, oursT, theirsT, labels) {
    const base = splitLines(baseT).lines, ours = splitLines(oursT).lines, theirs = splitLines(theirsT).lines;
    const noeol = (oursT && !oursT.endsWith('\n')) || (theirsT && !theirsT.endsWith('\n'));
    const A = changes(base, ours), B = changes(base, theirs);
    let out = []; let conflicts = 0; let pos = 0; let i = 0, j = 0;
    while (i < A.length || j < B.length) {
      const ca = [], cb = []; let s, e;
      if (j >= B.length || (i < A.length && A[i].s <= B[j].s)) { ca.push(A[i]); s = A[i].s; e = A[i].e; i++; } else { cb.push(B[j]); s = B[j].s; e = B[j].e; j++; }
      let grew = true;
      while (grew) {
        grew = false;
        while (i < A.length && A[i].s <= e && (cb.length || A[i].s < e) && A[i].e >= s) { ca.push(A[i]); e = Math.max(e, A[i].e); i++; grew = true; }
        while (j < B.length && B[j].s <= e && (ca.length || B[j].s < e) && B[j].e >= s) { cb.push(B[j]); e = Math.max(e, B[j].e); j++; grew = true; }
      }
      out.push(...base.slice(pos, s));
      const apply = (list, side) => { const r = []; let p = s; for (const c of list) { r.push(...base.slice(p, c.s)); r.push(...c.lines); p = c.e; } r.push(...base.slice(p, e)); return r; };
      const ro = apply(ca), rt = apply(cb);
      if (!cb.length) out.push(...ro);
      else if (!ca.length) out.push(...rt);
      else if (ro.join('\n') === rt.join('\n')) out.push(...ro);
      else {
        // zealous: trim common prefix/suffix
        let p = 0; while (p < ro.length && p < rt.length && ro[p] === rt[p]) p++;
        let q = 0; while (q < ro.length - p && q < rt.length - p && ro[ro.length - 1 - q] === rt[rt.length - 1 - q]) q++;
        out.push(...ro.slice(0, p));
        out.push('<<<<<<< ' + labels[0], ...ro.slice(p, ro.length - q), '=======', ...rt.slice(p, rt.length - q), '>>>>>>> ' + labels[1]);
        out.push(...ro.slice(ro.length - q));
        conflicts++;
      }
      pos = e;
    }
    out.push(...base.slice(pos));
    return { text: out.length ? out.join('\n') + (noeol && !conflicts ? '' : '\n') : '', conflicts };
  }

  /* ---------------- repository ---------------- */
  class Repo {
    constructor(sh, gitdir, work) { this.sh = sh; this.vfs = sh.vfs; this.gd = gitdir; this.wd = work; }
    p(rel) { return this.gd + '/' + rel; }
    read(rel) { const n = this.vfs.get(this.p(rel)); return n && n.t === 'f' ? n.c : null; }
    write(rel, c) { this.vfs.write(this.p(rel), c); }
    del(rel) { const [par, nm] = this.vfs.parent(this.p(rel)); if (par && par.ch[nm]) delete par.ch[nm]; }
    // objects
    hashObj(type, o) {
      let body;
      if (type === 'blob') body = enc(o.data);
      else if (type === 'tree') body = concat(o.entries.map(e => concat([enc(e.mode + ' ' + e.name + '\0'), hexBytes(e.sha)])));
      else if (type === 'commit') body = enc(commitText(o));
      else body = enc(tagText(o));
      return sha1(concat([enc(type + ' ' + body.length + '\0'), body]));
    }
    put(type, o) { o.type = type; const sha = this.hashObj(type, o); const rel = 'objects/' + sha.slice(0, 2) + '/' + sha.slice(2); if (this.read(rel) == null) this.write(rel, JSON.stringify(o)); return sha; }
    get(sha) { const t = this.read('objects/' + sha.slice(0, 2) + '/' + sha.slice(2)); if (t == null) return this.altGet(sha); return JSON.parse(t); }
    altGet(sha) { if (this.alt) return this.alt.get(sha); return null; }
    has(sha) { return this.read('objects/' + sha.slice(0, 2) + '/' + sha.slice(2)) != null; }
    allObjects() { const o = this.vfs.get(this.p('objects')); const res = []; if (!o) return res; for (const d of Object.keys(o.ch)) { if (!/^[0-9a-f]{2}$/.test(d)) continue; for (const f of Object.keys(o.ch[d].ch)) res.push(d + f); } return res; }
    blob(data) { return this.put('blob', { data }); }
    // refs
    headRaw() { return (this.read('HEAD') || 'ref: refs/heads/main\n').trim(); }
    headRef() { const h = this.headRaw(); return h.startsWith('ref: ') ? h.slice(5) : null; }
    branch() { const r = this.headRef(); return r && r.startsWith('refs/heads/') ? r.slice(11) : null; }
    ref(name) { const v = this.read(name); if (v != null) return v.trim(); const pk = this.read('packed-refs'); if (pk) { for (const l of pk.split('\n')) { const m = l.match(/^([0-9a-f]{40}) (.+)$/); if (m && m[2] === name) return m[1]; } } return null; }
    setRef(name, sha, msg, old) { this.write(name, sha + '\n'); if (msg != null) this.log(name, old === undefined ? null : old, sha, msg); }
    head() { const r = this.headRef(); return r ? this.ref(r) : this.headRaw(); }
    setHead(sha, msg) { const r = this.headRef(); const old = this.head(); if (r) this.setRef(r, sha, msg, old); else this.write('HEAD', sha + '\n'); if (msg != null) this.log('HEAD', old, sha, msg); }
    log(ref, oldSha, newSha, msg) { const line = (oldSha || '0'.repeat(40)) + ' ' + newSha + ' ' + this.ident('committer') + '\t' + msg + '\n'; const rel = 'logs/' + ref; this.vfs.write(this.p(rel), (this.read(rel) || '') + line); }
    refsUnder(prefix) { const out = []; const walk = (n, p) => { if (!n) return; if (n.t === 'd') Object.keys(n.ch).sort(cmpB).forEach(k => walk(n.ch[k], p + '/' + k)); else out.push([p.slice(1), n.c.trim()]); }; const n = this.vfs.get(this.p(prefix)); walk(n, '/' + prefix.replace(/\/$/, '')); return out.map(([p, s]) => [p, s]); }
    branches() { return this.refsUnder('refs/heads').map(([p, s]) => [p.slice(11), s]); }
    tags() { return this.refsUnder('refs/tags').map(([p, s]) => [p.slice(10), s]); }
    remotes() { return this.refsUnder('refs/remotes').map(([p, s]) => [p.slice(13), s]); }
    // config
    cfgText() { return this.read('config') || ''; }
    globalCfg() { const h = this.sh.getVar('HOME') || '/home/raul'; const n = this.vfs.get(h + '/.gitconfig'); return n ? n.c : ''; }
    cfg(key) { const k = key.toLowerCase(); if (CFG_OVR && k in CFG_OVR) return CFG_OVR[k]; const local = parseIni(this.cfgText()); if (k in local) return local[k]; const g = parseIni(this.globalCfg()); return g[k]; }
    cfgCase(key) { // keep case for subsections like remote "origin" / branch "Main"
      const parts = key.split('.'); const lk = parts[0].toLowerCase() + (parts.length > 2 ? '.' + parts.slice(1, -1).join('.') : '') + '.' + parts[parts.length - 1].toLowerCase();
      const local = parseIni(this.cfgText()); if (lk in local) return local[lk]; return parseIni(this.globalCfg())[lk];
    }
    setCfg(key, val) { this.write('config', setIni(this.cfgText(), key, val)); }
    ident(kind) {
      const name = this.cfg('user.name'), email = this.cfg('user.email');
      if (!name || !email) throw new GitErr('Author identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n  git config --global user.email "you@example.com"\n  git config --global user.name "Your Name"\n\nto set your account\'s default identity.\nOmit --global to set the identity only in this repository.\n\nfatal: unable to auto-detect email address (got \'' + this.sh.user + '@' + this.sh.host + '.(none)\')', 128);
      return `${name} <${email}> ${this.sh.gitNow()} ${TZ}`;
    }
    // index
    index() { const t = this.read('index'); if (!t) return { e: {}, u: {} }; const o = JSON.parse(t); o.u = o.u || {}; return o; }
    saveIndex(ix) { this.write('index', JSON.stringify(ix)); }
    // working tree helpers
    abs(rel) { return this.wd + (rel ? '/' + rel : ''); }
    rel(absPath) { if (absPath === this.wd) return ''; return absPath.startsWith(this.wd + '/') ? absPath.slice(this.wd.length + 1) : null; }
    wtFiles() { const out = {}; const root = this.vfs.get(this.wd); const walk = (n, p) => { for (const k of Object.keys(n.ch)) { if (!p && k === '.git') continue; const c = n.ch[k]; const rp = p ? p + '/' + k : k; if (c.t === 'd') { if (c.ch['.git'] && rp) continue; walk(c, rp); } else out[rp] = c; } }; if (root) walk(root, ''); return out; }
    modeOf(node) { return node.mode & 0o100 ? '100755' : '100644'; }
    wtEntry(rel) { const n = this.vfs.get(this.abs(rel)); if (!n || n.t !== 'f') return null; return { sha: this.hashObj('blob', { data: n.c }), mode: this.modeOf(n), node: n }; }
    // trees
    treeFromMap(map) {
      // map: path -> {sha, mode}
      const rootT = {};
      for (const [p, e] of Object.entries(map)) { const parts = p.split('/'); let t = rootT; for (let i = 0; i < parts.length - 1; i++) { t[parts[i]] = t[parts[i]] || { __dir: {} }; t = t[parts[i]].__dir; } t[parts[parts.length - 1]] = e; }
      const build = (t) => { const entries = Object.keys(t).map(name => { const v = t[name]; if (v.__dir) return { mode: '40000', name, sha: build(v.__dir) }; return { mode: v.mode, name, sha: v.sha }; }); entries.sort((x, y) => cmpB(x.mode === '40000' ? x.name + '/' : x.name, y.mode === '40000' ? y.name + '/' : y.name)); return this.put('tree', { entries }); };
      return build(rootT);
    }
    flatTree(sha, prefix, out) { out = out || {}; if (!sha) return out; const t = this.get(sha); if (!t) return out; for (const e of t.entries) { const p = prefix ? prefix + '/' + e.name : e.name; if (e.mode === '40000') this.flatTree(e.sha, p, out); else out[p] = { sha: e.sha, mode: e.mode }; } return out; }
    commitTree(csha) { if (!csha) return {}; const c = this.get(csha); return this.flatTree(c.tree); }
    // revision parsing
    resolve(spec, quiet) {
      let s = spec; if (s == null) return null;
      if (s === '@') s = 'HEAD';
      const cp = s.match(/^([^:]*):(.+)$/); if (cp) { const c = this.commitOf(cp[1] || 'HEAD'); if (!c) return null; const e = this.commitTree(c)[cp[2]]; return e ? e.sha : null; }
      const pm = s.match(/^(.*)\^\{(tree|commit|)\}$/); if (pm) { const c = this.commitOf(pm[1]); if (!c) return null; return pm[2] === 'tree' ? this.get(c).tree : c; }
      const m = s.match(/^(.*?)((?:[~^]\d*)+)$/);
      if (m && m[1] !== '' && !/^[0-9a-f]+$/.test(s) || (m && m[1] === '' && false)) {
        let sha = this.resolve(m[1] || 'HEAD', quiet); if (!sha) return null;
        const ops = m[2].match(/[~^]\d*/g);
        for (const op of ops) { const n = op.length > 1 ? parseInt(op.slice(1), 10) : 1; if (op[0] === '~') { for (let k = 0; k < n; k++) { const c = this.get(sha); if (!c.parents || !c.parents.length) return null; sha = c.parents[0]; } } else { if (n === 0) continue; const c = this.get(sha); if (!c.parents || c.parents.length < n) return null; sha = c.parents[n - 1]; } }
        return sha;
      }
      if (s === 'HEAD') return this.head();
      const rl = s.match(/^(.*)@\{(\d+)\}$/); if (rl && rl[1] !== 'stash') { const nm = rl[1] === '' || rl[1] === 'HEAD' ? 'HEAD' : (this.ref('refs/heads/' + rl[1]) ? 'refs/heads/' + rl[1] : rl[1]); const ls = (this.read('logs/' + nm) || '').split('\n').filter(Boolean).reverse(); const l = ls[+rl[2]]; return l ? l.split(' ')[1] : null; }
      const sm = s.match(/^stash@\{(\d+)\}$/); if (sm) { const ls = (this.read('logs/refs/stash') || '').split('\n').filter(Boolean).reverse(); const l = ls[+sm[1]]; return l ? l.split(' ')[1] : null; }
      if (s === 'stash') return this.ref('refs/stash');
      if (s === 'ORIG_HEAD' || s === 'MERGE_HEAD' || s === 'FETCH_HEAD') { const v = this.read(s); return v ? v.trim().split(/\s/)[0] : null; }
      for (const r of [s, 'refs/' + s, 'refs/tags/' + s, 'refs/heads/' + s, 'refs/remotes/' + s, 'refs/remotes/' + s + '/HEAD']) { if (!/^refs\//.test(r) && r === s && !/^(HEAD)$/.test(s)) continue; const v = this.ref(r); if (v) return v; }
      if (/^[0-9a-f]{4,40}$/.test(s)) { const all = this.allObjects().filter(x => x.startsWith(s)); if (all.length === 1) return all[0]; }
      return null;
    }
    peel(sha) { let o = this.get(sha); while (o && o.type === 'tag') { sha = o.object; o = this.get(sha); } return sha; }
    commitOf(spec) { const s = this.resolve(spec); if (!s) return null; const p = this.peel(s); const o = this.get(p); return o && o.type === 'commit' ? p : null; }
    short(sha) { // unique abbreviation, min 7
      if (!sha) return ''; const all = this.allObjects(); let n = 7; while (n < 40 && all.filter(x => x.startsWith(sha.slice(0, n))).length > 1) n++; return sha.slice(0, n);
    }
    subject(sha) { const c = this.get(sha); return c.message.split('\n')[0]; }
    ancestors(sha) { const seen = new Set(); const st = [sha]; while (st.length) { const s = st.pop(); if (!s || seen.has(s)) continue; seen.add(s); const c = this.get(s); if (c) (c.parents || []).forEach(p => st.push(p)); } return seen; }
    isAncestor(a, b) { return this.ancestors(b).has(a); }
    mergeBase(a, b) { const A = this.ancestors(a); // BFS from b, first common by date
      const q = [b]; const seen = new Set(); const cands = [];
      while (q.length) { const s = q.shift(); if (seen.has(s)) continue; seen.add(s); if (A.has(s)) { cands.push(s); continue; } const c = this.get(s); (c.parents || []).forEach(p => q.push(p)); }
      // remove candidates that are ancestors of other candidates
      return cands.filter(c => !cands.some(d => d !== c && this.isAncestor(c, d)))[0] || null;
    }
  }
  function commitText(o) { let t = 'tree ' + o.tree + '\n'; for (const p of o.parents || []) t += 'parent ' + p + '\n'; t += 'author ' + o.author + '\ncommitter ' + o.committer + '\n\n' + o.message; return t; }
  function tagText(o) { return 'object ' + o.object + '\ntype ' + o.otype + '\ntag ' + o.tag + '\ntagger ' + o.tagger + '\n\n' + o.message; }
  function cleanMsg(m) { const ls = m.replace(/\r/g, '').split('\n').map(l => l.replace(/\s+$/, '')); while (ls.length && ls[0] === '') ls.shift(); while (ls.length && ls[ls.length - 1] === '') ls.pop(); const o = []; for (const l of ls) { if (l === '' && o[o.length - 1] === '') continue; o.push(l); } return o.length ? o.join('\n') + '\n' : ''; }
  function identParts(id) { const m = id.match(/^(.*) <(.*)> (\d+) ([+-]\d{4})$/); return { name: m[1], email: m[2], epoch: +m[3], tz: m[4] }; }

  function findRepo(sh, start) {
    let d = start || sh.cwd;
    for (;;) {
      const g = sh.vfs.get(d + (d === '/' ? '' : '/') + '.git');
      if (g && g.t === 'd') return new Repo(sh, (d === '/' ? '' : d) + '/.git', d);
      // bare repository?
      const h = sh.vfs.get(d + '/HEAD'), o = sh.vfs.get(d + '/objects');
      if (h && o && o.t === 'd' && sh.vfs.get(d + '/refs')) { const r = new Repo(sh, d, null); r.bare = true; return r; }
      if (d === '/' || !d) return null;
      d = d.replace(/\/[^/]*$/, '') || '/';
    }
  }
  function needRepo(sh) { const r = findRepo(sh); if (!r) fatal('not a git repository (or any of the parent directories): .git'); return r; }

  /* ---------------- .gitignore ---------------- */
  function ignoreRules(repo) {
    const rules = [];
    const add = (text, base, src) => { let ln = 0; for (let l of (text || '').split('\n')) { ln++; l = l.replace(/\s+$/, ''); if (!l || l[0] === '#') continue; const orig = l; let neg = false; if (l[0] === '!') { neg = true; l = l.slice(1); } let dirOnly = false; if (l.endsWith('/')) { dirOnly = true; l = l.slice(0, -1); } const anchored = l.includes('/'); l = l.replace(/^\//, ''); let re = root.BashCore.globToRe(l).replace(/\[\\s\\S\]\*\[\\s\\S\]\*/g, '.*'); re = l.split('/').map(seg => seg === '**' ? '(?:.*/)?' : root.BashCore.globToRe(seg).replace(/\[\\s\\S\]\*/g, '[^/]*').replace(/\[\\s\\S\]/g, '[^/]')).join('/').replace(/\(\?:\.\*\/\)\?\//g, '(?:.*/)?'); rules.push({ re: new RegExp('^' + (base ? base + '/' : '') + (anchored ? '' : '(?:.*/)?') + re + '$'), neg, dirOnly, src, ln, orig }); } };
    const ex = repo.read('info/exclude'); add(ex, '', '.git/info/exclude');
    const files = repo.wtFiles(); Object.keys(files).filter(p => p === '.gitignore' || p.endsWith('/.gitignore')).sort().forEach(p => add(files[p].c, p.replace(/\/?\.gitignore$/, ''), p));
    return rules;
  }
  function isIgnored(rules, path, isDir) {
    // a path is ignored if it or any parent directory is ignored; returns the deciding rule
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join('/'); const dir = i < parts.length || isDir;
      let ign = null; for (const r of rules) { if (r.dirOnly && !dir) continue; if (r.re.test(sub)) ign = r.neg ? null : r; }
      if (ign) return ign;
    }
    return false;
  }

  /* ---------------- status ---------------- */
  function computeStatus(repo) {
    const headSha = repo.head(); const H = headSha ? repo.commitTree(headSha) : {};
    const ix = repo.index(); const I = ix.e; const W = repo.wtFiles(); const rules = ignoreRules(repo);
    const staged = [], unstaged = [], untracked = [], unmerged = Object.keys(ix.u).sort(cmpB);
    for (const p of new Set([...Object.keys(H), ...Object.keys(I)])) {
      if (ix.u[p]) continue;
      const h = H[p], i = I[p];
      if (!h && i) staged.push(['A', p]); else if (h && !i) staged.push(['D', p]); else if (h.sha !== i.sha || h.mode !== i.mode) staged.push(['M', p]);
    }
    // renames among staged
    const adds = staged.filter(s => s[0] === 'A'), dels = staged.filter(s => s[0] === 'D');
    for (const d of dels) { const a = adds.find(x => !x.r && I[x[1]].sha === H[d[1]].sha); if (a) { a[0] = 'R'; a.from = d[1]; a.r = true; d.drop = true; } }
    const st = staged.filter(s => !s.drop).sort((x, y) => cmpB(x[1], y[1]));
    for (const p of Object.keys(I)) { if (ix.u[p]) continue; const w = W[p]; if (!w) { unstaged.push(['D', p]); continue; } const sha = repo.hashObj('blob', { data: w.c }); if (sha !== I[p].sha || repo.modeOf(w) !== I[p].mode) unstaged.push(['M', p]); }
    unstaged.sort((x, y) => cmpB(x[1], y[1]));
    const idxDirs = new Set(); for (const p of Object.keys(I).concat(Object.keys(ix.u))) { const parts = p.split('/'); for (let k = 1; k < parts.length; k++) idxDirs.add(parts.slice(0, k).join('/')); }
    const ut = new Set();
    for (const p of Object.keys(W)) {
      if (I[p] || ix.u[p]) continue;
      if (isIgnored(rules, p, false)) continue;
      const parts = p.split('/'); let shown = p;
      for (let k = 1; k < parts.length; k++) { const d = parts.slice(0, k).join('/'); if (!idxDirs.has(d)) { shown = d + '/'; break; } }
      ut.add(shown);
    }
    untracked.push(...[...ut].sort(cmpB));
    return { headSha, staged: st, unstaged, untracked, unmerged, H, I, W, ix };
  }
  function relTo(repo, sh, p) { // path relative to cwd for display
    const abs = repo.abs(p.replace(/\/$/, '')); const cwd = sh.cwd; let r;
    if (abs === cwd) r = './'; else if (abs.startsWith(cwd + '/')) r = abs.slice(cwd.length + 1); else { const a = abs.split('/'), c = cwd.split('/'); let i = 0; while (i < a.length && i < c.length && a[i] === c[i]) i++; r = '../'.repeat(c.length - i) + a.slice(i).join('/'); }
    return r + (p.endsWith('/') && !r.endsWith('/') ? '/' : '');
  }
  const LABEL = { A: 'new file:   ', M: 'modified:   ', D: 'deleted:    ', R: 'renamed:    ' };
  function trackingInfo(repo) {
    const br = repo.branch(); if (!br) return null;
    const remote = repo.cfgCase('branch.' + br + '.remote'), merge = repo.cfgCase('branch.' + br + '.merge');
    if (!remote || !merge) return null;
    const up = remote + '/' + merge.replace(/^refs\/heads\//, ''); const us = repo.ref('refs/remotes/' + up);
    const me = repo.head();
    if (!us) return { up, gone: true };
    const A = me ? repo.ancestors(me) : new Set(), B = repo.ancestors(us);
    const ahead = [...A].filter(x => !B.has(x)).length, behind = [...B].filter(x => !A.has(x)).length;
    return { up, ahead, behind };
  }
  function statusLong(repo, sh, out) {
    const s = computeStatus(repo); const br = repo.branch(); let o = '';
    if (br) o += 'On branch ' + br + '\n'; else o += 'HEAD detached at ' + repo.short(repo.head()) + '\n';
    const tr = trackingInfo(repo);
    if (tr) {
      if (tr.gone) o += `Your branch is based on '${tr.up}', but the upstream is gone.\n  (use "git branch --unset-upstream" to fixup)\n`;
      else if (!tr.ahead && !tr.behind) o += `Your branch is up to date with '${tr.up}'.\n`;
      else if (tr.ahead && !tr.behind) o += `Your branch is ahead of '${tr.up}' by ${tr.ahead} commit${tr.ahead > 1 ? 's' : ''}.\n  (use "git push" to publish your local commits)\n`;
      else if (!tr.ahead && tr.behind) o += `Your branch is behind '${tr.up}' by ${tr.behind} commit${tr.behind > 1 ? 's' : ''}, and can be fast-forwarded.\n  (use "git pull" to update your local branch)\n`;
      else o += `Your branch and '${tr.up}' have diverged,\nand have ${tr.ahead} and ${tr.behind} different commits each, respectively.\n  (use "git pull" if you want to integrate the remote branch with yours)\n`;
      o += '\n';
    }
    const merging = repo.read('MERGE_HEAD') != null;
    if (!s.headSha) o += '\nNo commits yet\n\n';
    if (merging) o += s.unmerged.length ? 'You have unmerged paths.\n  (fix conflicts and run "git commit")\n  (use "git merge --abort" to abort the merge)\n\n' : 'All conflicts fixed but you are still merging.\n  (use "git commit" to conclude merge)\n\n';
    if (s.staged.length) { o += 'Changes to be committed:\n' + (s.headSha ? '  (use "git restore --staged <file>..." to unstage)\n' : '  (use "git rm --cached <file>..." to unstage)\n'); for (const [k, p] of s.staged) o += '\t' + LABEL[k] + (k === 'R' ? relTo(repo, sh, s.staged.find(x => x[1] === p).from) + ' -> ' : '') + relTo(repo, sh, p) + '\n'; o += '\n'; }
    if (s.unmerged.length) { o += 'Unmerged paths:\n  (use "git add <file>..." to mark resolution)\n'; for (const p of s.unmerged) o += '\tboth modified:   ' + relTo(repo, sh, p) + '\n'; o += '\n'; }
    if (s.unstaged.length) { const hasDel = s.unstaged.some(x => x[0] === 'D'); o += 'Changes not staged for commit:\n' + (hasDel ? '  (use "git add/rm <file>..." to update what will be committed)\n' : '  (use "git add <file>..." to update what will be committed)\n') + '  (use "git restore <file>..." to discard changes in working directory)\n'; for (const [k, p] of s.unstaged) o += '\t' + LABEL[k] + relTo(repo, sh, p) + '\n'; o += '\n'; }
    if (s.untracked.length) { o += 'Untracked files:\n  (use "git add <file>..." to include in what will be committed)\n'; for (const p of s.untracked) o += '\t' + relTo(repo, sh, p) + '\n'; o += '\n'; }
    if (!s.staged.length) {
      if (s.unstaged.length || s.unmerged.length) o += 'no changes added to commit (use "git add" and/or "git commit -a")\n';
      else if (s.untracked.length) o += 'nothing added to commit but untracked files present (use "git add" to track)\n';
      else if (!merging) o += s.headSha ? 'nothing to commit, working tree clean\n' : 'nothing to commit (create/copy files and use "git add" to track)\n';
    }
    return { text: o, s };
  }
  function statusShort(repo, sh, branchLine) {
    const s = computeStatus(repo); let o = '';
    if (branchLine) {
      const br = repo.branch(); const tr = trackingInfo(repo);
      if (!s.headSha) o += '## No commits yet on ' + br + '\n';
      else if (!br) o += '## HEAD (no branch)\n';
      else { o += '## ' + br; if (tr) { o += '...' + tr.up; if (tr.gone) o += ' [gone]'; else if (tr.ahead || tr.behind) o += ' [' + [tr.ahead ? 'ahead ' + tr.ahead : '', tr.behind ? 'behind ' + tr.behind : ''].filter(Boolean).join(', ') + ']'; } o += '\n'; }
    }
    const rows = new Map();
    for (const [k, p] of s.staged) rows.set(p, [k, ' ', k === 'R' ? s.staged.find(x => x[1] === p).from + ' -> ' + p : p]);
    for (const [k, p] of s.unstaged) { const r = rows.get(p); if (r) r[1] = k; else rows.set(p, [' ', k, p]); }
    for (const p of s.unmerged) rows.set(p, ['U', 'U', p]);
    const keys = [...rows.keys()].sort(cmpB);
    for (const k of keys) { const r = rows.get(k); o += r[0] + r[1] + ' ' + (r[2].includes(' -> ') ? r[2].split(' -> ').map(x => relTo(repo, sh, x)).join(' -> ') : relTo(repo, sh, r[2])) + '\n'; }
    for (const p of s.untracked) o += '?? ' + relTo(repo, sh, p) + '\n';
    return o;
  }

  /* ---------------- diff output ---------------- */
  function diffMaps(repo, A, B, paths) {
    // A/B: path -> {sha, mode} ; returns list of {p, a, b, from}
    let keys = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort(cmpB);
    if (paths && paths.length) keys = keys.filter(k => paths.some(pp => k === pp || k.startsWith(pp.replace(/\/$/, '') + '/') || pp === '.'));
    const res = [];
    for (const k of keys) { const a = A[k], b = B[k]; if (a && b && a.sha === b.sha && a.mode === b.mode) continue; res.push({ p: k, a, b }); }
    return res;
  }
  function blobText(repo, e) { if (!e) return ''; if (e.data != null) return e.data; const o = repo.get(e.sha); return o ? o.data : ''; }
  function patch(repo, changes, opts) {
    opts = opts || {}; let o = '';
    for (const c of changes) {
      const a = c.a, b = c.b; const ap = 'a/' + c.p, bp = 'b/' + c.p;
      o += `diff --git ${ap} ${bp}\n`;
      if (!a) o += `new file mode ${b.mode}\nindex 0000000..${b.sha.slice(0, 7)}\n`;
      else if (!b) o += `deleted file mode ${a.mode}\nindex ${a.sha.slice(0, 7)}..0000000\n`;
      else { if (a.mode !== b.mode) o += `old mode ${a.mode}\nnew mode ${b.mode}\n`; if (a.sha !== b.sha) o += `index ${a.sha.slice(0, 7)}..${b.sha.slice(0, 7)}${a.mode === b.mode ? ' ' + a.mode : ''}\n`; }
      if (a && b && a.sha === b.sha) continue;
      const ta = blobText(repo, a), tb = blobText(repo, b);
      if ((!a && tb === '') || (!b && ta === '')) continue;
      o += `--- ${a ? ap : '/dev/null'}\n+++ ${b ? bp : '/dev/null'}\n` + hunks(ta, tb, opts.ctx);
    }
    return o;
  }
  function statNames(changes) { return changes.map(c => c.from ? renameName(c.from, c.p) : c.p); }
  function renameName(a, b) {
    const pa = a.split('/'), pb = b.split('/'); let i = 0; while (i < pa.length - 1 && i < pb.length - 1 && pa[i] === pb[i]) i++;
    let j = 0; while (j < pa.length - 1 - i && j < pb.length - 1 - i && pa[pa.length - 1 - j] === pb[pb.length - 1 - j]) j++;
    const pre = pa.slice(0, i).join('/'), suf = pa.slice(pa.length - j).join('/');
    const ma = pa.slice(i, pa.length - j).join('/'), mb = pb.slice(i, pb.length - j).join('/');
    if (!pre && !suf) return a + ' => ' + b;
    return (pre ? pre + '/' : '') + '{' + ma + ' => ' + mb + '}' + (suf ? '/' + suf : '');
  }
  function detectRenames(repo, changes) {
    const adds = changes.filter(c => !c.a), dels = changes.filter(c => !c.b);
    for (const d of dels) { const a = adds.find(x => !x.from && x.b.sha === d.a.sha); if (a) { a.from = d.p; a.a = d.a; d.drop = true; } }
    return changes.filter(c => !c.drop);
  }
  function diffstat(repo, changes, withSummary) {
    if (!changes.length) return '';
    const rows = changes.map(c => { const n = c.from && c.a.sha === (c.b || {}).sha ? { add: 0, del: 0 } : numstat(blobText(repo, c.a), blobText(repo, c.b)); return { name: c.from ? renameName(c.from, c.p) : c.p, n, c }; });
    const nameW = Math.max(...rows.map(r => r.name.length)); const tot = rows.reduce((t, r) => t + r.n.add + r.n.del, 0);
    const maxCh = Math.max(...rows.map(r => r.n.add + r.n.del)); const cw = String(maxCh).length;
    const width = 80 - 1; const graphW = Math.max(width - nameW - cw - 4, 6) ;
    let o = '';
    for (const r of rows) {
      let a = r.n.add, d = r.n.del;
      if (maxCh > graphW) { const sc = x => x === 0 ? 0 : Math.max(1, Math.floor(x * graphW / maxCh)); a = sc(a); d = sc(d); }
      o += ' ' + r.name.padEnd(nameW) + ' | ' + String(r.n.add + r.n.del).padStart(cw) + (r.n.add + r.n.del ? ' ' + '+'.repeat(a) + '-'.repeat(d) : '') + '\n';
    }
    o += summaryLine(rows) + '\n';
    if (withSummary) o += modeSummary(changes);
    return o;
  }
  function summaryLine(rows) {
    const files = rows.length, add = rows.reduce((t, r) => t + r.n.add, 0), del = rows.reduce((t, r) => t + r.n.del, 0);
    let s = ' ' + files + ' file' + (files !== 1 ? 's' : '') + ' changed';
    if (add || !del) s += ', ' + add + ' insertion' + (add !== 1 ? 's' : '') + '(+)';
    if (del || !add) s += ', ' + del + ' deletion' + (del !== 1 ? 's' : '') + '(-)';
    return s;
  }
  function modeSummary(changes) {
    let o = '';
    for (const c of changes) {
      if (c.from) o += ' rename ' + renameName(c.from, c.p) + ' (' + (c.a.sha === c.b.sha ? 100 : 90) + '%)\n';
      else if (!c.a) o += ' create mode ' + c.b.mode + ' ' + c.p + '\n';
      else if (!c.b) o += ' delete mode ' + c.a.mode + ' ' + c.p + '\n';
      else if (c.a.mode !== c.b.mode) o += ' mode change ' + c.a.mode + ' => ' + c.b.mode + ' ' + c.p + '\n';
    }
    return o;
  }
  function commitSummary(repo, beforeTree, afterTree) {
    const ch = detectRenames(repo, diffMaps(repo, beforeTree, afterTree));
    const rows = ch.map(c => ({ n: c.from && c.a.sha === c.b.sha ? { add: 0, del: 0 } : numstat(blobText(repo, c.a), blobText(repo, c.b)) }));
    return summaryLine(rows) + '\n' + modeSummary(ch);
  }

  /* ---------------- working tree updates ---------------- */
  function checkoutTree(repo, fromMap, toMap, force) {
    // update worktree + index from fromMap to toMap
    for (const p of Object.keys(fromMap)) if (!toMap[p]) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; pruneDirs(repo, p); }
    for (const [p, e] of Object.entries(toMap)) {
      const cur = repo.wtEntry(p);
      if (!force && cur && fromMap[p] && cur.sha === e.sha && cur.mode === e.mode) continue;
      if (!force && cur && fromMap[p] && fromMap[p].sha === e.sha && fromMap[p].mode === e.mode) continue;
      repo.vfs.write(repo.abs(p), repo.get(e.sha).data, false, e.mode === '100755' ? 0o755 : 0o644);
      const n = repo.vfs.get(repo.abs(p)); n.mode = e.mode === '100755' ? 0o755 : 0o644; n.mtime = repo.sh.clock;
    }
    const ix = repo.index(); ix.e = {}; for (const [p, e] of Object.entries(toMap)) ix.e[p] = { sha: e.sha, mode: e.mode }; ix.u = {}; repo.saveIndex(ix);
  }
  function pruneDirs(repo, p) { const parts = p.split('/'); for (let k = parts.length - 1; k > 0; k--) { const d = repo.abs(parts.slice(0, k).join('/')); const n = repo.vfs.get(d); if (n && n.t === 'd' && !Object.keys(n.ch).length) { const [par, nm] = repo.vfs.parent(d); delete par.ch[nm]; } else break; } }
  function wouldOverwrite(repo, fromMap, toMap) {
    const s = computeStatus(repo); const dirty = new Set([...s.staged.map(x => x[1]), ...s.unstaged.map(x => x[1])]);
    const bad = [];
    for (const p of dirty) { const a = fromMap[p], b = toMap[p]; if ((a && b && a.sha === b.sha && a.mode === b.mode) || (!a && !b)) continue; bad.push(p); }
    const untrackedHit = Object.keys(toMap).filter(p => !fromMap[p] && s.W[p] && !s.I[p] && repo.hashObj('blob', { data: s.W[p].c }) !== toMap[p].sha);
    return { bad: bad.sort(cmpB), untrackedHit: untrackedHit.sort(cmpB) };
  }
  function carryChanges(repo, fromMap, toMap) {
    // keep local modifications when switching (git does this when they don't conflict)
    const s = computeStatus(repo); const keepIdx = {}; const lines = [];
    for (const [k, p] of s.staged) keepIdx[p] = s.I[p] || null;
    const wt = {}; for (const [k, p] of s.unstaged) wt[p] = true;
    const flags = new Map(); for (const [k, p] of s.staged) flags.set(p, k === 'A' ? 'A' : k === 'D' ? 'D' : 'M'); for (const [k, p] of s.unstaged) if (!flags.has(p)) flags.set(p, k);
    return { keepIdx, wt, flags, W: s.W };
  }

  /* ---------------- commit helpers ---------------- */
  function makeCommit(repo, treeSha, parents, message) {
    const id = repo.ident('author');
    return repo.put('commit', { tree: treeSha, parents, author: id, committer: id, message });
  }
  function runHook(repo, sh, io, name, args) {
    const p = repo.gd + '/hooks/' + name; const n = sh.vfs.get(p);
    if (!n || n.t !== 'f' || !(n.mode & 0o100)) return 0;
    const savedCwd = sh.cwd; sh.cwd = repo.wd || repo.gd; const clk = sh.vfs.gitClock;
    try { return sh.runScriptText(n.c, '.git/hooks/' + name, args || [], { in: '', fds: io.rawFds || io.fds }); } finally { sh.cwd = savedCwd; sh.vfs.gitClock = clk; }
  }

  /* ---------------- the git command ---------------- */
  const out = (io, s) => io.fds[1].w(s), err = (io, s) => io.fds[2].w(s);
  function hasFlag(args, ...names) { return args.some(a => names.includes(a)); }
  function takeOpt(args, ...names) { for (let i = 0; i < args.length; i++) { for (const n of names) { if (args[i] === n) { const v = args[i + 1]; args.splice(i, 2); return v; } if (n.startsWith('--') && args[i].startsWith(n + '=')) { const v = args[i].slice(n.length + 1); args.splice(i, 1); return v; } if (!n.startsWith('--') && args[i].startsWith(n) && args[i].length > n.length) { const v = args[i].slice(n.length); args.splice(i, 1); return v; } } } return null; }
  function takeAllOpt(args, name) { const vals = []; for (;;) { const v = takeOpt(args, name); if (v == null) break; vals.push(v); } return vals; }
  function removeFlags(args, ...names) { let found = false; for (let i = args.length - 1; i >= 0; i--) if (names.includes(args[i])) { args.splice(i, 1); found = true; } return found; }
  function splitDashDash(args) { const k = args.indexOf('--'); return k < 0 ? [args, null] : [args.slice(0, k), args.slice(k + 1)]; }
  function pathsFromArgs(repo, sh, list) { return list.map(a => { const abs = sh.vfs.norm(a, sh.cwd); if (abs === repo.wd) return '.'; const r = repo.rel(abs); return r == null ? a : r; }); }

  const SUB = {};
  CM.git = (sh, args, io) => {
    sh.gitClock = sh.vfs.gitClock = (sh.vfs.gitClock || 0) + 1;
    sh.gitNow = () => BASE_EPOCH + (sh.vfs.gitClock - 1) * 60;
    let i = 0; const globalOpts = {};
    while (i < args.length && args[i].startsWith('-')) {
      if (args[i] === '-C') { globalOpts.C = args[i + 1]; i += 2; continue; }
      if (args[i] === '-c') { const kv = args[i + 1] || ''; const eq = kv.indexOf('='); (globalOpts.cfg = globalOpts.cfg || {})[(eq < 0 ? kv : kv.slice(0, eq)).toLowerCase()] = eq < 0 ? 'true' : kv.slice(eq + 1); i += 2; continue; }
      if (args[i] === '--version') { out(io, 'git version 2.43.0\n'); return 0; }
      if (args[i] === '--no-pager' || args[i] === '-P') { i++; continue; }
      break;
    }
    const sub = args[i]; const rest = args.slice(i + 1);
    if (!sub || sub === '--help' || sub === 'help') { out(io, 'usage: git [-v | --version] [-h | --help] [-C <path>] [-c <name>=<value>]\n           <command> [<args>]\n\nThese are common Git commands: init, clone, add, status, diff, commit, log, show,\nbranch, switch, merge, rebase, restore, reset, revert, stash, tag, remote, fetch, pull, push\n'); return sub ? 0 : 1; }
    const fn = SUB[sub];
    // real git block-buffers stdout when it is a pipe, so its stderr lines appear first
    const rawFds = io.fds; const ob = S.bufSink(); io = { in: io.in, fds: Object.assign({}, io.fds, { 1: rawFds[1] === rawFds[2] || rawFds[1] ? ob : ob }), rawFds, tty: io.tty };
    const savedCwd = sh.cwd;
    if (globalOpts.C) sh.cwd = sh.vfs.norm(globalOpts.C, sh.cwd);
    const savedOvr = CFG_OVR; CFG_OVR = globalOpts.cfg || null;
    try {
      if (!fn) { err(io, `git: '${sub}' is not a git command. See 'git --help'.\n`); return 1; }
      return fn(sh, rest, io) || 0;
    } catch (e) {
      if (e instanceof GitErr) { err(io, e.message + '\n'); return e.code; }
      if (e instanceof ShellError) { err(io, 'fatal: ' + e.message + '\n'); return 128; }
      throw e;
    } finally { CFG_OVR = savedOvr; if (globalOpts.C) sh.cwd = savedCwd; if (ob.buf) rawFds[1].w(ob.buf); }
  };

  SUB.init = (sh, args, io) => {
    const bare = removeFlags(args, '--bare'); const q = removeFlags(args, '-q', '--quiet'); const b = takeOpt(args, '-b', '--initial-branch');
    const dir = args[0] ? sh.vfs.norm(args[0], sh.cwd) : sh.cwd;
    sh.vfs.mkdirp(dir);
    const gd = bare ? dir : dir + '/.git';
    const existed = !!sh.vfs.get(gd + '/HEAD');
    const g = new Repo(sh, gd, bare ? null : dir);
    if (!existed) {
      const gcfg = parseIni(g.globalCfg()); const def = b || gcfg['init.defaultbranch'] || 'master';
      for (const d of ['objects/info', 'objects/pack', 'refs/heads', 'refs/tags', 'hooks', 'info', 'branches']) sh.vfs.mkdirp(gd + '/' + d);
      g.write('HEAD', 'ref: refs/heads/' + def + '\n');
      g.write('config', '[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = ' + (bare ? 'true' : 'false') + '\n' + (bare ? '' : '\tlogallrefupdates = true\n'));
      g.write('description', "Unnamed repository; edit this file 'description' to name the repository.\n");
      g.write('info/exclude', '# git ls-files --others --exclude-from=.git/info/exclude\n# Lines that start with \'#\' are comments.\n# For a project mostly in C, the following would be a\n# good set of exclude patterns (uncomment them if you want to use them):\n# *.[oa]\n# *~\n');
      g.write('hooks/pre-commit.sample', '#!/bin/sh\n# sample hook (rename to pre-commit and make executable to enable)\n');
      if (!gcfg['init.defaultbranch'] && !b && !q) err(io, "hint: Using 'master' as the name for the initial branch. This default branch name\nhint: is subject to change. To configure the initial branch name to use in all\nhint: of your new repositories, which will suppress this warning, call:\nhint: \nhint: \tgit config --global init.defaultBranch <name>\nhint: \nhint: Names commonly chosen instead of 'master' are 'main', 'trunk' and\nhint: 'development'. The just-created branch can be renamed via this command:\nhint: \nhint: \tgit branch -m <name>\n");
    }
    if (!q) out(io, (existed ? 'Reinitialized existing' : 'Initialized empty') + (bare ? ' Git repository in ' + gd + '/\n' : ' Git repository in ' + gd + '/\n'));
    return 0;
  };

  SUB.config = (sh, args, io) => {
    const glob = removeFlags(args, '--global'); const list = removeFlags(args, '--list', '-l'); removeFlags(args, '--local');
    const unset = removeFlags(args, '--unset'); const gre = takeOpt(args, '--get-regexp');
    const home = sh.getVar('HOME') || '/home/raul'; const gpath = home + '/.gitconfig';
    const repo = glob ? null : findRepo(sh);
    if (!glob && !repo && (args.length > 1 || list && false)) fatal('not in a git directory');
    const readText = () => glob ? ((sh.vfs.get(gpath) || {}).c || '') : repo ? repo.cfgText() : '';
    if (list) {
      const show = t => { const kv = parseIni(t); return Object.entries(kv).map(([k, v]) => k + '=' + v + '\n').join(''); };
      if (glob) out(io, show(readText())); else { out(io, show((sh.vfs.get(gpath) || {}).c || '') + (repo ? show(repo.cfgText()) : '')); }
      return 0;
    }
    if (gre != null) { const re = new RegExp(gre); const kv = Object.assign({}, glob ? {} : parseIni((sh.vfs.get(gpath) || {}).c || ''), parseIni(readText())); const o = Object.entries(kv).filter(([k]) => re.test(k)).map(([k, v]) => k + ' ' + v + '\n').join(''); out(io, o); return o ? 0 : 1; }
    const key = args[0]; if (!key) { err(io, 'usage: git config [<options>]\n'); return 129; }
    if (unset) { return 0; }
    if (args.length === 1) {
      let v;
      if (glob) v = parseIni(readText())[normKey(key)];
      else v = repo ? repo.cfg(key) : parseIni((sh.vfs.get(gpath) || {}).c || '')[normKey(key)];
      if (v == null) return 1; out(io, v + '\n'); return 0;
    }
    const val = args.slice(1).join(' ');
    if (glob) sh.vfs.write(gpath, setIni(readText(), key, val));
    else repo.setCfg(key, val);
    return 0;
  };
  function normKey(k) { const parts = k.split('.'); return parts[0].toLowerCase() + (parts.length > 2 ? '.' + parts.slice(1, -1).join('.') : '') + '.' + parts[parts.length - 1].toLowerCase(); }

  SUB.status = (sh, args, io) => {
    const repo = needRepo(sh);
    if (hasFlag(args, '-s', '--short', '-sb', '--porcelain')) { out(io, statusShort(repo, sh, hasFlag(args, '-b', '-sb', '--branch'))); return 0; }
    out(io, statusLong(repo, sh).text); return 0;
  };

  SUB.add = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'Afuv'); const all = removeFlags(args, '-A', '--all'); const force = removeFlags(args, '-f', '--force'); removeFlags(args, '-v'); const upd = removeFlags(args, '-u', '--update');
    let [pre, post] = splitDashDash(args); const specs = (post || pre);
    if (!specs.length && !all && !upd) { err(io, 'Nothing specified, nothing added.\nhint: Maybe you wanted to say \'git add .\'?\nhint: Turn this message off by running\nhint: "git config advice.addEmptyPathspec false"\n'); return 0; }
    const ix = repo.index(); const W = repo.wtFiles(); const rules = ignoreRules(repo);
    const paths = all || upd ? ['.'] : pathsFromArgs(repo, sh, specs);
    const ignoredHits = [];
    for (const spec of paths) {
      const isAll = spec === '.' || spec === '';
      const match = p => isAll || p === spec || p.startsWith(spec.replace(/\/$/, '') + '/') || (/[*?[]/.test(spec) && new RegExp('^' + root.BashCore.globToRe(spec) + '$').test(p));
      let hit = false;
      for (const p of Object.keys(W)) {
        if (!match(p)) continue;
        if (!ix.e[p] && !ix.u[p]) { if (upd) continue; if (!force && isIgnored(rules, p, false)) { if (!isAll && !(/[*?[]/.test(spec)) ) ignoredHits.push(spec === p ? p : spec); continue; } }
        hit = true;
        const n = W[p]; ix.e[p] = { sha: repo.blob(n.c), mode: repo.modeOf(n) }; delete ix.u[p];
      }
      for (const p of Object.keys(ix.e)) if (match(p) && !W[p]) { delete ix.e[p]; hit = true; }
      for (const p of Object.keys(ix.u)) if (match(p) && W[p]) { ix.e[p] = { sha: repo.blob(W[p].c), mode: repo.modeOf(W[p]) }; delete ix.u[p]; hit = true; }
      if (!hit && !ignoredHits.length && !isAll) { repo.saveIndex(ix); fatal(`pathspec '${specs[paths.indexOf(spec)]}' did not match any files`); }
    }
    repo.saveIndex(ix);
    if (ignoredHits.length) { err(io, 'The following paths are ignored by one of your .gitignore files:\n' + [...new Set(ignoredHits)].join('\n') + '\nhint: Use -f if you really want to add them.\nhint: Turn this message off by running\nhint: "git config advice.addIgnoredFile false"\n'); return 1; }
    return 0;
  };

  SUB.rm = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'rfq'); const cached = removeFlags(args, '--cached'); const rec = removeFlags(args, '-r'); removeFlags(args, '-f'); const quiet = removeFlags(args, '-q', '--quiet');
    const ix = repo.index(); const paths = pathsFromArgs(repo, sh, args.filter(a => a !== '--'));
    for (const spec of paths) {
      const matches = Object.keys(ix.e).filter(p => p === spec || (rec && p.startsWith(spec.replace(/\/$/, '') + '/')));
      if (!matches.length) { if (Object.keys(ix.e).some(p => p.startsWith(spec + '/'))) fatal(`not removing '${spec}' recursively without -r`); fatal(`pathspec '${spec}' did not match any files`); }
      for (const p of matches) { delete ix.e[p]; if (!cached) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; pruneDirs(repo, p); } if (!quiet) out(io, "rm '" + p + "'\n"); }
    }
    repo.saveIndex(ix); return 0;
  };

  SUB.mv = (sh, args, io) => {
    const repo = needRepo(sh); const [src, dst] = pathsFromArgs(repo, sh, args.filter(a => !a.startsWith('-')));
    const ix = repo.index(); if (!ix.e[src]) fatal(`not under version control, source=${src}, destination=${dst}`);
    let target = dst; const dn = repo.vfs.get(repo.abs(dst)); if (dn && dn.t === 'd') target = dst + '/' + src.split('/').pop();
    const n = repo.vfs.get(repo.abs(src)); repo.vfs.write(repo.abs(target), n.c, false, n.mode); repo.vfs.get(repo.abs(target)).mode = n.mode;
    const [par, nm] = repo.vfs.parent(repo.abs(src)); delete par.ch[nm];
    ix.e[target] = ix.e[src]; delete ix.e[src]; repo.saveIndex(ix); return 0;
  };

  function expandShort(args, letters) { const o = []; for (const a of args) { if (/^-[a-zA-Z]{2,}$/.test(a) && [...a.slice(1)].every(c => letters.includes(c))) for (const c of a.slice(1)) o.push('-' + c); else o.push(a); } return o; }
  SUB.commit = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'qamnv');
    const msgs = takeAllOpt(args, '-m').concat(takeAllOpt(args, '--message'));
    const all = removeFlags(args, '-a', '--all'); const amend = removeFlags(args, '--amend'); const noEdit = removeFlags(args, '--no-edit'); const allowEmpty = removeFlags(args, '--allow-empty'); const noVerify = removeFlags(args, '-n', '--no-verify'); const q = removeFlags(args, '-q', '--quiet');
    const allF = all;
    const ix = repo.index();
    if (Object.keys(ix.u).length) { err(io, 'error: Committing is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use \'git add/rm <file>\'\nhint: as appropriate to mark resolution and make a commit.\nfatal: Exiting because of an unresolved conflict.\nU\t' + Object.keys(ix.u).join('\nU\t') + '\n'); return 128; }
    if (allF) { const W = repo.wtFiles(); for (const p of Object.keys(ix.e)) { const w = W[p]; if (!w) delete ix.e[p]; else ix.e[p] = { sha: repo.blob(w.c), mode: repo.modeOf(w) }; } repo.saveIndex(ix); }
    const headSha = repo.head(); const merging = repo.read('MERGE_HEAD');
    let message;
    if (msgs.length) message = cleanMsg(msgs.join('\n\n'));
    else if (amend && headSha) message = repo.get(headSha).message;
    else if (merging) message = cleanMsg(repo.read('MERGE_MSG') || 'Merge');
    else { err(io, 'Aborting commit due to empty commit message.\n'); return 1; }
    if (!message) { err(io, 'Aborting commit due to empty commit message.\n'); return 1; }
    if (!noVerify) { const hs = runHook(repo, sh, io, 'pre-commit'); if (hs !== 0) return 1; }
    const treeSha = repo.treeFromMap(ix.e);
    const parents = amend ? (headSha ? repo.get(headSha).parents : []) : headSha ? [headSha] : [];
    if (merging && !amend) parents.push(merging.trim());
    const prevTree = amend ? (repo.get(headSha).parents[0] ? repo.commitTree(repo.get(headSha).parents[0]) : {}) : headSha ? repo.commitTree(headSha) : {};
    if (!amend && !merging && !allowEmpty && headSha && repo.get(headSha).tree === treeSha) {
      const st = statusLong(repo, sh).text; out(io, st.replace(/\nno changes added to commit[^\n]*\n$/, '\nno changes added to commit (use "git add" and/or "git commit -a")\n')); return 1;
    }
    if (!headSha && !Object.keys(ix.e).length) { out(io, statusLong(repo, sh).text.replace('\nNo commits yet\n', '\nInitial commit\n')); return 1; }
    const sha = amend && headSha ? repo.put('commit', { tree: treeSha, parents, author: repo.get(headSha).author, committer: repo.ident('committer'), message }) : makeCommit(repo, treeSha, parents, message);
    const br = repo.branch();
    const subj = message.split('\n')[0];
    repo.setHead(sha, (amend ? 'commit (amend): ' : merging ? 'commit (merge): ' : !headSha ? 'commit (initial): ' : 'commit: ') + subj);
    if (merging) { repo.del('MERGE_HEAD'); repo.del('MERGE_MSG'); repo.del('MERGE_MODE'); }
    if (!q) {
      const label = (br || 'detached HEAD') + (!headSha ? ' (root-commit)' : '');
      out(io, `[${label} ${repo.short(sha)}] ${subj}\n`);
      if (amend) { const ad = identParts(repo.get(sha).author); out(io, ` Date: ${fmtDate(ad.epoch, ad.tz)}\n`); }
      if (!merging || amend) out(io, commitSummary(repo, prevTree, repo.flatTree(treeSha)));
    }
    return 0;
  };

  // ---------- log ----------
  function walk(repo, starts, opts) {
    const seen = new Set(); let q = []; let ctr = 0; const res = [];
    const push = s => { if (!s || seen.has(s)) return; seen.add(s); const c = repo.get(s); q.push({ s, c, t: identParts(c.committer).epoch, n: ctr++ }); };
    starts.forEach(push);
    const excl = opts.exclude ? repo.ancestors(opts.exclude) : null;
    while (q.length) {
      q.sort((a, b) => b.t - a.t || a.n - b.n);
      const it = q.shift();
      if (excl && excl.has(it.s)) continue;
      res.push(it.s);
      (opts.first ? (it.c.parents || []).slice(0, 1) : (it.c.parents || [])).forEach(push);
    }
    return res;
  }
  function decorations(repo) {
    const all = [];
    for (const [n, s2] of repo.refsUnder('refs')) { if (n === 'refs/stash') continue; let sha = s2; if (sha.startsWith('ref: ')) sha = repo.ref(sha.slice(5)); if (!sha) continue; const label = n.startsWith('refs/heads/') ? n.slice(11) : n.startsWith('refs/remotes/') ? n.slice(13) : n.startsWith('refs/tags/') ? 'tag: ' + n.slice(10) : n; all.push([n, n.startsWith('refs/tags/') ? repo.peel(sha) : sha, label]); }
    all.sort((x, y) => cmpB(x[0], y[0])); all.reverse();
    const map = new Map(); const br = repo.branch(); const head = repo.head();
    for (const [n, sha, label] of all) { if (!map.has(sha)) map.set(sha, []); map.get(sha).push(br && n === 'refs/heads/' + br ? 'HEAD -> ' + label : label); }
    if (!br && head) { if (!map.has(head)) map.set(head, []); map.get(head).unshift('HEAD'); }
    for (const l of map.values()) { const k = l.findIndex(x => x.startsWith('HEAD -> ')); if (k > 0) l.unshift(l.splice(k, 1)[0]); }
    return map;
  }
  function fmtPretty(repo, sha, fmt, deco) {
    const c = repo.get(sha); const a = identParts(c.author), cm = identParts(c.committer);
    return fmt.replace(/%(C\([a-z]+\)|Creset|Cred|Cgreen|Cblue|Cyellow|a[nedr]|c[nedr]|[hHsbtTpPdDn%])/g, (m, k) => {
      switch (k) {
        case 'h': return repo.short(sha); case 'H': return sha; case 's': return c.message.split('\n')[0]; case 'b': return c.message.split('\n').slice(2).join('\n');
        case 'an': return a.name; case 'ae': return a.email; case 'ad': return fmtDate(a.epoch, a.tz); case 'ar': return 'some time ago';
        case 'cn': return cm.name; case 'ce': return cm.email; case 'cd': return fmtDate(cm.epoch, cm.tz);
        case 'p': return (c.parents || []).map(p => repo.short(p)).join(' '); case 'P': return (c.parents || []).join(' ');
        case 't': return repo.short(c.tree); case 'T': return c.tree;
        case 'd': { const d = deco && deco.get(sha); return d ? ' (' + d.join(', ') + ')' : ''; }
        case 'D': { const d = deco && deco.get(sha); return d ? d.join(', ') : ''; }
        case 'n': return '\n'; case '%': return '%';
      }
      if (k.startsWith('C')) return '';
      return m;
    });
  }
  function topoOrder(repo, list) {
    const set = new Set(list); const kids = new Map(list.map(x => [x, 0]));
    for (const x of list) for (const p of repo.get(x).parents || []) if (set.has(p)) kids.set(p, kids.get(p) + 1);
    const stack = list.filter(x => kids.get(x) === 0).reverse(); const out = [];
    while (stack.length) { const x = stack.pop(); out.push(x); for (const p of repo.get(x).parents || []) { if (!set.has(p)) continue; kids.set(p, kids.get(p) - 1); if (kids.get(p) === 0) stack.push(p); } }
    return out;
  }
  // a small re-implementation of git's graph drawing for typical histories (branches that fork and merge)
  function graphRender(repo, list, texts) {
    let cols = []; let o = '';
    const width = n => Math.max(1, 2 * n - 1);
    list.forEach((sha, k) => {
      let i = cols.indexOf(sha); if (i < 0) { cols.push(sha); i = cols.length - 1; }
      const parents = (repo.get(sha).parents || []).filter(p => list.includes(p));
      const next = cols.slice(); next.splice(i, 1, ...(parents.length ? [parents[0]] : []));
      const extra = parents.slice(1).filter(p => next.indexOf(p) < 0);
      next.splice(i + 1, 0, ...extra);
      const W = Math.max(width(cols.length), width(next.length));
      const row = cols.map((c, j) => j === i ? '*' : '|').join(' ');
      const lines = texts[k].replace(/\n$/, '').split('\n');
      o += row.padEnd(parents.length > 1 ? width(next.length) : width(cols.length)) + ' ' + lines[0] + '\n';
      const cont = (parents.length > 1 ? next : cols).map(() => '|').join(' ');
      if (parents.length > 1) {
        const ml = cols.map((c, j) => j < i ? '|' : j === i ? '|\\' : '\\').join(' ').replace(/\\ \\/g, '\\ \\');
        o += ml.padEnd(W) + ' ' + (lines[1] != null ? lines[1] : '').replace(/^$/, '') + '\n';
        lines.slice(2).forEach(l => { o += cont.padEnd(W) + (l ? ' ' + l : '') + '\n'; });
      } else lines.slice(1).forEach(l => { o += (parents.length ? next : cols).map(() => '|').join(' ').padEnd(width(cols.length)) + (l ? ' ' + l : '') + '\n'; });
      // collapse duplicate columns
      const seen = []; const dupAt = [];
      next.forEach((c, j) => { if (seen.indexOf(c) >= 0) dupAt.push(j); else seen.push(c); });
      if (dupAt.length) { o += next.map((c, j) => dupAt.includes(j) ? '/' : '|').join(' ').replace(/\| \//g, '|/').padEnd(W) + ' \n'; }
      cols = seen.filter(Boolean);
    });
    return o.replace(/ +\n/g, m => m.length > 2 ? m : m);
  }
  SUB.log = (sh, args, io) => {
    const repo = needRepo(sh);
    const [pre, post] = splitDashDash(args); args = pre;
    const oneline = removeFlags(args, '--oneline'); const graph = removeFlags(args, '--graph'); const all = removeFlags(args, '--all'); const decorate = removeFlags(args, '--decorate'); removeFlags(args, '--no-decorate'); const stat = removeFlags(args, '--stat'); const patchF = removeFlags(args, '-p', '--patch'); const first = removeFlags(args, '--first-parent'); const reverse = removeFlags(args, '--reverse'); const merges = removeFlags(args, '--merges'); const noMerges = removeFlags(args, '--no-merges');
    let n = takeOpt(args, '-n', '--max-count'); const nn = args.find(a => /^-\d+$/.test(a)); if (nn) { n = nn.slice(1); args.splice(args.indexOf(nn), 1); }
    let fmt = takeOpt(args, '--pretty', '--format'); const author = takeOpt(args, '--author'); const grepF = takeOpt(args, '--grep'); const since = takeOpt(args, '--since');
    let sepFmt = false; if (fmt && fmt.startsWith('format:')) { fmt = fmt.slice(7); sepFmt = true; } else if (fmt && fmt.startsWith('tformat:')) fmt = fmt.slice(8);
    if (fmt === 'oneline') { oneline || (fmt = null); }
    let starts = []; let exclude = null;
    for (const a of args) {
      const m = a.match(/^(.*)\.\.(.*)$/);
      if (m) { const x = repo.commitOf(m[1] || 'HEAD'), y = repo.commitOf(m[2] || 'HEAD'); if (!x || !y) fatal(`ambiguous argument '${a}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'`); exclude = x; starts.push(y); continue; }
      const s = repo.commitOf(a); if (!s) { if (repo.vfs.get(sh.vfs.norm(a, sh.cwd))) { (post || (args.paths = args.paths || [])).push(a); continue; } fatal(`ambiguous argument '${a}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'`); } starts.push(s);
    }
    const paths = (post || []).concat(args.paths || []);
    if (all) { starts.push(...repo.branches().map(x => x[1]), ...repo.remotes().map(x => x[1]), ...repo.tags().map(x => repo.peel(x[1]))); if (repo.head()) starts.push(repo.head()); }
    if (!starts.length) { const h = repo.head(); if (!h) { fatal(`your current branch '${repo.branch()}' does not have any commits yet`); } starts.push(h); }
    let list = walk(repo, starts, { exclude, first });
    const rp = pathsFromArgs(repo, sh, paths);
    if (rp.length) list = list.filter(s => { const c = repo.get(s); const pt = c.parents && c.parents[0] ? repo.commitTree(c.parents[0]) : {}; return diffMaps(repo, pt, repo.flatTree(c.tree), rp).length > 0; });
    if (author) list = list.filter(s => new RegExp(author, 'i').test(repo.get(s).author));
    if (grepF) list = list.filter(s => new RegExp(grepF).test(repo.get(s).message));
    if (merges) list = list.filter(s => (repo.get(s).parents || []).length > 1);
    if (noMerges) list = list.filter(s => (repo.get(s).parents || []).length < 2);
    if (graph) list = topoOrder(repo, list);
    if (n != null) list = list.slice(0, +n);
    if (reverse) list.reverse();
    const deco = decorate || (fmt && /%d|%D/.test(fmt)) ? decorations(repo) : null;
    let o = '';
    const texts = [];
    list.forEach((s, k) => {
      const c = repo.get(s);
      let body;
      if (oneline) body = repo.short(s) + (deco && deco.get(s) ? ' (' + deco.get(s).join(', ') + ')' : '') + ' ' + c.message.split('\n')[0] + '\n';
      else if (fmt != null) body = fmtPretty(repo, s, fmt, deco) + '\n';
      else {
        const a = identParts(c.author);
        body = (k > 0 && !graph ? '\n' : '') + 'commit ' + s + (deco && deco.get(s) ? ' (' + deco.get(s).join(', ') + ')' : '') + '\n' + ((c.parents || []).length > 1 ? 'Merge: ' + c.parents.map(p => repo.short(p)).join(' ') + '\n' : '') + 'Author: ' + a.name + ' <' + a.email + '>\nDate:   ' + fmtDate(a.epoch, a.tz) + '\n\n' + c.message.replace(/\n$/, '').split('\n').map(l => l ? '    ' + l : '').join('\n') + '\n';
      }
      if (stat || patchF) {
        const pt = c.parents && c.parents[0] ? repo.commitTree(c.parents[0]) : {};
        const ch = detectRenames(repo, diffMaps(repo, pt, repo.flatTree(c.tree)));
        if ((c.parents || []).length < 2) { if (stat) body += (oneline || fmt != null ? '' : '\n') + diffstat(repo, ch); if (patchF) body += (oneline || fmt != null ? '' : '\n') + patch(repo, diffMaps(repo, pt, repo.flatTree(c.tree))); }
      }
      if (graph) texts.push(body); else o += body;
    });
    if (graph) o = graphRender(repo, list, texts);
    if (sepFmt && !graph) o = o.replace(/\n$/, '');
    out(io, o); return 0;
  };

  SUB.show = (sh, args, io) => {
    const repo = needRepo(sh); const stat = removeFlags(args, '--stat'); const nameOnly = removeFlags(args, '--name-only'); const oneline = removeFlags(args, '--oneline');
    const spec = args[0] || 'HEAD';
    const cm = spec.match(/^([^:]*):(.+)$/);
    if (cm) { const c = repo.commitOf(cm[1] || 'HEAD'); if (!c) fatal(`invalid object name '${cm[1]}'.`); const t = repo.commitTree(c); const e = t[cm[2]]; if (!e) fatal(`path '${cm[2]}' does not exist in '${cm[1] || 'HEAD'}'`); out(io, repo.get(e.sha).data); return 0; }
    const raw = repo.resolve(spec); if (!raw) fatal(`ambiguous argument '${spec}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'`);
    let o = ''; let sha = raw; let obj = repo.get(sha);
    if (obj.type === 'tag') { const t = identParts(obj.tagger); o += 'tag ' + obj.tag + '\nTagger: ' + t.name + ' <' + t.email + '>\nDate:   ' + fmtDate(t.epoch, t.tz) + '\n\n' + obj.message + '\n'; sha = repo.peel(sha); obj = repo.get(sha); }
    if (obj.type === 'blob') { out(io, obj.data); return 0; }
    if (obj.type === 'tree') { out(io, 'tree ' + spec + '\n\n' + obj.entries.map(e => e.name + (e.mode === '40000' ? '/' : '') + '\n').join('')); return 0; }
    const c = obj; const a = identParts(c.author);
    if (oneline) o += repo.short(sha) + ' ' + c.message.split('\n')[0] + '\n';
    else o += 'commit ' + sha + '\n' + ((c.parents || []).length > 1 ? 'Merge: ' + c.parents.map(p => repo.short(p)).join(' ') + '\n' : '') + 'Author: ' + a.name + ' <' + a.email + '>\nDate:   ' + fmtDate(a.epoch, a.tz) + '\n\n' + c.message.replace(/\n$/, '').split('\n').map(l => l ? '    ' + l : '').join('\n') + '\n';
    if ((c.parents || []).length < 2) {
      const pt = c.parents && c.parents[0] ? repo.commitTree(c.parents[0]) : {}; const ch = diffMaps(repo, pt, repo.flatTree(c.tree));
      if (stat) o += (oneline ? '' : '\n') + diffstat(repo, detectRenames(repo, ch));
      else if (nameOnly) o += ch.map(x => x.p + '\n').join('');
      else if (ch.length) o += (oneline ? '' : '\n') + patch(repo, ch);
    }
    out(io, o); return 0;
  };

  SUB.diff = (sh, args, io) => {
    const repo = needRepo(sh);
    const [pre, post] = splitDashDash(args); args = pre;
    const staged = removeFlags(args, '--staged', '--cached'); const stat = removeFlags(args, '--stat'); const nameOnly = removeFlags(args, '--name-only'); const nameStatus = removeFlags(args, '--name-status'); const quiet = removeFlags(args, '--quiet', '--exit-code');
    const revs = [], paths = (post || []).slice();
    for (const a of args) { const m = a.match(/^(.+)\.\.(.+)$/); if (m) { revs.push(m[1], m[2]); continue; } if (repo.commitOf(a)) revs.push(a); else if (!post) paths.push(a); else fatal(`bad revision '${a}'`); }
    const rp = pathsFromArgs(repo, sh, paths);
    const ix = repo.index();
    const wtMap = () => { const W = repo.wtFiles(); const m = {}; for (const p of Object.keys(ix.e)) { const w = W[p]; if (w) m[p] = { sha: repo.hashObj('blob', { data: w.c }), mode: repo.modeOf(w), data: w.c }; } return m; };
    let A, B;
    if (revs.length === 2) { A = repo.commitTree(repo.commitOf(revs[0])); B = repo.commitTree(repo.commitOf(revs[1])); }
    else if (revs.length === 1) { A = repo.commitTree(repo.commitOf(revs[0])); B = staged ? ix.e : (() => { const W = repo.wtFiles(); const m = {}; for (const p of new Set([...Object.keys(ix.e), ...Object.keys(A)])) { const w = W[p]; if (w && (ix.e[p] || A[p])) m[p] = { sha: repo.hashObj('blob', { data: w.c }), mode: repo.modeOf(w), data: w.c }; } return m; })(); }
    else if (staged) { A = repo.head() ? repo.commitTree(repo.head()) : {}; B = ix.e; }
    else { A = ix.e; B = wtMap(); }
    let cc = '';
    if (!revs.length && !staged && Object.keys(ix.u).length) {
      for (const p of Object.keys(ix.u).sort(cmpB)) { if (rp.length && !rp.some(x => p === x || x === '.' || p.startsWith(x + '/'))) continue; const u = ix.u[p]; const w = repo.vfs.get(repo.abs(p)); if (!u.ours || !u.theirs || !w) continue; cc += combinedDiff(repo, p, u, w.c); }
    }
    const ch = diffMaps(repo, A, B, rp);
    if (quiet) return ch.length ? 1 : 0;
    if (cc) { out(io, cc + patch(repo, ch)); return 0; }
    if (stat) { out(io, diffstat(repo, ch)); return 0; }
    if (nameOnly) { out(io, ch.map(c => c.p + '\n').join('')); return 0; }
    if (nameStatus) { out(io, ch.map(c => (!c.a ? 'A' : !c.b ? 'D' : 'M') + '\t' + c.p + '\n').join('')); return 0; }
    out(io, patch(repo, ch)); return 0;
  };

  function combinedDiff(repo, p, u, result) {
    const R = splitLines(result).lines; const P = [splitLines(repo.get(u.ours).data).lines, splitLines(repo.get(u.theirs).data).lines];
    const marks = P.map(pl => { const m = new Array(R.length).fill('+'); for (const o of myers(pl, R)) if (o[0] === '=') m[o[2]] = ' '; return m; });
    const changed = R.map((l, k) => marks[0][k] === '+' || marks[1][k] === '+');
    let o = `diff --cc ${p}\nindex ${u.ours.slice(0, 7)},${u.theirs.slice(0, 7)}..0000000\n--- a/${p}\n+++ b/${p}\n`;
    // one hunk spanning all changes with 3 lines of context
    const first = changed.indexOf(true), last = changed.lastIndexOf(true); if (first < 0) return '';
    const s0 = Math.max(0, first - 3), e0 = Math.min(R.length - 1, last + 3);
    const pr = (pm) => { let st = 0, n = 0; for (let k = 0; k < s0; k++) if (pm[k] === ' ') st++; for (let k = s0; k <= e0; k++) if (pm[k] === ' ') n++; return (st + 1) + ',' + n; };
    o += `@@@ -${pr(marks[0])} -${pr(marks[1])} +${s0 + 1},${e0 - s0 + 1} @@@\n`;
    for (let k = s0; k <= e0; k++) o += marks[0][k] + marks[1][k] + R[k] + '\n';
    return o;
  }
  SUB.branch = (sh, args, io) => {
    const repo = needRepo(sh);
    const del = removeFlags(args, '-d', '--delete'); const DEL = removeFlags(args, '-D'); const mv = removeFlags(args, '-m', '--move'); const verbose = removeFlags(args, '-v', '-vv', '--verbose'); const allF = removeFlags(args, '-a', '--all'); const remoteF = removeFlags(args, '-r', '--remotes'); const showCur = removeFlags(args, '--show-current'); const merged = removeFlags(args, '--merged');
    const cur = repo.branch();
    if (showCur) { if (cur) out(io, cur + '\n'); return 0; }
    if (del || DEL) {
      let st = 0;
      for (const b of args) {
        const sha = repo.ref('refs/heads/' + b);
        if (!sha) { err(io, `error: branch '${b}' not found\n`); st = 1; continue; }
        if (b === cur) { err(io, `error: cannot delete branch '${b}' used by worktree at '${repo.wd}'\n`); st = 1; continue; }
        if (!DEL) {
          const up = repo.cfgCase('branch.' + b + '.merge'); const upSha = up ? repo.ref('refs/remotes/' + repo.cfgCase('branch.' + b + '.remote') + '/' + up.replace('refs/heads/', '')) : null;
          const target = upSha || repo.head();
          if (!repo.isAncestor(sha, target)) { err(io, `error: the branch '${b}' is not fully merged.\nIf you are sure you want to delete it, run 'git branch -D ${b}'\n`); st = 1; continue; }
        }
        repo.del('refs/heads/' + b); repo.del('logs/refs/heads/' + b);
        out(io, `Deleted branch ${b} (was ${repo.short(sha)}).\n`);
      }
      return st;
    }
    if (mv) {
      const [a, b] = args.length === 1 ? [cur, args[0]] : args; const sha = repo.ref('refs/heads/' + a); if (!sha) fatal(`no branch named '${a}'`);
      if (repo.ref('refs/heads/' + b)) fatal(`a branch named '${b}' already exists`);
      repo.write('refs/heads/' + b, sha + '\n'); repo.del('refs/heads/' + a); if (a === cur) repo.write('HEAD', 'ref: refs/heads/' + b + '\n');
      return 0;
    }
    if (args.length) {
      const name = args[0]; const start = args[1] || 'HEAD';
      if (!/^[A-Za-z0-9._\/-]+$/.test(name) || name.startsWith('-') || name.endsWith('/') || name.includes('..')) fatal(`'${name}' is not a valid branch name`);
      if (repo.ref('refs/heads/' + name)) fatal(`a branch named '${name}' already exists`);
      const sha = repo.commitOf(start); if (!sha) fatal(start === 'HEAD' ? `not a valid object name: '${cur || 'HEAD'}'` : `not a valid object name: '${start}'`);
      repo.setRef('refs/heads/' + name, sha, 'branch: Created from ' + start, null);
      return 0;
    }
    let o = '';
    const list = repo.branches();
    const detached = !cur && repo.head();
    if (!remoteF) {
      if (detached) o += '* (HEAD detached at ' + repo.short(repo.head()) + ')\n';
      const nameW = Math.max(0, ...list.map(([n]) => n.length));
      for (const [n, s] of list) {
        if (merged && !repo.isAncestor(s, repo.head())) continue;
        let line = (n === cur ? '* ' : '  ') + (verbose ? n.padEnd(nameW) + ' ' + repo.short(s) + ' ' + (() => { const up = repo.cfgCase('branch.' + n + '.merge'); if (!up) return ''; const rem = repo.cfgCase('branch.' + n + '.remote'); const t = rem + '/' + up.replace('refs/heads/', ''); const us = repo.ref('refs/remotes/' + t); if (!us) return '[' + t + ': gone] '; const A = repo.ancestors(s), B = repo.ancestors(us); const ah = [...A].filter(x => !B.has(x)).length, bh = [...B].filter(x => !A.has(x)).length; return '[' + t + (ah || bh ? ': ' + [ah ? 'ahead ' + ah : '', bh ? 'behind ' + bh : ''].filter(Boolean).join(', ') : '') + '] '; })() + repo.subject(s) : n);
        o += line + '\n';
      }
    }
    if (allF || remoteF) { for (const [n, s] of repo.remotes()) o += '  ' + (allF ? 'remotes/' : '') + n + (s.startsWith('ref: ') ? ' -> ' + s.slice(5).replace('refs/remotes/', '') : '') + '\n'; }
    out(io, o); return 0;
  };

  function switchTo(repo, sh, io, target, opts) {
    // target: branch name or commit; opts: {create, detach, force}
    const cur = repo.branch(); const headSha = repo.head();
    let sha, newRef = null, created = false, tracking = null;
    if (opts.create) {
      if (repo.ref('refs/heads/' + target)) fatal(`a branch named '${target}' already exists`);
      sha = opts.start ? repo.commitOf(opts.start) : headSha; if (opts.start && !sha) fatal(`invalid reference: ${opts.start}`);
      newRef = 'refs/heads/' + target; created = true;
      if (opts.start && repo.ref('refs/remotes/' + opts.start)) tracking = opts.start;
    } else if (repo.ref('refs/heads/' + target) && !opts.detach) { sha = repo.ref('refs/heads/' + target); newRef = 'refs/heads/' + target; }
    else if (!opts.detach && !opts.isCheckout && !repo.commitOf(target) || (!opts.detach && repo.remotes().filter(([n]) => n.split('/').slice(1).join('/') === target).length === 1 && !repo.ref('refs/heads/' + target))) {
      const rem = repo.remotes().filter(([n]) => n.split('/').slice(1).join('/') === target);
      if (rem.length === 1) { sha = rem[0][1]; newRef = 'refs/heads/' + target; created = true; tracking = rem[0][0]; }
      else if (opts.isSwitch) fatal(`invalid reference: ${target}`);
      else { sha = repo.commitOf(target); if (!sha) { err(io, `error: pathspec '${target}' did not match any file(s) known to git\n`); return 1; } }
    } else {
      sha = repo.commitOf(target); if (!sha) { if (opts.isSwitch) fatal(`invalid reference: ${target}`); err(io, `error: pathspec '${target}' did not match any file(s) known to git\n`); return 1; }
      if (opts.isSwitch && !opts.detach) { err(io, `fatal: a branch is expected, got commit '${target}'\nhint: If you want to detach HEAD at the commit, try again with the --detach option.\n`); return 128; }
    }
    const fromMap = headSha ? repo.commitTree(headSha) : {}; const toMap = sha ? repo.commitTree(sha) : {};
    if (newRef && repo.headRef() === newRef && !created) { err(io, `Already on '${target}'\n`); const tr = trackingInfo(repo); if (tr && !tr.gone) out(io, tr.ahead || tr.behind ? '' : `Your branch is up to date with '${tr.up}'.\n`); return 0; }
    const ow = wouldOverwrite(repo, fromMap, toMap);
    if (ow.bad.length && !opts.force) { err(io, 'error: Your local changes to the following files would be overwritten by checkout:\n' + ow.bad.map(p => '\t' + p + '\n').join('') + 'Please commit your changes or stash them before you switch branches.\nAborting\n'); return 1; }
    if (ow.untrackedHit.length && !opts.force) { err(io, 'error: The following untracked working tree files would be overwritten by checkout:\n' + ow.untrackedHit.map(p => '\t' + p + '\n').join('') + 'Please move or remove them before you switch branches.\nAborting\n'); return 1; }
    // keep local changes
    const s = computeStatus(repo); const localIdx = {}; for (const [k, p] of s.staged) localIdx[p] = s.I[p] || null;
    const dirtyW = new Set(s.unstaged.map(x => x[1]));
    const carried = [];
    for (const p of Object.keys(fromMap)) if (!toMap[p] && !dirtyW.has(p) && !(p in localIdx)) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; pruneDirs(repo, p); }
    for (const [p, e] of Object.entries(toMap)) { if (dirtyW.has(p) || p in localIdx) continue; const f = fromMap[p]; if (f && f.sha === e.sha && f.mode === e.mode) continue; repo.vfs.write(repo.abs(p), repo.get(e.sha).data); repo.vfs.get(repo.abs(p)).mode = e.mode === '100755' ? 0o755 : 0o644; }
    const ix = { e: {}, u: {} }; for (const [p, e] of Object.entries(toMap)) ix.e[p] = { sha: e.sha, mode: e.mode };
    for (const [p, e] of Object.entries(localIdx)) { if (e) ix.e[p] = e; else delete ix.e[p]; }
    repo.saveIndex(ix);
    const fromName = cur || repo.short(headSha);
    if (created) { repo.setRef(newRef, sha, 'branch: Created from ' + (opts.start || 'HEAD'), null); }
    if (newRef) { repo.write('HEAD', 'ref: ' + newRef + '\n'); repo.log('HEAD', headSha, sha, 'checkout: moving from ' + fromName + ' to ' + target); }
    else { repo.write('HEAD', sha + '\n'); repo.log('HEAD', headSha, sha, 'checkout: moving from ' + fromName + ' to ' + target); }
    const after = computeStatus(repo); const flags = new Map();
    for (const [k, p] of after.staged) flags.set(p, k === 'R' ? 'A' : k); for (const [k, p] of after.unstaged) if (!flags.has(p)) flags.set(p, k);
    if (tracking) { const [rem, ...rb] = tracking.split('/'); repo.setCfg('branch.' + target + '.remote', rem); repo.setCfg('branch.' + target + '.merge', 'refs/heads/' + rb.join('/')); }
    let o = ''; if (sha !== headSha) for (const p of [...flags.keys()].sort(cmpB)) o += flags.get(p) + '\t' + p + '\n';
    out(io, o);
    const trackMsg = tracking ? `branch '${target}' set up to track '${tracking}'.\n` : '';
    if (!newRef) {
      if (!cur || opts.quietDetach) err(io, `Previous HEAD position was ${repo.short(headSha)} ${repo.subject(headSha)}\nHEAD is now at ${repo.short(sha)} ${repo.subject(sha)}\n`);
      else err(io, `Note: switching to '${target}'.\n\nYou are in 'detached HEAD' state. You can look around, make experimental\nchanges and commit them, and you can discard any commits you make in this\nstate without impacting any branches by switching back to a branch.\n\nIf you want to create a new branch to retain commits you create, you may\ndo so (now or later) by using -c with the switch command. Example:\n\n  git switch -c <new-branch-name>\n\nOr undo this operation with:\n\n  git switch -\n\nTurn off this advice by setting config variable advice.detachedHead to false\n\nHEAD is now at ${repo.short(sha)} ${repo.subject(sha)}\n`);
    } else {
      if (!cur && headSha && headSha !== sha) err(io, `Previous HEAD position was ${repo.short(headSha)} ${repo.subject(headSha)}\n`);
      err(io, created ? `Switched to a new branch '${target}'\n` : `Switched to branch '${target}'\n`); if (trackMsg) out(io, trackMsg);
      const tr = trackingInfo(repo); if (tr && !tr.gone && !created) { if (!tr.ahead && !tr.behind) out(io, `Your branch is up to date with '${tr.up}'.\n`); else if (tr.ahead && !tr.behind) out(io, `Your branch is ahead of '${tr.up}' by ${tr.ahead} commit${tr.ahead > 1 ? 's' : ''}.\n  (use "git push" to publish your local commits)\n`); else if (!tr.ahead && tr.behind) out(io, `Your branch is behind '${tr.up}' by ${tr.behind} commit${tr.behind > 1 ? 's' : ''}, and can be fast-forwarded.\n  (use "git pull" to update your local branch)\n`); }
    }
    return 0;
  }
  function prevBranch(repo) { const lg = (repo.read('logs/HEAD') || '').split('\n').filter(Boolean).reverse(); for (const l of lg) { const m = l.match(/\tcheckout: moving from (.+) to (.+)$/); if (m) return m[1]; } return null; }
  SUB.switch = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'qcCdf'); if (removeFlags(args, '-q', '--quiet')) io = { in: io.in, fds: { 1: S.nullSink, 2: S.nullSink } }; const c = takeOpt(args, '-c', '--create'); const C = takeOpt(args, '-C'); const detach = removeFlags(args, '--detach', '-d'); const force = removeFlags(args, '-f', '--force', '--discard-changes');
    if (c || C) return switchTo(repo, sh, io, c || C, { create: true, start: args[0], isSwitch: true, force });
    let t = args[0]; if (!t) fatal('missing branch or commit argument'); if (t === '-') { t = prevBranch(repo); if (!t) fatal('invalid reference: @{-1}'); }
    return switchTo(repo, sh, io, t, { detach, isSwitch: true, force });
  };
  SUB.checkout = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'qbBf'); if (removeFlags(args, '-q', '--quiet')) io = { in: io.in, fds: { 1: S.nullSink, 2: S.nullSink } }; const b = takeOpt(args, '-b'); const B = takeOpt(args, '-B'); const force = removeFlags(args, '-f', '--force'); removeFlags(args, '-q');
    const [pre, post] = splitDashDash(args);
    if (b || B) return switchTo(repo, sh, io, b || B, { create: true, start: pre[0], isCheckout: true, force });
    if (post || (pre.length && !repo.commitOf(pre[0]) && !repo.ref('refs/heads/' + pre[0]) && !repo.remotes().some(([n]) => n.split('/').slice(1).join('/') === pre[0]) && pre[0] !== '-')) {
      // restore files from index (or from a commit given before --)
      const src = post && pre.length ? repo.commitOf(pre[0]) : null; const files = pathsFromArgs(repo, sh, post || pre);
      const ix = repo.index(); const map = src ? repo.commitTree(src) : ix.e;
      for (const f of files) {
        const hits = Object.keys(map).filter(p => p === f || f === '.' || p.startsWith(f.replace(/\/$/, '') + '/'));
        if (!hits.length) { err(io, `error: pathspec '${f}' did not match any file(s) known to git\n`); return 1; }
        for (const p of hits) { const e = map[p]; repo.vfs.write(repo.abs(p), repo.get(e.sha).data); repo.vfs.get(repo.abs(p)).mode = e.mode === '100755' ? 0o755 : 0o644; if (src) ix.e[p] = { sha: e.sha, mode: e.mode }; }
      }
      repo.saveIndex(ix);
      const n = files.reduce((t, f) => t + Object.keys(map).filter(p => p === f || f === '.' || p.startsWith(f.replace(/\/$/, '') + '/')).length, 0);
      return 0;
    }
    let t = pre[0]; if (!t) return 0; if (t === '-') t = prevBranch(repo);
    return switchTo(repo, sh, io, t, { isCheckout: true, force });
  };

  SUB.restore = (sh, args, io) => {
    const repo = needRepo(sh); const staged = removeFlags(args, '--staged', '-S'); const wt = removeFlags(args, '--worktree', '-W'); const src = takeOpt(args, '--source', '-s');
    const files = pathsFromArgs(repo, sh, args.filter(a => a !== '--')); if (!files.length) fatal('you must specify path(s) to restore');
    const ix = repo.index(); const head = repo.head(); const H = head ? repo.commitTree(head) : {};
    const srcMap = src ? repo.commitTree(repo.commitOf(src)) : null;
    for (const f of files) {
      const match = p => p === f || f === '.' || p.startsWith(f.replace(/\/$/, '') + '/');
      if (staged) {
        const keys = new Set([...Object.keys(ix.e), ...Object.keys(H)].filter(match)); if (!keys.size) { err(io, `error: pathspec '${f}' did not match any file(s) known to git\n`); return 1; }
        const base = srcMap || H; for (const p of keys) { if (base[p]) ix.e[p] = { sha: base[p].sha, mode: base[p].mode }; else delete ix.e[p]; }
      }
      if (!staged || wt) {
        const base = srcMap || (staged ? H : ix.e); const keys = Object.keys(base).filter(match);
        if (!keys.length) { err(io, `error: pathspec '${f}' did not match any file(s) known to git\n`); return 1; }
        for (const p of keys) { const e = base[p]; repo.vfs.write(repo.abs(p), repo.get(e.sha).data); repo.vfs.get(repo.abs(p)).mode = e.mode === '100755' ? 0o755 : 0o644; }
      }
    }
    repo.saveIndex(ix); return 0;
  };

  SUB.reset = (sh, args, io) => {
    const repo = needRepo(sh); const hard = removeFlags(args, '--hard'); const soft = removeFlags(args, '--soft'); removeFlags(args, '--mixed'); const q = removeFlags(args, '-q', '--quiet');
    const [pre, post] = splitDashDash(args);
    let target = 'HEAD', files = post || [];
    if (pre.length) { if (repo.commitOf(pre[0])) { target = pre[0]; files = files.concat(pre.slice(1)); } else files = files.concat(pre); }
    const head = repo.head(); const ix = repo.index();
    if (files.length) {
      const T = repo.commitOf(target) ? repo.commitTree(repo.commitOf(target)) : {};
      for (const f of pathsFromArgs(repo, sh, files)) { const match = p => p === f || f === '.' || p.startsWith(f.replace(/\/$/, '') + '/'); for (const p of new Set([...Object.keys(ix.e), ...Object.keys(T)])) if (match(p)) { if (T[p]) ix.e[p] = { sha: T[p].sha, mode: T[p].mode }; else delete ix.e[p]; } }
      repo.saveIndex(ix);
      const st = computeStatus(repo); if (st.unstaged.length && !q) out(io, 'Unstaged changes after reset:\n' + st.unstaged.map(x => x[0] + '\t' + x[1] + '\n').join(''));
      return 0;
    }
    const sha = repo.commitOf(target); if (!sha) fatal(`ambiguous argument '${target}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'`);
    const fromMap = head ? repo.commitTree(head) : {}; const toMap = repo.commitTree(sha);
    if (head) repo.write('ORIG_HEAD', head + '\n');
    repo.setHead(sha, 'reset: moving to ' + target);
    if (hard) {
      const W = repo.wtFiles(); const all = { ...ix.e };
      for (const p of Object.keys(all)) if (!toMap[p]) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; pruneDirs(repo, p); }
      for (const p of Object.keys(ix.u)) if (!toMap[p]) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; }
      for (const [p, e] of Object.entries(toMap)) { repo.vfs.write(repo.abs(p), repo.get(e.sha).data); repo.vfs.get(repo.abs(p)).mode = e.mode === '100755' ? 0o755 : 0o644; }
      const nix = { e: {}, u: {} }; for (const [p, e] of Object.entries(toMap)) nix.e[p] = { sha: e.sha, mode: e.mode }; repo.saveIndex(nix);
      repo.del('MERGE_HEAD'); repo.del('MERGE_MSG');
      if (!q) out(io, `HEAD is now at ${repo.short(sha)} ${repo.subject(sha)}\n`);
    } else if (!soft) {
      const nix = { e: {}, u: {} }; for (const [p, e] of Object.entries(toMap)) nix.e[p] = { sha: e.sha, mode: e.mode }; repo.saveIndex(nix);
      const st = computeStatus(repo); if (st.unstaged.length && !q) out(io, 'Unstaged changes after reset:\n' + st.unstaged.map(x => x[0] + '\t' + x[1] + '\n').join(''));
    }
    return 0;
  };

  // ---------- merge ----------
  function doMerge(repo, sh, io, theirSpec, opts) {
    const head = repo.head(); const theirs = repo.commitOf(theirSpec);
    if (!theirs) { fatal(`${theirSpec} - not something we can merge`); }
    if (repo.read('MERGE_HEAD')) { err(io, 'error: Merging is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use \'git add/rm <file>\'\nhint: as appropriate to mark resolution and make a commit.\nfatal: Exiting because of an unresolved conflict.\n'); return 128; }
    const cur = repo.branch();
    if (repo.isAncestor(theirs, head)) { out(io, 'Already up to date.\n'); return 0; }
    const fromMap = repo.commitTree(head); const tMap = repo.commitTree(theirs);
    const base = repo.mergeBase(head, theirs);
    const label = opts.label || (repo.ref('refs/heads/' + theirSpec) ? `branch '${theirSpec}'` : repo.ref('refs/remotes/' + theirSpec) ? `remote-tracking branch '${theirSpec}'` : repo.ref('refs/tags/' + theirSpec) ? `tag '${theirSpec}'` : `commit '${theirSpec}'`);
    const msg = opts.message || ('Merge ' + label + (cur && cur !== 'main' && cur !== 'master' ? ' into ' + cur : '') + '\n');
    if (base === head && !opts.noff) {
      const ow = wouldOverwrite(repo, fromMap, tMap); if (ow.bad.length) { err(io, 'error: Your local changes to the following files would be overwritten by merge:\n' + ow.bad.map(p => '\t' + p + '\n').join('') + 'Please commit your changes or stash them before you merge.\nAborting\n'); return 1; }
      out(io, `Updating ${repo.short(head)}..${repo.short(theirs)}\nFast-forward\n`);
      checkoutTree(repo, fromMap, tMap);
      repo.write('ORIG_HEAD', head + '\n');
      repo.setHead(theirs, (opts.reflog || 'merge ' + theirSpec) + ': Fast-forward');
      out(io, diffstat(repo, detectRenames(repo, diffMaps(repo, fromMap, tMap)), true));
      return 0;
    }
    if (opts.ffOnly) { err(io, 'fatal: Not possible to fast-forward, aborting.\n'); return 128; }
    const bMap = base ? repo.commitTree(base) : {};
    const ow = wouldOverwrite(repo, fromMap, fromMap); if (ow.bad.length) { const touched = ow.bad.filter(p => (tMap[p] || {}).sha !== (bMap[p] || {}).sha); if (touched.length) { err(io, 'error: Your local changes to the following files would be overwritten by merge:\n' + touched.map(p => '\t' + p + '\n').join('') + 'Please commit your changes or stash them before you merge.\nAborting\n'); return 1; } }
    const result = {}; const conflicts = []; const auto = [];
    const paths = [...new Set([...Object.keys(bMap), ...Object.keys(fromMap), ...Object.keys(tMap)])].sort(cmpB);
    const ix = { e: {}, u: {} }; const writes = {};
    for (const p of paths) {
      const b = bMap[p], o = fromMap[p], t = tMap[p]; const same = (x, y) => (!x && !y) || (x && y && x.sha === y.sha && x.mode === y.mode);
      if (same(o, t)) { if (o) result[p] = o; continue; }
      if (same(b, o)) { if (t) { result[p] = t; writes[p] = t; } else writes[p] = null; continue; }
      if (same(b, t)) { if (o) result[p] = o; continue; }
      // both changed
      if (o && t && b) {
        auto.push(p);
        const m = merge3(repo.get(b.sha).data, repo.get(o.sha).data, repo.get(t.sha).data, ['HEAD', theirSpec]);
        if (m.conflicts) { conflicts.push(['content', p]); ix.u[p] = { base: b.sha, ours: o.sha, theirs: t.sha }; writes[p] = { data: m.text, mode: o.mode }; }
        else { const sha = repo.blob(m.text); result[p] = { sha, mode: o.mode }; writes[p] = { sha, mode: o.mode, data: m.text }; }
      } else if (o && t && !b) {
        auto.push(p);
        const m = merge3('', repo.get(o.sha).data, repo.get(t.sha).data, ['HEAD', theirSpec]);
        conflicts.push(['add/add', p]); ix.u[p] = { ours: o.sha, theirs: t.sha }; writes[p] = { data: m.text, mode: o.mode };
      } else { conflicts.push([!o ? 'modify/delete-ours' : 'modify/delete-theirs', p]); ix.u[p] = { base: b && b.sha, ours: o && o.sha, theirs: t && t.sha }; if (t && !o) writes[p] = t; }
    }
    for (const [p, w] of Object.entries(writes)) {
      if (w === null) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; pruneDirs(repo, p); continue; }
      repo.vfs.write(repo.abs(p), w.data != null ? w.data : repo.get(w.sha).data); repo.vfs.get(repo.abs(p)).mode = w.mode === '100755' ? 0o755 : 0o644;
    }
    for (const [p, e] of Object.entries(result)) ix.e[p] = { sha: e.sha, mode: e.mode };
    for (const p of Object.keys(ix.u)) delete ix.e[p];
    repo.saveIndex(ix);
    let o = '';
    for (const p of auto) o += 'Auto-merging ' + p + '\n';
    if (conflicts.length) {
      for (const [k, p] of conflicts) { if (k === 'content') o += 'CONFLICT (content): Merge conflict in ' + p + '\n'; else if (k === 'add/add') o += 'CONFLICT (add/add): Merge conflict in ' + p + '\n'; else if (k === 'modify/delete-theirs') o += `CONFLICT (modify/delete): ${p} deleted in ${theirSpec} and modified in HEAD.  Version HEAD of ${p} left in tree.\n`; else o += `CONFLICT (modify/delete): ${p} deleted in HEAD and modified in ${theirSpec}.  Version ${theirSpec} of ${p} left in tree.\n`; }
      o += 'Automatic merge failed; fix conflicts and then commit the result.\n';
      repo.write('MERGE_HEAD', theirs + '\n'); repo.write('MERGE_MSG', msg + '\n# Conflicts:\n' + conflicts.map(c => '#\t' + c[1] + '\n').join('')); repo.write('ORIG_HEAD', head + '\n');
      out(io, o); return 1;
    }
    if (opts.noCommit) { repo.write('MERGE_HEAD', theirs + '\n'); repo.write('MERGE_MSG', msg); out(io, o + 'Automatic merge went well; stopped before committing as requested\n'); return 0; }
    const tree = repo.treeFromMap(ix.e);
    const sha = makeCommit(repo, tree, [head, theirs], cleanMsg(msg));
    repo.write('ORIG_HEAD', head + '\n');
    repo.setHead(sha, (opts.reflog || 'merge ' + theirSpec) + ": Merge made by the 'ort' strategy.");
    o += "Merge made by the 'ort' strategy.\n" + diffstat(repo, detectRenames(repo, diffMaps(repo, fromMap, repo.flatTree(tree))), true);
    out(io, o); return 0;
  }
  SUB.merge = (sh, args, io) => {
    const repo = needRepo(sh);
    if (removeFlags(args, '--abort')) { const orig = repo.read('ORIG_HEAD'); if (!repo.read('MERGE_HEAD')) fatal('There is no merge to abort (MERGE_HEAD missing).'); const head = repo.head(); checkoutTree(repo, { ...repo.index().e, ...Object.fromEntries(Object.keys(repo.index().u).map(p => [p, {}])) }, repo.commitTree(head), true); repo.del('MERGE_HEAD'); repo.del('MERGE_MSG'); return 0; }
    if (removeFlags(args, '--continue')) return SUB.commit(sh, [], io);
    const noff = removeFlags(args, '--no-ff'); const ffOnly = removeFlags(args, '--ff-only'); removeFlags(args, '--no-edit', '--ff'); const noCommit = removeFlags(args, '--no-commit');
    const m = takeOpt(args, '-m'); const quiet = removeFlags(args, '-q', '--quiet');
    if (!args.length) fatal('No remote for the current branch.');
    if (!quiet) return doMerge(repo, sh, io, args[0], { noff, ffOnly, noCommit, message: m ? m + '\n' : null });
    const buf = S.bufSink(); const st = doMerge(repo, sh, { in: io.in, fds: { 1: buf, 2: io.fds[2] } }, args[0], { noff, ffOnly, noCommit, message: m ? m + '\n' : null });
    if (st !== 0) out(io, buf.buf); return st;
  };

  // ---------- revert / cherry-pick ----------
  function applyCommit(repo, sh, io, sha, kind) {
    const c = repo.get(sha); const head = repo.head();
    const parent = c.parents[0]; const pMap = parent ? repo.commitTree(parent) : {}; const cMap = repo.flatTree(c.tree); const hMap = repo.commitTree(head);
    const [bMap, tMap] = kind === 'revert' ? [cMap, pMap] : [pMap, cMap];
    const result = { ...hMap }; const conflicts = []; const ix = { e: {}, u: {} };
    for (const p of new Set([...Object.keys(bMap), ...Object.keys(tMap)])) {
      const b = bMap[p], t = tMap[p], o = hMap[p]; const same = (x, y) => (!x && !y) || (x && y && x.sha === y.sha);
      if (same(b, t)) continue;
      if (same(b, o)) { if (t) result[p] = t; else delete result[p]; continue; }
      if (same(o, t)) continue;
      if (o && t && b) { const m = merge3(repo.get(b.sha).data, repo.get(o.sha).data, repo.get(t.sha).data, ['HEAD', repo.short(sha) + ' (' + repo.subject(sha) + ')']); if (m.conflicts) { conflicts.push(p); repo.vfs.write(repo.abs(p), m.text); ix.u[p] = {}; } else result[p] = { sha: repo.blob(m.text), mode: o.mode }; }
      else conflicts.push(p);
    }
    for (const p of Object.keys(hMap)) if (!result[p]) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; }
    for (const [p, e] of Object.entries(result)) { if (ix.u[p]) continue; if (!hMap[p] || hMap[p].sha !== e.sha) { repo.vfs.write(repo.abs(p), repo.get(e.sha).data); repo.vfs.get(repo.abs(p)).mode = e.mode === '100755' ? 0o755 : 0o644; } ix.e[p] = e; }
    return { result, conflicts, ix, hMap };
  }
  SUB.revert = (sh, args, io) => {
    const repo = needRepo(sh); removeFlags(args, '--no-edit', '-n'); const sha = repo.commitOf(args[0] || 'HEAD'); if (!sha) fatal(`bad revision '${args[0]}'`);
    const c = repo.get(sha); const r = applyCommit(repo, sh, io, sha, 'revert'); repo.saveIndex(r.ix);
    const subj = c.message.split('\n')[0];
    if (r.conflicts.length) { err(io, `error: could not revert ${repo.short(sha)}... ${subj}\nhint: After resolving the conflicts, mark them with\nhint: "git add/rm <pathspec>", then run\nhint: "git revert --continue".\nhint: You can instead skip this commit with "git revert --skip".\nhint: To abort and get back to the state before "git revert",\nhint: run "git revert --abort".\n`); return 1; }
    const msg = `Revert "${subj}"\n\nThis reverts commit ${sha}.\n`;
    const head = repo.head(); const tree = repo.treeFromMap(r.ix.e); const nsha = makeCommit(repo, tree, [head], msg);
    repo.setHead(nsha, 'revert: ' + msg.split('\n')[0]);
    const ad = identParts(repo.get(nsha).author);
    out(io, `[${repo.branch() || 'detached HEAD'} ${repo.short(nsha)}] Revert "${subj}"\n Date: ${fmtDate(ad.epoch, ad.tz)}\n` + commitSummary(repo, r.hMap, repo.flatTree(tree)));
    return 0;
  };
  SUB['cherry-pick'] = (sh, args, io) => {
    const repo = needRepo(sh); let st = 0;
    for (const spec of args) {
      const sha = repo.commitOf(spec); if (!sha) fatal(`bad revision '${spec}'`);
      const c = repo.get(sha); const r = applyCommit(repo, sh, io, sha, 'pick'); repo.saveIndex(r.ix);
      if (r.conflicts.length) { err(io, `error: could not apply ${repo.short(sha)}... ${repo.subject(sha)}\nhint: After resolving the conflicts, mark them with\nhint: "git add/rm <pathspec>", then run\nhint: "git cherry-pick --continue".\nhint: You can instead skip this commit with "git cherry-pick --skip".\nhint: To abort and get back to the state before "git cherry-pick",\nhint: run "git cherry-pick --abort".\n`); return 1; }
      const head = repo.head(); const tree = repo.treeFromMap(r.ix.e);
      const nsha = repo.put('commit', { tree, parents: [head], author: c.author, committer: repo.ident('committer'), message: c.message });
      repo.setHead(nsha, 'cherry-pick: ' + repo.subject(sha));
      const a = identParts(c.author);
      out(io, `[${repo.branch() || 'detached HEAD'} ${repo.short(nsha)}] ${repo.subject(sha)}\n Date: ${fmtDate(a.epoch, a.tz)}\n` + commitSummary(repo, r.hMap, repo.flatTree(tree)));
    }
    return st;
  };
  SUB.rebase = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'q'); const rq = removeFlags(args, '-q', '--quiet'); const upstream = args[0]; const up = repo.commitOf(upstream); if (!up) fatal(`invalid upstream '${upstream}'`);
    const head = repo.head(); const br = repo.branch();
    const base = repo.mergeBase(head, up);
    if (repo.isAncestor(head, up) && head !== up) { /* fast-forward */ }
    if (base === up || repo.isAncestor(up, head)) { if (!rq) out(io, `Current branch ${br} is up to date.\n`); return 0; }
    const toPick = walk(repo, [head], { exclude: up }).reverse().filter(s => (repo.get(s).parents || []).length < 2);
    const fromMap = repo.commitTree(head); const upMap = repo.commitTree(up);
    repo.write('ORIG_HEAD', head + '\n');
    checkoutTree(repo, fromMap, upMap, true); repo.write('HEAD', up + '\n');
    let cur = up; let k = 0;
    for (const s of toPick) {
      ++k; if (!rq) err(io, `Rebasing (${k}/${toPick.length})\r`);
      const c = repo.get(s); const r = applyCommit(repo, sh, io, s, 'pick'); repo.saveIndex(r.ix);
      if (r.conflicts.length) { err(io, `Auto-merging ${r.conflicts[0]}\nCONFLICT (content): Merge conflict in ${r.conflicts[0]}\nerror: could not apply ${repo.short(s)}... ${repo.subject(s)}\nhint: Resolve all conflicts manually, mark them as resolved with\nhint: "git add/rm <conflicted_files>", then run "git rebase --continue".\nhint: You can instead skip this commit: run "git rebase --skip".\nhint: To abort and get back to the state before "git rebase", run "git rebase --abort".\nCould not apply ${repo.short(s)}... ${repo.subject(s)}\n`); return 1; }
      const tree = repo.treeFromMap(r.ix.e); cur = repo.put('commit', { tree, parents: [cur], author: c.author, committer: repo.ident('committer'), message: c.message }); repo.write('HEAD', cur + '\n');
    }
    repo.write('refs/heads/' + br, cur + '\n'); repo.write('HEAD', 'ref: refs/heads/' + br + '\n');
    repo.log('HEAD', head, cur, 'rebase (finish): returning to refs/heads/' + br);
    if (!rq) err(io, '\r' + ' '.repeat(80) + '\r' + `Successfully rebased and updated refs/heads/${br}.\n`); return 0;
  };

  // ---------- stash ----------
  SUB.describe = (sh, args, io) => {
    const repo = needRepo(sh); const useAll = removeFlags(args, '--tags'); const rev = args[0] || 'HEAD'; const start = repo.commitOf(rev); if (!start) fatal(`Not a valid object name ${rev}`);
    const tagAt = new Map(); for (const [t, s] of repo.tags()) { if (!useAll && repo.get(s).type !== 'tag') continue; const c = repo.peel(s); if (!tagAt.has(c) || t > tagAt.get(c)) tagAt.set(c, t); }
    if (!tagAt.size) { err(io, 'fatal: No names found, cannot describe anything.\n'); return 128; }
    const seen = new Set([start]); let q = [start], found = null;
    while (q.length && !found) { const nq = []; for (const c of q) { if (tagAt.has(c)) { found = c; break; } for (const p of repo.get(c).parents || []) if (!seen.has(p)) { seen.add(p); nq.push(p); } } q = nq; }
    if (!found) { err(io, 'fatal: No tags can describe \'' + start + '\'.\nTry --always, or create some tags.\n'); return 128; }
    const t = tagAt.get(found); if (found === start) { out(io, t + '\n'); return 0; }
    const anc = new Set(); const st = [found]; while (st.length) { const c = st.pop(); if (anc.has(c)) continue; anc.add(c); st.push(...(repo.get(c).parents || [])); }
    let n = 0; const vis = new Set(); const st2 = [start]; while (st2.length) { const c = st2.pop(); if (vis.has(c) || anc.has(c)) continue; vis.add(c); n++; st2.push(...(repo.get(c).parents || [])); }
    out(io, `${t}-${n}-g${repo.short(start)}\n`); return 0;
  };
  SUB.stash = (sh, args, io) => {
    const repo = needRepo(sh); const quiet = removeFlags(args, '-q', '--quiet'); const sub = args[0] && !args[0].startsWith('-') ? args.shift() : 'push';
    const lg = () => (repo.read('logs/refs/stash') || '').split('\n').filter(Boolean);
    const entries = () => lg().slice().reverse().map(l => { const [o, n] = l.split(' '); const msg = l.split('\t')[1]; return { sha: n, msg }; });
    if (sub === 'list') { out(io, entries().map((e, k) => `stash@{${k}}: ${e.msg}\n`).join('')); return 0; }
    if (sub === 'push' || sub === 'save') {
      const m = takeOpt(args, '-m', '--message'); const incU = removeFlags(args, '-u', '--include-untracked');
      const head = repo.head(); if (!head) fatal('You do not have the initial commit yet');
      const s = computeStatus(repo); if (!s.staged.length && !s.unstaged.length && !(incU && s.untracked.length)) { out(io, 'No local changes to save\n'); return 0; }
      const br = repo.branch() || '(no branch)'; const hsub = repo.short(head) + ' ' + repo.subject(head);
      const ix = repo.index(); const itree = repo.treeFromMap(ix.e);
      const icommit = makeCommit(repo, itree, [head], `index on ${br}: ${hsub}\n`);
      const W = repo.wtFiles(); const wmap = {}; for (const p of Object.keys(ix.e)) { const w = W[p]; if (w) wmap[p] = { sha: repo.blob(w.c), mode: repo.modeOf(w) }; }
      const wtree = repo.treeFromMap(wmap);
      const msg = m ? `On ${br}: ${m}` : `WIP on ${br}: ${hsub}`;
      const wcommit = makeCommit(repo, wtree, [head, icommit], msg);
      const old = repo.ref('refs/stash'); repo.write('refs/stash', wcommit + '\n'); repo.log('refs/stash', old, wcommit, msg);
      checkoutTree(repo, { ...repo.commitTree(head), ...wmap }, repo.commitTree(head), true);
      if (!quiet) out(io, `Saved working directory and index state ${msg}\n`); return 0;
    }
    if (sub === 'pop' || sub === 'apply' || sub === 'drop') {
      const k = args[0] ? +args[0].replace(/^stash@\{(\d+)\}$/, '$1') : 0; const es = entries(); const e = es[k];
      if (!e) { err(io, es.length ? `error: stash@{${k}} is not a valid reference\n` : 'No stash entries found.\n'); return 1; }
      if (sub !== 'drop') {
        const w = repo.get(e.sha); const head = repo.head(); const base = w.parents[0];
        const bMap = repo.commitTree(base), sMap = repo.flatTree(w.tree), hMap = repo.commitTree(head);
        const ix = repo.index();
        for (const p of new Set([...Object.keys(bMap), ...Object.keys(sMap)])) { const b = bMap[p], t = sMap[p]; if (b && t && b.sha === t.sha) continue; if (!t) { const [par, nm] = repo.vfs.parent(repo.abs(p)); if (par && par.ch[nm]) delete par.ch[nm]; delete ix.e[p]; continue; } const o = hMap[p]; let data = repo.get(t.sha).data; if (o && b && o.sha !== b.sha) { const m = merge3(repo.get(b.sha).data, repo.get(o.sha).data, data, ['Updated upstream', 'Stashed changes']); data = m.text; } repo.vfs.write(repo.abs(p), data); repo.vfs.get(repo.abs(p)).mode = t.mode === '100755' ? 0o755 : 0o644; if (!b) ix.e[p] = { sha: t.sha, mode: t.mode }; }
        repo.saveIndex(ix);
        if (!quiet) out(io, statusLong(repo, sh).text);
      }
      if (sub !== 'apply') {
        const lines = lg(); lines.splice(lines.length - 1 - k, 1);
        if (lines.length) { repo.write('logs/refs/stash', lines.join('\n') + '\n'); repo.write('refs/stash', lines[lines.length - 1].split(' ')[1] + '\n'); } else { repo.del('logs/refs/stash'); repo.del('refs/stash'); }
        if (!quiet) out(io, `Dropped refs/stash@{${k}} (${e.sha})\n`);
      }
      return 0;
    }
    if (sub === 'show') { const e = entries()[0]; if (!e) { err(io, 'No stash entries found.\n'); return 1; } const w = repo.get(e.sha); out(io, diffstat(repo, diffMaps(repo, repo.commitTree(w.parents[0]), repo.flatTree(w.tree)))); return 0; }
    if (sub === 'clear') { repo.del('logs/refs/stash'); repo.del('refs/stash'); return 0; }
    fatal(`unknown subcommand: ${sub}`);
  };

  SUB.tag = (sh, args, io) => {
    const repo = needRepo(sh); const ann = removeFlags(args, '-a', '--annotate'); const m = takeOpt(args, '-m'); const del = removeFlags(args, '-d', '--delete'); const list = removeFlags(args, '-l', '--list'); const n = removeFlags(args, '-n');
    if (del) { for (const t of args) { const s = repo.ref('refs/tags/' + t); if (!s) { err(io, `error: tag '${t}' not found.\n`); return 1; } repo.del('refs/tags/' + t); out(io, `Deleted tag '${t}' (was ${repo.short(s)})\n`); } return 0; }
    if (!args.length || list) { out(io, repo.tags().filter(([t]) => !args.length || new RegExp('^' + root.BashCore.globToRe(args[0]) + '$').test(t)).map(([t, s]) => n ? t.padEnd(15) + ' ' + (repo.get(s).type === 'tag' ? repo.get(s).message.split('\n')[0] : repo.subject(s)) + '\n' : t + '\n').join('')); return 0; }
    const name = args[0]; if (repo.ref('refs/tags/' + name)) fatal(`tag '${name}' already exists`);
    const target = repo.commitOf(args[1] || 'HEAD'); if (!target) fatal(`Failed to resolve '${args[1] || 'HEAD'}' as a valid ref.`);
    if (ann || m) { const tsha = repo.put('tag', { object: target, otype: 'commit', tag: name, tagger: repo.ident('committer'), message: cleanMsg(m || '') }); repo.write('refs/tags/' + name, tsha + '\n'); }
    else repo.write('refs/tags/' + name, target + '\n');
    return 0;
  };

  SUB.reflog = (sh, args, io) => {
    const repo = needRepo(sh); const ref = args[0] && args[0] !== 'show' ? args[0] : 'HEAD';
    const lines = (repo.read('logs/' + (ref === 'HEAD' ? 'HEAD' : 'refs/heads/' + ref)) || '').split('\n').filter(Boolean).reverse();
    out(io, lines.map((l, k) => { const [o, nsha] = l.split(' '); return `${repo.short(nsha)} ${ref}@{${k}}: ${l.split('\t')[1]}\n`; }).join('')); return 0;
  };

  SUB['cat-file'] = (sh, args, io) => {
    const repo = needRepo(sh); const t = removeFlags(args, '-t'); const p = removeFlags(args, '-p'); const s = removeFlags(args, '-s');
    const spec = args[0]; let sha;
    const cm = spec.match(/^([^:]+):(.+)$/); if (cm) { const e = repo.commitTree(repo.commitOf(cm[1]))[cm[2]]; sha = e && e.sha; } else sha = repo.resolve(spec);
    if (!sha) fatal(`Not a valid object name ${spec}`);
    const o = repo.get(sha);
    if (t) { out(io, o.type + '\n'); return 0; }
    if (s) { out(io, (o.type === 'blob' ? enc(o.data).length : o.type === 'commit' ? enc(commitText(o)).length : o.type === 'tree' ? o.entries.reduce((n, e) => n + enc(e.mode + ' ' + e.name).length + 21, 0) : enc(tagText(o)).length) + '\n'); return 0; }
    if (o.type === 'blob') out(io, o.data);
    else if (o.type === 'commit') out(io, commitText(o));
    else if (o.type === 'tag') out(io, tagText(o));
    else out(io, o.entries.map(e => (e.mode === '40000' ? '040000 tree ' : e.mode + ' blob ') + e.sha + '\t' + e.name + '\n').join(''));
    return 0;
  };
  SUB['ls-tree'] = (sh, args, io) => { const repo = needRepo(sh); const r = removeFlags(args, '-r'); const nameOnly = removeFlags(args, '--name-only'); const c = repo.commitOf(args[0] || 'HEAD'); if (!c) fatal('Not a valid object name ' + args[0]); if (r) { const m = repo.commitTree(c); out(io, Object.keys(m).sort(cmpB).map(p => nameOnly ? p + '\n' : m[p].mode + ' blob ' + m[p].sha + '\t' + p + '\n').join('')); return 0; } const t = repo.get(repo.get(c).tree); out(io, t.entries.map(e => nameOnly ? e.name + '\n' : (e.mode === '40000' ? '040000 tree ' : e.mode + ' blob ') + e.sha + '\t' + e.name + '\n').join('')); return 0; };
  SUB['hash-object'] = (sh, args, io) => { const w = removeFlags(args, '-w'); const repo = findRepo(sh); for (const f of args) { const n = sh.vfs.get(sh.vfs.norm(f, sh.cwd)); if (!n) fatal(`could not open '${f}' for reading: No such file or directory`); const r = repo || new Repo(sh, '/nonexistent', '/'); const sha = w && repo ? repo.blob(n.c) : r.hashObj('blob', { data: n.c }); out(io, sha + '\n'); } return 0; };
  SUB['rev-parse'] = (sh, args, io) => {
    if (removeFlags(args, '--is-inside-work-tree')) { const r = findRepo(sh); if (!r) fatal('not a git repository (or any of the parent directories): .git'); out(io, 'true\n'); return 0; }
    const repo = needRepo(sh);
    if (removeFlags(args, '--show-toplevel')) { out(io, repo.wd + '\n'); return 0; }
    if (removeFlags(args, '--abbrev-ref')) { for (const a of args) out(io, (a === 'HEAD' ? repo.branch() || 'HEAD' : a) + '\n'); return 0; }
    const short = removeFlags(args, '--short');
    for (const a of args) { const s = repo.resolve(a); if (!s) fatal(`ambiguous argument '${a}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'`); out(io, (short ? repo.short(s) : s) + '\n'); }
    return 0;
  };
  SUB['ls-files'] = (sh, args, io) => { const repo = needRepo(sh); const others = removeFlags(args, '-o', '--others'); removeFlags(args, '--exclude-standard'); if (others) { out(io, computeStatus(repo).untracked.map(p => p + '\n').join('')); return 0; } out(io, Object.keys(repo.index().e).concat(Object.keys(repo.index().u)).sort(cmpB).map(p => p + '\n').join('')); return 0; };
  SUB['check-ignore'] = (sh, args, io) => { const repo = needRepo(sh); const v = removeFlags(args, '-v'); const rules = ignoreRules(repo); let any = false; for (const a of pathsFromArgs(repo, sh, args)) { const n = repo.vfs.get(repo.abs(a)); const r = isIgnored(rules, a, n && n.t === 'd'); if (r) { any = true; out(io, (v ? r.src + ':' + r.ln + ':' + r.orig + '\t' : '') + a + '\n'); } } return any ? 0 : 1; };
  SUB.shortlog = (sh, args, io) => { const repo = needRepo(sh); const sn = removeFlags(args, '-sn', '-s', '-n', '-ns'); if (!args.length && !io.tty) { io.in = ''; return 0; } const list = walk(repo, args.map(a => repo.commitOf(a)).filter(Boolean), {}); const by = new Map(); for (const s of list) { const a = identParts(repo.get(s).author).name; if (!by.has(a)) by.set(a, []); by.get(a).push(repo.subject(s)); } const rows = [...by].sort((x, y) => y[1].length - x[1].length || cmpB(x[0], y[0])); out(io, rows.map(([a, l]) => sn ? String(l.length).padStart(6) + '\t' + a + '\n' : a + ' (' + l.length + '):\n' + l.reverse().map(x => '      ' + x + '\n').join('') + '\n').join('')); return 0; };
  SUB.blame = (sh, args, io) => {
    const repo = needRepo(sh); const file = pathsFromArgs(repo, sh, [args[args.length - 1]])[0]; const head = repo.head(); const t = repo.commitTree(head)[file]; if (!t) fatal(`no such path '${file}' in HEAD`);
    const lines = splitLines(repo.get(t.sha).data).lines; const owner = lines.map(() => head);
    let cur = head;
    for (;;) { const c = repo.get(cur); const p = c.parents && c.parents[0]; if (!p) break; const pt = repo.commitTree(p)[file]; if (!pt) break; const ops = myers(splitLines(repo.get(pt.sha).data).lines, splitLines(repo.get(repo.commitTree(cur)[file].sha).data).lines); /* map lines unchanged back to parent */ const curLines = splitLines(repo.get(repo.commitTree(cur)[file].sha).data).lines; const mapping = new Map(); ops.forEach(o => { if (o[0] === '=') mapping.set(o[2], o[1]); }); const headLines = lines; /* approximate: line text equality */ for (let k = 0; k < headLines.length; k++) { if (owner[k] === cur && ops.some(o => o[0] === '=' && curLines[o[2]] === headLines[k])) owner[k] = p; } cur = p; }
    const authorW = Math.max(...owner.map(s => identParts(repo.get(s).author).name.length));
    out(io, lines.map((l, k) => { const c = repo.get(owner[k]); const a = identParts(c.author); return `${repo.short(owner[k]).slice(0, 8)} (${a.name.padEnd(authorW)} ${isoDate(a.epoch, a.tz)} ${String(k + 1).padStart(String(lines.length).length)}) ${l}\n`; }).join('')); return 0;
  };

  // ---------- remotes ----------
  SUB.remote = (sh, args, io) => {
    const repo = needRepo(sh); const v = removeFlags(args, '-v', '--verbose'); const sub = args.shift();
    const names = () => { const kv = parseIni(repo.cfgText()); return [...new Set(Object.keys(kv).filter(k => k.startsWith('remote.') && k.endsWith('.url')).map(k => k.slice(7, -4)))]; };
    if (!sub) { out(io, names().map(n => v ? `${n}\t${repo.cfgCase('remote.' + n + '.url')} (fetch)\n${n}\t${repo.cfgCase('remote.' + n + '.url')} (push)\n` : n + '\n').join('')); return 0; }
    if (sub === 'add') { const [n, url] = args; if (names().includes(n)) { err(io, `error: remote ${n} already exists.\n`); return 3; } repo.setCfg('remote.' + n + '.url', url); repo.setCfg('remote.' + n + '.fetch', '+refs/heads/*:refs/remotes/' + n + '/*'); return 0; }
    if (sub === 'remove' || sub === 'rm') { const n = args[0]; if (!names().includes(n)) { err(io, `error: No such remote: '${n}'\n`); return 2; } const lines = repo.cfgText().split('\n'); const st = lines.findIndex(l => l.trim() === `[remote "${n}"]`); let e = st + 1; while (e < lines.length && !/^\s*\[/.test(lines[e])) e++; lines.splice(st, e - st); repo.write('config', lines.join('\n')); for (const [r] of repo.remotes()) if (r.startsWith(n + '/')) repo.del('refs/remotes/' + r); return 0; }
    if (sub === 'get-url') { const u = repo.cfgCase('remote.' + args[0] + '.url'); if (!u) { err(io, `error: No such remote '${args[0]}'\n`); return 2; } out(io, u + '\n'); return 0; }
    if (sub === 'set-url') { repo.setCfg('remote.' + args[0] + '.url', args[1]); return 0; }
    fatal(`unknown subcommand: ${sub}`);
  };
  function openRemote(sh, repo, nameOrUrl) {
    const url = repo ? (repo.cfgCase('remote.' + nameOrUrl + '.url') || nameOrUrl) : nameOrUrl;
    const path = url.replace(/^file:\/\//, '');
    const abs = sh.vfs.norm(path, repo && repo.wd ? repo.wd : sh.cwd);
    let r = null; const n = sh.vfs.get(abs);
    if (n && sh.vfs.get(abs + '/HEAD') && sh.vfs.get(abs + '/objects')) { r = new Repo(sh, abs, null); r.bare = true; }
    else if (n && sh.vfs.get(abs + '/.git/HEAD')) r = new Repo(sh, abs + '/.git', abs);
    return { url, abs, r };
  }
  function copyObjects(from, to, tips) {
    const st = tips.slice(); const seen = new Set(); let n = 0;
    while (st.length) { const s = st.pop(); if (!s || seen.has(s)) continue; seen.add(s); if (to.has(s)) continue; const o = from.get(s); if (!o) continue; to.write('objects/' + s.slice(0, 2) + '/' + s.slice(2), JSON.stringify(o)); n++;
      if (o.type === 'commit') { st.push(o.tree, ...(o.parents || [])); } else if (o.type === 'tree') o.entries.forEach(e => st.push(e.sha)); else if (o.type === 'tag') st.push(o.object); }
    return n;
  }
  SUB.clone = (sh, args, io) => {
    const quiet = removeFlags(args, '-q', '--quiet'); const br = takeOpt(args, '-b', '--branch');
    const src = args[0]; let dir = args[1] || src.replace(/\/+$/, '').split('/').pop().replace(/\.git$/, '');
    const R = openRemote(sh, null, src); if (!R.r) { err(io, `fatal: repository '${src}' does not exist\n`); return 128; }
    const dabs = sh.vfs.norm(dir, sh.cwd); const ex = sh.vfs.get(dabs); if (ex && Object.keys(ex.ch || {}).length) fatal(`destination path '${dir}' already exists and is not an empty directory.`);
    if (!quiet) err(io, `Cloning into '${dir}'...\n`);
    const nul = { fds: { 1: S.nullSink, 2: S.nullSink } };
    SUB.init(sh, ['-q', dabs], { in: '', fds: nul.fds });
    const repo = new Repo(sh, dabs + '/.git', dabs);
    repo.setCfg('remote.origin.url', /^[a-z]+:\/\//.test(src) ? src : R.abs); repo.setCfg('remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
    const heads = R.r.branches();
    if (!heads.length) { err(io, 'warning: You appear to have cloned an empty repository.\n'); return 0; }
    copyObjects(R.r, repo, heads.map(h => h[1]).concat(R.r.tags().map(t => t[1])));
    for (const [n, s] of heads) repo.write('refs/remotes/origin/' + n, s + '\n');
    for (const [n, s] of R.r.tags()) repo.write('refs/tags/' + n, s + '\n');
    const rhead = R.r.headRef() ? R.r.headRef().slice(11) : heads[0][0]; const checkout = br || rhead;
    repo.write('refs/remotes/origin/HEAD', 'ref: refs/remotes/origin/' + rhead + '\n');
    const sha = repo.ref('refs/remotes/origin/' + checkout);
    repo.write('refs/heads/' + checkout, sha + '\n'); repo.write('HEAD', 'ref: refs/heads/' + checkout + '\n');
    repo.setCfg('branch.' + checkout + '.remote', 'origin'); repo.setCfg('branch.' + checkout + '.merge', 'refs/heads/' + checkout);
    repo.log('HEAD', null, sha, 'clone: from ' + R.abs);
    checkoutTree(repo, {}, repo.commitTree(sha), true);
    if (!quiet) err(io, 'done.\n');
    return 0;
  };
  function remoteRefRead(r, name) { // remote refs, resolving symbolic origin/HEAD
    const v = r.ref(name); if (v && v.startsWith('ref: ')) return r.ref(v.slice(5)); return v;
  }
  SUB.fetch = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'qp'); const quiet = removeFlags(args, '-q'); removeFlags(args, '--all', '-p', '--prune'); const name = args[0] || 'origin';
    const R = openRemote(sh, repo, name); if (!R.r) { err(io, `fatal: '${name}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n`); return 128; }
    return fetchInto(repo, sh, io, name, R, quiet);
  };
  function fetchInto(repo, sh, io, name, R, quietHeader) {
    const heads = R.r.branches(); copyObjects(R.r, repo, heads.map(h => h[1]).concat(R.r.tags().map(t => t[1])));
    let lines = '';
    const nameW = Math.max(10, ...heads.map(([n]) => n.length));
    for (const [n, s] of heads) {
      const old = repo.ref('refs/remotes/' + name + '/' + n);
      if (old === s) continue;
      if (!old) lines += ` * [new branch]      ${n.padEnd(nameW)} -> ${name}/${n}\n`;
      else if (repo.isAncestor(old, s)) lines += `   ${repo.short(old)}..${repo.short(s)}  ${n.padEnd(nameW)} -> ${name}/${n}\n`;
      else lines += ` + ${repo.short(old)}...${repo.short(s)} ${n.padEnd(nameW)} -> ${name}/${n}  (forced update)\n`;
      repo.write('refs/remotes/' + name + '/' + n, s + '\n');
    }
    for (const [t, s] of R.r.tags()) if (!repo.ref('refs/tags/' + t)) { repo.write('refs/tags/' + t, s + '\n'); lines += ` * [new tag]         ${t.padEnd(nameW)} -> ${t}\n`; }
    if (lines && !quietHeader) err(io, 'From ' + R.url.replace(/\.git$/, '') + '\n' + lines);
    return 0;
  }
  SUB.pull = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'qr'); removeFlags(args, '--no-rebase', '--ff'); if (removeFlags(args, '-q', '--quiet')) io = { in: io.in, fds: { 1: S.nullSink, 2: io.fds[2] }, rawFds: io.rawFds, pullQuiet: true }; const rebase = removeFlags(args, '--rebase', '-r'); const ffOnly = removeFlags(args, '--ff-only');
    const br = repo.branch(); let name = args[0], rb = args[1];
    if (!name) { name = repo.cfgCase('branch.' + br + '.remote'); const m = repo.cfgCase('branch.' + br + '.merge'); rb = m && m.replace('refs/heads/', ''); if (!name) { err(io, `There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\nSee git-pull(1) for details.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=origin/<branch> ${br}\n\n`); return 1; } }
    const R = openRemote(sh, repo, name); if (!R.r) { err(io, `fatal: '${name}' does not appear to be a git repository\n`); return 128; }
    fetchInto(repo, sh, io, name, R, io.pullQuiet);
    rb = rb || br; const theirs = repo.ref('refs/remotes/' + name + '/' + rb);
    if (!theirs) fatal(`couldn't find remote ref ${rb}`);
    const head = repo.head();
    if (!repo.isAncestor(head, theirs) && !repo.isAncestor(theirs, head) && !rebase && !ffOnly && repo.cfg('pull.rebase') == null && repo.cfg('pull.ff') == null) {
      err(io, 'hint: You have divergent branches and need to specify how to reconcile them.\nhint: You can do so by running one of the following commands sometime before\nhint: your next pull:\nhint: \nhint:   git config pull.rebase false  # merge\nhint:   git config pull.rebase true   # rebase\nhint:   git config pull.ff only       # fast-forward only\nhint: \nhint: You can replace "git config" with "git config --global" to set a default\nhint: preference for all repositories. You can also pass --rebase, --no-rebase,\nhint: or --ff-only on the command line to override the configured default per\nhint: invocation.\nfatal: Need to specify how to reconcile divergent branches.\n'); return 128;
    }
    if (rebase || repo.cfg('pull.rebase') === 'true') return SUB.rebase(sh, [name + '/' + rb], io);
    repo.write('FETCH_HEAD', theirs + '\t\tbranch \'' + rb + '\' of ' + R.url + '\n');
    return doMerge(repo, sh, io, name + '/' + rb, { label: `branch '${rb}' of ${R.url.replace(/\.git$/, '')}`, reflog: 'pull', ffOnly: ffOnly || repo.cfg('pull.ff') === 'only', message: null });
  };
  SUB.push = (sh, args, io) => {
    const repo = needRepo(sh); args = expandShort(args, 'qufd'); const setUp = removeFlags(args, '-u', '--set-upstream'); const force = removeFlags(args, '-f', '--force', '--force-with-lease'); const tags = removeFlags(args, '--tags'); const quiet = removeFlags(args, '-q', '--quiet');
    const del = removeFlags(args, '-d', '--delete');
    const br = repo.branch(); let name = args[0], spec = args[1];
    if (!name) {
      name = repo.cfgCase('branch.' + br + '.remote');
      if (!name) { const rems = Object.keys(parseIni(repo.cfgText())).filter(k => /^remote\..*\.url$/.test(k)); if (!rems.length) { err(io, 'fatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n\nand then push using the remote name\n\n    git push <name>\n\n'); return 128; } err(io, `fatal: The current branch ${br} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin ${br}\n\nTo have this happen automatically for branches without a tracking\nupstream, see 'push.autoSetupRemote' in 'git help config'.\n\n`); return 128; }
    }
    const R = openRemote(sh, repo, name); if (!R.r) { err(io, `fatal: '${name}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n`); return 128; }
    if (!spec && !tags) { const m = repo.cfgCase('branch.' + br + '.merge'); if (!m && !setUp) { err(io, `fatal: The current branch ${br} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream ${name} ${br}\n\nTo have this happen automatically for branches without a tracking\nupstream, see 'push.autoSetupRemote' in 'git help config'.\n\n`); return 128; } spec = br; }
    let lines = '', rejected = [], st = 0;
    if (del) { const old = R.r.ref('refs/heads/' + spec); if (!old) { err(io, `error: unable to delete '${spec}': remote ref does not exist\nerror: failed to push some refs to '${R.url}'\n`); return 1; } R.r.del('refs/heads/' + spec); repo.del('refs/remotes/' + name + '/' + spec); err(io, `To ${R.url}\n - [deleted]         ${spec}\n`); return 0; }
    const specs = tags ? repo.tags().map(([t]) => 'refs/tags/' + t) : [spec];
    for (const sp of specs) {
      let [srcRef, dstRef] = sp.split(':'); dstRef = dstRef || srcRef;
      const isTag = srcRef.startsWith('refs/tags/') || (!repo.ref('refs/heads/' + srcRef) && repo.ref('refs/tags/' + srcRef));
      const short = srcRef.replace(/^refs\/(heads|tags)\//, ''); const dshort = dstRef.replace(/^refs\/(heads|tags)\//, '');
      const sha = isTag ? repo.ref('refs/tags/' + short) : repo.commitOf(srcRef);
      if (!sha) { err(io, `error: src refspec ${srcRef} does not match any\nerror: failed to push some refs to '${R.url}'\n`); return 1; }
      const dref = (isTag ? 'refs/tags/' : 'refs/heads/') + dshort; const old = R.r.ref(dref);
      if (old === sha) { if (!tags) err(io, 'Everything up-to-date\n'); continue; }
      if (old && !isTag && !force && !repo.has(old) || (old && !isTag && !force && !repo.isAncestor(old, sha))) { rejected.push([short, dshort, repo.has(old) ? 'non-fast-forward' : 'fetch first']); continue; }
      if (old && isTag && !force) { rejected.push([short, dshort, 'already exists']); continue; }
      copyObjects(repo, R.r, [sha]);
      R.r.write(dref, sha + '\n');
      if (!isTag) repo.write('refs/remotes/' + name + '/' + dshort, sha + '\n');
      const label = isTag ? `${short} -> ${dshort}` : `${short} -> ${dshort}`;
      if (!old) lines += ` * [new ${isTag ? 'tag' : 'branch'}]      ${label}\n`.replace('[new tag]      ', '[new tag]         ');
      else if (force && !repo.isAncestor(old, sha)) lines += ` + ${repo.short(old)}...${repo.short(sha)} ${label} (forced update)\n`;
      else lines += `   ${repo.short(old)}..${repo.short(sha)}  ${label}\n`;
      if (setUp && !isTag) { repo.setCfg('branch.' + short + '.remote', name); repo.setCfg('branch.' + short + '.merge', 'refs/heads/' + dshort); }
    }
    let e = '';
    if (lines || rejected.length) e += 'To ' + R.url + '\n' + lines;
    for (const [s, d, why] of rejected) e += ` ! [rejected]        ${s} -> ${d} (${why})\n`;
    if (rejected.length) {
      e += `error: failed to push some refs to '${R.url}'\n`;
      const why = rejected[0][2];
      if (why === 'fetch first') e += "hint: Updates were rejected because the remote contains work that you do not\nhint: have locally. This is usually caused by another repository pushing to\nhint: the same ref. If you want to integrate the remote changes, use\nhint: 'git pull' before pushing again.\nhint: See the 'Note about fast-forwards' in 'git push --help' for details.\n";
      else if (why === 'non-fast-forward') e += "hint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.\nhint: See the 'Note about fast-forwards' in 'git push --help' for details.\n";
      else if (why === 'already exists') e += "hint: Updates were rejected because the tag already exists in the remote.\n";
      st = 1;
    }
    if (!quiet || rejected.length) err(io, e);
    if (setUp && lines && !rejected.length && !quiet) { const s0 = specs[0].split(':')[0].replace(/^refs\/heads\//, ''); const d0 = (specs[0].split(':')[1] || s0).replace(/^refs\/heads\//, ''); out(io, `branch '${s0}' set up to track '${name}/${d0}'.\n`); }
    return st;
  };

  root.GitSim = { Repo, findRepo, sha1, hunks, merge3, myers, computeStatus, BASE_EPOCH };
  if (typeof module !== 'undefined') module.exports = root.GitSim;
})(typeof window !== 'undefined' ? window : globalThis);

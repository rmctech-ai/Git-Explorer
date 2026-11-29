/* Bash Explorer — a POSIX awk interpreter (mawk-compatible subset) for the simulator. */
(function (root) {
  'use strict';
  const S = root.BashSim || require('./bash.js');
  const CM = S.COMMANDS;
  class AwkErr extends Error {}
  class StrNum { constructor(s) { this.s = s; } toString() { return this.s; } }
  const NUMRE = /^[ \t\n]*[-+]?(\d+\.?\d*([eE][-+]?\d+)?|\.\d+([eE][-+]?\d+)?|0[xX][0-9a-fA-F]+)[ \t\n]*$/;

  /* ---------------- lexer ---------------- */
  const KW = new Set(['BEGIN', 'END', 'function', 'func', 'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'next', 'nextfile', 'exit', 'return', 'delete', 'in', 'getline', 'print', 'printf']);
  const BUILTIN = new Set(['length', 'substr', 'index', 'split', 'sub', 'gsub', 'match', 'sprintf', 'tolower', 'toupper', 'int', 'sqrt', 'exp', 'log', 'sin', 'cos', 'atan2', 'rand', 'srand', 'system', 'close', 'fflush']);
  function lex(src) {
    const toks = []; let i = 0;
    const push = (t, v) => toks.push({ t, v });
    const prevOperand = () => { const p = toks[toks.length - 1]; if (!p) return false; return p.t === 'num' || p.t === 'str' || p.t === 'name' || p.t === 'builtin' && false || p.t === 'ere' || (p.t === 'op' && (p.v === ')' || p.v === ']' || p.v === '$' && false || p.v === '++' || p.v === '--')) || (p.t === 'kw' && p.v === 'getline'); };
    while (i < src.length) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
      if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }
      if (c === '\n') { push('nl'); i++; continue; }
      if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (/[0-9.]/.test(c) && /[0-9]/.test(c === '.' ? src[i + 1] || '' : c)) { const m = src.slice(i).match(/^(0[xX][0-9a-fA-F]+|\d*\.?\d*([eE][-+]?\d+)?)/); push('num', Number(m[0])); i += m[0].length; continue; }
      if (c === '"') { let j = i + 1, s = ''; while (j < src.length && src[j] !== '"') { if (src[j] === '\\') { const n = src[++j]; s += ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', '/': '/', a: '\x07', b: '\b', f: '\f', v: '\v' })[n] ?? (/[0-7]/.test(n) ? (() => { let d = ''; while (d.length < 3 && /[0-7]/.test(src[j])) d += src[j++]; j--; return String.fromCharCode(parseInt(d, 8)); })() : '\\' + n); j++; continue; } if (src[j] === '\n') throw new AwkErr('runaway string constant "' + s.slice(0, 10) + ' ...'); s += src[j++]; } push('str', s); i = j + 1; continue; }
      if (c === '/' && !prevOperand()) { let j = i + 1, s = ''; let br = false; while (j < src.length && (src[j] !== '/' || br)) { if (src[j] === '\\' && src[j + 1] === '/') { s += '/'; j += 2; continue; } if (src[j] === '\\') { s += src[j] + src[j + 1]; j += 2; continue; } if (src[j] === '[') br = true; else if (src[j] === ']') br = false; if (src[j] === '\n') throw new AwkErr('runaway regular expression /' + s.slice(0, 10) + ' ...'); s += src[j++]; } push('ere', s); i = j + 1; continue; }
      if (/[A-Za-z_]/.test(c)) { const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/)[0]; i += m.length; if (KW.has(m)) push('kw', m === 'func' ? 'function' : m); else if (BUILTIN.has(m)) push('builtin', m); else push(src[i] === '(' ? 'fname' : 'name', m); continue; }
      const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
      if (three === '**=') { push('op', '^='); i += 3; continue; }
      if (['+=', '-=', '*=', '/=', '%=', '^=', '==', '<=', '>=', '!=', '++', '--', '&&', '||', '>>', '!~', '**'].includes(two)) {
        if (two === '/=' && !prevOperand()) { /* regex starting with = */ } else { push('op', two === '**' ? '^' : two); i += 2; continue; }
      }
      if ('{}()[];,+-*/%^!<>|?:~$='.includes(c)) { push('op', c); i++; continue; }
      throw new AwkErr("syntax error at or near " + c);
    }
    push('eof');
    return toks;
  }

  /* ---------------- parser ---------------- */
  function parseAwk(src) {
    const T = lex(src); let k = 0;
    const peek = (o) => T[k + (o || 0)];
    const is = (t, v) => T[k].t === t && (v === undefined || T[k].v === v);
    const isOp = v => is('op', v);
    const eat = (t, v) => { if (!is(t, v)) throw new AwkErr('syntax error at or near ' + (T[k].v != null ? T[k].v : T[k].t === 'nl' ? 'end of line' : T[k].t)); return T[k++]; };
    const nls = () => { while (is('nl')) k++; };
    const semis = () => { while (is('nl') || isOp(';')) k++; };
    const prog = { begin: [], end: [], rules: [], funcs: {} };
    semis();
    while (!is('eof')) {
      if (is('kw', 'BEGIN')) { k++; nls(); prog.begin.push(block()); }
      else if (is('kw', 'END')) { k++; nls(); prog.end.push(block()); }
      else if (is('kw', 'function')) { k++; const name = T[k++].v; eat('op', '('); const params = []; while (!isOp(')')) { params.push(eat('name').v); if (isOp(',')) { k++; nls(); } } k++; nls(); prog.funcs[name] = { params, body: block() }; }
      else {
        let pat = null, pat2 = null;
        if (!isOp('{')) { pat = expr(); if (isOp(',')) { k++; nls(); pat2 = expr(); } }
        const body = isOp('{') ? block() : null;
        prog.rules.push({ pat, pat2, body });
      }
      semis();
    }
    return prog;

    function block() { eat('op', '{'); const list = []; semis(); while (!isOp('}')) { list.push(stmt()); semis(); } k++; return { t: 'block', list }; }
    function simpleEnd() { if (isOp(';') || is('nl')) { k++; return; } if (isOp('}') || is('eof')) return; throw new AwkErr('syntax error at or near ' + (T[k].v || T[k].t)); }
    function stmt() {
      if (isOp('{')) return block();
      if (isOp(';')) { k++; return { t: 'block', list: [] }; }
      const t = T[k];
      if (t.t === 'kw') {
        switch (t.v) {
          case 'if': { k++; eat('op', '('); const c = expr(); eat('op', ')'); nls(); const a = stmt(); const save = k; semis(); if (is('kw', 'else')) { k++; nls(); return { t: 'if', c, a, b: stmt() }; } k = save; return { t: 'if', c, a }; }
          case 'while': { k++; eat('op', '('); const c = expr(); eat('op', ')'); if (isOp(';')) { k++; return { t: 'while', c, body: { t: 'block', list: [] } }; } nls(); return { t: 'while', c, body: stmt() }; }
          case 'do': { k++; nls(); const body = stmt(); semis(); eat('kw', 'while'); eat('op', '('); const c = expr(); eat('op', ')'); simpleEnd(); return { t: 'do', c, body }; }
          case 'for': {
            k++; eat('op', '(');
            if (is('name') && peek(1).t === 'kw' && peek(1).v === 'in') { const v = T[k].v; k += 2; const arr = eat('name').v; eat('op', ')'); nls(); return { t: 'forin', v, arr, body: stmt() }; }
            if (isOp('(') && peek(1).t === 'name' && peek(2).t === 'kw' && peek(2).v === 'in') { k++; const v = T[k].v; k += 2; const arr = eat('name').v; eat('op', ')'); eat('op', ')'); nls(); return { t: 'forin', v, arr, body: stmt() }; }
            const init = isOp(';') ? null : simpleStmt(); eat('op', ';'); nls(); const c = isOp(';') ? null : expr(); eat('op', ';'); nls(); const step = isOp(')') ? null : simpleStmt(); eat('op', ')'); if (isOp(';')) { k++; return { t: 'for', init, c, step, body: { t: 'block', list: [] } }; } nls(); return { t: 'for', init, c, step, body: stmt() };
          }
          case 'break': k++; simpleEnd(); return { t: 'break' };
          case 'continue': k++; simpleEnd(); return { t: 'continue' };
          case 'next': k++; simpleEnd(); return { t: 'next' };
          case 'nextfile': k++; simpleEnd(); return { t: 'next' };
          case 'exit': { k++; const e = (isOp(';') || is('nl') || isOp('}') || is('eof')) ? null : expr(); simpleEnd(); return { t: 'exit', e }; }
          case 'return': { k++; const e = (isOp(';') || is('nl') || isOp('}')) ? null : expr(); simpleEnd(); return { t: 'return', e }; }
          case 'delete': { k++; const name = eat('name').v; let idx = null; if (isOp('[')) { k++; idx = exprList(); eat('op', ']'); } simpleEnd(); return { t: 'delete', name, idx }; }
        }
      }
      const s = simpleStmt(); simpleEnd(); return s;
    }
    function simpleStmt() {
      if (is('kw', 'print') || is('kw', 'printf')) {
        const kind = T[k++].v; let args = [];
        if (isOp('(')) {
          // print (a,b) > "f"  vs  print (a)(b)
          const save = k; k++; let ok = true; let list;
          try { list = exprList(); if (!isOp(')')) ok = false; else k++; } catch (e) { ok = false; }
          if (ok && (isOp(';') || is('nl') || isOp('}') || isOp('>') || isOp('>>') || isOp('|') || is('eof'))) args = list;
          else { k = save; args = exprList(true); }
        } else if (!(isOp(';') || is('nl') || isOp('}') || isOp('>') || isOp('>>') || isOp('|') || is('eof'))) args = exprList(true);
        let redir = null;
        if (isOp('>') || isOp('>>') || isOp('|')) { const op = T[k++].v; redir = { op, e: concat(true) }; }
        return { t: kind, args, redir };
      }
      return { t: 'expr', e: expr() };
    }
    function exprList(noGt) { const l = [expr(noGt)]; while (isOp(',')) { k++; nls(); l.push(expr(noGt)); } return l; }
    function expr(noGt) { return ternary(noGt); }
    function isLval(e) { return e.t === 'var' || e.t === 'idx' || e.t === 'field'; }
    function ternary(noGt) {
      const c = orE(noGt);
      if (isOp('?')) { k++; nls(); const a = ternary(noGt); nls(); eat('op', ':'); nls(); const b = ternary(noGt); return { t: 'cond', c, a, b }; }
      if (isLval(c) && is('op') && ['=', '+=', '-=', '*=', '/=', '%=', '^='].includes(T[k].v)) { const op = T[k++].v; nls(); const v = ternary(noGt); return { t: 'assign', op, l: c, v }; }
      return c;
    }
    function orE(noGt) { let l = andE(noGt); while (isOp('||')) { k++; nls(); l = { t: 'or', l, r: andE(noGt) }; } return l; }
    function andE(noGt) { let l = inE(noGt); while (isOp('&&')) { k++; nls(); l = { t: 'and', l, r: inE(noGt) }; } return l; }
    function inE(noGt) { let l = matchE(noGt); while (is('kw', 'in')) { k++; const arr = eat('name').v; l = { t: 'in', key: [l], arr }; } return l; }
    function matchE(noGt) { let l = cmpE(noGt); while (isOp('~') || isOp('!~')) { const op = T[k++].v; const r = cmpE(noGt); l = { t: 'match', neg: op === '!~', l, r }; } return l; }
    function cmpE(noGt) {
      let l = concat(noGt);
      for (;;) {
        if (is('op') && ['<', '<=', '!=', '==', '>=', '>'].includes(T[k].v) && !(noGt && T[k].v === '>')) { const op = T[k++].v; l = { t: 'cmp', op, l, r: concat(noGt) }; continue; }
        if (isOp('|') && peek(1).t === 'kw' && peek(1).v === 'getline') { k += 2; const v = isLvalStart() ? primaryLval() : null; l = { t: 'getline', cmd: l, v }; continue; }
        break;
      }
      return l;
    }
    function isLvalStart() { return is('name') || isOp('$'); }
    function primaryLval() { if (isOp('$')) { k++; return { t: 'field', e: incr() }; } const name = T[k++].v; if (isOp('[')) { k++; const idx = exprList(); eat('op', ']'); return { t: 'idx', name, idx }; } return { t: 'var', name }; }
    function startsPrimary() { const t = T[k]; if (t.t === 'num' || t.t === 'str' || t.t === 'ere' || t.t === 'name' || t.t === 'fname' || t.t === 'builtin') return true; if (t.t === 'op' && ['$', '!', '(', '-', '+', '++', '--'].includes(t.v)) return t.v !== '-' && t.v !== '+'; if (t.t === 'kw' && t.v === 'getline') return false; return false; }
    function concat(noGt) { let l = additive(); while (startsPrimary() && !(is('kw', 'in'))) { l = { t: 'cat', l, r: additive() }; } return l; }
    function additive() { let l = mult(); while (isOp('+') || isOp('-')) { const op = T[k++].v; l = { t: 'bin', op, l, r: mult() }; } return l; }
    function mult() { let l = unary(); while (isOp('*') || isOp('/') || isOp('%')) { const op = T[k++].v; l = { t: 'bin', op, l, r: unary() }; } return l; }
    function unary() {
      if (isOp('!')) { k++; return { t: 'not', e: unary() }; }
      if (isOp('-')) { k++; return { t: 'neg', e: unary() }; }
      if (isOp('+')) { k++; return { t: 'pos', e: unary() }; }
      return pow();
    }
    function pow() { const b = incr(); if (isOp('^')) { k++; return { t: 'bin', op: '^', l: b, r: unaryPow() }; } return b; }
    function unaryPow() { if (isOp('-')) { k++; return { t: 'neg', e: unaryPow() }; } if (isOp('+')) { k++; return unaryPow(); } if (isOp('!')) { k++; return { t: 'not', e: unaryPow() }; } return pow(); }
    function incr() {
      if (isOp('++') || isOp('--')) { const op = T[k++].v; const l = primaryLval(); return { t: 'pre', op, l }; }
      const p = primary();
      if (isLval(p) && (isOp('++') || isOp('--'))) { const op = T[k++].v; return { t: 'post', op, l: p }; }
      return p;
    }
    function primary() {
      const t = T[k];
      if (t.t === 'num') { k++; return { t: 'num', v: t.v }; }
      if (t.t === 'str') { k++; return { t: 'str', v: t.v }; }
      if (t.t === 'ere') { k++; return { t: 'ere', v: t.v }; }
      if (isOp('$')) { k++; return { t: 'field', e: incr() }; }
      if (isOp('(')) { k++; const l = exprList(); eat('op', ')'); if (l.length > 1) { if (is('kw', 'in')) { k++; const arr = eat('name').v; return { t: 'in', key: l, arr }; } throw new AwkErr('syntax error at or near )'); } return { t: 'group', e: l[0] }; }
      if (t.t === 'kw' && t.v === 'getline') { k++; const v = isLvalStart() ? primaryLval() : null; let file = null; if (isOp('<')) { k++; file = concatNoCmp(); } return { t: 'getline', v, file }; }
      if (t.t === 'builtin') {
        k++; const name = t.v; let args = [];
        if (isOp('(')) { k++; if (!isOp(')')) args = exprList(); eat('op', ')'); }
        else if (name !== 'length') throw new AwkErr('syntax error at or near ' + name);
        return { t: 'call', name, args, builtin: true };
      }
      if (t.t === 'fname') { k++; eat('op', '('); let args = []; if (!isOp(')')) args = exprList(); eat('op', ')'); return { t: 'call', name: t.v, args }; }
      if (t.t === 'name') { k++; if (isOp('[')) { k++; const idx = exprList(); eat('op', ']'); return { t: 'idx', name: t.v, idx }; } return { t: 'var', name: t.v }; }
      throw new AwkErr('syntax error at or near ' + (t.v != null ? t.v : t.t === 'nl' ? 'end of line' : t.t));
    }
    function concatNoCmp() { return primary(); }
  }

  /* ---------------- runtime ---------------- */
  class Brk {} class Cont {} class Nxt {} class Ext { constructor(c) { this.c = c; } } class Ret { constructor(v) { this.v = v; } }
  function fmtNum(n, fmt) { if (Number.isInteger(n) && Math.abs(n) < 1e16) return String(n); if (!isFinite(n)) return isNaN(n) ? 'nan' : n > 0 ? 'inf' : '-inf'; return sprintf(fmt || '%.6g', [n]); }
  function sprintf(fmt, args) {
    let ai = 0, out = '';
    for (let i = 0; i < fmt.length; i++) {
      const c = fmt[i];
      if (c !== '%') { out += c; continue; }
      if (fmt[i + 1] === '%') { out += '%'; i++; continue; }
      const m = fmt.slice(i).match(/^%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?([diouxXeEfFgGcs])/);
      if (!m) { out += c; continue; }
      i += m[0].length - 1;
      let [, flags, width, prec, conv] = m;
      if (width === '*') width = String(toNum(args[ai++])); if (prec === '*') prec = String(toNum(args[ai++]));
      if (width && +width < 0) { flags += '-'; width = String(-+width); }
      const a = args[ai++];
      let s;
      switch (conv) {
        case 'd': case 'i': { const n = Math.trunc(toNum(a)); s = String(Math.abs(n)); if (prec) s = s.padStart(+prec, '0'); s = (n < 0 ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '') + s; break; }
        case 'o': case 'u': case 'x': case 'X': { const n = Math.trunc(toNum(a)); s = (n < 0 ? n >>> 0 : n).toString(conv === 'o' ? 8 : conv === 'u' ? 10 : 16); if (conv === 'X') s = s.toUpperCase(); if (prec) s = s.padStart(+prec, '0'); if (flags.includes('#') && n && conv !== 'u') s = (conv === 'o' ? '0' : conv === 'x' ? '0x' : '0X') + s; break; }
        case 'e': case 'E': case 'f': case 'F': case 'g': case 'G': {
          const n = toNum(a); const p = prec == null ? 6 : prec === '' ? 0 : +prec;
          if (conv === 'f' || conv === 'F') s = (root.cFixed || ((x, q) => x.toFixed(q)))(Math.abs(n), p);
          else if (conv === 'e' || conv === 'E') s = Math.abs(n).toExponential(p).replace(/e([+-])(\d)$/, 'e$10$2');
          else { const P = p === 0 ? 1 : p; const x = Math.abs(n); if (x === 0) s = '0'; else { const e = Math.floor(Math.log10(x)); if (e < -4 || e >= P) { s = x.toExponential(P - 1).replace(/e([+-])(\d)$/, 'e$10$2'); if (!flags.includes('#')) s = s.replace(/\.?0+e/, 'e'); } else { s = x.toFixed(Math.max(0, P - 1 - e)); if (!flags.includes('#') && s.includes('.')) s = s.replace(/\.?0+$/, ''); } } }
          if (conv === 'E' || conv === 'G') s = s.toUpperCase();
          s = (n < 0 || Object.is(n, -0) && false ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '') + s;
          break;
        }
        case 'c': s = typeof a === 'number' ? String.fromCharCode(a) : String(toStr(a)).slice(0, 1); break;
        case 's': s = toStr(a); if (prec != null && prec !== '') s = s.slice(0, +prec); break;
      }
      if (width) { const w = +width; if (s.length < w) { if (flags.includes('-')) s = s + ' '.repeat(w - s.length); else if (flags.includes('0') && conv !== 's' && conv !== 'c') { const sign = /^[-+ ]/.test(s) ? s[0] : ''; s = sign + s.slice(sign.length).padStart(w - sign.length, '0'); } else s = ' '.repeat(w - s.length) + s; } }
      out += s;
    }
    return out;
  }
  let CONVFMT = '%.6g';
  function toStr(v) { if (v === undefined) return ''; if (typeof v === 'number') return fmtNum(v, CONVFMT); return String(v); }
  function toNum(v) { if (v === undefined) return 0; if (typeof v === 'number') return v; const s = String(v); const m = s.match(/^[ \t\n]*([-+]?(\d+\.?\d*([eE][-+]?\d+)?|\.\d+([eE][-+]?\d+)?))/); return m ? parseFloat(m[1]) : 0; }
  const isNumish = v => typeof v === 'number' || v === undefined || (v instanceof StrNum && NUMRE.test(v.s));
  const truthy = v => { if (typeof v === 'number') return v !== 0; if (v === undefined) return false; if (v instanceof StrNum) return NUMRE.test(v.s) ? toNum(v) !== 0 : v.s !== ''; return v !== ''; };

  function run(sh, io, program, files, assigns, fs) {
    const prog = parseAwk(program);
    const G = new Map(); // globals (scalars) and arrays (Map)
    const V = { FS: fs != null ? fs : ' ', OFS: ' ', ORS: '\n', RS: '\n', NR: 0, NF: 0, FNR: 0, FILENAME: '', SUBSEP: '\x1c', RSTART: 0, RLENGTH: -1, OFMT: '%.6g', CONVFMT: '%.6g', ENVIRON: null };
    for (const [k, v] of Object.entries(V)) if (k !== 'ENVIRON') G.set(k, v);
    const env = new Map(); for (const [k, v] of sh.allVars()) if (v.x && typeof v.v === 'string') env.set(k, new StrNum(v.v)); G.set('ENVIRON', env);
    for (const [k, v] of assigns) G.set(k, new StrNum(v));
    let fields = ['']; let nf = 0; let rec = '';
    const pipes = new Map(); const files2 = new Map(); let outBuf = '';
    const flush = () => { if (outBuf) { io.fds[1].w(outBuf); outBuf = ''; } };
    let rngState = new Map(); let seed = 0; let randState = 1;
    const reCache = new Map();
    const toRe = v => { const src = v && v.ere != null ? v.ere : toStr(v); if (reCache.has(src)) return reCache.get(src); let r; try { r = new RegExp(S.breToJs(src, true)); } catch (e) { throw new AwkErr('regular expression compile failed (' + src + ')'); } reCache.set(src, r); return r; };
    const splitRec = (s, fsv) => {
      fsv = toStr(fsv);
      if (s === '') return [];
      if (fsv === ' ') return s.trim().split(/[ \t\n]+/).filter(x => x !== '');
      if (fsv.length === 1 && fsv !== '\\') { if (fsv === '\t' || !/[.[\]()*+?^$|{}]/.test(fsv)) return s.split(fsv); }
      return s.split(toRe(fsv));
    };
    const setRec = (s) => { rec = s; const f = splitRec(s, G.get('FS')); fields = [s, ...f]; nf = f.length; G.set('NF', nf); };
    const rebuild = () => { rec = fields.slice(1, nf + 1).map(x => x === undefined ? '' : toStr(x)).join(toStr(G.get('OFS'))); fields[0] = rec; };
    const getField = i => { i = Math.trunc(toNum(i)); if (i < 0) throw new AwkErr('trying to access out of range field ' + i); if (i === 0) return new StrNum(rec); const v = fields[i]; return v === undefined ? undefined : (v instanceof StrNum || typeof v === 'number') ? v : new StrNum(v); };
    const setField = (i, v) => { i = Math.trunc(toNum(i)); if (i === 0) { setRec(toStr(v)); return; } fields[i] = toStr(v); if (i > nf) { for (let j = nf + 1; j < i; j++) fields[j] = ''; nf = i; G.set('NF', nf); } rebuild(); };
    const locals = [];
    const scope = () => locals[locals.length - 1];
    const lookupArr = (name, create) => {
      const L = scope(); if (L && L.has(name)) { let v = L.get(name); if (v === undefined || !(v instanceof Map)) { if (!create) return v instanceof Map ? v : new Map(); v = new Map(); L.set(name, v); } return v; }
      let v = G.get(name); if (!(v instanceof Map)) { v = new Map(); G.set(name, v); } return v;
    };
    const getVar = name => { const L = scope(); if (L && L.has(name)) return L.get(name); if (name === 'NF') return nf; return G.get(name); };
    const setVar = (name, v) => { const L = scope(); if (L && L.has(name)) { L.set(name, v); return v; } if (name === 'NF') { nf = Math.trunc(toNum(v)); fields.length = nf + 1; for (let j = 1; j <= nf; j++) if (fields[j] === undefined) fields[j] = ''; rebuild(); } if (name === 'CONVFMT') CONVFMT = toStr(v); G.set(name, v); return v; };
    const key = (idxList) => idxList.map(e => toStr(ev(e))).join(toStr(G.get('SUBSEP')));
    const lget = l => l.t === 'var' ? getVar(l.name) : l.t === 'idx' ? lookupArr(l.name, true).get(key(l.idx)) : getField(ev(l.e));
    const lset = (l, v) => { if (l.t === 'var') return setVar(l.name, v); if (l.t === 'idx') { lookupArr(l.name, true).set(key(l.idx), v); return v; } setField(ev(l.e), v); return v; };
    const cmpVals = (a, b) => {
      if (isNumish(a) && isNumish(b)) { const x = toNum(a), y = toNum(b); return x < y ? -1 : x > y ? 1 : 0; }
      const x = toStr(a), y = toStr(b); return x < y ? -1 : x > y ? 1 : 0;
    };
    let inputQueue = []; let curInput = null;
    const nextRecord = () => {
      for (;;) {
        if (!curInput) {
          if (!inputQueue.length) return null;
          const f = inputQueue.shift();
          if (typeof f === 'object') { setVar(f.name, new StrNum(f.value)); continue; }
          let text;
          if (f === '-' || f === '/dev/stdin') { text = io.in || ''; io.in = ''; }
          else if (f === '/dev/null') text = '';
          else { const n = sh.vfs.get(sh.vfs.norm(f, sh.cwd)); if (!n || n.t === 'd') { flush(); io.fds[2].w('awk: cannot open "' + f + '" (No such file or directory)\n'); G.set('_err', 2); continue; } text = n.c; }
          G.set('FILENAME', f === '-' ? '' : f); G.set('FNR', 0);
          const rs = toStr(G.get('RS'));
          let recs;
          if (rs === '') recs = text.replace(/^\n+/, '').split(/\n\n+/).map(x => x.replace(/\n+$/, '')).filter((x, i, a) => !(i === a.length - 1 && x === ''));
          else { recs = text.split(rs.length === 1 ? rs : toRe(rs)); if (recs[recs.length - 1] === '') recs.pop(); }
          curInput = { recs, i: 0 };
        }
        if (curInput.i < curInput.recs.length) { const r = curInput.recs[curInput.i++]; G.set('NR', toNum(G.get('NR')) + 1); G.set('FNR', toNum(G.get('FNR')) + 1); return r; }
        curInput = null;
      }
    };
    const fileReaders = new Map();
    const output = (redir, s) => {
      if (!redir) { outBuf += s; return; }
      const dest = toStr(ev(redir.e));
      if (redir.op === '|') { pipes.set(dest, (pipes.get(dest) || '') + s); return; }
      if (dest === '/dev/stdout' || dest === '-') { outBuf += s; return; }
      if (dest === '/dev/stderr') { flush(); io.fds[2].w(s); return; }
      const abs = sh.vfs.norm(dest, sh.cwd);
      if (!files2.has(abs)) { files2.set(abs, true); sh.vfs.write(abs, s, redir.op === '>>'); }
      else sh.vfs.write(abs, s, true);
    };
    const closePipe = cmd => { if (!pipes.has(cmd)) return 0; flush(); const data = pipes.get(cmd); pipes.delete(cmd); const f = sh.fork(); return f.run2(cmd, { in: data, fds: io.fds }); };
    const callFn = (name, argExprs) => {
      const fn = prog.funcs[name]; if (!fn) throw new AwkErr('function ' + name + ' never defined');
      const L = new Map();
      fn.params.forEach((p, i) => {
        const a = argExprs[i];
        if (a && a.t === 'var') { const cur = getVar(a.name); if (cur instanceof Map) { L.set(p, cur); return; } if (cur === undefined && !scope()?.has(a.name)) { /* maybe array passed by reference: create lazily */ const arr = G.get(a.name); if (arr instanceof Map) { L.set(p, arr); return; } L.set(p, undefined); L.set('\u0000ref_' + p, a.name); return; } }
        L.set(p, a ? ev(a) : undefined);
      });
      locals.push(L);
      try { exec(fn.body); return undefined; }
      catch (e) { if (e instanceof Ret) return e.v; throw e; }
      finally {
        locals.pop();
        // arrays created inside for uninitialised by-reference params
        fn.params.forEach(p => { const ref = L.get('\u0000ref_' + p); if (ref && L.get(p) instanceof Map) { const tgt = scope() && scope().has(ref) ? scope() : G; if (!(tgt.get(ref) instanceof Map)) tgt.set(ref, L.get(p)); } });
      }
    };
    function ev(e) {
      switch (e.t) {
        case 'num': return e.v; case 'str': return e.v;
        case 'ere': return truthy(toRe({ ere: e.v }).test(rec) ? 1 : 0) ? 1 : 0;
        case 'group': return ev(e.e);
        case 'var': { const v = getVar(e.name); if (v instanceof Map) throw new AwkErr("can't use array " + e.name + ' in scalar context'); return v; }
        case 'idx': return lookupArr(e.name, true).get(key(e.idx));
        case 'field': return getField(ev(e.e));
        case 'assign': {
          let v = ev(e.v);
          if (e.op !== '=') { const cur = toNum(lget(e.l)); const r = toNum(v); v = arithOp(e.op[0], cur, r); }
          else if (v instanceof StrNum && e.l.t !== 'field') v = v; // keep strnum
          return lset(e.l, v);
        }
        case 'cond': return truthy(ev(e.c)) ? ev(e.a) : ev(e.b);
        case 'or': return truthy(ev(e.l)) || truthy(ev(e.r)) ? 1 : 0;
        case 'and': return truthy(ev(e.l)) && truthy(ev(e.r)) ? 1 : 0;
        case 'in': return lookupArr(e.arr, true).has(key(e.key)) ? 1 : 0;
        case 'match': { const s = toStr(ev(e.l)); const re = e.r.t === 'ere' ? toRe({ ere: e.r.v }) : toRe(ev(e.r)); const m = re.test(s); return (e.neg ? !m : m) ? 1 : 0; }
        case 'cmp': { const a = ev(e.l), b = ev(e.r); const c = cmpVals(a, b); return ({ '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0, '==': c === 0, '!=': c !== 0 })[e.op] ? 1 : 0; }
        case 'cat': return toStr(ev(e.l)) + toStr(ev(e.r));
        case 'bin': return arithOp(e.op, toNum(ev(e.l)), toNum(ev(e.r)));
        case 'not': return truthy(ev(e.e)) ? 0 : 1;
        case 'neg': return -toNum(ev(e.e));
        case 'pos': return toNum(ev(e.e));
        case 'pre': { const v = toNum(lget(e.l)) + (e.op === '++' ? 1 : -1); lset(e.l, v); return v; }
        case 'post': { const v = toNum(lget(e.l)); lset(e.l, v + (e.op === '++' ? 1 : -1)); return v; }
        case 'getline': {
          if (e.cmd) { const cmd = toStr(ev(e.cmd)); let rd = fileReaders.get('|' + cmd); if (!rd) { flush(); const f = sh.fork(); const ob = S.bufSink(); f.run2(cmd, { in: '', fds: { 1: ob, 2: io.fds[2] } }); rd = { recs: ob.buf.split('\n'), i: 0 }; if (rd.recs[rd.recs.length - 1] === '') rd.recs.pop(); fileReaders.set('|' + cmd, rd); } if (rd.i >= rd.recs.length) return 0; const r = rd.recs[rd.i++]; G.set('NR', toNum(G.get('NR')) + 1); if (e.v) lset(e.v, new StrNum(r)); else setRec(r); return 1; }
          if (e.file) { const fn = toStr(ev(e.file)); let rd = fileReaders.get(fn); if (!rd) { const n = sh.vfs.get(sh.vfs.norm(fn, sh.cwd)); if (!n) return -1; rd = { recs: n.c.split('\n'), i: 0 }; if (rd.recs[rd.recs.length - 1] === '') rd.recs.pop(); fileReaders.set(fn, rd); } if (rd.i >= rd.recs.length) return 0; const r = rd.recs[rd.i++]; if (e.v) lset(e.v, new StrNum(r)); else setRec(r); return 1; }
          const r = nextRecord(); if (r == null) return 0; if (e.v) lset(e.v, new StrNum(r)); else setRec(r); return 1;
        }
        case 'call': return e.builtin ? builtin(e) : callFn(e.name, e.args);
      }
      throw new AwkErr('bad expression ' + e.t);
    }
    function arithOp(op, a, b) {
      switch (op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': if (b === 0) throw new AwkErr('division by zero'); return a / b;
        case '%': if (b === 0) throw new AwkErr('division by zero in %'); return a % b;
        case '^': return Math.pow(a, b);
      }
    }
    function builtin(e) {
      const a = e.args;
      switch (e.name) {
        case 'length': { if (!a.length) return [...rec].length; if (a[0].t === 'var') { const v = getVar(a[0].name); if (v instanceof Map) return v.size; } return [...toStr(ev(a[0]))].length; }
        case 'substr': { const s = [...toStr(ev(a[0]))]; let st = toNum(ev(a[1])); let st2 = Math.round(st); let len = a.length > 2 ? toNum(ev(a[2])) : Infinity; let end = len === Infinity ? Infinity : Math.round(st + len); if (st2 < 1) st2 = 1; if (end === Infinity) end = s.length + 1; return s.slice(st2 - 1, Math.max(st2 - 1, end - 1)).join(''); }
        case 'index': { const i = toStr(ev(a[0])).indexOf(toStr(ev(a[1]))); return i + 1; }
        case 'split': { const s = toStr(ev(a[0])); const arr = lookupArr(a[1].name, true); arr.clear(); const sep = a.length > 2 ? (a[2].t === 'ere' ? { ere: a[2].v } : ev(a[2])) : G.get('FS'); let parts; if (sep && sep.ere != null) parts = s === '' ? [] : s.split(toRe(sep)); else parts = splitRec(s, sep); parts.forEach((p, i) => arr.set(String(i + 1), new StrNum(p))); return parts.length; }
        case 'sub': case 'gsub': {
          const re0 = a[0].t === 'ere' ? toRe({ ere: a[0].v }) : toRe(ev(a[0]));
          const re = new RegExp(re0.source, 'g'); const repl = toStr(ev(a[1])); const target = a[2] || { t: 'field', e: { t: 'num', v: 0 } };
          const s = toStr(lget(target)); let n = 0;
          const res = s.replace(re, (m) => { if (e.name === 'sub' && n > 0) return m; n++; let o = ''; for (let i = 0; i < repl.length; i++) { if (repl[i] === '\\' && (repl[i + 1] === '&' || repl[i + 1] === '\\')) { o += repl[i + 1]; i++; } else if (repl[i] === '&') o += m; else o += repl[i]; } return o; });
          if (n) lset(target, res);
          return n;
        }
        case 'match': { const s = toStr(ev(a[0])); const re = a[1].t === 'ere' ? toRe({ ere: a[1].v }) : toRe(ev(a[1])); const m = re.exec(s); if (m) { G.set('RSTART', m.index + 1); G.set('RLENGTH', m[0].length); return m.index + 1; } G.set('RSTART', 0); G.set('RLENGTH', -1); return 0; }
        case 'sprintf': { const vals = a.map(ev); return sprintf(toStr(vals[0]), vals.slice(1)); }
        case 'tolower': return toStr(ev(a[0])).toLowerCase();
        case 'toupper': return toStr(ev(a[0])).toUpperCase();
        case 'int': return Math.trunc(toNum(ev(a[0])));
        case 'sqrt': return Math.sqrt(toNum(ev(a[0]))); case 'exp': return Math.exp(toNum(ev(a[0]))); case 'log': return Math.log(toNum(ev(a[0])));
        case 'sin': return Math.sin(toNum(ev(a[0]))); case 'cos': return Math.cos(toNum(ev(a[0]))); case 'atan2': return Math.atan2(toNum(ev(a[0])), toNum(ev(a[1])));
        case 'rand': randState = (randState * 1103515245 + 12345) % 2147483648; return randState / 2147483648;
        case 'srand': { const old = seed; seed = a.length ? toNum(ev(a[0])) : Math.floor(sh.clock / 1000); randState = seed || 1; return old; }
        case 'system': { flush(); const f = sh.fork(); const st = f.run2(toStr(ev(a[0])), { in: '', fds: io.fds }); sh.steps = f.steps; return st; }
        case 'close': { const c = toStr(ev(a[0])); fileReaders.delete(c); fileReaders.delete('|' + c); return closePipe(c); }
        case 'fflush': flush(); return 0;
      }
    }
    function exec(s) {
      sh.tick();
      switch (s.t) {
        case 'block': for (const x of s.list) exec(x); return;
        case 'expr': ev(s.e); return;
        case 'print': {
          const ofs = toStr(G.get('OFS')), ors = toStr(G.get('ORS'));
          const parts = s.args.length ? s.args.map(x => { const v = ev(x); return typeof v === 'number' ? fmtNum(v, toStr(G.get('OFMT'))) : toStr(v); }) : [rec];
          output(s.redir, parts.join(ofs) + ors); return;
        }
        case 'printf': { const vals = s.args.map(ev); if (!vals.length) throw new AwkErr('printf: no format'); output(s.redir, sprintf(toStr(vals[0]), vals.slice(1))); return; }
        case 'if': if (truthy(ev(s.c))) exec(s.a); else if (s.b) exec(s.b); return;
        case 'while': while (truthy(ev(s.c))) { sh.tick(); try { exec(s.body); } catch (e) { if (e instanceof Brk) break; if (e instanceof Cont) continue; throw e; } } return;
        case 'do': do { sh.tick(); try { exec(s.body); } catch (e) { if (e instanceof Brk) break; if (e instanceof Cont) continue; throw e; } } while (truthy(ev(s.c))); return;
        case 'for': for (s.init && exec(s.init); s.c ? truthy(ev(s.c)) : true; s.step && exec(s.step)) { sh.tick(); try { exec(s.body); } catch (e) { if (e instanceof Brk) break; if (e instanceof Cont) continue; throw e; } } return;
        case 'forin': { const arr = lookupArr(s.arr, true); const keys = [...arr.keys()]; for (const k2 of keys) { if (!arr.has(k2)) continue; sh.tick(); lset({ t: 'var', name: s.v }, new StrNum(k2)); try { exec(s.body); } catch (e) { if (e instanceof Brk) break; if (e instanceof Cont) continue; throw e; } } return; }
        case 'break': throw new Brk(); case 'continue': throw new Cont(); case 'next': throw new Nxt();
        case 'exit': throw new Ext(s.e ? Math.trunc(toNum(ev(s.e))) : null);
        case 'return': throw new Ret(s.e ? ev(s.e) : undefined);
        case 'delete': { const arr = lookupArr(s.name, true); if (s.idx) arr.delete(key(s.idx)); else arr.clear(); return; }
      }
    }
    let exitCode = 0; let exiting = false;
    const finish = () => { flush(); for (const c of [...pipes.keys()]) closePipe(c); flush(); };
    try {
      try { for (const b of prog.begin) exec(b); }
      catch (e) { if (e instanceof Ext) { exiting = true; if (e.c != null) exitCode = e.c; } else if (e instanceof Nxt) throw new AwkErr('improper use of next'); else throw e; }
      if (!exiting && (prog.rules.length || prog.end.length)) {
        inputQueue = files.length ? files.slice() : ['-'];
        if (!files.some(f => typeof f === 'string')) inputQueue.push('-');
        let r;
        recLoop: while ((r = nextRecord()) != null) {
          setRec(r);
          for (let ri = 0; ri < prog.rules.length; ri++) {
            const rule = prog.rules[ri];
            let ok;
            if (rule.pat2) {
              if (rngState.get(ri)) { ok = true; if (truthy(ev(rule.pat2))) rngState.set(ri, false); }
              else if (truthy(ev(rule.pat))) { ok = true; if (!truthy(ev(rule.pat2))) rngState.set(ri, true); }
              else ok = false;
            } else ok = !rule.pat || truthy(ev(rule.pat));
            if (!ok) continue;
            try { if (rule.body) exec(rule.body); else outBuf += rec + toStr(G.get('ORS')); }
            catch (e) { if (e instanceof Nxt) continue recLoop; if (e instanceof Ext) { exiting = true; if (e.c != null) exitCode = e.c; break recLoop; } throw e; }
          }
          if (outBuf.length > 65536) flush();
        }
      }
      try { for (const b of prog.end) exec(b); }
      catch (e) { if (e instanceof Ext) { if (e.c != null) exitCode = e.c; } else throw e; }
    } finally { finish(); }
    return exitCode || G.get('_err') || 0;
  }

  CM.awk = (sh, args, io) => {
    let fs = null; const assigns = []; let prog = null; let i = 0; let progFile = null;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '-F') { fs = args[++i]; continue; }
      if (/^-F./.test(a)) { fs = a.slice(2); continue; }
      if (a === '-v') { const m = args[++i].match(/^([A-Za-z_]\w*)=([\s\S]*)$/); assigns.push([m[1], unesc(m[2])]); continue; }
      if (/^-v./.test(a)) { const m = a.slice(2).match(/^([A-Za-z_]\w*)=([\s\S]*)$/); assigns.push([m[1], unesc(m[2])]); continue; }
      if (a === '-f') { progFile = args[++i]; continue; }
      if (a === '--') { i++; break; }
      break;
    }
    if (progFile) { const n = sh.vfs.get(sh.vfs.norm(progFile, sh.cwd)); if (!n) { io.fds[2].w("awk: couldn't open file " + progFile + '\n'); return 2; } prog = n.c; }
    else prog = args[i++];
    if (prog == null) { io.fds[2].w('usage: awk [-F value] [-v var=value] [--] \'program text\' [file ...]\n'); return 2; }
    if (fs === 't') fs = '\t';
    if (fs != null) fs = unesc(fs);
    const files = args.slice(i).map(f => { const m = f.match(/^([A-Za-z_]\w*)=([\s\S]*)$/); return m ? { name: m[1], value: unesc(m[2]) } : f; });
    try { return run(sh, io, prog, files, assigns, fs); }
    catch (e) {
      if (e instanceof AwkErr) { io.fds[2].w('awk: ' + (/syntax error|runaway/.test(e.message) ? 'line 1: ' : 'run time error: ') + e.message + '\n'); return 2; }
      throw e;
    }
  };
  function unesc(s) { return s.replace(/\\(.)/g, (m, c) => ({ n: '\n', t: '\t', '\\': '\\', r: '\r' })[c] ?? m); }
  CM.gawk = CM.awk; CM.mawk = CM.awk;
  S.awkSprintf = sprintf;
})(typeof window !== 'undefined' ? window : globalThis);

/* Bash Explorer — a jq 1.7 subset (the filters cloud engineers use daily). */
(function (root) {
  'use strict';
  const S = root.BashSim || require('./bash.js');
  const CM = S.COMMANDS;
  class JqErr extends Error { constructor(m, v) { super(m); this.v = v; } }
  class Break {}

  /* ---------- lexer ---------- */
  function lex(src) {
    const T = []; let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (c === '"') { // string with \( ) interpolation
        const parts = []; let s = ''; let j = i + 1;
        while (j < src.length && src[j] !== '"') {
          if (src[j] === '\\') {
            const n = src[j + 1];
            if (n === '(') { parts.push(s); s = ''; let depth = 1, k = j + 2; while (k < src.length && depth) { if (src[k] === '(') depth++; else if (src[k] === ')') depth--; if (src[k] === '"') { k++; while (src[k] !== '"') { if (src[k] === '\\') k++; k++; } } k++; } parts.push({ expr: src.slice(j + 2, k - 1) }); j = k; continue; }
            s += ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f' })[n] ?? (n === 'u' ? String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16)) : n); j += n === 'u' ? 6 : 2; continue;
          }
          s += src[j++];
        }
        parts.push(s); T.push({ t: 'str', parts }); i = j + 1; continue;
      }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) { const m = src.slice(i).match(/^\d*\.?\d+([eE][-+]?\d+)?/); T.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
      if (c === '@') { const m = src.slice(i).match(/^@[a-z0-9]+/); T.push({ t: 'format', v: m[0] }); i += m[0].length; continue; }
      if (c === '$') { const m = src.slice(i).match(/^\$(__loc__|[A-Za-z_][A-Za-z0-9_]*)/); T.push({ t: 'var', v: m[1] }); i += m[0].length; continue; }
      if (c === '.' && /[A-Za-z_]/.test(src[i + 1] || '')) { const m = src.slice(i + 1).match(/^[A-Za-z_][A-Za-z0-9_]*/); T.push({ t: 'field', v: m[0] }); i += 1 + m[0].length; continue; }
      if (/[A-Za-z_]/.test(c)) { const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*(::[A-Za-z_][A-Za-z0-9_]*)*/); T.push({ t: 'id', v: m[0] }); i += m[0].length; continue; }
      const two = src.slice(i, i + 2);
      if (['==', '!=', '<=', '>=', '//', '|=', '+=', '-=', '*=', '/=', '..', '?/'].includes(two)) { if (two === '?/' && src[i + 2] === '/') { T.push({ t: 'op', v: '?//' }); i += 3; continue; } if (two !== '?/') { if (two === '//' && src[i + 2] === '=') { T.push({ t: 'op', v: '//=' }); i += 3; continue; } T.push({ t: 'op', v: two }); i += 2; continue; } }
      if ('.[](){}|,:;+-*/%<>=?'.includes(c)) { T.push({ t: 'op', v: c }); i++; continue; }
      throw new JqErr('syntax error, unexpected INVALID_CHARACTER (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
    }
    T.push({ t: 'eof' });
    return T;
  }

  /* ---------- parser ---------- */
  function parse(src) {
    const T = lex(src); let k = 0;
    const is = (t, v) => T[k].t === t && (v === undefined || T[k].v === v);
    const op = v => is('op', v);
    const kw = v => is('id', v);
    const eat = (t, v) => { if (!is(t, v)) throw new JqErr('syntax error, unexpected ' + (T[k].v || T[k].t) + ' at <top-level>, line 1:\n' + src); return T[k++]; };
    const defs = {};
    const ast = pipe();
    if (!is('eof')) throw new JqErr('syntax error, unexpected ' + (T[k].v || T[k].t) + ', expecting end of file (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
    return { ast, defs };
    function pipe() {
      if (kw('def')) { k++; const name = eat('id').v; const params = []; if (op('(')) { k++; while (!op(')')) { const p = T[k++]; params.push(p.t === 'var' ? '$' + p.v : p.v); if (op(';')) k++; } k++; } eat('op', ':'); const body = pipe(); eat('op', ';'); const rest = pipe(); return { t: 'def', name, params, body, rest }; }
      let l = comma();
      if (kw('as')) { k++; const pat = pattern(); eat('op', '|'); const body = pipe(); return { t: 'as', src: l, pat, body }; }
      while (op('|')) { k++; const r = pipe(); l = { t: 'pipe', l, r }; }
      return l;
    }
    function pattern() { if (is('var')) return { v: T[k++].v }; if (op('[')) { k++; const items = []; while (!op(']')) { items.push(pattern()); if (op(',')) k++; } k++; return { arr: items }; } if (op('{')) { k++; const items = []; while (!op('}')) { if (is('var')) { const v = T[k++].v; items.push({ key: v, pat: { v } }); } else { const key = is('id') ? T[k++].v : T[k++].parts[0]; eat('op', ':'); items.push({ key, pat: pattern() }); } if (op(',')) k++; } k++; return { obj: items }; } throw new JqErr('bad pattern'); }
    function comma() { let l = alt(); while (op(',')) { k++; l = { t: 'comma', l, r: alt() }; } return l; }
    function alt() { let l = orE(); if (op('//')) { k++; return { t: 'alt', l, r: alt() }; } if (['|=', '+=', '-=', '*=', '/=', '//=', '='].some(o => op(o))) { const o = T[k++].v; return { t: 'update', op: o, l, r: alt() }; } return l; }
    function orE() { let l = andE(); while (kw('or')) { k++; l = { t: 'or', l, r: andE() }; } return l; }
    function andE() { let l = cmp(); while (kw('and')) { k++; l = { t: 'and', l, r: cmp() }; } return l; }
    function cmp() { let l = add(); if (['==', '!=', '<', '<=', '>', '>='].some(o => op(o))) { const o = T[k++].v; l = { t: 'cmp', op: o, l, r: add() }; } return l; }
    function add() { let l = mul(); while (op('+') || op('-')) { const o = T[k++].v; l = { t: 'arith', op: o, l, r: mul() }; } return l; }
    function mul() { let l = unary(); while (op('*') || op('/') || op('%')) { const o = T[k++].v; l = { t: 'arith', op: o, l, r: unary() }; } return l; }
    function unary() { if (op('-')) { k++; return { t: 'neg', e: postfix() }; } return postfix(); }
    function postfix() {
      let e = term();
      for (;;) {
        if (is('field')) { e = { t: 'pipe', l: e, r: { t: 'index', key: { t: 'lit', v: T[k++].v } } }; continue; }
        if (op('.') && T[k + 1].t === 'str') { k++; e = { t: 'pipe', l: e, r: { t: 'index', key: strNode(T[k++]) } }; continue; }
        if (op('.') && T[k + 1].t === 'op' && T[k + 1].v === '[') { k++; continue; }
        if (op('[')) { k++; e = { t: 'pipe', l: e, r: bracket() }; continue; }
        if (op('?')) { k++; e = { t: 'try', e }; continue; }
        if (kw('as') || !e) break;
        break;
      }
      return e;
    }
    function bracket() {
      if (op(']')) { k++; return { t: 'each' }; }
      if (op(':')) { k++; const to = pipe(); eat('op', ']'); return { t: 'slice', from: null, to }; }
      const a = pipe();
      if (op(':')) { k++; const to = op(']') ? null : pipe(); eat('op', ']'); return { t: 'slice', from: a, to }; }
      eat('op', ']'); return { t: 'index', key: a };
    }
    function strNode(tok) { if (tok.parts.length === 1) return { t: 'lit', v: tok.parts[0] }; return { t: 'interp', parts: tok.parts.map(p => typeof p === 'string' ? p : parse(p.expr).ast) }; }
    function term() {
      const t = T[k];
      if (op('.')) { k++; if (T[k].t === 'str') return { t: 'index', key: strNode(T[k++]) }; if (op('[')) { k++; return bracket(); } return { t: 'id' }; }
      if (op('..')) { k++; return { t: 'call', name: 'recurse', args: [] }; }
      if (is('field')) { k++; return { t: 'index', key: { t: 'lit', v: t.v } }; }
      if (is('num')) { k++; return { t: 'lit', v: t.v }; }
      if (is('str')) { k++; return strNode(t); }
      if (is('format')) { k++; if (is('str')) { const s = T[k++]; return { t: 'fmtstr', fmt: t.v, parts: s.parts.map(p => typeof p === 'string' ? p : parse(p.expr).ast) }; } return { t: 'format', v: t.v }; }
      if (is('var')) { k++; return { t: 'var', v: t.v }; }
      if (op('(')) { k++; const e = pipe(); eat('op', ')'); return e; }
      if (op('[')) { k++; if (op(']')) { k++; return { t: 'arr', e: null }; } const e = pipe(); eat('op', ']'); return { t: 'arr', e }; }
      if (op('{')) { k++; const items = []; while (!op('}')) { let key, val; if (is('var')) { const v = T[k++].v; key = { t: 'lit', v }; val = { t: 'var', v }; } else if (is('id') || is('field')) { const name = T[k++].v; key = { t: 'lit', v: name }; if (op(':')) { k++; val = objVal(); } else val = { t: 'index', key: { t: 'lit', v: name } }; } else if (is('str')) { key = strNode(T[k++]); if (op(':')) { k++; val = objVal(); } else val = { t: 'index', key }; } else if (op('(')) { k++; key = pipe(); eat('op', ')'); eat('op', ':'); val = objVal(); } else if (is('format')) { key = { t: 'format', v: T[k++].v }; eat('op', ':'); val = objVal(); } else throw new JqErr('syntax error in object construction'); items.push({ key, val }); if (op(',')) k++; else if (!op('}')) throw new JqErr('syntax error, unexpected ' + (T[k].v || T[k].t) + ' in object'); } k++; return { t: 'obj', items }; }
      if (kw('if')) { k++; const c = pipe(); eat('id', 'then'); const a = pipe(); const elifs = []; while (kw('elif')) { k++; const c2 = pipe(); eat('id', 'then'); elifs.push([c2, pipe()]); } let b = null; if (kw('else')) { k++; b = pipe(); } eat('id', 'end'); return { t: 'if', c, a, elifs, b }; }
      if (kw('try')) { k++; const e = postfix(); let c = null; if (kw('catch')) { k++; c = postfix(); } return { t: 'try', e, c }; }
      if (kw('reduce')) { k++; const s = postfix(); eat('id', 'as'); const pat = pattern(); eat('op', '('); const init = pipe(); eat('op', ';'); const upd = pipe(); eat('op', ')'); return { t: 'reduce', s, pat, init, upd }; }
      if (kw('foreach')) { k++; const s = postfix(); eat('id', 'as'); const pat = pattern(); eat('op', '('); const init = pipe(); eat('op', ';'); const upd = pipe(); let ext = null; if (op(';')) { k++; ext = pipe(); } eat('op', ')'); return { t: 'foreach', s, pat, init, upd, ext }; }
      if (kw('label')) { k++; const v = eat('var').v; eat('op', '|'); return { t: 'label', v, e: pipe() }; }
      if (kw('not')) { k++; return { t: 'call', name: 'not', args: [] }; }
      if (kw('true') || kw('false') || kw('null')) { const v = T[k++].v; return { t: 'lit', v: v === 'true' ? true : v === 'false' ? false : null }; }
      if (is('id')) { k++; const args = []; if (op('(')) { k++; while (true) { args.push(pipe()); if (op(';')) { k++; continue; } break; } eat('op', ')'); } return { t: 'call', name: t.v, args }; }
      throw new JqErr('syntax error, unexpected ' + (t.v || t.t) + ' (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
    }
    function objVal() { // object values bind tighter than ','
      let l = alt0(); while (op('|')) { k++; l = { t: 'pipe', l, r: alt0() }; } return l;
    }
    function alt0() { let l = orE(); if (op('//')) { k++; return { t: 'alt', l, r: alt0() }; } return l; }
  }

  /* ---------- runtime ---------- */
  const type = v => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string';
  const ORDER = { null: 0, boolean: 1, number: 3, string: 4, array: 5, object: 6 };
  function cmpv(a, b) {
    const ta = type(a), tb = type(b);
    if (ta !== tb) { if (ta === 'boolean' && tb === 'boolean') {} return ORDER[ta] - ORDER[tb] || (ta === 'boolean' ? (a ? 1 : 0) - (b ? 1 : 0) : 0); }
    switch (ta) {
      case 'null': return 0; case 'boolean': return (a ? 1 : 0) - (b ? 1 : 0); case 'number': return a - b;
      case 'string': return a < b ? -1 : a > b ? 1 : 0;
      case 'array': for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = cmpv(a[i], b[i]); if (c) return c; } return a.length - b.length;
      case 'object': { const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); const c = cmpv(ka, kb); if (c) return c; for (const x of ka) { const d = cmpv(a[x], b[x]); if (d) return d; } return 0; }
    }
  }
  const truthy = v => v !== null && v !== false;
  const desc = v => { const s = JSON.stringify(v); return type(v) + ' (' + (s.length > 11 ? s.slice(0, 10) + '...' : s) + ')'; };
  function dump(v, indent, sortKeys, lvl) {
    lvl = lvl || 0;
    if (v === null || typeof v !== 'object') return typeof v === 'number' ? numStr(v) : JSON.stringify(v);
    const pad = indent ? '\n' + ' '.repeat(indent * (lvl + 1)) : '', end = indent ? '\n' + ' '.repeat(indent * lvl) : '';
    if (Array.isArray(v)) { if (!v.length) return '[]'; return '[' + v.map(x => pad + dump(x, indent, sortKeys, lvl + 1)).join(',') + end + ']'; }
    let ks = Object.keys(v); if (sortKeys) ks = ks.sort(); if (!ks.length) return '{}';
    return '{' + ks.map(x => pad + JSON.stringify(x) + (indent ? ': ' : ':') + dump(v[x], indent, sortKeys, lvl + 1)).join(',') + end + '}';
  }
  function numStr(n) { if (!isFinite(n)) return n > 0 ? '1.7976931348623157e+308' : n < 0 ? '-1.7976931348623157e+308' : 'null'; if (Number.isInteger(n) && Math.abs(n) >= 1e17) return n.toExponential().replace('e+', 'e+'); return String(n); }
  function tostr(v) { return typeof v === 'string' ? v : dump(v, 0); }

  function getPath(v, path) { for (const p of path) { if (v == null) return null; v = v[p]; if (v === undefined) return null; } return v; }
  function setPath(v, path, val) {
    if (!path.length) return val;
    const [h, ...rest] = path;
    if (typeof h === 'number') { const a = v == null ? [] : v.slice(); const i = h < 0 ? a.length + h : h; while (a.length < i) a.push(null); a[i] = setPath(a[i] === undefined ? null : a[i], rest, val); return a; }
    const o = v == null ? {} : Object.assign({}, v); o[h] = setPath(o[h] === undefined ? null : o[h], rest, val); return o;
  }
  function delPaths(v, paths) {
    paths.sort((a, b) => cmpv(b, a));
    for (const p of paths) {
      const parent = p.slice(0, -1), last = p[p.length - 1];
      const par = getPath(v, parent); if (par == null) continue;
      let np; if (Array.isArray(par)) { np = par.slice(); np.splice(last < 0 ? par.length + last : last, 1); } else { np = Object.assign({}, par); delete np[last]; }
      v = setPath(v, parent, np);
    }
    return v;
  }

  function Ctx(env, defs) { this.env = env; this.defs = defs; }
  function evalJ(e, input, cx) {
    switch (e.t) {
      case 'id': return [input];
      case 'lit': return [e.v];
      case 'interp': { let res = ['']; for (const p of e.parts) { if (typeof p === 'string') { res = res.map(s => s + p); continue; } const vals = evalJ(p, input, cx); const n = []; for (const s of res) for (const v of vals) n.push(s + tostr(v)); res = n; } return res; }
      case 'fmtstr': { let res = ['']; for (const p of e.parts) { if (typeof p === 'string') { res = res.map(s => s + p); continue; } const vals = evalJ(p, input, cx); const n = []; for (const s of res) for (const v of vals) n.push(s + fmt(e.fmt, v)); res = n; } return res; }
      case 'format': return [fmt(e.v, input)];
      case 'var': { if (e.v === 'ENV') { return [cx.env.$ENV || {}]; } if (e.v === '__loc__') return [{ file: '<stdin>', line: 1 }]; if (!(e.v in cx.env)) throw new JqErr('$' + e.v + ' is not defined at <top-level>, line 1:'); return [cx.env[e.v]]; }
      case 'pipe': { const out = []; for (const v of evalJ(e.l, input, cx)) out.push(...evalJ(e.r, v, cx)); return out; }
      case 'comma': return evalJ(e.l, input, cx).concat(evalJ(e.r, input, cx));
      case 'index': {
        const out = [];
        for (const key of evalJ(e.key, input, cx)) {
          if (input === null) { out.push(null); continue; }
          if (typeof key === 'string') { if (type(input) !== 'object') throw new JqErr('Cannot index ' + type(input) + ' with "' + key + '"'); out.push(input[key] === undefined ? null : input[key]); continue; }
          if (typeof key === 'number') { if (!Array.isArray(input)) throw new JqErr('Cannot index ' + type(input) + ' with number'); const i = Math.floor(key < 0 ? input.length + key : key); out.push(input[i] === undefined ? null : input[i]); continue; }
          if (key === null && type(input) === 'object') { out.push(null); continue; }
          throw new JqErr('Cannot index ' + type(input) + ' with ' + type(key));
        }
        return out;
      }
      case 'slice': {
        if (input === null) return [null];
        const from = e.from ? evalJ(e.from, input, cx)[0] : 0; const len = input.length; const to = e.to ? evalJ(e.to, input, cx)[0] : len;
        const f = n => n == null ? null : Math.max(0, Math.min(len, n < 0 ? len + n : n));
        const a = f(from == null ? 0 : Math.floor(from)), b = f(to == null ? len : Math.ceil(to));
        if (typeof input === 'string' || Array.isArray(input)) return [input.slice(a, Math.max(a, b))];
        throw new JqErr('Cannot index ' + type(input) + ' with object');
      }
      case 'each': { if (Array.isArray(input)) return input.slice(); if (type(input) === 'object') return Object.values(input); throw new JqErr('Cannot iterate over ' + (input === null ? 'null' : desc(input))); }
      case 'try': { try { return evalJ(e.e, input, cx); } catch (x) { if (x instanceof Break) throw x; if (!(x instanceof JqErr)) throw x; if (e.c) return evalJ(e.c, x.v !== undefined ? x.v : x.message, cx); return []; } }
      case 'arr': return [e.e ? evalJ(e.e, input, cx) : []];
      case 'obj': {
        let res = [{}];
        for (const it of e.items) {
          const keys = it.key.t === 'format' ? [it.key.v] : evalJ(it.key, input, cx); const vals = evalJ(it.val, input, cx); const n = [];
          for (const o of res) for (const kk of keys) { if (typeof kk !== 'string') throw new JqErr('Object keys must be strings'); for (const v of vals) { const c = Object.assign({}, o); c[kk] = v; n.push(c); } }
          res = n;
        }
        return res;
      }
      case 'neg': return evalJ(e.e, input, cx).map(v => { if (typeof v !== 'number') throw new JqErr(desc(v) + ' cannot be negated'); return -v; });
      case 'arith': { const out = []; for (const b of evalJ(e.r, input, cx)) for (const a of evalJ(e.l, input, cx)) out.push(arith(e.op, a, b)); return out; }
      case 'cmp': { const out = []; for (const b of evalJ(e.r, input, cx)) for (const a of evalJ(e.l, input, cx)) { const c = cmpv(a, b); out.push({ '==': c === 0, '!=': c !== 0, '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0 }[e.op]); } return out; }
      case 'and': { const out = []; for (const a of evalJ(e.l, input, cx)) { if (!truthy(a)) { out.push(false); continue; } for (const b of evalJ(e.r, input, cx)) out.push(truthy(b)); } return out; }
      case 'or': { const out = []; for (const a of evalJ(e.l, input, cx)) { if (truthy(a)) { out.push(true); continue; } for (const b of evalJ(e.r, input, cx)) out.push(truthy(b)); } return out; }
      case 'alt': { let l; try { l = evalJ(e.l, input, cx).filter(truthy); } catch (x) { if (!(x instanceof JqErr)) throw x; l = []; } return l.length ? l : evalJ(e.r, input, cx); }
      case 'if': { const out = []; for (const c of evalJ(e.c, input, cx)) { if (truthy(c)) out.push(...evalJ(e.a, input, cx)); else if (e.elifs.length) out.push(...evalJ({ t: 'if', c: e.elifs[0][0], a: e.elifs[0][1], elifs: e.elifs.slice(1), b: e.b }, input, cx)); else out.push(...(e.b ? evalJ(e.b, input, cx) : [input])); } return out; }
      case 'as': { const out = []; for (const v of evalJ(e.src, input, cx)) { const env = bind(e.pat, v, Object.assign({}, cx.env)); out.push(...evalJ(e.body, input, new Ctx(env, cx.defs))); } return out; }
      case 'reduce': { let accs = evalJ(e.init, input, cx); let acc = accs[accs.length - 1]; for (const v of evalJ(e.s, input, cx)) { const env = bind(e.pat, v, Object.assign({}, cx.env)); const r = evalJ(e.upd, acc, new Ctx(env, cx.defs)); acc = r.length ? r[r.length - 1] : null; } return [acc]; }
      case 'foreach': { const out = []; let acc = evalJ(e.init, input, cx)[0]; for (const v of evalJ(e.s, input, cx)) { const env = bind(e.pat, v, Object.assign({}, cx.env)); const c2 = new Ctx(env, cx.defs); for (const r of evalJ(e.upd, acc, c2)) { acc = r; out.push(...(e.ext ? evalJ(e.ext, acc, c2) : [acc])); } } return out; }
      case 'label': { try { return evalJ(e.e, input, cx); } catch (x) { if (x instanceof Break) return []; throw x; } }
      case 'update': {
        const paths = paths_(e.l, input, cx);
        if (e.op === '=') { const out = []; for (const rv of evalJ(e.r, input, cx)) { let v = input; for (const p of paths) v = setPath(v, p, rv); out.push(v); } return out; }
        let v = input;
        for (const p of paths) {
          const cur = getPath(v, p);
          if (e.op === '|=') { const r = evalJ(e.r, cur, cx); v = r.length ? setPath(v, p, r[0]) : delPaths(v, [p]); }
          else { const rhs = evalJ(e.r, input, cx)[0]; v = setPath(v, p, e.op === '//=' ? (truthy(cur) ? cur : rhs) : arith(e.op[0], cur, rhs)); }
        }
        return [v];
      }
      case 'def': { const defs = Object.assign({}, cx.defs); defs[e.name + '/' + e.params.length] = { params: e.params, body: e.body, cx: null }; const c2 = new Ctx(cx.env, defs); defs[e.name + '/' + e.params.length].cx = c2; return evalJ(e.rest, input, c2); }
      case 'call': return call(e, input, cx);
    }
    throw new JqErr('unknown node ' + e.t);
  }
  function bind(pat, v, env) {
    if (pat.v) { env[pat.v] = v; return env; }
    if (pat.arr) { pat.arr.forEach((p, i) => bind(p, Array.isArray(v) ? (v[i] === undefined ? null : v[i]) : null, env)); return env; }
    if (pat.obj) { pat.obj.forEach(it => bind(it.pat, v && v[it.key] !== undefined ? v[it.key] : null, env)); if (pat.obj.some(it => it.pat.v === it.key)) {} return env; }
    return env;
  }
  function paths_(e, input, cx) {
    switch (e.t) {
      case 'id': return [[]];
      case 'index': return evalJ(e.key, input, cx).map(k => [k]);
      case 'each': { if (Array.isArray(input)) return input.map((x, i) => [i]); if (input && typeof input === 'object') return Object.keys(input).map(k => [k]); return []; }
      case 'slice': return [[{ start: e.from ? evalJ(e.from, input, cx)[0] : null, end: e.to ? evalJ(e.to, input, cx)[0] : null }]];
      case 'pipe': { const out = []; for (const p of paths_(e.l, input, cx)) { const v = getPath(input, p); for (const q of paths_(e.r, v, cx)) out.push(p.concat(q)); } return out; }
      case 'comma': return paths_(e.l, input, cx).concat(paths_(e.r, input, cx));
      case 'try': try { return paths_(e.e, input, cx); } catch (x) { return []; }
      case 'call':
        if (e.name === 'select') return truthy(evalJ(e.args[0], input, cx)[0]) ? [[]] : [];
        if (e.name === 'recurse' || e.name === '..') { const out = []; const walk = (v, p) => { out.push(p); if (Array.isArray(v)) v.forEach((x, i) => walk(x, p.concat([i]))); else if (v && typeof v === 'object') Object.keys(v).forEach(k => walk(v[k], p.concat([k]))); }; walk(input, []); return out; }
        if (e.name === 'first') return [[0]]; if (e.name === 'last') return [[-1]];
        if (e.name === 'empty') return [];
        if (cx.defs[e.name + '/' + e.args.length]) { const d = cx.defs[e.name + '/' + e.args.length]; if (!e.args.length) return paths_(d.body, input, d.cx); }
        break;
      case 'if': { const c = evalJ(e.c, input, cx)[0]; if (truthy(c)) return paths_(e.a, input, cx); return e.b ? paths_(e.b, input, cx) : [[]]; }
    }
    throw new JqErr('Invalid path expression with result ' + JSON.stringify(evalJ(e, input, cx)[0]));
  }
  function arith(op, a, b) {
    switch (op) {
      case '+': if (a === null) return b; if (b === null) return a; if (typeof a === 'number' && typeof b === 'number') return a + b; if (typeof a === 'string' && typeof b === 'string') return a + b; if (Array.isArray(a) && Array.isArray(b)) return a.concat(b); if (type(a) === 'object' && type(b) === 'object') return Object.assign({}, a, b); break;
      case '-': if (typeof a === 'number' && typeof b === 'number') return a - b; if (Array.isArray(a) && Array.isArray(b)) return a.filter(x => !b.some(y => cmpv(x, y) === 0)); break;
      case '*': if (typeof a === 'number' && typeof b === 'number') return a * b; if (typeof a === 'string' && typeof b === 'number') return b > 0 ? a.repeat(Math.ceil(b)) : null; if (type(a) === 'object' && type(b) === 'object') return deepMerge(a, b); break;
      case '/': if (typeof a === 'number' && typeof b === 'number') { if (b === 0) throw new JqErr(desc(a) + ' and ' + desc(b) + ' cannot be divided because the divisor is zero'); return a / b; } if (typeof a === 'string' && typeof b === 'string') return a.split(b); break;
      case '%': if (typeof a === 'number' && typeof b === 'number') { if (Math.trunc(b) === 0) throw new JqErr(desc(a) + ' and ' + desc(b) + ' cannot be divided because the divisor is zero'); return Math.trunc(a) % Math.trunc(b); } break;
    }
    throw new JqErr(desc(a) + ' and ' + desc(b) + ' cannot be ' + ({ '+': 'added', '-': 'subtracted', '*': 'multiplied', '/': 'divided', '%': 'divided' })[op]);
  }
  function deepMerge(a, b) { const o = Object.assign({}, a); for (const k of Object.keys(b)) o[k] = type(o[k]) === 'object' && type(b[k]) === 'object' ? deepMerge(o[k], b[k]) : b[k]; return o; }
  function fmt(f, v) {
    switch (f) {
      case '@text': return tostr(v);
      case '@json': return dump(v, 0);
      case '@csv': case '@tsv': {
        if (!Array.isArray(v)) throw new JqErr(desc(v) + ' cannot be ' + (f === '@csv' ? 'csv' : 'tsv') + '-formatted, only an array can be');
        return v.map(x => { if (typeof x === 'number') return numStr(x); if (x === null) return ''; if (typeof x === 'boolean') return String(x); if (typeof x !== 'string') throw new JqErr(desc(x) + ' is not valid in a csv row'); return f === '@csv' ? '"' + x.replace(/"/g, '""') + '"' : x.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r'); }).join(f === '@csv' ? ',' : '\t');
      }
      case '@sh': { const q = x => { if (typeof x === 'string') return "'" + x.replace(/'/g, "'\\''") + "'"; if (x === null || typeof x !== 'object') return tostr(x); throw new JqErr(desc(x) + ' can not be escaped for shell'); }; return Array.isArray(v) ? v.map(q).join(' ') : q(v); }
      case '@base64': { const s = tostr(v); const b = new TextEncoder().encode(s); let bin = ''; b.forEach(x => bin += String.fromCharCode(x)); return typeof btoa !== 'undefined' ? btoa(bin) : Buffer.from(b).toString('base64'); }
      case '@base64d': { const s = tostr(v); const bin = typeof atob !== 'undefined' ? atob(s) : Buffer.from(s, 'base64').toString('binary'); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); }
      case '@uri': return [...new TextEncoder().encode(tostr(v))].map(b => /[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
      case '@html': return tostr(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
    }
    throw new JqErr(f + ' is not a valid format');
  }
  function toRe(re, flags) { let fl = ''; if (flags) { if (flags.includes('i')) fl += 'i'; if (flags.includes('x')) re = re.replace(/\s+/g, ''); if (flags.includes('g')) fl += 'g'; } return new RegExp(re, fl); }
  function call(e, input, cx) {
    const a = e.args; const n = a.length;
    const one = i => evalJ(a[i], input, cx);
    const d = cx.defs[e.name + '/' + n];
    if (d) {
      const c2 = new Ctx(Object.assign({}, d.cx.env), Object.assign({}, d.cx.defs));
      d.params.forEach((p, i) => { if (p[0] === '$') c2.env[p.slice(1)] = evalJ(a[i], input, cx)[0]; else c2.defs[p + '/0'] = { params: [], body: a[i], cx }; });
      if (d.params.some(p => p[0] === '$')) { /* cartesian for $params simplified */ }
      return evalJ(d.body, input, c2);
    }
    const map1 = fn => { const out = []; for (const v of one(0)) out.push(fn(v)); return out; };
    switch (e.name + '/' + n) {
      case 'empty/0': return [];
      case 'not/0': return [!truthy(input)];
      case 'length/0': { const t = type(input); if (t === 'null') return [0]; if (t === 'boolean') throw new JqErr('boolean (' + input + ') has no length'); if (t === 'number') return [Math.abs(input)]; if (t === 'string') return [[...input].length]; if (t === 'array') return [input.length]; return [Object.keys(input).length]; }
      case 'utf8bytelength/0': return [new TextEncoder().encode(input).length];
      case 'keys/0': case 'keys_unsorted/0': { if (Array.isArray(input)) return [input.map((x, i) => i)]; if (type(input) !== 'object') throw new JqErr(desc(input) + ' has no keys'); const ks = Object.keys(input); return [e.name === 'keys' ? ks.sort() : ks]; }
      case 'values/0': return input === null ? [] : [input];
      case 'has/1': return map1(k => Array.isArray(input) ? k >= 0 && k < input.length : Object.prototype.hasOwnProperty.call(input, k));
      case 'in/1': return map1(o => Array.isArray(o) ? input >= 0 && input < o.length : Object.prototype.hasOwnProperty.call(o, input));
      case 'map/1': { if (!Array.isArray(input) && type(input) !== 'object') throw new JqErr('Cannot iterate over ' + desc(input)); const out = []; for (const x of Array.isArray(input) ? input : Object.values(input)) out.push(...evalJ(a[0], x, cx)); return [out]; }
      case 'map_values/1': { if (Array.isArray(input)) { const out = []; input.forEach(x => { const r = evalJ(a[0], x, cx); if (r.length) out.push(r[0]); }); return [out]; } const o = {}; for (const k of Object.keys(input)) { const r = evalJ(a[0], input[k], cx); if (r.length) o[k] = r[0]; } return [o]; }
      case 'select/1': return one(0).filter(truthy).length ? (one(0).filter(truthy).map(() => input)) : [];
      case 'recurse/0': { const out = []; const walk = v => { out.push(v); if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); }; walk(input); return out; }
      case 'recurse/1': { const out = []; const walk = v => { out.push(v); for (const x of evalJ(a[0], v, cx)) walk(x); }; walk(input); return out; }
      case 'env/0': return [cx.env.$ENV || {}];
      case 'type/0': return [type(input)];
      case 'add/0': { const arr = Array.isArray(input) ? input : Object.values(input || {}); if (!arr.length) return [null]; return [arr.reduce((x, y) => arith('+', x, y))]; }
      case 'any/0': return [input.some(truthy)]; case 'all/0': return [input.every(truthy)];
      case 'any/2': return [evalJ(a[0], input, cx).some(x => evalJ(a[1], x, cx).some(truthy))]; case 'all/2': return [evalJ(a[0], input, cx).every(x => evalJ(a[1], x, cx).every(truthy))];
      case 'any/1': return [input.some(x => evalJ(a[0], x, cx).some(truthy))]; case 'all/1': return [input.every(x => evalJ(a[0], x, cx).every(truthy))];
      case 'flatten/0': case 'flatten/1': { const depth = n ? one(0)[0] : 1e9; const fl = (arr, dd) => arr.reduce((acc, x) => Array.isArray(x) && dd > 0 ? acc.concat(fl(x, dd - 1)) : acc.concat([x]), []); return [fl(input, depth)]; }
      case 'range/1': { const out = []; for (const m of one(0)) for (let i = 0; i < m; i++) out.push(i); return out; }
      case 'range/2': { const out = []; for (const lo of one(0)) for (const hi of one(1)) for (let i = lo; i < hi; i++) out.push(i); return out; }
      case 'floor/0': return [Math.floor(input)]; case 'ceil/0': return [Math.ceil(input)]; case 'round/0': return [Math.round(input)]; case 'sqrt/0': return [Math.sqrt(input)]; case 'fabs/0': return [Math.abs(input)]; case 'abs/0': return [Math.abs(input)];
      case 'pow/2': return [Math.pow(one(0)[0], one(1)[0])]; case 'log/0': return [Math.log(input)];
      case 'tostring/0': return [tostr(input)];
      case 'tonumber/0': { if (typeof input === 'number') return [input]; const x = Number(input); if (typeof input !== 'string' || input.trim() === '' || isNaN(x)) throw new JqErr('Cannot parse ' + JSON.stringify(input) + ' as JSON'); return [x]; }
      case 'tojson/0': return [dump(input, 0)];
      case 'fromjson/0': try { return [JSON.parse(input)]; } catch (x) { throw new JqErr(input + ' (while parsing \'' + input + '\')'); }
      case 'ascii_downcase/0': return [input.replace(/[A-Z]/g, c => c.toLowerCase())];
      case 'ascii_upcase/0': return [input.replace(/[a-z]/g, c => c.toUpperCase())];
      case 'ltrimstr/1': return map1(s => typeof input === 'string' && typeof s === 'string' && input.startsWith(s) ? input.slice(s.length) : input);
      case 'rtrimstr/1': return map1(s => typeof input === 'string' && typeof s === 'string' && input.endsWith(s) && s ? input.slice(0, -s.length) : input);
      case 'trim/0': return [input.trim()]; case 'ltrim/0': return [input.replace(/^\s+/, '')]; case 'rtrim/0': return [input.replace(/\s+$/, '')];
      case 'startswith/1': return map1(s => { if (typeof input !== 'string' || typeof s !== 'string') throw new JqErr('startswith() requires string inputs'); return input.startsWith(s); });
      case 'endswith/1': return map1(s => { if (typeof input !== 'string' || typeof s !== 'string') throw new JqErr('endswith() requires string inputs'); return input.endsWith(s); });
      case 'split/1': return map1(s => { if (typeof input !== 'string') throw new JqErr('split input must be a string'); return input.split(s); });
      case 'split/2': return [input.split(toRe(one(0)[0], one(1)[0]))];
      case 'join/1': return map1(s => { if (!Array.isArray(input)) throw new JqErr('Cannot iterate over ' + desc(input)); return input.map(x => { if (x === null) return ''; if (typeof x === 'object') throw new JqErr('Cannot join with ' + type(x)); return tostr(x); }).join(s); });
      case 'test/1': case 'test/2': { const re = toRe(one(0)[0], n > 1 ? one(1)[0] : null); if (typeof input !== 'string') throw new JqErr(desc(input) + ' cannot be matched, as it is not a string'); return [re.test(input)]; }
      case 'match/1': case 'match/2': case 'capture/1': case 'capture/2': case 'scan/1': case 'scan/2': {
        const flags = n > 1 ? one(1)[0] : ''; const glob = flags && flags.includes('g') || e.name === 'scan';
        const re = toRe(one(0)[0], (flags || '').replace('g', '') + 'g'); const res = [];
        let m; re.lastIndex = 0;
        while ((m = re.exec(input))) {
          if (e.name === 'scan') res.push(m.length > 1 ? m.slice(1) : m[0]);
          else if (e.name === 'capture') { res.push(Object.assign({}, m.groups || {})); }
          else res.push({ offset: m.index, length: m[0].length, string: m[0], captures: m.slice(1).map((c, i) => ({ offset: c == null ? -1 : input.indexOf(c, m.index), length: c == null ? 0 : c.length, string: c == null ? null : c, name: null })) });
          if (!glob) break; if (m[0] === '') re.lastIndex++;
        }
        return res;
      }
      case 'sub/2': case 'gsub/2': case 'sub/3': case 'gsub/3': {
        const flags = (n > 2 ? one(2)[0] : '') + (e.name === 'gsub' ? 'g' : '');
        const re = toRe(one(0)[0], flags);
        return [input.replace(re, (...m) => { const groups = typeof m[m.length - 1] === 'object' ? m[m.length - 1] : {}; return tostr(evalJ(a[1], Object.assign({}, groups), cx)[0]); })];
      }
      case 'ascii/0': return [String.fromCharCode(input)];
      case 'explode/0': return [[...input].map(c => c.codePointAt(0))]; case 'implode/0': return [String.fromCodePoint(...input)];
      case 'sort/0': if (!Array.isArray(input)) throw new JqErr(desc(input) + ' cannot be sorted, as it is not an array'); return [input.slice().sort(cmpv)];
      case 'sort_by/1': return [input.map(x => [evalJ(a[0], x, cx), x]).sort((p, q) => cmpv(p[0], q[0])).map(p => p[1])];
      case 'group_by/1': { const s = input.map(x => [evalJ(a[0], x, cx), x]).sort((p, q) => cmpv(p[0], q[0])); const g = []; for (const [k2, x] of s) { const last = g[g.length - 1]; if (last && cmpv(last.k, k2) === 0) last.v.push(x); else g.push({ k: k2, v: [x] }); } return [g.map(x => x.v)]; }
      case 'unique/0': { const s = input.slice().sort(cmpv); return [s.filter((x, i) => i === 0 || cmpv(s[i - 1], x) !== 0)]; }
      case 'unique_by/1': { const s = input.map(x => [evalJ(a[0], x, cx), x]).sort((p, q) => cmpv(p[0], q[0])); return [s.filter((x, i) => i === 0 || cmpv(s[i - 1][0], x[0]) !== 0).map(x => x[1])]; }
      case 'min/0': return [input.length ? input.slice().sort(cmpv)[0] : null]; case 'max/0': return [input.length ? input.slice().sort(cmpv).pop() : null];
      case 'min_by/1': return [input.length ? input.map(x => [evalJ(a[0], x, cx), x]).sort((p, q) => cmpv(p[0], q[0]))[0][1] : null];
      case 'max_by/1': return [input.length ? input.map(x => [evalJ(a[0], x, cx), x]).sort((p, q) => cmpv(p[0], q[0])).pop()[1] : null];
      case 'reverse/0': return [typeof input === 'string' ? [...input].reverse().join('') : input === null ? [] : input.slice().reverse()];
      case 'contains/1': return map1(b => contains(input, b));
      case 'inside/1': return map1(b => contains(b, input));
      case 'indices/1': case 'index/1': case 'rindex/1': return map1(s => { let idx = []; if (typeof input === 'string') { let i = -1; while ((i = input.indexOf(s, i + 1)) >= 0 && s) idx.push(i); } else if (Array.isArray(input)) { const sub = Array.isArray(s) ? s : [s]; for (let i = 0; i + sub.length <= input.length; i++) if (sub.every((x, j) => cmpv(input[i + j], x) === 0)) idx.push(i); } return e.name === 'indices' ? idx : idx.length ? (e.name === 'index' ? idx[0] : idx[idx.length - 1]) : null; });
      case 'first/0': return [Array.isArray(input) ? (input.length ? input[0] : null) : null]; case 'last/0': return [Array.isArray(input) && input.length ? input[input.length - 1] : null];
      case 'first/1': { const r = one(0); return r.length ? [r[0]] : []; } case 'last/1': { const r = one(0); return r.length ? [r[r.length - 1]] : []; }
      case 'nth/1': return map1(i => input[i] === undefined ? null : input[i]);
      case 'limit/2': { const m = one(0)[0]; return m <= 0 ? [] : evalJ(a[1], input, cx).slice(0, m); }
      case 'until/2': { let v = input; while (!truthy(evalJ(a[0], v, cx)[0])) v = evalJ(a[1], v, cx)[0]; return [v]; }
      case 'while/2': { const out = []; let v = input; while (truthy(evalJ(a[0], v, cx)[0])) { out.push(v); v = evalJ(a[1], v, cx)[0]; } return out; }
      case 'to_entries/0': return [Object.keys(input).map(k => ({ key: k, value: input[k] }))];
      case 'from_entries/0': { const o = {}; for (const x of input) { const k = x.key !== undefined ? x.key : x.k !== undefined ? x.k : x.name !== undefined ? x.name : x.Name !== undefined ? x.Name : x.Key !== undefined ? x.Key : x.K; const v = x.value !== undefined ? x.value : x.v !== undefined ? x.v : x.Value !== undefined ? x.Value : null; o[typeof k === 'string' ? k : tostr(k)] = v; } return [o]; }
      case 'with_entries/1': { const ents = Object.keys(input).map(k => ({ key: k, value: input[k] })); const mapped = []; for (const x of ents) mapped.push(...evalJ(a[0], x, cx)); return call({ name: 'from_entries', args: [] }, mapped, cx); }
      case 'paths/0': { const out = []; const walk = (v, p) => { if (p.length) out.push(p); if (Array.isArray(v)) v.forEach((x, i) => walk(x, p.concat([i]))); else if (v && typeof v === 'object') Object.keys(v).forEach(k => walk(v[k], p.concat([k]))); }; walk(input, []); return out; }
      case 'leaf_paths/0': { const out = []; const walk = (v, p) => { if (Array.isArray(v)) v.forEach((x, i) => walk(x, p.concat([i]))); else if (v && typeof v === 'object') Object.keys(v).forEach(k => walk(v[k], p.concat([k]))); else out.push(p); }; walk(input, []); return out; }
      case 'path/1': return paths_(a[0], input, cx);
      case 'getpath/1': return map1(p => getPath(input, p));
      case 'setpath/2': return [setPath(input, one(0)[0], one(1)[0])];
      case 'del/1': return [delPaths(input, paths_(a[0], input, cx))];
      case 'delpaths/1': return [delPaths(input, one(0)[0])];
      case 'to_number/0': return [Number(input)];
      case 'error/0': throw new JqErr(typeof input === 'string' ? input : dump(input, 0) + ' (not a string)', input);
      case 'error/1': { const m = one(0)[0]; throw new JqErr(typeof m === 'string' ? m : dump(m, 0) + ' (not a string)', m); }
      case 'isnan/0': return [Number.isNaN(input)]; case 'infinite/0': return [Infinity]; case 'nan/0': return [NaN];
      case 'arrays/0': return Array.isArray(input) ? [input] : []; case 'objects/0': return type(input) === 'object' ? [input] : [];
      case 'strings/0': return typeof input === 'string' ? [input] : []; case 'numbers/0': return typeof input === 'number' ? [input] : [];
      case 'booleans/0': return typeof input === 'boolean' ? [input] : []; case 'nulls/0': return input === null ? [input] : [];
      case 'iterables/0': return (Array.isArray(input) || type(input) === 'object') ? [input] : []; case 'scalars/0': return (input === null || typeof input !== 'object') ? [input] : [];
      case 'input/0': case 'inputs/0': return cx.env.$__inputs ? cx.env.$__inputs.splice(0, e.name === 'input' ? 1 : Infinity) : [];
      case 'debug/0': return [input];
      case 'now/0': return [Date.UTC(2026, 11, 15, 9) / 1000];
      case 'todate/0': case 'todateiso8601/0': return [new Date(input * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')];
      case 'fromdate/0': case 'fromdateiso8601/0': { const t = Date.parse(input); if (isNaN(t)) throw new JqErr('date "' + input + '" does not match format "%Y-%m-%dT%H:%M:%SZ"'); return [t / 1000]; }
      case 'splits/1': return input.split(toRe(one(0)[0]));
      case 'tostream/0': { const out = []; const walk = (v, p) => { if (v !== null && typeof v === 'object' && Object.keys(v).length) { const ks = Array.isArray(v) ? v.map((x, i) => i) : Object.keys(v); ks.forEach(k => walk(v[k], p.concat([k]))); out.push([p.concat([ks[ks.length - 1]])]); } else out.push([p, v]); }; walk(input, []); return out; }
      case 'getpath/0': break;
      case 'halt/0': throw new Break();
      case 'builtins/0': return [['length/0', 'map/1', 'select/1']];
      case 'objects/1': break;
      case 'ascii/1': break;
      case 'splits/2': return input.split(toRe(one(0)[0], one(1)[0]));
      case 'getpath/2': break;
      case 'significand/0': break;
      case 'tojson/1': break;
      case 'combinations/0': { const res = [[]]; let acc = [[]]; for (const arr of input) { const n2 = []; for (const p of acc) for (const x of arr) n2.push(p.concat([x])); acc = n2; } return acc; }
      case 'walk/1': { const w = v => { let x = v; if (Array.isArray(v)) x = v.map(w); else if (v && typeof v === 'object') { x = {}; for (const k of Object.keys(v)) x[k] = w(v[k]); } return evalJ(a[0], x, cx)[0]; }; return [w(input)]; }
      case 'env/1': break;
      case 'input_line_number/0': return [0];
      case '$__loc__/0': break;
      case 'ltrimstr/0': break;
      case 'splits/0': break;
      case 'getpath/3': break;
      case 'tojson/2': break;
      case 'IN/1': { const vals = one(0); return [vals.some(v => cmpv(v, input) === 0)]; }
      case 'INDEX/2': { const o = {}; for (const x of one(0)) o[tostr(evalJ(a[1], x, cx)[0])] = x; return [o]; }
      case 'INDEX/1': { const o = {}; for (const x of input) o[tostr(evalJ(a[0], x, cx)[0])] = x; return [o]; }
      case 'ascii_downcase/1': break;
      case 'min_by/0': break;
      case 'getpath/4': break;
      case 'tostring/1': break;
      case 'add/1': { const vals = one(0); if (!vals.length) return [null]; return [vals.reduce((x, y) => arith('+', x, y))]; }
      case 'pick/1': { let out = null; for (const p of paths_(a[0], input, cx)) out = setPath(out, p, getPath(input, p)); return [out]; }
      case 'abs/1': break;
      case 'toarray/0': return [Array.isArray(input) ? input : [input]];
      case 'have_literal_numbers/0': return [true];
      case 'splits/3': break;
      case 'error/2': break;
      case 'getpath/5': break;
      case 'ascii_upcase/1': break;
    }
    throw new JqErr(e.name + '/' + n + ' is not defined at <top-level>, line 1:');
  }
  function contains(a, b) {
    if (type(a) !== type(b)) throw new JqErr(desc(a) + ' and ' + desc(b) + ' cannot have their containment checked');
    if (typeof a === 'string') return a.includes(b);
    if (Array.isArray(a)) return b.every(y => a.some(x => { try { return contains(x, y); } catch (e) { return false; } }));
    if (type(a) === 'object') return Object.keys(b).every(k => k in a && contains(a[k], b[k]));
    return a === b;
  }
  // parse a stream of JSON texts
  function parseStream(text) {
    const vals = []; let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
    for (;;) {
      ws(); if (i >= text.length) break;
      const start = i; let depth = 0, inStr = false;
      if (text[i] === '{' || text[i] === '[') {
        for (; i < text.length; i++) { const c = text[i]; if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; } if (c === '"') inStr = true; else if (c === '{' || c === '[') depth++; else if (c === '}' || c === ']') { depth--; if (depth === 0) { i++; break; } } }
      } else if (text[i] === '"') { i++; for (; i < text.length; i++) { if (text[i] === '\\') i++; else if (text[i] === '"') { i++; break; } } }
      else { while (i < text.length && !/[\s\[\]{}"]/.test(text[i])) i++; }
      const chunk = text.slice(start, i);
      try { vals.push(JSON.parse(chunk)); }
      catch (e) { const line = text.slice(0, i).split('\n').length; throw new JqErr('jq: error (at <stdin>:' + line + '): Cannot parse JSON: ' + chunk.slice(0, 30) + (depth ? ' (Unfinished JSON term at EOF at line ' + (line + 1) + ', column 0)' : ''), 'parse'); }
    }
    return vals;
  }

  CM.jq = (sh, args, io) => {
    const f = { r: false, c: false, n: false, s: false, e: false, S: false, j: false, tab: false };
    const env = {}; let filter = null; const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--arg') { env[args[i + 1]] = args[i + 2]; i += 2; continue; }
      if (a === '--argjson') { try { env[args[i + 1]] = JSON.parse(args[i + 2]); } catch (e) { io.fds[2].w('jq: Invalid JSON text passed to --argjson\n'); return 2; } i += 2; continue; }
      if (a === '--tab') { f.tab = true; continue; } if (a === '--raw-output') { f.r = true; continue; } if (a === '--compact-output') { f.c = true; continue; } if (a === '--null-input') { f.n = true; continue; } if (a === '--slurp') { f.s = true; continue; } if (a === '--sort-keys') { f.S = true; continue; } if (a === '--exit-status') { f.e = true; continue; } if (a === '--join-output') { f.r = true; f.j = true; continue; }
      if (/^-[rcnseSjaM]+$/.test(a)) { for (const c of a.slice(1)) { if (c === 'j') { f.r = true; f.j = true; } else f[c] = true; } continue; }
      if (filter == null) filter = a; else files.push(a);
    }
    if (filter == null) { io.fds[2].w('Usage:\tjq [OPTIONS] FILTER [FILES...]\n'); return 2; }
    const envObj = {}; for (const [k, v] of sh.allVars()) if (v.x && typeof v.v === 'string') envObj[k] = v.v;
    env.$ENV = envObj; env.ENV = envObj;
    let prog;
    try { prog = parse(filter); }
    catch (e) { if (e instanceof JqErr) { io.fds[2].w('jq: error: ' + e.message + '\njq: 1 compile error\n'); return 3; } throw e; }
    let text = '';
    if (!files.length) { text = io.in || ''; io.in = ''; }
    for (const fl of files) { const n = sh.vfs.get(sh.vfs.norm(fl, sh.cwd)); if (!n) { io.fds[2].w('jq: error: Could not open ' + fl + ': No such file or directory\n'); return 2; } text += n.c; }
    let inputs;
    if (f.n) inputs = [null];
    else { try { inputs = parseStream(text); } catch (e) { if (e instanceof JqErr) { io.fds[2].w(e.message + '\n'); return 2; } throw e; } if (f.s) inputs = [inputs]; }
    const cx = new Ctx(env, {});
    let last = undefined; let st = 0; let s = '';
    const ind = f.c ? 0 : 2;
    for (const inp of inputs) {
      let res;
      try { res = evalJ(prog.ast, inp, cx); }
      catch (e) {
        if (e instanceof Break) break;
        if (e instanceof JqErr) { io.fds[1].w(s); s = ''; io.fds[2].w('jq: error (at <stdin>:' + Math.max(0, text.split('\n').length - 1) + '): ' + e.message + '\n'); st = 5; continue; }
        if (e instanceof RangeError) { io.fds[2].w('jq: error: stack overflow\n'); return 5; }
        throw e;
      }
      for (const v of res) { last = v; s += (f.r && typeof v === 'string' ? v : dump(v, f.tab ? 1 : ind, f.S).replace(f.tab ? /\n /g : /$^/, f.tab ? '\n\t' : '')) + (f.j ? '' : '\n'); }
    }
    io.fds[1].w(s);
    if (st) return st;
    if (f.e) return last === undefined ? 4 : truthy(last) ? 0 : 1;
    return 0;
  };
  S.jq = { parse, evalJ, dump };
})(typeof window !== 'undefined' ? window : globalThis);

/* Bash Explorer — a teaching bash interpreter with a virtual file system.
   Implements a large, carefully tested subset of GNU bash 5 (see tools/difftest.js).
   Works in the browser (window.BashSim) and in Node (module.exports). */
(function (root) {
  'use strict';

  /* ================= errors & signals ================= */
  class ExitSignal { constructor(code) { this.code = code; } }
  class ReturnSignal { constructor(code) { this.code = code; } }
  class LoopSignal { constructor(kind, n) { this.kind = kind; this.n = n; } }
  class ShellError extends Error { constructor(msg, code) { super(msg); this.code = code == null ? 1 : code; } }

  /* ================= lexer / parser ================= */
  const META = ' \t\n;&|()<>';
  const DECL = new Set(['declare', 'local', 'export', 'readonly', 'typeset']);
  const RESERVED = new Set(['if', 'then', 'elif', 'else', 'fi', 'for', 'in', 'do', 'done', 'while', 'until', 'case', 'esac', 'function', '{', '}', '!', '[[', ']]', 'select']);

  function Parser(src) { this.s = src; this.i = 0; this.heredocs = []; }
  const P = Parser.prototype;

  P.peek = function (n) { return this.s[this.i + (n || 0)]; };
  P.eof = function () { return this.i >= this.s.length; };
  P.err = function (msg) {
    let m;
    if (/^unexpected EOF while/.test(msg)) m = msg;
    else if (this.eof() || /`EOF'$/.test(msg)) m = 'syntax error: unexpected end of file';
    else m = 'syntax error ' + msg;
    const e = new ShellError(m, 2);
    if (/near unexpected token/.test(m)) { const st = this.s.lastIndexOf('\n', this.i - 1) + 1; let en = this.s.indexOf('\n', this.i); if (en < 0) en = this.s.length; e.lineText = this.s.slice(st, en); e.lineNo = this.s.slice(0, st).split('\n').length; }
    throw e;
  };
  P.tokAt = function () { this.skipBlank(); if (this.eof()) return 'EOF'; const c = this.s[this.i]; if (c === '\n') return 'newline'; const two = this.s.slice(this.i, this.i + 2); if ([';;', '&&', '||'].includes(two)) return two; if (';&|()<>'.includes(c)) return c; const save = this.i; const w = this.readWord(); this.i = save; return (w && w.parts.map(p => p.v || '').join('')) || c; };
  P.need = function (list) { if (!list.items.length) this.err("near unexpected token `" + this.tokAt() + "'"); return list; };

  P.skipBlank = function () {
    for (;;) {
      const c = this.s[this.i];
      if (c === ' ' || c === '\t') { this.i++; continue; }
      if (c === '\\' && this.s[this.i + 1] === '\n') { this.i += 2; continue; }
      if (c === '#') { while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++; continue; }
      break;
    }
  };
  // skip blanks, newlines and comments; reading pending heredocs at newlines
  P.skipNL = function () {
    for (;;) {
      this.skipBlank();
      if (this.s[this.i] === '\n') { this.i++; this.readHeredocs(); continue; }
      break;
    }
  };
  P.readHeredocs = function () {
    while (this.heredocs.length) {
      const h = this.heredocs.shift();
      const lines = [];
      for (;;) {
        if (this.i >= this.s.length) break;
        let j = this.s.indexOf('\n', this.i); if (j < 0) j = this.s.length;
        let line = this.s.slice(this.i, j); this.i = Math.min(j + 1, this.s.length);
        if (h.strip) line = line.replace(/^\t+/, '');
        if (line === h.delim) break;
        lines.push(line);
      }
      const body = lines.length ? lines.join('\n') + '\n' : '';
      h.node.body = h.quoted ? { parts: [{ t: 'lit', v: body, q: 1 }] } : this.parseTemplate(body);
    }
  };
  // parse text like inside double quotes (for heredocs): $ expansions + backslash for $ ` \
  P.parseTemplate = function (text) {
    const p = new Parser(text); const parts = []; let buf = '';
    while (p.i < text.length) {
      const c = text[p.i];
      if (c === '\\' && '$`\\'.includes(text[p.i + 1])) { buf += text[p.i + 1]; p.i += 2; continue; }
      if (c === '$' || c === '`') { const e = p.readDollar(2); if (e) { if (buf) { parts.push({ t: 'lit', v: buf, q: 2 }); buf = ''; } parts.push(e); continue; } }
      buf += c; p.i++;
    }
    if (buf) parts.push({ t: 'lit', v: buf, q: 2 });
    return { parts };
  };

  // read a balanced region until the closing char (for $( ... ), ${ ... }, $(( ... )))
  P.readBalanced = function (open, close) {
    let depth = 1, start = this.i, q = null;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (q) {
        if (c === '\\' && q === '"') { this.i += 2; continue; }
        if (c === q) q = null;
        this.i++; continue;
      }
      if (c === '\\') { this.i += 2; continue; }
      if (c === "'" || c === '"') { q = c; this.i++; continue; }
      if (open && this.s.startsWith(open, this.i)) { depth++; this.i += open.length; continue; }
      if (this.s.startsWith(close, this.i)) { depth--; if (depth === 0) { const r = this.s.slice(start, this.i); this.i += close.length; return r; } this.i += close.length; continue; }
      this.i++;
    }
    this.err("unexpected EOF while looking for matching `" + close + "'");
  };

  // $... expansions. q: 0 unquoted, 2 inside double quotes
  P.readDollar = function (q) {
    const s = this.s;
    if (s[this.i] === '`') { this.i++; let j = this.i, body = ''; while (j < s.length && s[j] !== '`') { if (s[j] === '\\' && '`$\\'.includes(s[j + 1])) { body += s[j + 1]; j += 2; } else body += s[j++]; } this.i = j + 1; return { t: 'cmd', src: body, q }; }
    const n = s[this.i + 1];
    if (n === '(' && s[this.i + 2] === '(') { this.i += 3; const e = this.readBalanced('((', '))'); return { t: 'arith', src: e, q }; }
    if (n === '(') { this.i += 2; const body = this.readBalanced('(', ')'); return { t: 'cmd', src: body, q }; }
    if (n === '{') { this.i += 2; const body = this.readBalanced('{', '}'); return this.parseBrace(body, q); }
    if (n && /[A-Za-z_]/.test(n)) { let j = this.i + 1; while (j < s.length && /[A-Za-z0-9_]/.test(s[j])) j++; const name = s.slice(this.i + 1, j); this.i = j; return { t: 'var', name, q }; }
    if (n && /[0-9@*#?$!-]/.test(n)) { this.i += 2; return { t: 'var', name: n, q }; }
    return null;
  };

  // ${...} forms
  P.parseBrace = function (body, q) {
    let m;
    if (body[0] === '#' && body.length > 1 && !/^#[#%]/.test(body.slice(0, 2)) || /^#[@*]$/.test(body)) {
      const inner = body.slice(1); m = inner.match(/^([A-Za-z_][A-Za-z0-9_]*)\[([@*])\]$/);
      if (m) return { t: 'var', name: m[1], op: 'alen', q };
      m = inner.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\[(.+)\])?$/) || inner.match(/^([0-9@*#?])$/);
      if (m) return { t: 'var', name: m[1], idx: m[2], op: 'len', q };
    }
    if (body[0] === '!') { m = body.slice(1).match(/^([A-Za-z_][A-Za-z0-9_]*)\[([@*])\]$/); if (m) return { t: 'var', name: m[1], op: 'keys', q }; m = body.slice(1).match(/^([A-Za-z_][A-Za-z0-9_]*)$/); if (m) return { t: 'var', name: m[1], op: 'indirect', q }; }
    m = body.match(/^([A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?$!])(\[([^\]]*)\])?(.*)$/s);
    if (!m) throw new ShellError('${' + body + '}: bad substitution', 1);
    const node = { t: 'var', name: m[1], idx: m[3], q };
    const rest = m[4];
    if (!rest) return node;
    const ops = [':-', ':=', ':+', ':?', '-', '=', '+', '?', '##', '#', '%%', '%', '//', '/#', '/%', '/', '^^', '^', ',,', ','];
    if (rest[0] === ':' && !/^:[-=+?]/.test(rest)) { // substring ${v:off:len}
      const pr = rest.slice(1); const k = pr.indexOf(':');
      node.op = 'sub'; node.off = k < 0 ? pr : pr.slice(0, k); node.slen = k < 0 ? null : pr.slice(k + 1); return node;
    }
    for (const op of ops) if (rest.startsWith(op)) {
      node.op = op; const arg = rest.slice(op.length);
      if (op[0] === '/') { const k = findUnescaped(arg, '/'); node.pat = this.subWord(k < 0 ? arg : arg.slice(0, k)); node.rep = k < 0 ? { parts: [] } : this.subWord(arg.slice(k + 1)); }
      else node.arg = this.subWord(arg);
      return node;
    }
    throw new ShellError('${' + body + '}: bad substitution', 1);
  };
  function findUnescaped(s, ch) { for (let i = 0; i < s.length; i++) { if (s[i] === '\\') { i++; continue; } if (s[i] === ch) return i; } return -1; }
  P.subWord = function (text) { const p = new Parser(text); const w = p.readWord(true); return w || { parts: [] }; };

  // read one shell word. inBrace: allow everything (operator args)
  P.readWord = function (inBrace) {
    const s = this.s; const parts = []; let buf = ''; const start = this.i;
    const flush = () => { if (buf) { parts.push({ t: 'lit', v: buf, q: 0 }); buf = ''; } };
    while (this.i < s.length) {
      const c = s[this.i];
      if (!inBrace && (c === '<' || c === '>') && s[this.i + 1] === '(') { flush(); this.i += 2; const body = this.readBalanced('(', ')'); parts.push({ t: 'procsub', src: body, dir: c }); continue; }
      if (!inBrace && META.includes(c)) break;
      if (c === '\\') { if (s[this.i + 1] === '\n') { this.i += 2; continue; } flush(); parts.push({ t: 'lit', v: s[this.i + 1] || '', q: 1 }); this.i += 2; continue; }
      if (c === "'") { flush(); const j = s.indexOf("'", this.i + 1); if (j < 0) this.err("unexpected EOF while looking for matching `''"); parts.push({ t: 'lit', v: s.slice(this.i + 1, j), q: 1 }); this.i = j + 1; continue; }
      if (c === '$' && s[this.i + 1] === "'") { // $'ansi'
        flush(); let j = this.i + 2, v = '';
        while (j < s.length && s[j] !== "'") { if (s[j] === '\\') { const e = s[j + 1]; v += ({ n: '\n', t: '\t', '\\': '\\', "'": "'", '"': '"', e: '\x1b', r: '\r', a: '\x07', '0': '\0' })[e] ?? ('\\' + e); j += 2; } else v += s[j++]; }
        parts.push({ t: 'lit', v, q: 1 }); this.i = j + 1; continue;
      }
      if (c === '"') { flush(); this.i++; parts.push(...this.readDQ()); continue; }
      if (c === '$' || c === '`') { const e = this.readDollar(0); if (e) { flush(); parts.push(e); continue; } }
      if (c === '~' && this.i === start && !inBrace) { flush(); let j = this.i + 1; while (j < s.length && /[A-Za-z0-9_-]/.test(s[j])) j++; parts.push({ t: 'tilde', user: s.slice(this.i + 1, j) }); this.i = j; continue; }
      buf += c; this.i++;
    }
    flush();
    if (!parts.length) return null;
    return { parts };
  };
  P.readDQ = function () {
    const s = this.s; const parts = []; let buf = '';
    while (this.i < s.length && s[this.i] !== '"') {
      const c = s[this.i];
      if (c === '\\' && '$`"\\\n'.includes(s[this.i + 1])) { if (s[this.i + 1] !== '\n') buf += s[this.i + 1]; this.i += 2; continue; }
      if (c === '$' || c === '`') { const e = this.readDollar(2); if (e) { if (buf) { parts.push({ t: 'lit', v: buf, q: 2 }); buf = ''; } parts.push(e); continue; } }
      buf += c; this.i++;
    }
    if (this.i >= s.length) this.err('unexpected EOF while looking for matching `"\'');
    this.i++;
    parts.push({ t: 'lit', v: buf, q: 2 }); // keeps "" as an (empty) quoted word
    return parts;
  };

  P.wordText = function (w) { return w && w.parts.every(p => p.t === 'lit' && p.q === 0) ? w.parts.map(p => p.v).join('') : null; };

  // peek the next plain word without consuming
  P.peekWord = function () { const save = this.i; this.skipBlank(); const w = this.readWord(); const t = this.wordText(w); this.i = save; return t; };
  P.expectWord = function (word) { this.skipNL(); const save = this.i; const w = this.readWord(); if (this.wordText(w) !== word) { this.i = save; this.err("near unexpected token `" + this.tokAt() + "'"); } };

  // ---------- grammar ----------
  P.parseProgram = function () { const l = this.parseList([]); this.skipNL(); if (!this.eof()) this.err("near unexpected token `" + this.s.slice(this.i, this.i + 10).split(/\s/)[0] + "'"); return l; };

  // list: and-or items separated by ; & newline, until a stop word
  P.parseList = function (stops) {
    const items = [];
    for (;;) {
      this.skipNL();
      if (this.eof()) break;
      const pw = this.peekWord();
      if (pw && stops.includes(pw)) break;
      const c = this.s[this.i];
      if (c === ')' || (c === ';' && this.s[this.i + 1] === ';')) break;
      const ao = this.parseAndOr();
      if (!ao) break;
      this.skipBlank();
      const c2 = this.s[this.i];
      if (c2 === ';' && this.s[this.i + 1] !== ';') { this.i++; }
      else if (c2 === '&' && this.s[this.i + 1] !== '&') { this.i++; ao.bg = true; }
      items.push(ao);
    }
    return { t: 'list', items };
  };
  P.parseAndOr = function () {
    let left = this.parsePipeline(); if (!left) return null;
    const node = { t: 'andor', first: left, rest: [] };
    for (;;) {
      this.skipBlank();
      if (this.s.startsWith('&&', this.i) || this.s.startsWith('||', this.i)) {
        const op = this.s.slice(this.i, this.i + 2); this.i += 2; this.skipNL();
        const p = this.parsePipeline(); if (!p) this.err("near unexpected token `" + op + "'");
        node.rest.push([op, p]);
      } else break;
    }
    return node;
  };
  P.parsePipeline = function () {
    this.skipBlank();
    let neg = false;
    if (this.s[this.i] === '!' && /[\s]/.test(this.s[this.i + 1] || ' ')) { neg = true; this.i++; this.skipBlank(); }
    const cmds = [];
    for (;;) {
      const c = this.parseCommand(); if (!c) { if (cmds.length) this.err("near unexpected token `|'"); return null; }
      cmds.push(c);
      this.skipBlank();
      if (this.s[this.i] === '|' && this.s[this.i + 1] !== '|') { this.i++; if (this.s[this.i] === '&') { this.i++; c.pipeErr = true; } this.skipNL(); continue; }
      break;
    }
    return { t: 'pipeline', cmds, neg };
  };

  P.parseRedirect = function () {
    const s = this.s; const m = s.slice(this.i).match(/^(\d*)(&>>|&>|>>|>&|<<<|<<-|<<|<&|>\||<>|>|<)/);
    if (!m) return null;
    if ((m[2] === '<' || m[2] === '>') && s[this.i + m[0].length] === '(') return null;
    this.i += m[0].length; this.skipBlank();
    const fd = m[1] === '' ? (m[2][0] === '<' ? 0 : 1) : +m[1];
    const op = m[2];
    if (op === '<<' || op === '<<-') {
      const w = this.readWord(); const raw = w.parts.map(p => p.v).join('');
      const node = { t: 'redir', fd: 0, op: '<<' }; this.heredocs.push({ node, delim: raw, quoted: w.parts.some(p => p.q), strip: op === '<<-' });
      return node;
    }
    const target = this.readWord(); if (!target) this.err("near unexpected token `newline'");
    return { t: 'redir', fd, op, target };
  };

  P.parseCommand = function () {
    this.skipBlank();
    if (this.eof()) return null;
    const c = this.s[this.i];
    if (c === '(' && this.s[this.i + 1] === '(') { this.i += 2; const e = this.readBalanced('((', '))'); return this.withRedirs({ t: 'arithcmd', src: e }); }
    if (c === '(') { this.i++; const body = this.parseList([]); this.skipNL(); if (this.s[this.i] !== ')') this.err("near unexpected token `EOF'"); this.i++; return this.withRedirs({ t: 'subshell', body }); }
    if (c === ')' || c === ';' || c === '|' || c === '&') return null;
    const w = this.peekWord();
    switch (w) {
      case 'if': return this.parseIf();
      case 'while': case 'until': return this.parseWhile(w);
      case 'for': return this.parseFor();
      case 'case': return this.parseCase();
      case '{': { this.readWordConsume(); const body = this.parseList(['}']); this.expectWord('}'); return this.withRedirs({ t: 'group', body }); }
      case '[[': { this.readWordConsume(); return this.withRedirs({ t: 'cond', expr: this.parseCondExpr() }); }
      case 'function': { this.readWordConsume(); this.skipBlank(); const nw = this.readWord(); const name = this.wordText(nw); this.skipBlank(); if (this.s.startsWith('()', this.i)) this.i += 2; this.skipNL(); return { t: 'funcdef', name, body: this.parseCommand() }; }
      case 'then': case 'elif': case 'else': case 'fi': case 'do': case 'done': case 'esac': case '}': case 'in': return null;
    }
    // function definition name() { ... }
    const fm = this.s.slice(this.i).match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*\(\s*\)/);
    if (fm) { this.i += fm[0].length; this.skipNL(); return { t: 'funcdef', name: fm[1], body: this.parseCommand() }; }
    return this.parseSimple();
  };
  P.readWordConsume = function () { this.skipBlank(); return this.readWord(); };
  P.withRedirs = function (node) {
    node.redirs = [];
    for (;;) { this.skipBlank(); const r = this.parseRedirect(); if (!r) break; node.redirs.push(r); }
    return node;
  };
  P.lineAt = function (pos) { if (!this.nls) { this.nls = []; for (let k = 0; k < this.s.length; k++) if (this.s[k] === '\n') this.nls.push(k); } let lo = 0, hi = this.nls.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.nls[m] < pos) lo = m + 1; else hi = m; } return lo + 1; };
  P.parseSimple = function () {
    const node = { t: 'simple', assigns: [], words: [], redirs: [], line: this.lineAt(this.i) };
    for (;;) {
      this.skipBlank();
      if (this.eof()) break;
      const c = this.s[this.i];
      if (c === '\n' || c === ';' || c === '&' || c === '|' || c === ')' || c === '(') {
        if (c === '(' && !node.words.length && node.assigns.length) {} // handled in assignment
        break;
      }
      const r = this.parseRedirect(); if (r) { node.redirs.push(r); continue; }
      // assignment (only before the command word)
      if (!node.words.length) {
        const am = this.s.slice(this.i).match(/^([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?(\+?)=/);
        if (am) {
          this.i += am[0].length;
          if (this.s[this.i] === '(') { // array literal
            this.i++; const elems = [];
            for (;;) { this.skipNL(); if (this.s[this.i] === ')') { this.i++; break; } if (this.eof()) this.err('unexpected EOF'); const w = this.readWord(); if (!w) this.err("near unexpected token `" + this.s[this.i] + "'"); elems.push(w); }
            node.assigns.push({ name: am[1], arr: elems, append: !!am[3] }); continue;
          }
          const w = this.readWord() || { parts: [] };
          node.assigns.push({ name: am[1], idx: am[2] ? am[2].slice(1, -1) : null, value: w, append: !!am[3] }); continue;
        }
      }
      if (node.words.length && DECL.has(this.wordText(node.words[0]))) {
        const dm = this.s.slice(this.i).match(/^[A-Za-z_][A-Za-z0-9_]*\+?=\(/);
        if (dm) { const st = this.i; this.i += dm[0].length; this.readBalanced('(', ')'); node.words.push({ parts: [{ t: 'lit', v: this.s.slice(st, this.i), q: 1 }], decl: true }); continue; }
      }
      const w = this.readWord(); if (!w) break;
      if (!node.words.length && !node.assigns.length) { const t = this.wordText(w); if (t && RESERVED.has(t) && t !== '!' && t !== '{' && t !== '[[') { this.i -= t.length; break; } }
      node.words.push(w);
    }
    if (!node.words.length && !node.assigns.length && !node.redirs.length) return null;
    return node;
  };

  P.parseIf = function () {
    this.readWordConsume();
    const clauses = []; let els = null;
    let cond = this.need(this.parseList(['then'])); this.expectWord('then');
    let body = this.parseList(['elif', 'else', 'fi']); clauses.push([cond, body]);
    for (;;) {
      this.skipNL(); const w = this.peekWord();
      if (w === 'elif') { this.readWordConsume(); cond = this.need(this.parseList(['then'])); this.expectWord('then'); body = this.parseList(['elif', 'else', 'fi']); clauses.push([cond, body]); continue; }
      if (w === 'else') { this.readWordConsume(); els = this.parseList(['fi']); }
      this.expectWord('fi'); break;
    }
    return this.withRedirs({ t: 'if', clauses, els });
  };
  P.parseWhile = function (kw) {
    this.readWordConsume();
    const cond = this.need(this.parseList(['do'])); this.expectWord('do');
    const body = this.parseList(['done']); this.expectWord('done');
    return this.withRedirs({ t: 'while', until: kw === 'until', cond, body });
  };
  P.parseFor = function () {
    this.readWordConsume(); this.skipBlank();
    if (this.s.startsWith('((', this.i)) {
      this.i += 2; const e = this.readBalanced('((', '))'); const [a, b, c] = e.split(';');
      this.skipBlank(); if (this.s[this.i] === ';') this.i++; this.skipNL();
      this.expectWord('do'); const body = this.parseList(['done']); this.expectWord('done');
      return this.withRedirs({ t: 'cfor', init: a, cond: b, step: c, body });
    }
    const nw = this.readWord(); const name = this.wordText(nw);
    if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { if (!nw) this.err("near unexpected token `" + this.tokAt() + "'"); this.err("`" + (name || '') + "': not a valid identifier"); }
    this.skipBlank(); let items = null;
    const save = this.i; this.skipNL();
    if (this.peekWord() === 'in') {
      this.readWordConsume(); items = [];
      for (;;) { this.skipBlank(); const c = this.s[this.i]; if (c === ';' || c === '\n' || this.eof()) break; const w = this.readWord(); if (!w) break; items.push(w); }
    } else this.i = save;
    this.skipBlank(); if (this.s[this.i] === ';') this.i++;
    this.expectWord('do'); const body = this.parseList(['done']); this.expectWord('done');
    return this.withRedirs({ t: 'for', name, items, body });
  };
  P.parseCase = function () {
    this.readWordConsume(); this.skipBlank();
    const word = this.readWord(); this.expectWord('in');
    const arms = [];
    for (;;) {
      this.skipNL();
      if (this.peekWord() === 'esac') { this.readWordConsume(); break; }
      if (this.s[this.i] === '(') this.i++;
      const pats = [];
      for (;;) { this.skipBlank(); const w = this.readWord(); if (!w) this.err("near unexpected token `" + this.s[this.i] + "'"); pats.push(w); this.skipBlank(); if (this.s[this.i] === '|') { this.i++; continue; } if (this.s[this.i] === ')') { this.i++; break; } this.err("near unexpected token `" + this.s[this.i] + "'"); }
      const body = this.parseList(['esac']);
      this.skipNL(); let term = ';;';
      if (this.s.startsWith(';;&', this.i)) { term = ';;&'; this.i += 3; } else if (this.s.startsWith(';;', this.i)) this.i += 2; else if (this.s.startsWith(';&', this.i)) { term = ';&'; this.i += 2; }
      arms.push({ pats, body, term });
    }
    return this.withRedirs({ t: 'case', word, arms });
  };

  // [[ ... ]] expression parser
  P.parseCondExpr = function () {
    const toks = [];
    for (;;) {
      this.skipBlank();
      if (this.s[this.i] === '\n') { this.i++; continue; }
      if (this.eof()) this.err("unexpected EOF in [[");
      if (this.s.startsWith(']]', this.i) && /[\s;&|)]|$/.test(this.s[this.i + 2] || '')) { this.i += 2; break; }
      if (this.s.startsWith('&&', this.i) || this.s.startsWith('||', this.i)) { toks.push({ op: this.s.slice(this.i, this.i + 2) }); this.i += 2; continue; }
      const c = this.s[this.i];
      if (c === '(' || c === ')') { toks.push({ op: c }); this.i++; continue; }
      if (c === '<' || c === '>') { toks.push({ w: { parts: [{ t: 'lit', v: c, q: 0 }] }, raw: c }); this.i++; continue; }
      // regex operand after =~ : read raw until whitespace (allow parens/|)
      if (toks.length && toks[toks.length - 1].raw === '=~') {
        let j = this.i, depth = 0; const parts = []; let buf = '';
        while (j < this.s.length) { const ch = this.s[j]; if (depth === 0 && /\s/.test(ch)) break; if (ch === '(') depth++; if (ch === ')') { if (depth === 0) break; depth--; }
          if (ch === '\\') { buf += ch + (this.s[j + 1] || ''); j += 2; continue; }
          if (ch === '"' || ch === "'") { if (buf) { parts.push({ t: 'lit', v: buf, q: 0 }); buf = ''; } const k = this.s.indexOf(ch, j + 1); parts.push({ t: 'lit', v: this.s.slice(j + 1, k), q: 1 }); j = k + 1; continue; }
          if (ch === '$') { if (buf) { parts.push({ t: 'lit', v: buf, q: 0 }); buf = ''; } this.i = j; const e = this.readDollar(2); if (e) { e.q = 1; parts.push(e); j = this.i; continue; } }
          buf += ch; j++; }
        if (buf) parts.push({ t: 'lit', v: buf, q: 0 });
        this.i = j; toks.push({ w: { parts }, regex: true }); continue;
      }
      const w = this.readWord(); if (!w) this.err('in conditional expression');
      toks.push({ w, raw: this.wordText(w) });
    }
    let k = 0;
    const peek = () => toks[k];
    const orE = () => { let l = andE(); while (peek() && peek().op === '||') { k++; l = { t: 'or', l, r: andE() }; } return l; };
    const andE = () => { let l = notE(); while (peek() && peek().op === '&&') { k++; l = { t: 'and', l, r: notE() }; } return l; };
    const notE = () => { if (peek() && peek().raw === '!') { k++; return { t: 'not', e: notE() }; } return prim(); };
    const prim = () => {
      const t = toks[k];
      if (!t) throw new ShellError('syntax error in conditional expression', 2);
      if (t.op === '(') { k++; const e = orE(); k++; return e; }
      if (t.raw && /^-[a-zA-Z]$/.test(t.raw) && toks[k + 1] && !toks[k + 1].op && !(toks[k + 2] && toks[k + 2].raw && isBinOp(toks[k + 2].raw) && toks[k + 1].raw && isBinOp(toks[k + 1].raw))) {
        if (!(toks[k + 1].raw && isBinOp(toks[k + 1].raw))) { k += 2; return { t: 'unary', op: t.raw, a: toks[k - 1].w }; }
      }
      const a = toks[k++];
      const op = toks[k];
      if (op && op.raw && isBinOp(op.raw)) { k++; const b = toks[k++]; return { t: 'bin', op: op.raw, a: a.w, b: b.w, regex: b.regex }; }
      return { t: 'unary', op: '-n', a: a.w };
    };
    return orE();
  };
  function isBinOp(s) { return ['==', '=', '!=', '<', '>', '=~', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot', '-ef'].includes(s); }

  function parse(src) { const p = new Parser(src); const ast = p.parseProgram(); if (p.heredocs.length) p.readHeredocs(); return ast; }

  /* ================= virtual file system ================= */
  function VFS(tree) { this.root = { t: 'd', ch: {}, mode: 0o755 }; if (tree) this.load(tree); }
  VFS.prototype.load = function (tree) { for (const [path, val] of Object.entries(tree)) { if (path.endsWith('/')) this.mkdirp(path); else this.write(path, typeof val === 'string' ? val : val.c, false, typeof val === 'object' ? val.mode : undefined); } };
  VFS.prototype.split = function (p) { return p.split('/').filter(Boolean); };
  VFS.prototype.norm = function (p, cwd) {
    const abs = p.startsWith('/') ? p : (cwd.replace(/\/$/, '') + '/' + p);
    const out = []; for (const seg of abs.split('/')) { if (!seg || seg === '.') continue; if (seg === '..') out.pop(); else out.push(seg); }
    return '/' + out.join('/');
  };
  VFS.prototype.get = function (path) { let n = this.root; for (const seg of this.split(path)) { if (!n || n.t !== 'd') return null; n = n.ch[seg]; } return n || null; };
  VFS.prototype.parent = function (path) { const segs = this.split(path); const name = segs.pop(); return [this.get('/' + segs.join('/')), name]; };
  VFS.prototype.mkdirp = function (path) { let n = this.root; for (const seg of this.split(path)) { if (!n.ch[seg]) n.ch[seg] = { t: 'd', ch: {}, mode: 0o755, mtime: Date.now() }; n = n.ch[seg]; if (n.t !== 'd') throw new ShellError('Not a directory'); } return n; };
  VFS.prototype.write = function (path, content, append, mode) {
    const [dir, name] = this.parent(path);
    if (!dir) { this.mkdirp(path.split('/').slice(0, -1).join('/') || '/'); return this.write(path, content, append, mode); }
    const ex = dir.ch[name];
    if (ex && ex.t === 'd') throw new ShellError('Is a directory');
    if (ex) { ex.c = append ? ex.c + content : content; ex.mtime = Date.now(); if (mode != null) ex.mode = mode; }
    else dir.ch[name] = { t: 'f', c: content, mode: mode != null ? mode : 0o644, mtime: Date.now() };
  };
  VFS.prototype.clone = function () { const v = new VFS(); v.root = JSON.parse(JSON.stringify(this.root)); return v; };

  /* ================= glob / pattern matching ================= */
  // convert a shell glob (with \-escapes for literal chars) to a JS regex source
  function globToRe(g, extended) {
    let re = '';
    for (let i = 0; i < g.length; i++) {
      const c = g[i];
      if (c === '\\') { re += escRe(g[i + 1] || '\\'); i++; continue; }
      if (c === '*') { re += '[\\s\\S]*'; continue; }
      if (c === '?') { re += '[\\s\\S]'; continue; }
      if (c === '[') {
        let j = i + 1; let neg = false; if (g[j] === '!' || g[j] === '^') { neg = true; j++; }
        let cls = ''; if (g[j] === ']') { cls += '\\]'; j++; }
        while (j < g.length && g[j] !== ']') {
          if (g[j] === '[' && g[j + 1] === ':') { const k = g.indexOf(':]', j); const name = g.slice(j + 2, k); cls += ({ alpha: 'a-zA-Z', digit: '0-9', alnum: 'a-zA-Z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9a-fA-F' })[name] || ''; j = k + 2; continue; }
          if (g[j] === '\\') { cls += '\\' + g[j + 1]; j += 2; continue; }
          cls += g[j] === '-' ? '-' : escRe(g[j]); j++;
        }
        if (j >= g.length) { re += '\\['; continue; }
        re += '[' + (neg ? '^' : '') + cls + ']'; i = j; continue;
      }
      re += escRe(c);
    }
    return re;
  }
  function escRe(c) { return c.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }
  function globMatch(pat, s) { return new RegExp('^' + globToRe(pat) + '$').test(s); }
  const hasGlob = g => { for (let i = 0; i < g.length; i++) { if (g[i] === '\\') { i++; continue; } if ('*?['.includes(g[i])) return true; } return false; };
  const unescapeGlob = g => g.replace(/\\(.)/g, '$1');

  /* ================= arithmetic ================= */
  function arith(sh, src) {
    const toks = []; const re = /\s*(0[xX][0-9a-fA-F]+|\d+#[0-9a-zA-Z]+|\d+|[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?|\*\*=?|<<=?|>>=?|\+\+|--|&&|\|\||[=!<>]=|[-+*\/%&|^]=|[-+*\/%()<>!~?:,=&|^])/y;
    let m, pos = 0; const s = src.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, '$1').replace(/\$([0-9#])/g, (_, d) => String(sh.param(d) || 0));
    re.lastIndex = 0;
    while (pos < s.length) { re.lastIndex = pos; m = re.exec(s); if (!m) { if (/^\s*$/.test(s.slice(pos))) break; throw new ShellError(src.trim() + ': syntax error: invalid arithmetic operator (error token is "' + s.slice(pos).trim() + '")', 1); } toks.push(m[1]); pos = re.lastIndex; }
    let k = 0;
    const peek = () => toks[k], next = () => toks[k++];
    const getv = name => { const am = name.match(/^([A-Za-z_][A-Za-z0-9_]*)\[(.*)\]$/); let v = am ? (isAssoc(am[1]) ? sh.findVar(am[1]).v.get(am[2]) : sh.getElem(am[1], am[2])) : sh.getVar(name); if (v === undefined || v === null || v === '') { if (sh.opts.u && !am && !sh.isSet(name)) throw new ShellError(name + ': unbound variable', 1); return 0; } if (/^-?\d+$/.test(v)) return parseInt(v, 10); return /^[A-Za-z_]/.test(v) ? getv(v) : num(v); };
    const isAssoc = n => { const v = sh.findVar(n); return !!(v && v.v && v.v.assoc); };
    const setv = (name, val) => { const am = name.match(/^([A-Za-z_][A-Za-z0-9_]*)\[(.*)\]$/); if (am) sh.setElem(am[1], isAssoc(am[1]) ? am[2] : String(arith(sh, am[2])), String(val)); else sh.setVar(name, String(val)); return val; };
    const num = t => { if (/^0[xX]/.test(t)) return parseInt(t, 16); if (/^\d+#/.test(t)) { const [b, d] = t.split('#'); return parseInt(d, +b); } if (/^0\d+$/.test(t)) return parseInt(t, 8); return parseInt(t, 10); };
    const isName = t => t && /^[A-Za-z_]/.test(t);
    const comma = () => { let v = assign(); while (peek() === ',') { next(); v = assign(); } return v; };
    const assign = () => {
      if (isName(peek()) && /^(=|[-+*\/%&|^]=|\*\*=|<<=|>>=)$/.test(toks[k + 1] || '')) {
        const name = next(), op = next(), r = assign();
        if (op === '=') return setv(name, r);
        const cur = getv(name); return setv(name, binop(op.slice(0, -1), cur, r));
      }
      return ternary();
    };
    const ternary = () => { const c = binary(0); if (peek() === '?') { next(); const a = assign(); next(); const b = assign(); return c ? a : b; } return c; };
    const PREC = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    const binary = lvl => {
      if (lvl >= PREC.length) return power();
      let l = binary(lvl + 1);
      while (PREC[lvl].includes(peek())) { const op = next(); if (op === '&&') { const r = binary(lvl + 1); l = l && r ? 1 : 0; continue; } if (op === '||') { const r = binary(lvl + 1); l = l || r ? 1 : 0; continue; } l = binop(op, l, binary(lvl + 1)); }
      return l;
    };
    const power = () => { const b = unary(); if (peek() === '**') { next(); return Math.pow(b, power()); } return b; };
    const unary = () => {
      const t = peek();
      if (t === '-') { next(); return -unary(); } if (t === '+') { next(); return unary(); }
      if (t === '!') { next(); return unary() ? 0 : 1; } if (t === '~') { next(); return ~unary(); }
      if (t === '++' || t === '--') { next(); const n = next(); return setv(n, getv(n) + (t === '++' ? 1 : -1)); }
      return postfix();
    };
    const postfix = () => {
      const t = next();
      if (t === '(') { const v = comma(); next(); return v; }
      if (t === undefined) throw new ShellError(src.trim() + ': syntax error: operand expected (error token is "' + src.trim() + '")', 1);
      if (isName(t)) { if (peek() === '++' || peek() === '--') { const op = next(); const v = getv(t); setv(t, v + (op === '++' ? 1 : -1)); return v; } return getv(t); }
      if (/^\d/.test(t)) return num(t);
      throw new ShellError(src.trim() + ': syntax error: operand expected (error token is "' + toks.slice(k - 1).join(' ') + '")', 1);
    };
    const binop = (op, a, b) => {
      switch (op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': if (b === 0) throw new ShellError(src.trim() + ': division by 0 (error token is "' + String(b) + '")', 1); return Math.trunc(a / b);
        case '%': if (b === 0) throw new ShellError(src.trim() + ': division by 0 (error token is "' + String(b) + '")', 1); return a % b;
        case '**': return Math.pow(a, b);
        case '<': return a < b ? 1 : 0; case '>': return a > b ? 1 : 0; case '<=': return a <= b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
        case '&': return a & b; case '|': return a | b; case '^': return a ^ b; case '<<': return a << b; case '>>': return a >> b;
      }
      return 0;
    };
    if (!toks.length) return 0;
    const v = comma();
    if (k < toks.length) throw new ShellError(src.trim() + ': syntax error in expression (error token is "' + toks.slice(k).join(' ') + '")', 1);
    return v;
  }

  root.BashCore = { parse, Parser, VFS, ShellError, ExitSignal, ReturnSignal, LoopSignal, globToRe, globMatch, hasGlob, unescapeGlob, escRe, arith };
  if (typeof module !== 'undefined') module.exports = root.BashCore;
})(typeof window !== 'undefined' ? window : globalThis);

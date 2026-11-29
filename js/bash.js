/* Bash Explorer — shell executor: expansions, control flow, redirection, builtins.
   Commands (ls, grep, awk, jq...) live in cmds.js and register into BashSim.COMMANDS. */
(function (root) {
  'use strict';
  const C = root.BashCore || (typeof require !== 'undefined' ? require('./bashcore.js') : null);
  const { parse, Parser, VFS, ShellError, ExitSignal, ReturnSignal, LoopSignal, globToRe, hasGlob, unescapeGlob, escRe, arith } = C;
  const COMMANDS = {};
  const BUILTINS = {};

  /* ---------- output sinks ---------- */
  const nullSink = { w() {} };
  function bufSink() { const s = { buf: '', w(x) { s.buf += x; } }; return s; }

  /* ---------- quoting for xtrace / declare -p / printf %q ---------- */
  function shq(s) {
    if (s === '') return "''";
    if (/^[A-Za-z0-9_@%+=:,.\/-]+$/.test(s)) return s;
    if (/[\x00-\x1f\x7f]/.test(s)) return "$'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\x1b/g, '\\E').replace(/\r/g, '\\r') + "'";
    return "'" + s.replace(/'/g, "'\\''") + "'";
  }
  function printfQ(s) {
    if (s === '') return "''";
    if (/[\x00-\x1f\x7f]/.test(s)) return shq(s);
    return s.replace(/([^A-Za-z0-9_@%+=:,.\/-])/g, '\\$1');
  }

  /* ================= Shell ================= */
  class Shell {
    constructor(opt) {
      opt = opt || {};
      this.vfs = opt.vfs || new VFS();
      this.vars = new Map(); this.scopes = []; this.funcs = new Map();
      this.opts = { e: false, u: false, x: false, pipefail: false, nullglob: false, noclobber: false };
      this.traps = {}; this.pos = []; this.arg0 = opt.arg0 || 'bash';
      this.status = 0; this.noErr = 0; this.depth = 0; this.steps = 0; this.maxSteps = opt.maxSteps || 200000;
      this.pid = opt.pid || 4242; this.lastBg = '';
      this.term = opt.term || bufSink();
      this.clock = opt.clock || Date.UTC(2026, 11, 15, 9, 0, 0);
      this.user = opt.user || 'raul'; this.host = opt.host || 'cloudops';
      const home = opt.home || '/home/' + this.user;
      this.cwd = opt.cwd || home;
      if (!opt.bare) {
        this.setVar('HOME', home, { x: true }); this.setVar('USER', this.user, { x: true }); this.setVar('LOGNAME', this.user, { x: true });
        this.setVar('PATH', '/usr/local/bin:/usr/bin:/bin', { x: true }); this.setVar('SHELL', '/bin/bash', { x: true });
        this.setVar('PWD', this.cwd, { x: true }); this.setVar('HOSTNAME', this.host); this.setVar('IFS', ' \t\n'); this.setVar('LANG', 'C.UTF-8', { x: true });
        this.setVar('BASH_VERSION', '5.2.21(1)-release');
        if (opt.env) for (const [k, v] of Object.entries(opt.env)) this.setVar(k, v, { x: true });
      }
      this.random = 12345;
    }
    fork() {
      const s = Object.create(Shell.prototype);
      Object.assign(s, this);
      s.vars = new Map(); for (const [k, v] of this.vars) s.vars.set(k, cloneVar(v));
      s.scopes = this.scopes.map(m => { const n = new Map(); for (const [k, v] of m) n.set(k, cloneVar(v)); return n; });
      s.funcs = new Map(this.funcs); s.opts = Object.assign({}, this.opts); s.traps = Object.assign({}, this.traps); s.pos = this.pos.slice();
      s.subshell = true; s.traps = {}; // EXIT traps are not inherited by subshells
      if (this.traps.ERR && this.opts.errtrace) s.traps.ERR = this.traps.ERR;
      return s;
    }
    child(args, name) { // a new bash process running a script: only exported vars travel
      const s = new Shell({ vfs: this.vfs, bare: true, term: this.term, clock: this.clock, user: this.user, host: this.host, cwd: this.cwd, pid: this.pid + 17, maxSteps: this.maxSteps });
      for (const [k, v] of this.allVars()) if (v.x) s.vars.set(k, { v: typeof v.v === 'string' ? v.v : scalarOf(v), x: true });
      if (!s.vars.has('IFS')) s.setVar('IFS', ' \t\n');
      s.steps = this.steps; s.arg0 = name; s.pos = args.slice();
      return s;
    }

    /* ---- variables ---- */
    findVar(name) { for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name); return this.vars.get(name); }
    allVars() { const m = new Map(this.vars); for (const sc of this.scopes) for (const [k, v] of sc) m.set(k, v); return m; }
    isSet(name) { if (/^[0-9]+$/.test(name)) return +name === 0 || +name <= this.pos.length; if ('@*#?$!-'.includes(name)) return true; const v = this.findVar(name); return !!v && v.v !== undefined; }
    getVar(name) {
      if (/^[0-9]+$/.test(name)) { const n = +name; return n === 0 ? this.arg0 : this.pos[n - 1]; }
      switch (name) {
        case '?': return String(this.status); case '#': return String(this.pos.length); case '$': return String(this.pid);
        case '!': return this.lastBg; case '-': return 'hB' + (this.opts.e ? 'e' : '') + (this.opts.u ? 'u' : '') + (this.opts.x ? 'x' : '');
        case '@': case '*': return this.pos.join(' ');
        case 'RANDOM': this.random = (this.random * 1103515245 + 12345) & 0x7fffffff; return String(this.random % 32768);
        case 'PWD': if (!this.findVar('PWD')) return this.cwd; break;
        case 'SECONDS': return '0';
        case 'LINENO': return String(this.lineno || 1);
        case 'FUNCNAME': { const v = this.findVar('FUNCNAME'); return v ? scalarOf(v) : undefined; }
      }
      const v = this.findVar(name); if (!v || v.v === undefined) return undefined;
      return scalarOf(v);
    }
    setVar(name, val, attrs) {
      let v = this.findVar(name);
      if (v && v.r) throw new ShellError(name + ': readonly variable', 1);
      if (!v) { v = {}; this.vars.set(name, v); }
      if (v.i && typeof val === 'string') val = String(arith(this, val || '0'));
      if (typeof v.v === 'object' && v.v && typeof val === 'string') { v.v.set(v.v.assoc ? '0' : 0, val); }
      else v.v = val;
      if (attrs) Object.assign(v, attrs);
      if (name === 'PWD' && typeof val === 'string') {} // informational
      return v;
    }
    getElem(name, idx) {
      const v = this.findVar(name); if (!v || v.v === undefined) return undefined;
      if (typeof v.v === 'string') { const i = this.arithIdx(idx); return i === 0 ? v.v : undefined; }
      if (v.v.assoc) return v.v.get(this.expandString(idx));
      let i = this.arithIdx(idx); if (i < 0) { const ks = sortedKeys(v.v); i = (ks.length ? ks[ks.length - 1] + 1 : 0) + i; }
      return v.v.get(i);
    }
    arithIdx(idx) { return arith(this, this.expandString(String(idx))); }
    setElem(name, idx, val) {
      let v = this.findVar(name);
      if (v && v.r) throw new ShellError(name + ': readonly variable', 1);
      if (!v) { v = { v: newArr() }; this.vars.set(name, v); }
      if (v.v === undefined || typeof v.v === 'string') { const old = v.v; v.v = newArr(); if (old !== undefined) v.v.set(0, old); }
      if (v.v.assoc) v.v.set(idx, val);
      else { let i = typeof idx === 'number' ? idx : arith(this, idx); if (i < 0) { const ks = sortedKeys(v.v); i = (ks.length ? ks[ks.length - 1] + 1 : 0) + i; } v.v.set(i, v.i ? String(arith(this, val || '0')) : val); }
    }
    arrValues(name) {
      if (name === '@' || name === '*') return this.pos.slice();
      const v = this.findVar(name); if (!v || v.v === undefined) return [];
      if (typeof v.v === 'string') return [v.v];
      if (v.v.assoc) return [...v.v.values()];
      return sortedKeys(v.v).map(k => v.v.get(k));
    }
    arrKeys(name) { const v = this.findVar(name); if (!v || v.v === undefined) return []; if (typeof v.v === 'string') return ['0']; if (v.v.assoc) return [...v.v.keys()]; return sortedKeys(v.v).map(String); }

    /* ---- output helpers ---- */
    errmsg(io, msg) { io.fds[2].w('bash: ' + msg + '\n'); }

    /* ================= running ================= */
    run(src, io) {
      io = io || { in: '', fds: { 1: this.term, 2: this.term } };
      let ast;
      try { ast = parse(src); }
      catch (e) { if (e instanceof ShellError) { this.errmsg(io, e.message); if (e.lineText != null) this.errmsg(io, '`' + e.lineText + "'"); this.status = 2; return 2; } throw e; }
      try { this.execList(ast, io); }
      catch (e) {
        if (e instanceof ExitSignal) this.status = e.code;
        else if (e instanceof ReturnSignal) this.status = e.code;
        else if (e instanceof LoopSignal) {}
        else if (e instanceof ShellError) { this.errmsg(io, e.message); this.status = e.code; }
        else if (e && e.fatal) { io.fds[2].w(e.message + '\n'); this.status = e.code || 1; }
        else throw e;
      }
      this.runExitTrap(io);
      return this.status;
    }
    runExitTrap(io) {
      const t = this.traps.EXIT; if (t == null || t === '') return;
      delete this.traps.EXIT; const st = this.status;
      try { this.execList(parse(t), io); } catch (e) { if (!(e instanceof ExitSignal)) { if (e instanceof ShellError) this.errmsg(io, e.message); else if (!(e instanceof ReturnSignal)) throw e; } else { this.status = e.code; return; } }
      this.status = st;
    }
    tick() { if (++this.steps > this.maxSteps) { const e = new Error('bash: stopped: the script ran too long (infinite loop?)'); e.fatal = true; e.code = 124; throw e; } }

    execList(list, io) {
      let st = this.status;
      for (const item of list.items) {
        if (item.bg) { const f = this.fork(); try { f.execAndOr(item, io); } catch (e) { if (!(e instanceof ExitSignal)) throw e; } this.lastBg = String(this.pid + 100 + (this.bgn = (this.bgn || 0) + 1)); st = this.status = 0; continue; }
        st = this.execAndOr(item, io);
      }
      return st;
    }
    execAndOr(ao, io) {
      const n = ao.rest.length;
      if (n) this.noErr++;
      let st;
      try { st = this.execPipeline(ao.first, io); } finally { if (n) this.noErr--; }
      for (let i = 0; i < n; i++) {
        const [op, p] = ao.rest[i];
        if ((op === '&&' && st === 0) || (op === '||' && st !== 0)) {
          const last = i === n - 1;
          if (!last) this.noErr++;
          try { st = this.execPipeline(p, io); } finally { if (!last) this.noErr--; }
        }
      }
      return st;
    }
    execPipeline(pl, io) {
      this.tick();
      let st;
      if (pl.neg) this.noErr++;
      try {
        if (pl.cmds.length === 1) st = this.execCommand(pl.cmds[0], io);
        else {
          let input = io.in; const stats = [];
          for (let i = 0; i < pl.cmds.length; i++) {
            const last = i === pl.cmds.length - 1;
            const out = last ? io.fds[1] : bufSink();
            const fds = Object.assign({}, io.fds, { 1: out }); if (pl.cmds[i].pipeErr) fds[2] = out;
            const sub = this.fork(); sub.pipePart = true;
            let s;
            try { s = sub.execCommand(pl.cmds[i], { in: input, fds, inFile: i === 0 ? io.inFile : false }); }
            catch (e) { if (e instanceof ExitSignal) s = e.code; else if (e instanceof ShellError) { sub.errmsg(io, e.message); s = e.code; } else throw e; }
            this.steps = sub.steps;
            stats.push(s); input = last ? '' : out.buf;
          }
          st = stats[stats.length - 1];
          if (this.opts.pipefail) { for (let i = stats.length - 1; i >= 0; i--) if (stats[i] !== 0) { st = stats[i]; break; } }
          this.pipestatus = stats;
        }
      } finally { if (pl.neg) this.noErr--; }
      if (pl.neg) st = st === 0 ? 1 : 0;
      this.status = st;
      if (st !== 0 && !pl.neg) this.checkErr(st, io);
      return st;
    }
    checkErr(st, io) {
      if (this.noErr > 0) return;
      if (this.traps.ERR && !this.inErrTrap) { this.inErrTrap = true; try { this.execList(parse(this.traps.ERR), io); } finally { this.inErrTrap = false; } this.status = st; }
      if (this.opts.e) throw new ExitSignal(st);
    }

    execCommand(node, io) {
      switch (node.t) {
        case 'simple': return this.execSimple(node, io);
        case 'funcdef': this.funcs.set(node.name, node.body); return this.status = 0;
      }
      const r = this.applyRedirs(node.redirs || [], io); if (r.err != null) return this.status = r.err;
      const io2 = r.io;
      switch (node.t) {
        case 'group': return this.execList(node.body, io2);
        case 'subshell': { const f = this.fork(); let st; try { st = f.execList(node.body, io2); f.runExitTrap(io2); st = f.status; } catch (e) { if (e instanceof ExitSignal) { st = e.code; f.status = st; f.runExitTrap(io2); } else if (e instanceof ShellError) { f.errmsg(io2, e.message); st = e.code; } else throw e; } this.steps = f.steps; return this.status = st; }
        case 'if': return this.execIf(node, io2);
        case 'while': return this.execWhile(node, io2);
        case 'for': return this.execFor(node, io2);
        case 'cfor': return this.execCFor(node, io2);
        case 'case': return this.execCase(node, io2);
        case 'cond': { this.xtrace(io2, ['[[', '...', ']]']); const ok = this.evalCond(node.expr); return this.status = ok ? 0 : 1; }
        case 'arithcmd': { const text = this.expandString(node.src); this.xtrace(io2, ['((', text.trim(), '))']); const v = arith(this, text); return this.status = v ? 0 : 1; }
      }
      throw new Error('unknown node ' + node.t);
    }
    cond(list, io) { this.noErr++; try { return this.execList(list, io); } finally { this.noErr--; } }
    execIf(n, io) {
      for (const [c, b] of n.clauses) { if (this.cond(c, io) === 0) return this.execList(b, io); }
      if (n.els) return this.execList(n.els, io);
      return this.status = 0;
    }
    loopBody(body, io) {
      try { this.execList(body, io); return null; }
      catch (e) { if (e instanceof LoopSignal) { if (e.n > 1) { e.n--; throw e; } return e.kind; } throw e; }
    }
    execWhile(n, io) {
      let st = 0;
      for (;;) {
        this.tick();
        const c = this.cond(n.cond, io);
        if (n.until ? c === 0 : c !== 0) break;
        const k = this.loopBody(n.body, io); st = this.status;
        if (k === 'break') break;
      }
      return this.status = st;
    }
    execFor(n, io) {
      const items = n.items ? this.expandWords(n.items) : this.pos.slice();
      let st = 0;
      for (const it of items) {
        this.tick(); this.setVar(n.name, it);
        const k = this.loopBody(n.body, io); st = this.status;
        if (k === 'break') break;
      }
      return this.status = st;
    }
    execCFor(n, io) {
      let st = 0;
      if (n.init && n.init.trim()) arith(this, this.expandString(n.init));
      for (;;) {
        this.tick();
        if (n.cond && n.cond.trim() && !arith(this, this.expandString(n.cond))) break;
        const k = this.loopBody(n.body, io); st = this.status;
        if (k === 'break') break;
        if (n.step && n.step.trim()) arith(this, this.expandString(n.step));
      }
      return this.status = st;
    }
    execCase(n, io) {
      const w = this.expandWord(n.word);
      let st = 0, fall = false;
      for (let i = 0; i < n.arms.length; i++) {
        const arm = n.arms[i];
        if (fall || arm.pats.some(p => new RegExp('^' + globToRe(this.expandPattern(p)) + '$').test(w))) {
          st = this.execList(arm.body, io);
          if (arm.term === ';&') { fall = true; continue; }
          fall = false;
          if (arm.term === ';;&') continue;
          return this.status = st;
        }
      }
      return this.status = st;
    }

    /* ---- [[ ]] ---- */
    evalCond(e) {
      switch (e.t) {
        case 'and': return this.evalCond(e.l) && this.evalCond(e.r);
        case 'or': return this.evalCond(e.l) || this.evalCond(e.r);
        case 'not': return !this.evalCond(e.e);
        case 'unary': return testUnary(this, e.op, this.expandWord(e.a));
        case 'bin': {
          const a = this.expandWord(e.a);
          if (e.op === '==' || e.op === '=' || e.op === '!=') { const ok = new RegExp('^' + globToRe(this.expandPattern(e.b)) + '$').test(a); return e.op === '!=' ? !ok : ok; }
          if (e.op === '=~') {
            const src = this.expandRegex(e.b); let re;
            try { re = new RegExp(posixToJs(src)); } catch (x) { return false; }
            const m = a.match(re);
            this.setVar('BASH_REMATCH', m ? arrFrom(m.map(x => x == null ? '' : x)) : newArr());
            return !!m;
          }
          const b = this.expandWord(e.b);
          return testBinary(this, e.op, a, b);
        }
      }
      return false;
    }

    /* ================= simple commands ================= */
    execSimple(node, io) {
      if (!this.inErrTrap) this.lineno = node.line || this.lineno;
      this.subStatus = null;
      let argv;
      try { argv = this.expandArgv(node.words); }
      catch (e) { if (e instanceof ShellError) { this.errmsg(io, e.message); if (e.fatalExpand) throw new ExitSignal(this.isScript && e.code === 127 ? 1 : e.code); return this.status = e.code; } throw e; }
      if (!argv.length) {
        // assignments only (or redirections only)
        try { for (const a of node.assigns) this.doAssign(a, false, io); }
        catch (e) { if (e instanceof ShellError && e.fatalExpand) { this.errmsg(io, e.message); throw new ExitSignal(this.isScript && e.code === 127 ? 1 : e.code); } throw e; }
        if (node.assigns.length) this.xtraceAssigns(io, node.assigns);
        if (node.redirs.length) { const r = this.applyRedirs(node.redirs, io); if (r.err != null) return this.status = r.err; }
        return this.status = this.subStatus != null ? this.subStatus : 0;
      }
      const r = this.applyRedirs(node.redirs, io); if (r.err != null) return this.status = r.err;
      const io2 = r.io;
      const name = argv[0];
      // temp environment for this command
      let saved = null;
      if (node.assigns.length) {
        saved = [];
        for (const a of node.assigns) { const old = this.findVar(a.name); saved.push([a.name, old ? cloneVar(old) : null]); this.doAssign(a, true, io); }
      }
      this.xtrace(io2, argv, node.assigns);
      try { return this.status = this.invoke(name, argv.slice(1), io2); }
      finally {
        if (saved && !(SPECIAL.has(name))) for (const [k, v] of saved) { if (v) this.vars.set(k, v); else this.vars.delete(k); }
      }
    }
    invoke(name, args, io) {
      if (this.funcs.has(name)) return this.callFunc(name, args, io);
      if (BUILTINS[name]) return BUILTINS[name](this, args, io);
      if (name.includes('/')) return this.runScriptPath(name, args, io);
      if (COMMANDS[name]) {
        try { const r = COMMANDS[name](this, args, io); return r == null ? 0 : r; }
        catch (e) { if (e instanceof ShellError) { io.fds[2].w(name + ': ' + e.message + '\n'); return e.code; } throw e; }
      }
      // a script in PATH-like ~/bin ?
      this.errmsg(io, name + ': command not found'); return 127;
    }
    callFunc(name, args, io) {
      if (++this.depth > 200) { this.depth = 0; throw new ShellError(name + ': maximum function nesting level exceeded (200)', 1); }
      const body = this.funcs.get(name);
      const savedPos = this.pos; this.pos = args.slice();
      this.scopes.push(new Map());
      const fnv = this.findVar('FUNCNAME'); const stack = fnv && typeof fnv.v === 'object' ? [...fnv.v.values()] : [];
      this.scopes[this.scopes.length - 1].set('FUNCNAME', { v: arrFrom([name, ...stack]) });
      let st;
      try { st = this.execCommand(body, io); }
      catch (e) { if (e instanceof ReturnSignal) st = e.code; else throw e; }
      finally { this.scopes.pop(); this.pos = savedPos; this.depth--; }
      return this.status = st;
    }
    runScriptPath(path, args, io) {
      const abs = this.vfs.norm(path, this.cwd); const node = this.vfs.get(abs);
      if (!node) { this.errmsg(io, path + ': No such file or directory'); return 127; }
      if (node.t === 'd') { this.errmsg(io, path + ': Is a directory'); return 126; }
      if (!(node.mode & 0o100)) { this.errmsg(io, path + ': Permission denied'); return 126; }
      return this.runScriptText(node.c, path, args, io);
    }
    runScriptText(text, name, args, io) {
      const sub = this.child(args, name); sub.isScript = true;
      let ast;
      try { ast = parse(text.replace(/^#![^\n]*\n/, '\n')); }
      catch (e) { if (e instanceof ShellError) { io.fds[2].w(name + ': ' + e.message + '\n'); if (e.lineText != null) io.fds[2].w(name + ': `' + e.lineText + "'\n"); return 2; } throw e; }
      const origErr = sub.errmsg; sub.errmsg = function (io2, msg) { io2.fds[2].w(name + ': ' + msg + '\n'); };
      try { sub.execList(ast, io); }
      catch (e) {
        if (e instanceof ExitSignal) sub.status = e.code;
        else if (e instanceof ReturnSignal) sub.status = e.code;
        else if (e instanceof ShellError) { sub.errmsg(io, e.message); sub.status = e.code; }
        else if (e instanceof LoopSignal) {}
        else throw e;
      }
      sub.runExitTrap(io); sub.errmsg = origErr;
      this.steps = sub.steps;
      return sub.status;
    }

    doAssign(a, temp, io) {
      if (a.arr) {
        const vals = [];
        const v = this.findVar(a.name);
        const isAssoc = v && v.v && v.v.assoc;
        if (isAssoc) {
          const m = a.append ? v.v : newAssoc();
          for (const w of a.arr) { const raw = w.parts[0] && w.parts[0].t === 'lit' && w.parts[0].q === 0 ? w.parts[0].v : ''; const mm = raw.match(/^\[([^\]]*)\]=/); if (mm) { const rest = { parts: [{ t: 'lit', v: raw.slice(mm[0].length), q: 0 }, ...w.parts.slice(1)] }; m.set(this.expandString(mm[1]), this.expandWord(rest)); } }
          v.v = m; return;
        }
        let arr = a.append && v && typeof v.v === 'object' && v.v ? v.v : newArr();
        let next = a.append && arr.size ? sortedKeys(arr).pop() + 1 : 0;
        if (a.append && v && typeof v.v === 'string') { arr = newArr(); arr.set(0, v.v); next = 1; }
        for (const w of a.arr) {
          const raw = w.parts[0] && w.parts[0].t === 'lit' && w.parts[0].q === 0 ? w.parts[0].v : '';
          const mm = raw.match(/^\[([^\]]*)\]=/);
          if (mm) { const rest = { parts: [{ t: 'lit', v: raw.slice(mm[0].length), q: 0 }, ...w.parts.slice(1)] }; next = arith(this, mm[1]); arr.set(next++, this.expandWord(rest)); continue; }
          for (const x of this.expandWords([w])) arr.set(next++, x);
        }
        const target = v || this.setVar(a.name, undefined);
        if (target.r) throw new ShellError(a.name + ': readonly variable', 1);
        target.v = arr; return;
      }
      let val = this.expandWord(a.value);
      if (a.idx != null) { const v = this.findVar(a.name); const key = v && v.v && v.v.assoc ? this.expandString(a.idx) : this.expandString(a.idx); if (a.append) val = (this.getElem(a.name, a.idx) || '') + val; this.setElem(a.name, v && v.v && v.v.assoc ? key : key, val); return; }
      if (a.append) { const v = this.findVar(a.name); if (v && v.i) val = String(arith(this, (scalarOf(v) || '0') + '+(' + (val || '0') + ')')); else if (v && typeof v.v === 'object' && v.v) { const ks = sortedKeys(v.v); v.v.set(0, (v.v.get(0) || '') + val); return; } else val = (this.getVar(a.name) || '') + val; const t = this.findVar(a.name); if (t && t.i) { t.v = val; return; } }
      const v = this.setVar(a.name, val);
      if (temp) v.x = true;
    }

    /* ---- xtrace ---- */
    xtrace(io, argv, assigns) {
      if (!this.opts.x) return;
      const ps4 = this.getVar('PS4'); const p0 = ps4 == null ? '+ ' : ps4; const pre = p0.slice(0, 1).repeat(this.xlevel || 1) + p0.slice(1);
      io.fds[2].w(pre + argv.map(shq).join(' ') + '\n');
    }
    xtraceAssigns(io, assigns) {
      if (!this.opts.x) return;
      for (const a of assigns) if (!a.arr) io.fds[2].w('+'.repeat(this.xlevel || 1) + ' ' + a.name + '=' + shq(this.getVar(a.name) || '') + '\n');
    }

    /* ================= redirections ================= */
    applyRedirs(redirs, io) {
      if (!redirs.length) return { io };
      const nio = { in: io.in, fds: Object.assign({}, io.fds) };
      for (const r of redirs) {
        if (r.op === '<<') { nio.in = this.expandWord(r.body || { parts: [] }); nio.inFile = false; continue; }
        let target;
        try { target = this.expandWord(r.target); } catch (e) { if (e instanceof ShellError) { this.errmsg(io, e.message); return { err: 1 }; } throw e; }
        if (r.op === '<<<') { nio.in = target + '\n'; nio.inFile = false; continue; }
        if (r.op === '>&' || r.op === '<&') {
          if (target === '-') { nio.fds[r.fd] = nullSink; continue; }
          if (/^\d+$/.test(target)) { if (r.op === '<&') continue; const src = nio.fds[+target]; if (!src) { this.errmsg(io, target + ': Bad file descriptor'); return { err: 1 }; } nio.fds[r.fd] = src; continue; }
          // >&file  == &>file
          const s = this.fileSink(target, false, io); if (!s) return { err: 1 }; nio.fds[1] = s; nio.fds[2] = s; continue;
        }
        if (r.op === '<') {
          if (target === '/dev/null') { nio.in = ''; continue; }
          if (target === '/dev/stdin') continue;
          const abs = this.vfs.norm(target, this.cwd); const n = this.vfs.get(abs);
          if (!n) { this.errmsg(io, target + ': No such file or directory'); return { err: 1 }; }
          if (n.t === 'd') { this.errmsg(io, target + ': Is a directory'); return { err: 1 }; }
          nio.in = n.c; nio.inFile = true; continue;
        }
        const append = r.op === '>>' || r.op === '&>>';
        if (this.opts.noclobber && r.op === '>' && target !== '/dev/null') { const ex = this.vfs.get(this.vfs.norm(target, this.cwd)); if (ex && ex.t === 'f') { this.errmsg(io, target + ': cannot overwrite existing file'); return { err: 1 }; } }
        const s = this.fileSink(target, append, io); if (!s) return { err: 1 };
        if (r.op === '&>' || r.op === '&>>') { nio.fds[1] = s; nio.fds[2] = s; }
        else nio.fds[r.fd] = s;
      }
      return { io: nio };
    }
    fileSink(target, append, io) {
      if (target === '/dev/null') return nullSink;
      if (target === '/dev/stdout') return io.fds[1];
      if (target === '/dev/stderr') return io.fds[2];
      if (target === '') { this.errmsg(io, ': No such file or directory'); return null; }
      const abs = this.vfs.norm(target, this.cwd);
      const [dir, name] = this.vfs.parent(abs);
      if (!dir || dir.t !== 'd') { this.errmsg(io, target + ': No such file or directory'); return null; }
      const ex = dir.ch[name];
      if (ex && ex.t === 'd') { this.errmsg(io, target + ': Is a directory'); return null; }
      if (!ex) dir.ch[name] = { t: 'f', c: '', mode: 0o644, mtime: this.clock };
      else if (!append) { ex.c = ''; ex.mtime = this.clock; }
      const node = dir.ch[name];
      return { w(s) { node.c += s; }, file: abs };
    }

    /* ================= expansions ================= */
    expandString(text) { if (!/[$`~]/.test(text)) return text; return this.expandWord(new Parser(text).parseTemplate(text)); }
    // one string, no splitting/globbing
    expandWord(w) {
      if (!w) return '';
      let s = '';
      for (const p of w.parts) {
        const v = this.evalPart(p, true);
        s += Array.isArray(v) ? v.join(p.name === '*' || p.star ? this.ifsFirst() : ' ') : v;
      }
      return s;
    }
    ifsFirst() { const i = this.getVar('IFS'); return i == null ? ' ' : i.slice(0, 1); }
    // glob pattern: quoted text escaped
    expandPattern(w) {
      let s = '';
      for (const p of w.parts) {
        const v = this.evalPart(p, true); const str = Array.isArray(v) ? v.join(' ') : v;
        if (p.t === 'lit' && p.q === 0) s += str;
        else if (p.q) s += str.replace(/[\\*?\[\]]/g, '\\$&');
        else s += str; // unquoted expansion keeps its glob characters
      }
      return s;
    }
    expandRegex(w) {
      let s = '';
      for (const p of w.parts) { const v = this.evalPart(p, true); const str = Array.isArray(v) ? v.join(' ') : v; s += (p.q && !(p.t === 'var' && p.q === 1 && !p.lq)) ? (p.t === 'lit' ? escRe(str) : str) : str; }
      return s;
    }
    expandWords(words) {
      const out = [];
      for (const w0 of words) {
        for (const w of braceExpand(w0)) {
          for (const f of this.splitWord(w)) {
            if (f.glob && hasGlob(f.pat)) {
              const m = this.glob(f.pat);
              if (m.length) { out.push(...m); continue; }
              if (this.opts.nullglob) continue;
              out.push(unescapeGlob(f.pat)); continue;
            }
            out.push(f.text);
          }
        }
      }
      return out;
    }
    expandArgv(words) {
      if (!words.length) return [];
      const first = this.expandWords([words[0]]);
      if (!first.length || !DECLS.has(first[0])) return first.concat(this.expandWords(words.slice(1)));
      const out = first;
      for (const w of words.slice(1)) {
        const p0 = w.parts[0];
        if (w.decl || (p0 && p0.t === 'lit' && p0.q === 0 && /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(p0.v))) {
          if (w.decl) { out.push('\u0001' + w.parts[0].v); continue; }
          // tilde after = expands
          const m = p0.v.match(/^([^=]*=)~(\/.*|)$/);
          if (m && w.parts.length === 1) { out.push(m[1] + (this.getVar('HOME') || '') + m[2]); continue; }
          out.push(this.expandWord(w));
        } else out.push(...this.expandWords([w]));
      }
      return out;
    }
    // returns fields: {text, pat, glob}
    splitWord(w) {
      const fields = []; let cur = null;
      const ifs = this.getVar('IFS') == null ? ' \t\n' : this.getVar('IFS');
      const ensure = () => { if (!cur) { cur = { text: '', pat: '', glob: false, keep: false }; fields.push(cur); } return cur; };
      const addQuoted = s => { const c = ensure(); c.text += s; c.pat += s.replace(/[\\*?\[\]]/g, '\\$&'); c.keep = true; };
      const addGlob = s => { const c = ensure(); c.text += s; c.pat += s; c.glob = true; if (s) c.keep = true; };
      const addSplit = s => {
        if (!ifs) { if (s) addGlob(s); return; }
        const ws = [...ifs].filter(c => ' \t\n'.includes(c)).join(''); const nws = [...ifs].filter(c => !' \t\n'.includes(c)).join('');
        let i = 0;
        // leading IFS whitespace ends the current field
        const isW = c => ws.includes(c), isN = c => nws.includes(c);
        let started = false;
        while (i < s.length) {
          const c = s[i];
          if (isW(c) || isN(c)) {
            // a separator run: whitespace* [one non-ws] whitespace*
            let j = i; while (j < s.length && isW(s[j])) j++;
            let hard = false; if (j < s.length && isN(s[j])) { hard = true; j++; while (j < s.length && isW(s[j])) j++; }
            if (cur && (cur.keep || started || hard)) { if (hard && !cur.keep && cur.text === '') cur.keep = true; cur = null; }
            else if (hard) { ensure().keep = true; cur = null; }
            if (j >= s.length) { i = j; break; }
            i = j; started = true; continue;
          }
          let j = i; while (j < s.length && !isW(s[j]) && !isN(s[j])) j++;
          addGlob(s.slice(i, j)); started = true; i = j;
        }
      };
      for (const p of w.parts) {
        if (p.t === 'lit') { if (p.q) addQuoted(p.v); else addGlob(p.v); continue; }
        if (p.t === 'tilde') { const h = p.user ? '/home/' + p.user : (this.getVar('HOME') || '/'); addQuoted(h); continue; }
        const v = this.evalPart(p, false);
        if (Array.isArray(v)) {
          if (p.q) { // "$@" — one field per element
            if (!v.length) { if (!cur) cur = null; continue; }
            v.forEach((x, k) => { if (k > 0) cur = null; addQuoted(x); });
            continue;
          }
          v.forEach((x, k) => { if (k > 0) cur = null; addSplit(x); });
          continue;
        }
        if (p.q) addQuoted(v); else addSplit(v);
      }
      return fields.filter(f => f.keep);
    }

    // evaluate one word part. Returns a string, or an array for "$@"-like.
    evalPart(p, joinCtx) {
      switch (p.t) {
        case 'lit': return p.v;
        case 'tilde': return p.user ? '/home/' + p.user : (this.getVar('HOME') || '/');
        case 'cmd': return this.cmdSubst(p.src);
        case 'procsub': { const f = this.fork(); const ob = bufSink(); try { f.run2(p.src, { in: '', fds: { 1: ob, 2: this.term } }); } catch (e) { if (!(e instanceof ExitSignal)) throw e; } this.steps = f.steps; this.fdn = (this.fdn || 64) - 1; const path = '/dev/fd/' + this.fdn; this.vfs.mkdirp('/dev/fd'); this.vfs.write(path, ob.buf); return path; }
        case 'arith': try { return String(arith(this, this.expandString(p.src))); } catch (e) { if (e instanceof ShellError) e.fatalExpand = true; throw e; }
        case 'var': return this.evalVar(p);
      }
      return '';
    }
    cmdSubst(src) {
      const f = this.fork(); f.xlevel = (this.xlevel || 1) + 1; const out = bufSink();
      const errSink = this.curErr || this.term;
      let st = 0;
      try { st = f.run2(src, { in: '', fds: { 1: out, 2: errSink } }); }
      catch (e) { if (e instanceof ExitSignal) st = e.code; else throw e; }
      this.steps = f.steps;
      this.subStatus = st; this.status = st;
      return out.buf.replace(/\n+$/, '');
    }
    run2(src, io) { // run inside a subshell (command substitution): parse errors print, signals propagate as status
      let ast; try { ast = parse(src); } catch (e) { if (e instanceof ShellError) { this.errmsg(io, e.message); return 2; } throw e; }
      try { this.execList(ast, io); }
      catch (e) { if (e instanceof ExitSignal) this.status = e.code; else if (e instanceof ShellError) { this.errmsg(io, e.message); this.status = e.code; } else if (!(e instanceof ReturnSignal || e instanceof LoopSignal)) throw e; }
      this.runExitTrap(io);
      return this.status;
    }
    evalVar(p) {
      const name = p.name;
      const isArrAll = p.idx === '@' || p.idx === '*';
      if (p.op === 'len') { if (name === '#' || name === '@' || name === '*') return String(this.pos.length); const v = p.idx != null ? this.getElem(name, p.idx) : this.getVar(name); this.unbound(name, v); return String([...(v || '')].length); }
      if (p.op === 'alen') return String(this.arrValues(name).length);
      if (p.op === 'keys') return this.arrKeys(name);
      if (p.op === 'indirect') { const ref = this.getVar(name) || ''; const m = ref.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\[(.*)\])?$/); if (!m) return ''; if (m[2] === '@' || m[2] === '*') return this.arrValues(m[1]); return (m[2] != null ? this.getElem(m[1], m[2]) : this.getVar(m[1])) || ''; }
      let val, list = null;
      if (name === '@' || name === '*') { list = this.pos.slice(); val = list.join(' '); }
      else if (isArrAll) { list = this.arrValues(name); val = list.join(' '); }
      else val = p.idx != null ? this.getElem(name, p.idx) : this.getVar(name);
      const set = list ? list.length > 0 : val !== undefined;
      const op = p.op;
      if (!op) {
        if (!list) this.unbound(p.idx != null ? name + '[' + p.idx + ']' : name, val);
        if (list) return (name === '*' || p.idx === '*') ? (p.q ? list.join(this.ifsFirst()) : list) : list;
        return val == null ? '' : val;
      }
      const nonEmpty = list ? list.length > 0 && list.join('') !== '' : !!val;
      switch (op) {
        case ':-': return nonEmpty ? (list || val) : this.expandWord(p.arg);
        case '-': return set ? (list || val) : this.expandWord(p.arg);
        case ':=': case '=': { if (op === ':=' ? nonEmpty : set) return list || val; const d = this.expandWord(p.arg); this.setVar(name, d); return d; }
        case ':+': return nonEmpty ? this.expandWord(p.arg) : '';
        case '+': return set ? this.expandWord(p.arg) : '';
        case ':?': case '?': { if (op === ':?' ? nonEmpty : set) return list || val; const m = this.expandWord(p.arg) || (op === ':?' ? 'parameter null or not set' : 'parameter not set'); const e = new ShellError(name + ': ' + m, 127); e.fatalExpand = true; throw e; }
        case 'sub': {
          const off = arith(this, this.expandString(p.off || '0'));
          if (list) { let a = list; let st = off < 0 ? Math.max(0, a.length + off) : off; if (name === '@' || name === '*') { a = [this.arg0, ...this.pos]; st = off < 0 ? Math.max(0, a.length + off) : off; } const ln = p.slen == null ? a.length : arith(this, this.expandString(p.slen)); return a.slice(st, ln < 0 ? a.length + ln : st + ln); }
          const s = [...(val || '')]; let st = off < 0 ? s.length + off : off; if (st < 0) return '';
          if (p.slen == null) return s.slice(st).join('');
          const ln = arith(this, this.expandString(p.slen));
          return ln < 0 ? s.slice(st, s.length + ln).join('') : s.slice(st, st + ln).join('');
        }
      }
      // pattern / case ops apply per element
      const f = x => this.patternOp(p, x == null ? '' : x);
      if (list) return list.map(f);
      this.unbound(name, val);
      return f(val);
    }
    unbound(name, v) { if (v === undefined && this.opts.u && !/^[0-9]+$/.test(name) || (v === undefined && this.opts.u && /^[1-9][0-9]*$/.test(name))) { const e = new ShellError((/^[0-9]/.test(name) ? '$' : '') + name + ': unbound variable', 127); e.fatalExpand = true; throw e; } }
    patternOp(p, s) {
      const op = p.op;
      if (op === '^^' || op === '^' || op === ',,' || op === ',') {
        const up = op[0] === '^'; const all = op.length === 2;
        const pat = p.arg && p.arg.parts.length ? new RegExp('^' + globToRe(this.expandPattern(p.arg)) + '$') : null;
        let done = false;
        return [...s].map(c => { if (done || (pat && !pat.test(c))) return c; if (!all) done = true; return up ? c.toUpperCase() : c.toLowerCase(); }).join('');
      }
      if (op[0] === '/') {
        const pat = this.expandPattern(p.pat); const rep = this.expandWord(p.rep);
        if (pat === '') return s;
        const re = globToRe(pat);
        if (op === '/#') return s.replace(new RegExp('^' + greedyFix(re)), () => rep);
        if (op === '/%') { const m = s.match(new RegExp('(' + re + ')$')); if (!m) return s; for (let i = 0; i <= s.length; i++) { if (new RegExp('^' + re + '$').test(s.slice(i))) return s.slice(0, i) + rep; } return s; }
        const rg = new RegExp(greedyFix(re), op === '//' ? 'g' : '');
        return s.replace(rg, m => m === '' ? m : rep);
      }
      const pat = this.expandPattern(p.arg); const re = new RegExp('^' + globToRe(pat) + '$');
      const n = s.length;
      if (op === '#') { for (let i = 0; i <= n; i++) if (re.test(s.slice(0, i))) return s.slice(i); return s; }
      if (op === '##') { for (let i = n; i >= 0; i--) if (re.test(s.slice(0, i))) return s.slice(i); return s; }
      if (op === '%') { for (let i = n; i >= 0; i--) if (re.test(s.slice(i))) return s.slice(0, i); return s; }
      if (op === '%%') { for (let i = 0; i <= n; i++) if (re.test(s.slice(i))) return s.slice(0, i); return s; }
      return s;
    }

    glob(pat) {
      const absolute = pat.startsWith('/');
      const segs = pat.split('/').filter((x, i) => x !== '' || i === 0);
      let cands = [{ path: absolute ? '' : null, node: absolute ? this.vfs.root : this.vfs.get(this.cwd) }];
      const startSegs = absolute ? segs.slice(1) : segs;
      startSegs.forEach((seg, i) => {
        const next = [];
        const last = i === startSegs.length - 1;
        if (seg === '') { cands.forEach(c => next.push({ path: c.path + '/', node: c.node })); cands = next; return; }
        if (!hasGlob(seg)) {
          const lit = unescapeGlob(seg);
          cands.forEach(c => { const n = c.node && c.node.t === 'd' ? (lit === '..' ? this.vfs.get(this.vfs.norm((c.path == null ? '' : c.path) + '/..', this.cwd)) : lit === '.' ? c.node : c.node.ch[lit]) : null; if (n) next.push({ path: c.path == null ? lit : c.path + '/' + lit, node: n }); });
        } else {
          const re = new RegExp('^' + globToRe(seg) + '$'); const dot = unescapeGlob(seg).startsWith('.');
          cands.forEach(c => {
            if (!c.node || c.node.t !== 'd') return;
            Object.keys(c.node.ch).sort(cmpC).forEach(name => { if (name.startsWith('.') && !dot) return; if (re.test(name)) next.push({ path: c.path == null ? name : c.path + '/' + name, node: c.node.ch[name] }); });
          });
        }
        cands = next;
      });
      return cands.map(c => c.path).filter(x => x != null).sort(cmpC);
    }
  }
  const DECLS = new Set(['declare', 'local', 'export', 'readonly', 'typeset']);
  const SPECIAL = new Set(['export', 'readonly', 'set', ':', 'eval', 'source', '.', 'exec', 'shift', 'unset']);
  const cmpC = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  function greedyFix(re) { return re; }
  function newArr() { const m = new Map(); return m; }
  function newAssoc() { const m = new Map(); m.assoc = true; return m; }
  function arrFrom(list) { const m = newArr(); list.forEach((x, i) => m.set(i, x)); return m; }
  function sortedKeys(m) { return [...m.keys()].sort((a, b) => a - b); }
  function scalarOf(v) { if (typeof v.v === 'string') return v.v; if (v.v === undefined) return undefined; if (v.v.assoc) return v.v.get('0'); return v.v.get(0); }
  function cloneVar(v) { const n = Object.assign({}, v); if (v.v && typeof v.v === 'object') { const m = new Map(v.v); if (v.v.assoc) m.assoc = true; n.v = m; } return n; }

  // POSIX ERE → JS regex
  function posixToJs(s) {
    return s.replace(/\[\[:(\w+):\]\]/g, (m, n) => '[' + (CLS[n] || '') + ']').replace(/\[:(\w+):\]/g, (m, n) => CLS[n] || m);
  }
  const CLS = { alpha: 'a-zA-Z', digit: '0-9', alnum: 'a-zA-Z0-9', upper: 'A-Z', lower: 'a-z', space: ' \\t\\n\\r\\f\\v', blank: ' \\t', punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9a-fA-F', word: 'A-Za-z0-9_' };

  /* ---------- brace expansion ---------- */
  function braceExpand(w) {
    for (let pi = 0; pi < w.parts.length; pi++) {
      const p = w.parts[pi]; if (p.t !== 'lit' || p.q !== 0 || !p.v.includes('{')) continue;
      const s = p.v;
      for (let i = 0; i < s.length; i++) {
        if (s[i] !== '{' || (i > 0 && s[i - 1] === '$')) continue;
        // find matching }
        let depth = 0, j = i, commas = [];
        for (; j < s.length; j++) { if (s[j] === '{') depth++; else if (s[j] === '}') { depth--; if (depth === 0) break; } else if (s[j] === ',' && depth === 1) commas.push(j); }
        if (j >= s.length) break;
        const inner = s.slice(i + 1, j); let alts = null;
        if (commas.length) { alts = []; let st = i + 1; for (const c of commas) { alts.push(s.slice(st, c)); st = c + 1; } alts.push(s.slice(st, j)); }
        else {
          const m = inner.match(/^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/) || inner.match(/^([a-zA-Z])\.\.([a-zA-Z])(?:\.\.(-?\d+))?$/);
          if (m) {
            alts = [];
            if (/\d/.test(m[1])) {
              const a = +m[1], b = +m[2]; let step = Math.abs(+(m[3] || 1)) || 1; const pad = (/^-?0\d/.test(m[1]) || /^-?0\d/.test(m[2])) ? Math.max(m[1].replace('-', '').length, m[2].replace('-', '').length) : 0;
              for (let x = a; a <= b ? x <= b : x >= b; x += a <= b ? step : -step) alts.push(pad ? (x < 0 ? '-' + String(-x).padStart(pad, '0') : String(x).padStart(pad, '0')) : String(x));
            } else { const a = m[1].charCodeAt(0), b = m[2].charCodeAt(0); const step = Math.abs(+(m[3] || 1)) || 1; for (let x = a; a <= b ? x <= b : x >= b; x += a <= b ? step : -step) alts.push(String.fromCharCode(x)); }
          }
        }
        if (!alts) continue;
        const pre = s.slice(0, i), post = s.slice(j + 1);
        const res = [];
        for (const alt of alts) {
          const parts = w.parts.slice(0, pi).concat([{ t: 'lit', v: pre + alt + post, q: 0 }], w.parts.slice(pi + 1));
          res.push(...braceExpand({ parts }));
        }
        return res;
      }
    }
    return [w];
  }

  /* ---------- test / [ ---------- */
  function fileNode(sh, path) { if (path === '') return null; return sh.vfs.get(sh.vfs.norm(path, sh.cwd)); }
  function testUnary(sh, op, a) {
    const n = () => fileNode(sh, a);
    switch (op) {
      case '-n': return a !== ''; case '-z': return a === '';
      case '-e': case '-a': return !!n(); case '-f': { const x = n(); return !!x && x.t === 'f'; } case '-d': { const x = n(); return !!x && x.t === 'd'; }
      case '-s': { const x = n(); return !!x && (x.t === 'd' || x.c.length > 0); }
      case '-r': return !!n(); case '-w': { const x = n(); return !!x && !!(x.mode & 0o200); } case '-x': { const x = n(); return !!x && !!(x.mode & 0o100); }
      case '-L': case '-h': return false; case '-v': { const m = a.match(/^([A-Za-z_]\w*)\[(.*)\]$/); if (m) return sh.getElem(m[1], m[2]) !== undefined; return sh.isSet(a); }
      case '-t': return false; case '-o': return !!sh.opts[a];
    }
    throw new ShellError(op + ': unary operator expected', 2);
  }
  function toInt(sh, s, op) { const t = String(s).trim(); if (!/^[-+]?\d+$/.test(t)) throw new ShellError(s + ': integer expression expected', 2); return parseInt(t, 10); }
  function testBinary(sh, op, a, b) {
    switch (op) {
      case '=': case '==': return a === b; case '!=': return a !== b;
      case '<': return a < b; case '>': return a > b;
      case '-eq': return toInt(sh, a) === toInt(sh, b); case '-ne': return toInt(sh, a) !== toInt(sh, b);
      case '-lt': return toInt(sh, a) < toInt(sh, b); case '-le': return toInt(sh, a) <= toInt(sh, b);
      case '-gt': return toInt(sh, a) > toInt(sh, b); case '-ge': return toInt(sh, a) >= toInt(sh, b);
      case '-nt': { const x = fileNode(sh, a), y = fileNode(sh, b); return !!x && (!y || x.mtime > y.mtime); }
      case '-ot': { const x = fileNode(sh, a), y = fileNode(sh, b); return !!y && (!x || x.mtime < y.mtime); }
    }
    throw new ShellError(op + ': binary operator expected', 2);
  }
  function testCmd(sh, args) {
    let k = 0;
    const UN = ['-n', '-z', '-e', '-a', '-f', '-d', '-s', '-r', '-w', '-x', '-L', '-h', '-v', '-t'];
    const BIN = ['=', '==', '!=', '<', '>', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot'];
    const nargs = args.length;
    if (nargs === 0) return false;
    if (nargs === 1) return args[0] !== '';
    if (nargs === 2) { if (args[0] === '!') return args[1] === ''; if (UN.includes(args[0])) return testUnary(sh, args[0], args[1]); throw new ShellError(args[0] + ': unary operator expected', 2); }
    if (nargs === 3 && BIN.includes(args[1])) return testBinary(sh, args[1], args[0], args[2]);
    if (nargs === 3 && args[0] === '!') return !testCmd(sh, args.slice(1));
    if (nargs === 3 && args[0] === '(' && args[2] === ')') return args[1] !== '';
    const orE = () => { let v = andE(); while (args[k] === '-o') { k++; const r = andE(); v = v || r; } return v; };
    const andE = () => { let v = notE(); while (args[k] === '-a') { k++; const r = notE(); v = v && r; } return v; };
    const notE = () => { if (args[k] === '!') { k++; return !notE(); } return prim(); };
    const prim = () => {
      if (args[k] === '(') { k++; const v = orE(); if (args[k] !== ')') throw new ShellError("`)' expected", 2); k++; return v; }
      if (UN.includes(args[k]) && k + 1 < nargs && !BIN.includes(args[k + 1])) { const op = args[k++]; return testUnary(sh, op, args[k++]); }
      if (k + 2 <= nargs && BIN.includes(args[k + 1])) { const a = args[k++], op = args[k++], b = args[k++]; return testBinary(sh, op, a, b); }
      if (k >= nargs) throw new ShellError('argument expected', 2);
      return args[k++] !== '';
    };
    const v = orE();
    if (k < nargs) throw new ShellError(args[k] + ': unexpected argument'.replace(/^/, ''), 2);
    return v;
  }

  /* ---------- printf ---------- */
  function escapes(s, forEchoE) {
    let out = '', stop = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c !== '\\' || i === s.length - 1) { out += c; continue; }
      const n = s[++i];
      switch (n) {
        case 'n': out += '\n'; break; case 't': out += '\t'; break; case '\\': out += '\\'; break; case 'r': out += '\r'; break;
        case 'a': out += '\x07'; break; case 'b': out += '\b'; break; case 'f': out += '\f'; break; case 'v': out += '\v'; break;
        case 'e': case 'E': out += '\x1b'; break; case 'c': stop = true; i = s.length; break;
        case '0': { let j = i + 1, d = ''; while (j < s.length && d.length < 3 && /[0-7]/.test(s[j])) d += s[j++]; out += String.fromCharCode(parseInt(d || '0', 8)); i = j - 1; break; }
        case 'x': { let j = i + 1, d = ''; while (j < s.length && d.length < 2 && /[0-9a-fA-F]/.test(s[j])) d += s[j++]; if (d) { out += String.fromCharCode(parseInt(d, 16)); i = j - 1; } else out += '\\x'; break; }
        default:
          if (!forEchoE && /[1-7]/.test(n)) { let j = i, d = ''; while (j < s.length && d.length < 3 && /[0-7]/.test(s[j])) d += s[j++]; out += String.fromCharCode(parseInt(d, 8)); i = j - 1; break; }
          out += '\\' + n;
      }
    }
    return { s: out, stop };
  }
  function fmtNum(sh, a, io) {
    if (a === undefined || a === '') return 0;
    const t = a.trim();
    if (/^['"]./.test(t)) return t.codePointAt(1);
    if (/^[-+]?0[xX][0-9a-fA-F]+$/.test(t)) return parseInt(t, 16);
    if (/^[-+]?0[0-7]+$/.test(t)) return parseInt(t, 8);
    if (/^[-+]?\d+$/.test(t)) return parseInt(t, 10);
    if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return parseFloat(t);
    io.fds[2].w('bash: printf: ' + a + ': invalid number\n'); sh.printfErr = 1;
    const m = t.match(/^[-+]?\d+/); return m ? parseInt(m[0], 10) : 0;
  }
  function printf(sh, fmt, args, io) {
    let out = ''; let ai = 0; let consumed;
    const next = () => { consumed = true; return args[ai++]; };
    do {
      consumed = false;
      for (let i = 0; i < fmt.length; i++) {
        const c = fmt[i];
        if (c === '\\') { const e = escapes(fmt.slice(i, i + 5), false); // decode one escape
          let j = i + 1; const n = fmt[j];
          if (n === undefined) { out += '\\'; continue; }
          if (/[0-7]/.test(n)) { let d = ''; while (j < fmt.length && d.length < 3 && /[0-7]/.test(fmt[j])) d += fmt[j++]; out += String.fromCharCode(parseInt(d, 8)); i = j - 1; continue; }
          if (n === 'x') { let d = ''; j++; while (j < fmt.length && d.length < 2 && /[0-9a-fA-F]/.test(fmt[j])) d += fmt[j++]; out += String.fromCharCode(parseInt(d || '0', 16)); i = j - 1; continue; }
          out += escapes('\\' + n, false).s; i = j; continue;
        }
        if (c !== '%') { out += c; continue; }
        if (fmt[i + 1] === '%') { out += '%'; i++; continue; }
        const m = fmt.slice(i).match(/^%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?([sdifbqcxXoeEgGu])/);
        if (!m) { out += c; continue; }
        i += m[0].length - 1;
        let [, flags, width, prec, conv] = m;
        if (width === '*') width = String(fmtNum(sh, next(), io)); if (prec === '*') prec = String(fmtNum(sh, next(), io));
        if (width && +width < 0) { flags += '-'; width = String(-width); }
        let s;
        const arg = next();
        switch (conv) {
          case 's': s = arg == null ? '' : arg; if (prec != null && prec !== '') s = s.slice(0, +prec); else if (prec === '') s = ''; break;
          case 'b': { const e = escapes(arg == null ? '' : arg, true); s = e.s; if (prec) s = s.slice(0, +prec); if (e.stop) { out += pad(s, flags, width); return { out, stop: true }; } break; }
          case 'q': s = printfQ(arg == null ? '' : arg); break;
          case 'c': s = arg == null ? '' : [...arg][0] || ''; break;
          case 'd': case 'i': case 'u': { let n = Math.trunc(fmtNum(sh, arg, io)); s = String(Math.abs(n)); if (prec) s = s.padStart(+prec, '0'); s = (n < 0 ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '') + s; if (flags.includes('0') && !flags.includes('-') && width && !prec) { const sign = /^[-+ ]/.test(s) ? s[0] : ''; s = sign + s.slice(sign.length).padStart(+width - sign.length, '0'); } break; }
          case 'x': case 'X': case 'o': { const n = Math.trunc(fmtNum(sh, arg, io)); s = (n >>> 0).toString(conv === 'o' ? 8 : 16); if (n < 0 && conv !== 'o') s = (BigInt(n) & 0xFFFFFFFFFFFFFFFFn).toString(16); if (conv === 'X') s = s.toUpperCase(); if (flags.includes('#') && n) s = (conv === 'o' ? '0' : conv === 'x' ? '0x' : '0X') + s; if (prec) s = s.padStart(+prec, '0'); if (flags.includes('0') && !flags.includes('-') && width) s = s.padStart(+width, '0'); break; }
          case 'f': case 'e': case 'E': case 'g': case 'G': {
            const n = fmtNum(sh, arg, io); const p = prec == null || prec === '' ? (prec === '' ? 0 : 6) : +prec;
            if (conv === 'f') s = cFixed(n, p); else if (conv === 'e' || conv === 'E') { s = n.toExponential(p).replace(/e([+-])(\d)$/, 'e$10$2'); if (conv === 'E') s = s.toUpperCase(); }
            else { s = String(+n.toPrecision(p || 1)); }
            if (n >= 0 && flags.includes('+')) s = '+' + s;
            if (flags.includes('0') && !flags.includes('-') && width) { const sign = /^[-+]/.test(s) ? s[0] : ''; s = sign + s.slice(sign.length).padStart(+width - sign.length, '0'); }
            break;
          }
        }
        out += pad(s, flags, width);
      }
    } while (consumed && ai < args.length);
    return { out };
  }
  function cFixed(n, p) {
    // C printf rounds the exact binary value half-to-even; JS toFixed rounds ties up
    if (!isFinite(n)) return String(n);
    const r = n.toFixed(p); if (p > 60 || Math.abs(n) >= 1e21) return r;
    const ex = Math.abs(n).toFixed(Math.min(100, p + 40)); const tail = ex.slice(ex.indexOf('.') + 1 + p);
    if (/^50*$/.test(tail)) { const down = (n < 0 ? '-' : '') + ex.slice(0, ex.indexOf('.') + (p ? 1 + p : 0)); const lastDigit = +down.replace('.', '').slice(-1); if (lastDigit % 2 === 0) return down === '-0' || /^-0\.?0*$/.test(down) ? down : down; }
    return r;
  }
  root.cFixed = cFixed;
  function pad(s, flags, width) { if (!width) return s; const w = +width; const len = [...s].length; if (len >= w) return s; return flags.includes('-') ? s + ' '.repeat(w - len) : ' '.repeat(w - len) + s; }

  /* ================= builtins ================= */
  const B = BUILTINS;
  const out = (io, s) => io.fds[1].w(s);
  const err = (io, s) => io.fds[2].w(s);
  B[':'] = () => 0; B['true'] = () => 0; B['false'] = () => 1;
  B.echo = (sh, args, io) => {
    let n = false, e = false, i = 0;
    for (; i < args.length; i++) { if (!/^-[neE]+$/.test(args[i])) break; for (const c of args[i].slice(1)) { if (c === 'n') n = true; else if (c === 'e') e = true; else e = false; } }
    let s = args.slice(i).join(' ');
    if (e) { const r = escapes(s, true); s = r.s; if (r.stop) { out(io, s); return 0; } }
    out(io, s + (n ? '' : '\n')); return 0;
  };
  B.printf = (sh, args, io) => {
    let v = null;
    if (args[0] === '-v') { v = args[1]; args = args.slice(2); }
    if (args[0] === '--') args = args.slice(1);
    if (!args.length) { err(io, 'printf: usage: printf [-v var] format [arguments]\n'); return 2; }
    sh.printfErr = 0;
    const r = printf(sh, args[0], args.slice(1), io);
    if (v) { const m = v.match(/^([A-Za-z_]\w*)\[(.*)\]$/); if (m) sh.setElem(m[1], sh.findVar(m[1]) && sh.findVar(m[1]).v && sh.findVar(m[1]).v.assoc ? m[2] : m[2], r.out); else sh.setVar(v, r.out); }
    else out(io, r.out);
    return sh.printfErr || 0;
  };
  B.cd = (sh, args, io) => {
    if (args[0] === '--') args = args.slice(1);
    let t = args[0];
    if (args.length > 1) { err(io, 'bash: cd: too many arguments\n'); return 1; }
    if (t == null || t === '') { if (t === '') return 0; t = sh.getVar('HOME'); }
    let print = false;
    if (t === '-') { t = sh.getVar('OLDPWD'); if (!t) { err(io, 'bash: cd: OLDPWD not set\n'); return 1; } print = true; }
    const abs = sh.vfs.norm(t, sh.cwd); const n = sh.vfs.get(abs);
    if (!n) { err(io, 'bash: cd: ' + t + ': No such file or directory\n'); return 1; }
    if (n.t !== 'd') { err(io, 'bash: cd: ' + t + ': Not a directory\n'); return 1; }
    sh.setVar('OLDPWD', sh.cwd, { x: true }); sh.cwd = abs; sh.setVar('PWD', abs, { x: true });
    if (print) out(io, abs + '\n');
    return 0;
  };
  B.pwd = (sh, args, io) => { out(io, sh.cwd + '\n'); return 0; };
  function declLike(sh, args, io, mode) {
    // mode: 'declare' | 'local' | 'export' | 'readonly'
    const flags = {}; let i = 0;
    for (; i < args.length; i++) { const a = args[i]; if (a === '--') { i++; break; } if (!/^[-+][aAirxpfFgn]+$/.test(a)) break; for (const c of a.slice(1)) flags[c] = a[0] === '-'; }
    const rest = args.slice(i);
    if (mode === 'export') flags.x = flags.n === true ? false : true;
    if (mode === 'readonly') flags.r = true;
    if (flags.f || flags.F) { if (flags.F) { for (const k of [...sh.funcs.keys()].sort()) out(io, 'declare -f ' + k + '\n'); } else for (const k of [...sh.funcs.keys()].sort()) if (!rest.length || rest.includes(k)) out(io, k + ' () \n{ ... }\n'); return 0; }
    if (flags.p || (!rest.length && mode !== 'local')) {
      const names = rest.length ? rest : [...sh.allVars().keys()].sort();
      let st = 0;
      for (const nm of names) {
        const v = sh.findVar(nm);
        if (!v) { err(io, 'bash: ' + (mode === 'export' ? 'export' : 'declare') + ': ' + nm + ': not found\n'); st = 1; continue; }
        if (mode === 'export' && !v.x && !rest.length) continue;
        if (mode === 'readonly' && !v.r && !rest.length) continue;
        out(io, declP(nm, v) + '\n');
      }
      return st;
    }
    const scope = mode === 'local' ? sh.scopes[sh.scopes.length - 1] : null;
    if (mode === 'local' && !scope) { err(io, 'bash: local: can only be used in a function\n'); return 1; }
    let st = 0;
    for (let a of rest) {
      const compound = a[0] === '\u0001'; if (compound) a = a.slice(1);
      const m = a.match(/^([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?(\+?=)?([\s\S]*)$/);
      if (!m) { err(io, 'bash: ' + mode + ": `" + a + "': not a valid identifier\n"); st = 1; continue; }
      const [, nm, idx, eq, val] = m;
      let v;
      if (scope) { v = scope.get(nm); if (!v) { v = { v: undefined }; scope.set(nm, v); } }
      else if (flags.g || mode !== 'declare' || !sh.scopes.length) { v = sh.findVar(nm); if (!v) { v = { v: undefined }; sh.vars.set(nm, v); } }
      else { const sc = sh.scopes[sh.scopes.length - 1]; v = sc.get(nm); if (!v) { v = { v: undefined }; sc.set(nm, v); } }
      if (v.r && eq) { err(io, 'bash: ' + nm + ': readonly variable\n'); st = 1; continue; }
      if (flags.A && (v.v === undefined || typeof v.v === 'string')) v.v = newAssoc();
      if (flags.a && (v.v === undefined || typeof v.v === 'string')) { const o = v.v; v.v = newArr(); if (o !== undefined) v.v.set(0, o); }
      if (flags.i) v.i = true; if (flags.i === false) v.i = false;
      if (flags.x !== undefined) v.x = flags.x;
      if (eq) {
        if (compound) {
          // re-parse the compound value as an array assignment
          const w = parse(nm + '=' + val).items[0].first.cmds[0].assigns[0];
          const tmpScope = new Map(); tmpScope.set(nm, v);
          sh.scopes.push(tmpScope); try { sh.doAssign(w, false, io); } finally { sh.scopes.pop(); }
        } else if (idx) { sh.scopes.push(new Map([[nm, v]])); try { sh.setElem(nm, v.v && v.v.assoc ? sh.expandString(idx.slice(1, -1)) : idx.slice(1, -1), val); } finally { sh.scopes.pop(); } }
        else {
          let nv = val;
          if (eq === '+=') nv = v.i ? String(arith(sh, (scalarOf(v) || '0') + '+(' + (val || 0) + ')')) : (scalarOf(v) || '') + val;
          else if (v.i) nv = String(arith(sh, val || '0'));
          if (v.v && typeof v.v === 'object') v.v.set(v.v.assoc ? '0' : 0, nv); else v.v = nv;
        }
      } else if (mode === 'local' && v.v === undefined && !flags.a && !flags.A) { /* declared, unset */ }
      if (flags.r) v.r = true;
    }
    return st;
  }
  function declP(nm, v) {
    let f = '';
    if (v.v && typeof v.v === 'object') f += v.v.assoc ? 'A' : 'a';
    if (v.i) f += 'i'; if (v.r) f += 'r'; if (v.x) f += 'x';
    const flag = f ? '-' + f : '--';
    if (v.v === undefined) return 'declare ' + flag + ' ' + nm;
    if (typeof v.v === 'string') return 'declare ' + flag + ' ' + nm + '="' + v.v.replace(/(["\\$`])/g, '\\$1') + '"';
    const ks = v.v.assoc ? [...v.v.keys()] : sortedKeys(v.v);
    const body = ks.map(k => '[' + (v.v.assoc ? (/^[A-Za-z0-9_.-]+$/.test(k) ? k : '"' + k + '"') : k) + ']="' + String(v.v.get(k)).replace(/(["\\$`])/g, '\\$1') + '"').join(' ');
    return 'declare ' + flag + ' ' + nm + '=(' + body + (v.v.assoc && ks.length ? ' ' : '') + ')';
  }
  B.declare = (sh, a, io) => declLike(sh, a, io, 'declare'); B.typeset = B.declare;
  B.local = (sh, a, io) => declLike(sh, a, io, 'local');
  B.export = (sh, a, io) => declLike(sh, a, io, 'export');
  B.readonly = (sh, a, io) => declLike(sh, a, io, 'readonly');
  B.unset = (sh, args, io) => {
    let fn = false; if (args[0] === '-f') { fn = true; args = args.slice(1); } else if (args[0] === '-v') args = args.slice(1);
    for (const a of args) {
      if (fn) { sh.funcs.delete(a); continue; }
      const m = a.match(/^([A-Za-z_]\w*)\[(.*)\]$/);
      if (m) { const v = sh.findVar(m[1]); if (v && v.v && typeof v.v === 'object') v.v.delete(v.v.assoc ? sh.expandString(m[2]) : arith(sh, m[2])); continue; }
      let done = false;
      for (let i = sh.scopes.length - 1; i >= 0; i--) if (sh.scopes[i].has(a)) { const v = sh.scopes[i].get(a); if (v.r) { err(io, 'bash: unset: ' + a + ': cannot unset: readonly variable\n'); return 1; } sh.scopes[i].delete(a); done = true; break; }
      if (!done) { const v = sh.vars.get(a); if (v && v.r) { err(io, 'bash: unset: ' + a + ': cannot unset: readonly variable\n'); return 1; } if (v) sh.vars.delete(a); else if (sh.funcs.has(a)) sh.funcs.delete(a); }
    }
    return 0;
  };
  B.shift = (sh, args, io) => { const n = args.length ? +args[0] : 1; if (n > sh.pos.length) return 1; sh.pos = sh.pos.slice(n); return 0; };
  B.set = (sh, args, io) => {
    if (!args.length) { for (const [k, v] of [...sh.allVars()].sort((a, b) => cmpC(a[0], b[0]))) if (v.v !== undefined) out(io, (typeof v.v === 'string' ? k + '=' + shq(v.v) : declP(k, v).replace(/^declare -\S+ /, '')) + '\n'); return 0; }
    let i = 0;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '--') { i++; sh.pos = args.slice(i); return 0; }
      if (a === '-o' || a === '+o') { const on = a === '-o'; const name = args[++i]; if (name == null) { for (const k of ['errexit', 'nounset', 'pipefail', 'xtrace', 'noclobber']) out(io, k.padEnd(15) + '\t' + (sh.opts[OPTMAP[k]] ? 'on' : 'off') + '\n'); return 0; } const key = OPTMAP[name]; if (!key) { err(io, 'bash: set: ' + name + ': invalid option name\n'); return 2; } sh.opts[key] = on; continue; }
      if (/^[-+][euxvfnCEo]+$/.test(a)) { const on = a[0] === '-'; for (const c of a.slice(1)) { if (c === 'C') sh.opts.noclobber = on; else if (c === 'E') sh.opts.errtrace = on; else if (c === 'o') { const name = args[++i]; const key = OPTMAP[name]; if (!key) { err(io, 'bash: set: ' + name + ': invalid option name\n'); return 2; } sh.opts[key] = on; } else sh.opts[c] = on; } continue; }
      if (a === '-' || a === '+') { i++; break; }
      break;
    }
    if (i < args.length) sh.pos = args.slice(i);
    return 0;
  };
  const OPTMAP = { errexit: 'e', nounset: 'u', xtrace: 'x', pipefail: 'pipefail', noclobber: 'noclobber', errtrace: 'errtrace' };
  B.shopt = (sh, args, io) => { const on = args[0] === '-s'; for (const a of args.slice(1)) if (a === 'nullglob') sh.opts.nullglob = on; return 0; };
  B.exit = (sh, args, io) => { let code = args.length ? parseInt(args[0], 10) : sh.status; if (isNaN(code)) { err(io, 'bash: exit: ' + args[0] + ': numeric argument required\n'); code = 2; } throw new ExitSignal(code & 255); };
  B.return = (sh, args, io) => { if (!sh.scopes.length && !sh.sourcing) { err(io, 'bash: return: can only `return\' from a function or sourced script\n'); return 2; } throw new ReturnSignal(args.length ? (parseInt(args[0], 10) & 255) : sh.status); };
  B.break = (sh, args) => { throw new LoopSignal('break', args.length ? +args[0] : 1); };
  B.continue = (sh, args) => { throw new LoopSignal('continue', args.length ? +args[0] : 1); };
  B.test = (sh, args, io) => { try { return testCmd(sh, args) ? 0 : 1; } catch (e) { if (e instanceof ShellError) { err(io, 'bash: test: ' + e.message + '\n'); return 2; } throw e; } };
  B['['] = (sh, args, io) => { if (args[args.length - 1] !== ']') { err(io, "bash: [: missing `]'\n"); return 2; } try { return testCmd(sh, args.slice(0, -1)) ? 0 : 1; } catch (e) { if (e instanceof ShellError) { err(io, 'bash: [: ' + e.message + '\n'); return 2; } throw e; } };
  B.source = (sh, args, io) => {
    if (!args.length) { err(io, 'bash: source: filename argument required\n'); return 2; }
    const n = sh.vfs.get(sh.vfs.norm(args[0], sh.cwd));
    if (!n || n.t !== 'f') { err(io, 'bash: ' + args[0] + ': No such file or directory\n'); return 1; }
    const savedPos = sh.pos; if (args.length > 1) sh.pos = args.slice(1);
    sh.sourcing = (sh.sourcing || 0) + 1;
    try { sh.execList(parse(n.c), io); return sh.status; }
    catch (e) { if (e instanceof ReturnSignal) return sh.status = e.code; throw e; }
    finally { sh.sourcing--; if (args.length > 1) sh.pos = savedPos; }
  };
  B['.'] = B.source;
  B.eval = (sh, args, io) => { const src = args.join(' '); if (!src.trim()) return 0; let ast; try { ast = parse(src); } catch (e) { if (e instanceof ShellError) { err(io, 'bash: eval: ' + e.message + '\n'); return 2; } throw e; } return sh.execList(ast, io); };
  B.let = (sh, args, io) => { let v = 0; for (const a of args) v = arith(sh, a); return v ? 0 : 1; };
  B.type = (sh, args, io) => {
    let st = 0; let t = false; if (args[0] === '-t') { t = true; args = args.slice(1); }
    for (const a of args) {
      const kw = ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', '[[', ']]', '{', '}', '!', 'in'];
      if (kw.includes(a)) out(io, t ? 'keyword\n' : a + ' is a shell keyword\n');
      else if (sh.funcs.has(a)) out(io, t ? 'function\n' : a + ' is a function\n');
      else if (BUILTINS[a]) out(io, t ? 'builtin\n' : a + ' is a shell builtin\n');
      else if (COMMANDS[a]) out(io, t ? 'file\n' : a + ' is ' + (COMMANDS[a].path || '/usr/bin/' + a) + '\n');
      else { if (!t) err(io, 'bash: type: ' + a + ': not found\n'); st = 1; }
    }
    return st;
  };
  B.command = (sh, args, io) => {
    if (args[0] === '-v') { let st = 0; for (const a of args.slice(1)) { if (sh.funcs.has(a) || BUILTINS[a]) out(io, a + '\n'); else if (COMMANDS[a]) out(io, (COMMANDS[a].path || '/usr/bin/' + a) + '\n'); else st = 1; } return st; }
    if (!args.length) return 0;
    const [name, ...rest] = args;
    if (BUILTINS[name]) return BUILTINS[name](sh, rest, io);
    if (COMMANDS[name]) return COMMANDS[name](sh, rest, io) || 0;
    err(io, 'bash: ' + name + ': command not found\n'); return 127;
  };
  B.builtin = (sh, args, io) => { if (BUILTINS[args[0]]) return BUILTINS[args[0]](sh, args.slice(1), io); err(io, 'bash: builtin: ' + args[0] + ': not a shell builtin\n'); return 1; };
  B.trap = (sh, args, io) => {
    if (!args.length || args[0] === '-p') { for (const [k, v] of Object.entries(sh.traps)) out(io, 'trap -- ' + shq(v) + ' ' + k + '\n'); return 0; }
    if (args[0] === '-l') { out(io, ' 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 9) SIGKILL\t15) SIGTERM\n'); return 0; }
    const action = args[0]; const sigs = args.slice(1);
    for (let s of sigs) { s = s.replace(/^SIG/, ''); if (s === '0') s = 'EXIT'; if (action === '-') delete sh.traps[s]; else sh.traps[s] = action; }
    return 0;
  };
  B.read = (sh, args, io) => {
    let raw = false, prompt = null, arr = null, delim = '\n', n = null, i = 0, silent = false;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '-r') raw = true; else if (a === '-s') silent = true; else if (a === '-p') prompt = args[++i]; else if (a === '-a') arr = args[++i]; else if (a === '-d') delim = args[++i] || '\0'; else if (a === '-n' || a === '-N') n = +args[++i]; else if (a === '-t') i++; else if (/^-[rsa]+$/.test(a)) { if (a.includes('r')) raw = true; if (a.includes('s')) silent = true; if (a.includes('a')) arr = args[++i]; } else break;
    }
    const names = args.slice(i); if (!names.length && !arr) names.push('REPLY');
    if (prompt != null && io.tty) err(io, prompt);
    const input = io.in || '';
    let line, rest, eof = false;
    if (n != null) { line = input.slice(0, n); rest = input.slice(n); if (!input.length) eof = true; }
    else {
      const k = delim === '\0' ? -1 : input.indexOf(delim);
      if (k < 0) { line = input; rest = ''; eof = true; } else { line = input.slice(0, k); rest = input.slice(k + 1); }
    }
    // continuation lines when not raw
    if (!raw) { while (/(^|[^\\])(\\\\)*\\$/.test(line) && !eof) { const k = rest.indexOf(delim); const more = k < 0 ? rest : rest.slice(0, k); rest = k < 0 ? '' : rest.slice(k + 1); if (k < 0) eof = true; line = line.slice(0, -1) + more; } }
    io.in = rest; // consume from the shared stdin
    const ifs = sh.getVar('IFS') == null ? ' \t\n' : sh.getVar('IFS');
    const unesc = s => raw ? s : s.replace(/\\(.)/g, '$1');
    if (eof && line === '' && !input.length) { if (arr) sh.setVar(arr, newArr()); else names.forEach(nm => sh.setVar(nm, '')); return 1; }
    const ws = [...ifs].filter(c => ' \t\n'.includes(c)).join('');
    const isWs = c => ws.includes(c), isSep = c => ifs.includes(c);
    if (arr) { const fields = splitFields(line, ifs).map(unesc); sh.setVar(arr, arrFrom(fields)); return eof ? 1 : 0; }
    if (names.length === 1 && names[0] === 'REPLY' && !args.slice(i).length) { sh.setVar('REPLY', unesc(line)); return eof ? 1 : 0; }
    // split into names.length fields, the last gets the remainder
    let s = line; let p = 0;
    // trim leading IFS whitespace
    while (p < s.length && isWs(s[p])) p++;
    for (let k = 0; k < names.length; k++) {
      if (k === names.length - 1) {
        let rem = s.slice(p); let e = rem.length; while (e > 0 && isWs(rem[e - 1]) && !(rem[e - 2] === '\\' && !raw)) e--; rem = rem.slice(0, e);
        // a trailing single non-whitespace delimiter is removed
        if (rem.length && isSep(rem[rem.length - 1]) && !isWs(rem[rem.length - 1]) && splitFields(rem, ifs).length === 1) rem = rem.slice(0, -1);
        sh.setVar(names[k], unesc(rem)); break;
      }
      let q = p; while (q < s.length && !(isSep(s[q]) && !(q > 0 && s[q - 1] === '\\' && !raw))) q++;
      sh.setVar(names[k], unesc(s.slice(p, q)));
      p = q; while (p < s.length && isWs(s[p])) p++; if (p < s.length && isSep(s[p]) && !isWs(s[p])) { p++; while (p < s.length && isWs(s[p])) p++; }
    }
    return eof ? 1 : 0;
  };
  function splitFields(line, ifs) {
    const ws = [...ifs].filter(c => ' \t\n'.includes(c)); const out = []; let cur = ''; let i = 0, had = false;
    const isWs = c => ws.includes(c), isSep = c => ifs.includes(c);
    while (i < line.length && isWs(line[i])) i++;
    for (; i < line.length; i++) {
      const c = line[i];
      if (isSep(c)) { out.push(cur); cur = ''; had = false; while (i + 1 < line.length && isWs(line[i + 1])) i++; if (!isWs(c)) {} else if (i + 1 < line.length && isSep(line[i + 1]) && !isWs(line[i + 1])) { i++; while (i + 1 < line.length && isWs(line[i + 1])) i++; } continue; }
      cur += c; had = true;
    }
    if (had || cur) out.push(cur);
    return out;
  }
  B.mapfile = (sh, args, io) => {
    let strip = false, i = 0; for (; i < args.length; i++) { if (args[i] === '-t') strip = true; else break; }
    const name = args[i] || 'MAPFILE';
    const input = io.in || ''; io.in = '';
    const lines = input.length ? input.replace(/\n$/, '').split('\n').map(l => strip ? l : l + '\n') : [];
    if (!strip && input.length && !input.endsWith('\n')) lines[lines.length - 1] = lines[lines.length - 1].replace(/\n$/, '');
    sh.setVar(name, arrFrom(lines)); return 0;
  };
  B.readarray = B.mapfile;
  B.getopts = (sh, args, io) => {
    const spec = args[0], name = args[1]; const argv = args.length > 2 ? args.slice(2) : sh.pos;
    let ind = parseInt(sh.getVar('OPTIND') || '1', 10); let sub = sh.goSub || 0;
    const silent = spec.startsWith(':'); const sp = silent ? spec.slice(1) : spec;
    const arg = argv[ind - 1];
    if (arg == null || arg === '--' || !/^-./.test(arg)) { if (arg === '--') sh.setVar('OPTIND', String(ind + 1)); sh.setVar(name, '?'); sh.goSub = 0; return 1; }
    if (!sub) sub = 1;
    const c = arg[sub]; const k = sp.indexOf(c);
    const advance = () => { if (sub + 1 >= arg.length) { ind++; sub = 0; } else sub++; };
    if (k < 0 || c === ':') {
      if (silent) { sh.setVar(name, '?'); sh.setVar('OPTARG', c); } else { err(io, sh.arg0 + ': illegal option -- ' + c + '\n'); sh.setVar(name, '?'); B.unset(sh, ['OPTARG'], io); }
      advance(); sh.setVar('OPTIND', String(ind)); sh.goSub = sub; return 0;
    }
    if (sp[k + 1] === ':') {
      let val;
      if (sub + 1 < arg.length) { val = arg.slice(sub + 1); ind++; sub = 0; }
      else { val = argv[ind]; ind += 2; sub = 0; if (val == null) { if (silent) { sh.setVar(name, ':'); sh.setVar('OPTARG', c); } else { err(io, sh.arg0 + ': option requires an argument -- ' + c + '\n'); sh.setVar(name, '?'); } sh.setVar('OPTIND', String(ind - 1)); sh.goSub = 0; return 0; } }
      sh.setVar('OPTARG', val); sh.setVar(name, c); sh.setVar('OPTIND', String(ind)); sh.goSub = 0; return 0;
    }
    sh.setVar(name, c); advance(); sh.setVar('OPTIND', String(ind)); sh.goSub = sub; return 0;
  };
  B.wait = () => 0; B.hash = () => 0; B.history = () => 0; B.jobs = () => 0; B.umask = (sh, a, io) => { if (!a.length) out(io, '0022\n'); return 0; };
  B.alias = (sh, a, io) => 0; B.ulimit = (sh, a, io) => { out(io, 'unlimited\n'); return 0; };
  B.exec = (sh, args, io) => { if (!args.length) return 0; const st = sh.invoke(args[0], args.slice(1), io); throw new ExitSignal(st); };
  B.kill = (sh, args, io) => 0;
  B.times = (sh, a, io) => { out(io, '0m0.010s 0m0.004s\n0m0.000s 0m0.000s\n'); return 0; };
  B.caller = () => 1;

  function makeShell(opt) { return new Shell(opt); }
  const api = { Shell, makeShell, COMMANDS, BUILTINS, VFS, parse, shq, printf, escapes, bufSink, nullSink, arrFrom, newArr, newAssoc, sortedKeys, testCmd, splitFields, posixToJs, CLS, ShellError };
  root.BashSim = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

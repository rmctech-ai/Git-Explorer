/* Git Explorer — app controller (Explorer framework by Raul / rmctech-ai) */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const LESSONS = (window.LESSONS || []).sort((a, b) => a.num - b.num);
  /* outputs captured from REAL git 2.43 + GNU bash 5.2 (tools/verify.js) */
  const OUTS = window.OUTS || {};
  const EXITS = window.EXITS || {};
  LESSONS.forEach(l => l.steps.forEach((s, si) => (s.cmds || []).forEach((c, ci) => { const k = `${l.id}/${si}/${ci}`; if (c.o == null && OUTS[k] != null) c.o = OUTS[k]; if (c.st == null && EXITS[k] != null) c.st = EXITS[k]; })));
  const byId = {}; LESSONS.forEach(l => byId[l.id] = l);

  const CATS = [
    ['all', 'ALL'], ['core', 'BASICS'], ['branch', 'BRANCHING'], ['undo', 'UNDO'], ['team', 'TEAMWORK'], ['sec', 'SECURITY'], ['cloud', 'CLOUD']
  ];
  const CAT_TITLE = { core: 'GIT FOUNDATIONS', branch: 'BRANCHING & MERGING', undo: 'UNDO & RECOVERY', team: 'TEAMWORK & REMOTES', sec: 'GIT SECURITY', cloud: 'CAPSTONE · CI/CD' };
  const KINDS = { commit: ['COMMIT', '#16a34a'], stage: ['STAGING', '#0d9488'], history: ['HISTORY', '#1d5bd8'], branch: ['BRANCH', '#7c3aed'], merge: ['MERGE', '#9333ea'], undo: ['UNDO', '#ca8a04'], remote: ['REMOTE', '#0891b2'], tool: ['GIT', '#64748b'], fs: ['FILES', '#2563eb'], err: ['ERROR', '#e11d48'], sec: ['SECURITY', '#be123c'], cloud: ['CLOUD', '#ea580c'], var: ['GIT', '#64748b'] };
  const LAYERS = ['BASICS', 'BRANCHING', 'TEAMWORK', 'SECURITY+CLOUD', 'SECURITY+CLOUD'];
  const LEVELS = [[0, 'FIRST COMMIT'], [150, 'STAGING SCOUT'], [400, 'BRANCH BUILDER'], [800, 'MERGE MEDIATOR'], [1300, 'REBASE RANGER'], [2000, 'RELEASE CAPTAIN'], [2900, 'GITOPS ENGINEER']];

  /* ---------- persistence ---------- */
  const KEY = 'git-explorer-v1';
  let P = { seen: {}, done: {}, quiz: {}, chall: {}, xp: 0, theme: 'light', last: null };
  try { Object.assign(P, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {} };

  /* ---------- state ---------- */
  const st = { lesson: LESSONS[0], idx: -1, tab: 'diagram', filter: 'all', playing: false, timer: null, typer: null, drafts: {}, pgOut: '', tries: {} };

  /* ---------- XP ---------- */
  function addXP(n, why) {
    const before = level().name; P.xp += n; save(); renderXP();
    toast(`+${n} XP · ${why}`);
    const after = level().name; if (after !== before) setTimeout(() => toast(`LEVEL UP → ${after}`), 1400);
  }
  function level() { let cur = LEVELS[0], nxt = null; for (let i = 0; i < LEVELS.length; i++) { if (P.xp >= LEVELS[i][0]) { cur = LEVELS[i]; nxt = LEVELS[i + 1]; } } return { name: cur[1], from: cur[0], to: nxt ? nxt[0] : cur[0] + 1000 }; }
  function renderXP() { const L = level(); $('#lvlName').textContent = L.name; $('#xpNum').textContent = P.xp; $('#xpFill').style.width = Math.min(100, (P.xp - L.from) / (L.to - L.from) * 100) + '%';
    const total = LESSONS.length; const d = LESSONS.filter(l => P.done[l.id]).length; $('#progTxt').textContent = `${d}/${total} · ${Math.round(d / total * 100)}%`; }
  let tt; function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('show'), 2200); }

  /* ---------- quiz feedback pop-up ---------- */
  function quizCss() { if (document.getElementById('qpCss')) return; const s = document.createElement('style'); s.id = 'qpCss'; s.textContent = `
.qp{position:fixed;inset:0;background:rgba(5,10,25,.5);display:grid;place-items:center;z-index:80;padding:16px;animation:qpf .15s ease-out}
.qp .box{background:var(--panel);color:var(--ink);border:2px solid var(--line);border-radius:12px;max-width:560px;width:100%;max-height:86vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3);animation:qpu .2s ease-out}
.qp .qph{padding:14px 18px;gap:12px;white-space:nowrap;font-weight:800;letter-spacing:.08em;font-size:15px;display:flex;justify-content:space-between;align-items:center;border-radius:10px 10px 0 0}
.qp .qph.qok{background:color-mix(in srgb,var(--green) 16%,transparent);color:var(--green)} .qp .qph.qno{background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)} .qp .qph.sum{background:color-mix(in srgb,var(--blue) 12%,transparent);color:var(--blue)}
.qp .qph small{font-size:11px;letter-spacing:.1em;opacity:.85}
.qp .bd{padding:14px 18px;font-size:12.5px;line-height:1.55}
.qp .qq{font-weight:700;margin-bottom:10px}
.qp .ans{border:1.5px solid var(--line);border-radius:6px;padding:7px 10px;margin:6px 0;font-size:12px}
.qp .ans b{font-size:10px;letter-spacing:.1em;display:block;margin-bottom:2px}
.qp .ans.r{border-color:var(--green);background:color-mix(in srgb,var(--green) 9%,transparent)} .qp .ans.r b{color:var(--green)}
.qp .ans.w{border-color:var(--red);background:color-mix(in srgb,var(--red) 8%,transparent)} .qp .ans.w b{color:var(--red)}
.qp .why{margin-top:10px;padding:9px 11px;border-left:3px solid var(--blue);background:color-mix(in srgb,var(--blue) 6%,transparent);border-radius:0 6px 6px 0}
.qp .why b,.qp .hk b{font-size:10px;letter-spacing:.1em;display:block;color:var(--blue);margin-bottom:2px}
.qp .hk{margin-top:8px;padding:9px 11px;border-left:3px solid var(--amber);background:color-mix(in srgb,var(--amber) 10%,transparent);border-radius:0 6px 6px 0}
.qp .hk b{color:#b45309}
.qp .row{display:flex;gap:8px;justify-content:flex-end;padding:0 18px 16px;flex-wrap:wrap}
.qp .row button{border:1.5px solid var(--blue);background:var(--blue);color:#fff;border-radius:6px;padding:8px 14px;font-weight:700;font-size:11.5px;letter-spacing:.06em;cursor:pointer;font-family:inherit}
.qp .row button.gh{background:transparent;color:var(--blue)}
.qp .it{display:flex;gap:8px;padding:7px 0;border-bottom:1px dashed var(--line);font-size:12px}
.qp .it i{font-style:normal;font-weight:800;width:16px} .qp .it .qok{color:var(--green)} .qp .it .qno{color:var(--red)}
.qp .it small{display:block;color:var(--mute);margin-top:2px;font-size:11px}
.qp .score{font-size:30px;font-weight:800;text-align:center;margin:4px 0 2px} .qp .sc2{text-align:center;color:var(--mute);margin-bottom:10px}
@keyframes qpf{from{opacity:0}} @keyframes qpu{from{transform:translateY(12px);opacity:0}}`; document.head.appendChild(s); }
  function qpClose() { const m = document.querySelector('.qp'); if (m) m.remove(); document.removeEventListener('keydown', qpKey, true); }
  function qpKey(e) { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const b = document.querySelector('.qp [data-qp=main]'); b ? b.click() : qpClose(); } }
  function qpOpen(html) { quizCss(); qpClose(); const m = document.createElement('div'); m.className = 'qp'; m.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`; m.onclick = e => { if (e.target === m) qpClose(); }; document.body.appendChild(m); document.addEventListener('keydown', qpKey, true); const b = m.querySelector('[data-qp=main]'); if (b) b.focus(); return m; }
  const L = i => String.fromCharCode(65 + i);
  function stripTags(h) { const d = document.createElement('div'); d.innerHTML = h || ''; return d.textContent || ''; }
  function qpOthers(q, ai) { if (!q.w) return ''; const li = q.a.map((a, i) => i === q.c || !q.w[i] ? '' : `<li${i === ai ? ' style="font-weight:700"' : ''}>${L(i)}. ${esc(a)}: ${q.w[i]}</li>`).join(''); return li ? `<div class="why" style="border-color:var(--red)"><b style="color:var(--red)">WHY NOT THE OTHERS</b><ul style="margin:3px 0 0;padding-left:16px">${li}</ul></div>` : ''; }
  function quizPop(l, qi, ai) {
    const q = l.quiz[qi], ok = ai === q.c, ans = P.quiz[l.id] || {};
    const allDone = l.quiz.every((_, i) => ans[i] != null);
    const next = l.quiz.findIndex((_, i) => ans[i] == null);
    const m = qpOpen(`<div class="qph ${ok ? 'qok' : 'qno'}">${ok ? '✓ CORRECT' : '✕ NOT QUITE'}<small>QUESTION ${qi + 1} OF ${l.quiz.length}${ok ? ' · +20 XP' : ''}</small></div>
      <div class="bd"><div class="qq">${esc(q.q)}</div>
      ${ok ? `<div class="ans r"><b>YOUR ANSWER ✓</b>${L(ai)}. ${esc(q.a[ai])}</div>` : `<div class="ans w"><b>YOUR ANSWER ✕</b>${L(ai)}. ${esc(q.a[ai])}</div><div class="ans r"><b>CORRECT ANSWER</b>${L(q.c)}. ${esc(q.a[q.c])}</div>`}
      <div class="why"><b>WHY</b>${q.why}</div>${qpOthers(q, ai)}
      ${l.hook ? `<div class="hk"><b>★ REMEMBER</b>${l.hook}</div>` : ''}</div>
      <div class="row">${allDone ? `<button data-qp="main">SEE MY SCORE →</button>` : next >= 0 ? `<button class="gh" data-qp="close">CLOSE</button><button data-qp="main">NEXT QUESTION ↓</button>` : `<button data-qp="main">GOT IT</button>`}</div>`);
    m.querySelector('[data-qp=main]').onclick = () => { qpClose(); if (allDone) quizSummary(l); else if (next >= 0) { const el = document.querySelector(`.q[data-q="${next}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
    const c = m.querySelector('[data-qp=close]'); if (c) c.onclick = qpClose;
  }
  function quizSummary(l) {
    const ans = P.quiz[l.id] || {}; const n = l.quiz.length; const right = l.quiz.filter((q, i) => ans[i] === q.c).length;
    const pct = Math.round(right / n * 100); const msg = pct === 100 ? 'Lesson mastered! 🎉' : pct >= 75 ? 'Strong. Review the one you missed.' : pct >= 50 ? 'Getting there. Re-read the steps, then retry.' : 'Re-watch the diagram steps, then retry.';
    const m = qpOpen(`<div class="qph sum">LESSON ${l.num} SCORECARD<small>${esc(l.title).toUpperCase()}</small></div><div class="bd">
      <div class="score" style="color:${pct >= 75 ? 'var(--green)' : pct >= 50 ? '#b45309' : 'var(--red)'}">${right} / ${n}</div><div class="sc2">${pct}% · ${msg}</div>
      ${l.quiz.map((q, i) => { const ok = ans[i] === q.c; return `<div class="it"><i class="${ok ? 'qok' : 'qno'}">${ok ? '✓' : '✕'}</i><div>${esc(q.q)}<small>${ok ? '' : `You: ${L(ans[i])}. ${esc(q.a[ans[i]])} → `}<b>${L(q.c)}. ${esc(q.a[q.c])}</b> · ${esc(stripTags(q.why))}</small></div></div>`; }).join('')}
      </div><div class="row">${right < n ? `<button class="gh" data-qp="retry">↻ RETRY WRONG ONES</button>` : ''}<button data-qp="main">${l.next ? 'CONTINUE' : 'DONE'}</button></div>`);
    m.querySelector('[data-qp=main]').onclick = qpClose;
    const r = m.querySelector('[data-qp=retry]'); if (r) r.onclick = () => { l.quiz.forEach((q, i) => { if (ans[i] !== q.c) delete ans[i]; }); save(); qpClose(); const y = $('#details').scrollTop; renderDetails(); $('#details').scrollTop = y; toast('Wrong answers cleared. Try again!'); };
    if (pct === 100) confetti();
  }
  function confetti() { const cs = ['#1d5bd8', '#16a34a', '#f59e0b', '#7c3aed', '#e11d48']; for (let i = 0; i < 60; i++) { const c = document.createElement('i'); c.className = 'confetti'; c.style.left = Math.random() * 100 + 'vw'; c.style.background = cs[i % 5]; c.style.animationDelay = Math.random() * .5 + 's'; document.body.appendChild(c); setTimeout(() => c.remove(), 2600); } }

  /* ---------- navigation ---------- */
  function go(lessonId, idx, opts) {
    stop(); const l = byId[lessonId] || LESSONS[0]; const changed = l !== st.lesson; if (changed) st.pgOut = ''; st.lesson = l; st.idx = idx == null ? -1 : idx;
    P.last = l.id; save();
    if (st.idx >= 0 && st.idx < l.steps.length) { const s = P.seen[l.id] = P.seen[l.id] || []; if (s.indexOf(st.idx) < 0) { s.push(st.idx); save(); addXP(10, 'step learned'); } }
    if (st.idx === l.steps.length && !P.done[l.id]) { P.done[l.id] = true; save(); addXP(50, 'lesson complete'); confetti(); }
    try { const h = '#' + l.id + (st.idx >= 0 ? '/' + st.idx : ''); if (location.hash !== h) history.replaceState(null, '', h); } catch (e) {}
    if (opts && opts.tab) st.tab = opts.tab;
    renderAll(changed);
  }
  const next = () => { const n = st.lesson.steps.length; if (st.idx < n) go(st.lesson.id, st.idx + 1); else { const i = LESSONS.indexOf(st.lesson); if (LESSONS[i + 1]) go(LESSONS[i + 1].id, -1); } };
  const prev = () => { if (st.idx > -1) go(st.lesson.id, st.idx - 1); };
  function play() { if (st.playing) return stop(); if (st.idx >= st.lesson.steps.length) go(st.lesson.id, -1);
    st.playing = true; updatePlay(); const tick = () => { if (st.idx >= st.lesson.steps.length) return stop(); next(); st.playing = true; updatePlay(); st.timer = setTimeout(tick, 5200 / +$('#speed').value); };
    tick(); }
  function stop() { st.playing = false; clearTimeout(st.timer); updatePlay(); }
  function updatePlay() { const b = $('#playBtn'); const end = st.idx >= st.lesson.steps.length; b.textContent = st.playing ? '❚❚ PAUSE' : end ? '↻ REPLAY' : '▶ PLAY'; $('#stepBtn').disabled = end; }

  /* ---------- render ---------- */
  function renderAll() { renderSidebar(); renderLayers(); renderStage(); renderDetails(); renderFlow(); renderXP(); updatePlay(); }

  function renderLayers() { const L = st.lesson.layer || 4; $('#layers').innerHTML = LAYERS.map((n, i) => `<span class="${i + 1 === L ? 'on' : ''}" title="${n}">${i + 1}</span>`).join(''); $('#layerName').textContent = LAYERS[L - 1]; }

  function renderFilters() {
    $('#filters').innerHTML = CATS.map(([k, n]) => { const c = k === 'all' ? LESSONS.length : LESSONS.filter(l => l.cat === k).length; return `<button data-f="${k}" class="${st.filter === k ? 'on' : ''}">${n}<em>${c}</em></button>`; }).join('');
  }
  function renderSidebar() {
    renderFilters();
    let h = '', lastCat = null;
    LESSONS.filter(l => st.filter === 'all' || l.cat === st.filter).forEach(l => {
      const hd = l.section || CAT_TITLE[l.cat] || l.cat; if (hd !== lastCat) { h += `<div class="cat-h">${hd}</div>`; lastCat = hd; }
      const on = l === st.lesson; const seen = (P.seen[l.id] || []).length; const pct = Math.round(seen / l.steps.length * 100);
      const dot = P.done[l.id] ? 'done' : seen ? 'started' : '';
      h += `<div class="lesson ${on ? 'on' : ''}"><button data-l="${l.id}"><span class="dot ${dot}" style="--p:${pct}%"></span><span><span class="nm"><small>${String(l.num).padStart(2, '0')}</small>${esc(l.title)}</span><span class="sb">${esc(l.short)}</span></span><span class="chev">›</span></button>`;
      if (on) { h += '<div class="steps">' + l.steps.map((s, i) => `<button data-s="${i}" class="${(P.seen[l.id] || []).indexOf(i) >= 0 ? 'seen' : ''} ${st.idx === i ? 'cur' : ''}"><span class="n">${(P.seen[l.id] || []).indexOf(i) >= 0 && st.idx !== i ? '✓' : i + 1}</span><span><b>${esc(s.t.toUpperCase())}</b><span>${esc(s.sub)}</span></span></button>`).join('') + '</div>'; }
      h += '</div>';
    });
    $('#lessonList').innerHTML = h;
    const cur = $('#lessonList .lesson.on'); if (cur && !renderSidebar.scrolled) { cur.scrollIntoView({ block: 'nearest' }); }
  }

  /* stage */
  function renderStage() {
    document.querySelectorAll('#stageTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    clearInterval(st.typer);
    const body = $('#stageBody');
    if (st.tab === 'diagram') { Diagram.render(body, st.lesson, Math.min(st.idx, st.lesson.steps.length - 1)); }
    else if (st.tab === 'terminal') renderTerminal(body);
    else renderPlayground(body);
  }
  const PROMPTD = d => `<span class="pu">raul@cloudops</span>:<span class="pd">${esc(d)}</span>$ `;
  // follow "cd" lines so the prompt shows the folder each command runs in
  function cdTrack(text, d) {
    (text || '').split('\n').forEach(line => { const m = line.match(/^\s*cd(?:\s+([^\s&;|]+))?/); if (!m) return; const t = m[1] || '~';
      if (t === '~' || t === '/home/raul') d = '~'; else if (t.startsWith('~/')) d = t.replace(/\/$/, ''); else if (t.startsWith('/')) d = t; else t.split('/').filter(Boolean).forEach(seg => { if (seg === '..') d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : d; else if (seg !== '.') d += '/' + seg; }); });
    return d;
  }
  const startDir = c => cdTrack(c.setup || (st.lesson && st.lesson.setup) || '', '~');
  // a terminal shows the last text written over each line after carriage returns (git rebase progress)
  const crFix = t => String(t || '').split('\n').map(ln => { if (ln.indexOf('\r') < 0) return ln; let b = ''; ln.split('\r').forEach(seg => { b = seg + b.slice(seg.length); }); return b.replace(/\s+$/, ''); }).join('\n');
  // which lines of a multi-line snippet start a new command ($) and which continue it (>)
  function prompts(code) {
    const ls = code.split('\n'); const res = []; let acc = ''; let hd = null;
    ls.forEach(l => {
      if (hd) { res.push('> '); if (l.replace(/^\t+/, '') === hd) hd = null; acc += l + '\n'; return; }
      res.push(acc.trim() === '' ? '$' : '> ');
      acc += l + '\n';
      const m = l.match(/<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/); if (m && !/<<</.test(l)) { hd = m[1]; return; }
      try { BashSim.parse(acc); acc = ''; } catch (e) { if (!/end of file|unexpected EOF/.test(e.message || '')) acc = ''; }
    });
    return res;
  }
  function codeHTML(c) {
    let d = startDir(c);
    if (c.f) return `<span class="cm"># ── file: ${esc(c.f)} ──</span>\n` + esc(c.c.replace(/\n$/, '')) + `\n<span class="cm"># ────────────</span>\n` + (c.x || './' + c.f).split('\n').map(l => PROMPTD(d) + esc(l)).join('\n') + '\n';
    const ps = prompts(c.c);
    return c.c.split('\n').map((l, i) => { const pr = ps[i] === '$' ? PROMPTD(d) : '<span class="pu">&gt;</span> '; if (ps[i] === '$') d = cdTrack(l, d); return pr + esc(l); }).join('\n') + '\n';
  }
  const ERRLN = /^(fatal: |error: | ! \[rejected\]|CONFLICT |pre-commit: |bash: |[\w.\/-]+: (line \d+: )?.*(No such file|Permission denied|command not found|unbound variable|syntax error|not a valid|invalid|cannot |missing operand|Is a directory|unexpected|readonly variable|integer expression|division by)|[\w-]+: error|jq: error|An error occurred|ERROR|usage: |curl: \(\d+\))/;
  const isErrOut = o => (o || '').split('\n').some(l => ERRLN.test(l));
  function outHTML(c) { if (!c.o) return ''; return crFix(c.o).replace(/\n$/, '').split('\n').map(ln => ERRLN.test(ln) ? `<span style="color:#ff8fa3">${esc(ln)}</span>` : `<span class="res">${esc(ln)}</span>`).join('\n') + '\n'; }
  function renderTerminal(body) {
    const l = st.lesson; const upto = Math.min(st.idx, l.steps.length - 1);
    let old = ''; const cur = [];
    l.steps.forEach((s, i) => { if (i > upto) return; (s.cmds || []).forEach(c => { if (i < upto) old += `<div class="old">${codeHTML(c)}${outHTML(c)}</div>`; else cur.push(c); }); });
    body.innerHTML = `<div class="term" id="termBox"><div class="bar"><i></i><i></i><i></i><span>raul@cloudops: ~/cloudops-infra — git — ${upto < 0 ? 'press STEP to begin' : 'step ' + (upto + 1)}</span></div><pre>${old}<span id="typing"></span><span class="caret"></span></pre></div>`;
    const tgt = $('#typing'); if (!cur.length) { if (upto < 0) tgt.innerHTML = `<span class="cm"># ${esc(l.title)} — ${esc(l.short)}\n# Press STEP (→) to start running code.</span>\n`; return; }
    let ci = 0, ch = 0, html = ''; const box = $('#termBox');
    st.typer = setInterval(() => {
      const c = cur[ci]; if (!c) { clearInterval(st.typer); return; }
      if (ch <= c.c.length) { const partial = Object.assign({}, c, { c: c.c.slice(0, ch) }); tgt.innerHTML = html + codeHTML(partial).replace(/\n$/, ''); ch += 4; }
      else { html += codeHTML(c) + outHTML(c); tgt.innerHTML = html; ci++; ch = 0; }
      box.scrollTop = box.scrollHeight;
    }, 24);
  }

  /* playground: the in-browser git + bash simulator (js/git.js, js/bash*.js), checked against real git and bash */
  const DEFAULT_CODE = "# A safe practice terminal with Git. Every RUN starts from a fresh copy of raul's home\n# folder, which holds the cloudops-infra project (not a Git repo yet). RUN = Ctrl+Enter.\ncd cloudops-infra\ngit init\ngit status -s\ngit add README.md main.tf\ngit commit -m \"First commit\"\ngit log --oneline\n";
  function renderPlayground(body) {
    const l = st.lesson, ch = l.challenge, ok = ch && P.chall[l.id];
    const code = st.drafts[l.id] != null ? st.drafts[l.id] : (ch && ch.starter) || DEFAULT_CODE;
    const tries = st.tries[l.id] || 0;
    body.innerHTML = `<div class="pg">
      <div class="pgbar"><span class="pgdot" id="pgStatus">● GIT + BASH SIMULATOR · RUNS IN YOUR BROWSER</span>
        <button id="pgRun" class="btn" title="Ctrl+Enter">▶ RUN</button><button id="pgFiles" class="btn ghost" title="Show the practice files in raul's home folder">FILES</button><button id="pgReset" class="btn ghost">RESET</button><button id="pgClear" class="btn ghost">CLEAR OUTPUT</button>${ch && ch.sol ? `<button id="pgSol" class="btn ghost" ${tries >= 2 || ok ? '' : 'disabled'} title="Unlocks after 2 tries">SOLUTION</button>` : ''}</div>
      <textarea id="pgCode" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Git and bash editor">${esc(code)}</textarea>
      <pre id="pgOut" class="pgout">${st.pgOut || '<span class="cm"># Output appears here (errors in red). Every RUN starts from a fresh copy of the\n# practice files, so you can create, edit and delete anything without breaking it.</span>'}</pre>
    </div>` + (ch ? `<div class="sbx-task ${ok ? 'ok' : ''}"><b>${ok ? '✓ CHALLENGE DONE' : '⚑ CHALLENGE'}</b><span>${esc(ch.task)}</span><button id="hintBtn">HINT</button></div>` : '');
    const ta = $('#pgCode');
    ta.oninput = () => { st.drafts[l.id] = ta.value; };
    ta.onkeydown = e => {
      if (e.key === 'Tab') { e.preventDefault(); const p = ta.selectionStart; ta.value = ta.value.slice(0, p) + '  ' + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = p + 2; st.drafts[l.id] = ta.value; }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runCode(); }
      else if (e.key === 'Enter') { const p = ta.selectionStart; const line = ta.value.slice(0, p).split('\n').pop(); const ind = (line.match(/^\s*/) || [''])[0]; e.preventDefault(); ta.value = ta.value.slice(0, p) + '\n' + ind + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = p + 1 + ind.length; st.drafts[l.id] = ta.value; }
      e.stopPropagation();
    };
    $('#pgRun').onclick = () => runCode();
    $('#pgFiles').onclick = () => { const r = BashRunner.run(':'); st.pgOut = `<span class="cm"># the practice world (fresh copy on every RUN) · * = executable</span>\n` + esc(BashRunner.tree(r.sh)) + '\n'; $('#pgOut').innerHTML = st.pgOut; $('#pgOut').scrollTop = 0; };
    $('#pgReset').onclick = () => { st.drafts[l.id] = null; st.pgOut = ''; renderPlayground(body); toast('Code reset'); };
    $('#pgClear').onclick = () => { st.pgOut = ''; $('#pgOut').innerHTML = ''; };
    const sb = $('#pgSol'); if (sb) sb.onclick = () => { ta.value = ch.sol; st.drafts[l.id] = ch.sol; toast('Solution loaded. Read it, then press RUN.'); };
    const hb = $('#hintBtn'); if (hb) hb.onclick = () => toast('Hint: ' + ch.hint);
  }
  function runCode(override) {
    const ta = $('#pgCode'); if (!ta) return; const code = override || ta.value;
    const r = BashRunner.run(code);
    const html = r.segs.map(g => g.e ? crFix(g.s).split('\n').map(ln => ERRLN.test(ln) ? `<span style="color:#ff8fa3">${esc(ln)}</span>` : `<span class="cm" style="font-style:normal">${esc(ln)}</span>`).join('\n') : esc(crFix(g.s))).join('');
    st.pgOut = `<span class="cm"># ▶ RUN at ${new Date().toLocaleTimeString()} (${r.ms} ms)</span>\n` + (html ? html.replace(/\n?$/, '\n') : '<span class="cm">(no output)</span>\n') + `<span class="cm">[exit status ${r.status}${r.status ? ' · non-zero means something failed' : ' · success'}]</span>\n`;
    if ($('#pgOut')) { $('#pgOut').innerHTML = st.pgOut; $('#pgOut').scrollTop = 1e6; }
    checkChallenge(code, r);
  }
  const rx = s => /^\(\?i\)/.test(s) ? new RegExp(s.slice(4), 'i') : new RegExp(s);
  const normOut = s => (s || '').replace(/[ \t]+$/gm, '').replace(/\n+$/, '');
  function fsOk(sh, checks) { return (checks || []).every(c => { const n = sh.vfs.get(sh.vfs.norm(c.path, '/home/raul')); if (c.exists === false) return !n; if (!n) return false; if (c.dir) return n.t === 'd'; if (c.has && (n.t !== 'f' || n.c.indexOf(c.has) < 0)) return false; if (c.lacks && n.c.indexOf(c.lacks) >= 0) return false; if (c.mode && (n.mode & 0o777).toString(8) !== c.mode) return false; if (c.x && !(n.mode & 0o100)) return false; return true; }); }
  function checkChallenge(code, r) { const l = st.lesson, ch = l.challenge; if (!ch || P.chall[l.id]) return;
    if (code === ch.starter || code === st.example) return;
    const c = ch.check || {};
    const codeOk = (c.code || []).every(p => rx(p).test(code)) && (c.notcode || []).every(p => !rx(p).test(code));
    let resOk;
    if (c.out) resOk = c.out.every(x => r.out.indexOf(x) >= 0) && (c.notout || []).every(x => r.out.indexOf(x) < 0);
    else { const want = (window.CHALLENGE_ANSWERS || {})[l.id]; resOk = want != null ? normOut(r.out) === normOut(want) : true; }
    if (c.fs) resOk = resOk && fsOk(r.sh, c.fs);
    if (c.status != null) resOk = resOk && r.status === c.status;
    const ok = codeOk && resOk;
    if (ok) { P.chall[l.id] = true; save(); addXP(40, 'challenge solved'); confetti(); const t = document.querySelector('.sbx-task'); if (t) { t.classList.add('ok'); t.querySelector('b').textContent = '✓ CHALLENGE DONE'; } }
    else { st.tries[l.id] = (st.tries[l.id] || 0) + 1; const sb = $('#pgSol'); if (sb && st.tries[l.id] >= 2) sb.disabled = false;
      toast(r.status && !resOk ? 'It failed (exit ' + r.status + '): the red line names the exact problem.' : !resOk ? 'It ran, but the output/files aren’t the expected ones yet. Try the HINT.' : 'Right result! Now use the technique the task asks for (see HINT).'); } }
  function tryInPlayground(c) { const su = c.setup || st.lesson.setup; const code = (su ? '# ── setup: recreates this lesson\'s repo (quiet commands, no output) ──\n' + su + '\n# ── example ──\n' : '') + BashRunner.compose(c); st.example = code; st.drafts[st.lesson.id] = code; st.pgOut = ''; st.tab = 'playground'; renderStage(); toast('Example loaded: press RUN, then change it!'); }

  /* details */
  function renderDetails() {
    const l = st.lesson, n = l.steps.length, i = st.idx; let h = '';
    if (i < 0) {
      h += `<div class="dh"><span class="kicker">LESSON ${String(l.num).padStart(2, '0')} · OVERVIEW</span><span class="pill" style="${P.done[l.id] ? '' : 'color:var(--blue)'}">${P.done[l.id] ? 'COMPLETED' : 'READY'}</span></div>`;
      h += `<div class="dt">${esc(l.title)}</div><div class="dsub">${esc(l.short)}</div>`;
      h += `<div class="dbody">${l.overview}</div>`;
      if (l.hook) h += `<div class="card hook"><div class="ch">★ MASTER MEMORY HOOK</div>${l.hook}</div>`;
      if (l.why) h += `<div class="card cloud"><div class="ch">☁ WHY IT MATTERS · CLOUD / DEVOPS / SECURITY</div>${l.why}</div>`;
      h += `<table class="facts"><tr><td>SKILL LEVEL</td><td>${LAYERS[(l.layer || 4) - 1]}</td></tr><tr><td>STEPS</td><td>${n} steps · ~${l.mins || n * 2} min</td></tr><tr><td>KEY SYNTAX</td><td>${(l.cheat || []).slice(0, 6).map(c => `<code>${esc(c[0])}</code>`).join(' ')}</td></tr>${l.challenge ? `<tr><td>HANDS-ON</td><td>Bash challenge in the Playground (+40 XP)</td></tr>` : ''}</table>`;
      h += `<div class="btnrow"><button class="btn" data-act="start">▶ START LESSON</button>${P.seen[l.id] && P.seen[l.id].length ? `<button class="btn ghost" data-act="resume">RESUME</button>` : ''}</div>`;
    } else if (i < n) {
      const s = l.steps[i];
      h += `<div class="dh"><h2 style="font-size:14px">STEP DETAILS</h2><button class="back" data-act="overview">‹ OVERVIEW</button></div>`;
      h += `<div class="kicker">STEP ${i + 1} OF ${n}</div><div class="dt">${esc(s.t)}</div><div class="dsub">${esc(s.sub)}</div>`;
      h += `<div class="dbody">${s.body}</div>`;
      if (s.cmd) { const k = KINDS[s.cmd.k || 'var'] || KINDS.var; h += `<div class="card cmd"><div class="ch"><span class="tag" style="background:${k[1]}">${esc(s.cmd.tag || k[0])}</span>${esc(s.cmd.who || '')}</div><pre>${esc(s.cmd.code)}</pre>${s.cmd.note ? `<div class="dbody" style="margin-top:6px;font-size:11px">${s.cmd.note}</div>` : ''}</div>`; }
      const runnable = (s.cmds || []).map((c, ci) => [c, ci]).filter(([c]) => c.run !== false);
      if (runnable.length) h += `<div class="btnrow" style="margin-top:2px">${runnable.map(([c, ci], k) => `<button class="btn ghost" data-try="${ci}">▶ TRY ${runnable.length > 1 ? 'EXAMPLE ' + (k + 1) : 'THIS EXAMPLE'} IN PLAYGROUND</button>`).join('')}</div>`;
      if (s.analogy) h += `<div class="card analogy"><div class="ch">◎ ANALOGY</div>${s.analogy}</div>`;
      if (s.hook) h += `<div class="card hook"><div class="ch">★ MEMORY HOOK</div>${s.hook}</div>`;
      if (s.words) h += `<div class="kicker" style="margin-top:4px">TRIGGER WORDS</div><div class="words">${s.words.map(w => `<span>${esc(w)}</span>`).join('')}</div>`;
      if (s.warn) h += `<div class="card warn"><div class="ch">⚠ CAREFUL</div>${s.warn}</div>`;
      if (s.cloud) h += `<div class="card cloud"><div class="ch">☁ IN THE REAL WORLD</div>${s.cloud}</div>`;
      if (s.facts) h += `<table class="facts">${s.facts.map(f => `<tr><td>${esc(f[0])}</td><td>${f[1]}</td></tr>`).join('')}</table>`;
      h += `<div class="btnrow"><button class="btn ghost" data-act="prev">‹ BACK</button><button class="btn" data-act="next">${i === n - 1 ? 'FINISH ✓' : 'NEXT STEP ›'}</button></div>`;
    } else {
      const sm = l.summary || {};
      h += `<div class="dh"><h2 style="font-size:14px">LESSON SUMMARY</h2><button class="back" data-act="overview">‹ OVERVIEW</button></div>`;
      h += `<div class="kicker done">LESSON COMPLETE</div><div class="dt">${esc(sm.title || l.title)}</div><div class="dsub">${esc(sm.sub || '')}</div><div class="dbody">${sm.text || ''}</div>`;
      if (sm.facts) h += `<table class="facts">${sm.facts.map(f => `<tr><td>${esc(f[0])}</td><td>${f[1]}</td></tr>`).join('')}</table>`;
      h += `<div class="card hook"><div class="ch">★ HOOKS TO REMEMBER</div>${l.steps.filter(s => s.hook).map(s => `• ${s.hook}`).join('<br>')}</div>`;
      if (l.quiz) { h += `<div class="kicker" style="margin-top:14px">CHECK YOURSELF · +20 XP EACH</div><div class="quiz">` + l.quiz.map((q, qi) => { const ans = (P.quiz[l.id] || {})[qi];
          return `<div class="q" data-q="${qi}"><p>${qi + 1}. ${esc(q.q)}</p>${q.a.map((a, ai) => `<button data-a="${ai}" ${ans != null ? 'disabled' : ''} class="${ans != null && ai === q.c ? 'right' : ans === ai && ai !== q.c ? 'wrong' : ''}">${String.fromCharCode(65 + ai)}. ${esc(a)}</button>`).join('')}${ans != null ? `<div class="why">${ans === q.c ? '✓ ' : '✗ '}${q.why}</div>` : ''}</div>`; }).join('') + '</div>'; }
      if (l.challenge) h += `<div class="card cmd"><div class="ch"><span class="tag" style="background:#f59e0b">PLAYGROUND</span>${P.chall[l.id] ? 'SOLVED ✓' : '+40 XP'}</div>${esc(l.challenge.task)}<div class="btnrow"><button class="btn" data-act="playground">OPEN PLAYGROUND</button></div></div>`;
      const nl = LESSONS[LESSONS.indexOf(l) + 1];
      if (nl) h += `<div class="next"><div class="kicker">NEXT UP · LESSON ${String(nl.num).padStart(2, '0')}</div><h3>${esc(nl.title)}</h3><p>${l.next || nl.short}</p><button class="btn" data-act="nextlesson">CONTINUE ›</button></div>`;
      else h += `<div class="next"><div class="kicker">YOU FINISHED THE PATH</div><h3>Now build something real</h3><p>${l.next || ''}</p></div>`;
    }
    $('#details').innerHTML = h; $('#details').scrollTop = 0;
  }

  /* flow table */
  function renderFlow() {
    const l = st.lesson, upto = Math.min(st.idx, l.steps.length - 1); let rows = '', no = 0; const kinds = {};
    l.steps.forEach(s => (s.cmds || []).forEach(c => kinds[c.k || 'var'] = 1));
    $('#legend').innerHTML = Object.keys(kinds).map(k => `<span style="--c:${KINDS[k][1]}">${KINDS[k][0]}</span>`).join('');
    l.steps.forEach((s, i) => { if (i > upto) return; (s.cmds || []).forEach(c => { no++; const k = KINDS[c.k || 'var'] || KINDS.var;
      const ls = (c.o || '').split('\n').filter(Boolean); let out = ls[ls.length - 1] || '';
      const err = c.st != null ? c.st !== 0 : isErrOut(c.o);
      const errName = c.st ? 'EXIT ' + c.st : err ? 'WARN' : 'OK';
      rows += `<tr data-s="${i}" class="${i === upto ? 'cur' : ''}"><td><span class="no" style="background:${k[1]}">${no}</span></td><td>+${(no * 0.42).toFixed(2)}s</td><td>${esc(c.f ? (c.f.length > 22 ? c.f.slice(0, 21) + '…' : c.f) : (c.c.trim().startsWith('git') ? 'git' : 'shell'))}</td><td class="kind" style="color:${k[1]}">${k[0]}</td><td class="cmdc">${esc((c.f ? (c.x || './' + c.f) : c.c).split('\n')[0])}${(c.f ? (c.x || '') : c.c).includes('\n') ? ' …' : ''}</td><td class="res">${esc(out || '(no output)')}</td><td class="${err ? 'ex1' : 'ex0'}">${esc(errName)}</td></tr>`;}); });
    $('#flowRows').innerHTML = rows; $('#flowEmpty').style.display = rows ? 'none' : 'block';
    const cur = document.querySelector('#flowRows tr.cur:last-child') || document.querySelector('#flowRows tr:last-child'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- search & cheat sheet ---------- */
  const IDX = []; LESSONS.forEach(l => { IDX.push({ l: l.id, i: -1, t: l.title, s: l.short, k: (l.title + ' ' + l.short + ' ' + (l.cheat || []).map(c => c[0] + ' ' + c[1]).join(' ')).toLowerCase() });
    l.steps.forEach((s, i) => IDX.push({ l: l.id, i, t: `${l.title} › ${s.t}`, s: s.sub, k: (s.t + ' ' + s.sub + ' ' + (s.words || []).join(' ') + ' ' + (s.cmds || []).map(c => c.c).join(' ')).toLowerCase() })); });
  let sel = 0, results = [];
  function doSearch(q) { q = q.toLowerCase().trim(); results = q ? IDX.filter(x => q.split(/\s+/).every(w => x.k.indexOf(w) >= 0 || x.t.toLowerCase().indexOf(w) >= 0)).slice(0, 14) : IDX.filter(x => x.i < 0); sel = 0; drawResults(); }
  function drawResults() { $('#searchResults').innerHTML = results.map((r, i) => `<button class="sr ${i === sel ? 'sel' : ''}" data-i="${i}"><b>${esc(r.t)}</b><small>${esc(r.s)}</small></button>`).join('') || '<div class="empty">No match. Try "grep", "pipe", "awk", "cron", "jq"…</div>'; }
  function openSearch() { $('#searchModal').hidden = false; const i = $('#searchInput'); i.value = ''; doSearch(''); i.focus(); }
  function pick(r) { $('#searchModal').hidden = true; if (r) go(r.l, r.i); }
  function openCheat() { $('#cheatBox').innerHTML = `<div class="dh"><h2>GIT CHEAT SHEET</h2><button class="back" id="cheatClose">CLOSE ✕</button></div><div class="cheat-grid">` + LESSONS.map(l => `<div class="cheat"><h4>${String(l.num).padStart(2, '0')} · ${esc(l.title.toUpperCase())}</h4>${l.hook ? `<div class="hk">★ ${l.hook}</div>` : ''}${(l.cheat || []).map(c => `<div class="c"><code>${esc(c[0])}</code><span>${esc(c[1])}</span></div>`).join('')}</div>`).join('') + '</div>';
    $('#cheatModal').hidden = false; $('#cheatClose').onclick = () => $('#cheatModal').hidden = true; }

  /* ---------- events ---------- */
  document.addEventListener('click', e => {
    const t = e.target.closest('button, tr'); if (!t) return;
    if (t.dataset.try != null) { const s = st.lesson.steps[st.idx]; if (s && s.cmds) tryInPlayground(s.cmds[+t.dataset.try]); return; }
    if (t.dataset.f) { st.filter = t.dataset.f; renderSidebar(); return; }
    if (t.dataset.l) { go(t.dataset.l, t.dataset.l === st.lesson.id ? st.idx : -1); return; }
    if (t.closest('.steps') && t.dataset.s != null) { go(st.lesson.id, +t.dataset.s); return; }
    if (t.tagName === 'TR' && t.dataset.s != null) { go(st.lesson.id, +t.dataset.s, { tab: 'terminal' }); return; }
    if (t.dataset.tab) { st.tab = t.dataset.tab; renderStage(); return; }
    if (t.dataset.i != null && t.classList.contains('sr')) { pick(results[+t.dataset.i]); return; }
    const a = t.dataset.act;
    if (a === 'start') go(st.lesson.id, 0); else if (a === 'resume') { const s = P.seen[st.lesson.id] || [0]; go(st.lesson.id, Math.min(Math.max(...s) + 1, st.lesson.steps.length)); }
    else if (a === 'next') next(); else if (a === 'prev') prev(); else if (a === 'overview') go(st.lesson.id, -1);
    else if (a === 'nextlesson') { const nl = LESSONS[LESSONS.indexOf(st.lesson) + 1]; if (nl) go(nl.id, -1); }
    else if (a === 'playground') { st.tab = 'playground'; renderStage(); }
    if (t.dataset.a != null) { const qi = +t.closest('.q').dataset.q, ai = +t.dataset.a, l = st.lesson; P.quiz[l.id] = P.quiz[l.id] || {}; if (P.quiz[l.id][qi] != null) return; P.quiz[l.id][qi] = ai; save(); if (ai === l.quiz[qi].c) addXP(20, 'correct answer'); if (window.STUDY) STUDY.onAnswer(l, qi, ai); const y = $('#details').scrollTop; renderDetails(); $('#details').scrollTop = y; quizPop(l, qi, ai); }
  });
  $('#playBtn').onclick = play; $('#stepBtn').onclick = () => { stop(); next(); }; $('#prevBtn').onclick = () => { stop(); prev(); }; $('#resetBtn').onclick = () => go(st.lesson.id, -1);
  $('#searchBtn').onclick = openSearch; $('#cheatBtn').onclick = openCheat; $('#brandHome').onclick = e => { e.preventDefault(); go(LESSONS[0].id, -1); };
  $('#searchInput').oninput = e => doSearch(e.target.value);
  $('#searchInput').onkeydown = e => { if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, results.length - 1); drawResults(); e.preventDefault(); } else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); drawResults(); e.preventDefault(); } else if (e.key === 'Enter') pick(results[sel]); };
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.hidden = true; }));
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
    if (e.key === 'Escape') { document.querySelectorAll('.modal').forEach(m => m.hidden = true); return; }
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || !$('#searchModal').hidden) return;
    if (e.key === 'ArrowRight') { stop(); next(); } else if (e.key === 'ArrowLeft') { stop(); prev(); } else if (e.key === ' ') { e.preventDefault(); play(); }
  });
  function setTheme(t) { P.theme = t; save(); try { localStorage.setItem('rmc-theme', t); } catch (e) {} document.documentElement.dataset.theme = t; $('#lightBtn').classList.toggle('on', t === 'light'); $('#darkBtn').classList.toggle('on', t === 'dark'); renderStage(); }
  $('#lightBtn').onclick = () => setTheme('light'); $('#darkBtn').onclick = () => setTheme('dark');

  /* ---------- boot ---------- */
  try { P.theme = localStorage.getItem('rmc-theme') || 'dark'; } catch (e) {}
  document.documentElement.dataset.theme = P.theme; $('#lightBtn').classList.toggle('on', P.theme === 'light'); $('#darkBtn').classList.toggle('on', P.theme === 'dark');
  window.addEventListener('hashchange', () => { const h = (location.hash || '').slice(1).split('/'); if (!byId[h[0]]) return; const i = h[1] != null && h[1] !== '' ? +h[1] : -1; if (h[0] !== st.lesson.id || i !== st.idx) go(h[0], i); });
  const m = (location.hash || '').slice(1).split('/');
  if (m[0] && byId[m[0]]) go(m[0], m[1] != null && m[1] !== '' ? +m[1] : -1);
  else go(P.last && byId[P.last] ? P.last : LESSONS[0].id, -1);
})();

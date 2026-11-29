/* Diagram engine: graph / tree / perm scenes on a blueprint canvas. */
window.Diagram = (function () {
  const W = 900, H = 470;
  const COL = { green:'#16a34a', amber:'#f59e0b', blue:'#1d5bd8', purple:'#7c3aed', teal:'#0d9488', red:'#e11d48', pink:'#db2777', gray:'#64748b' };
  let raf = null;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

  function render(el, lesson, idx) {
    if (raf) cancelAnimationFrame(raf), raf = null;
    const step = idx >= 0 && idx < lesson.steps.length ? lesson.steps[idx] : null;
    const scene = Object.assign({}, lesson.scene || {}, (step && step.scene) || {});
    const type = (step && (step.dag ? 'dag' : step.pipe ? 'pipe' : step.tbl ? 'tbl' : step.box ? 'box' : null)) || scene.type || 'graph';
    let body = '';
    if (type === 'tree') body = tree(scene, step, idx);
    else if (type === 'perm') body = perm(scene, step);
    else if (type === 'mem') body = mem(scene, step);
    else if (type === 'box') body = box(scene, step);
    else if (type === 'tbl') body = tbl(scene, step);
    else if (type === 'pipe') body = pipe(scene, step);
    else if (type === 'dag') body = dag(scene, step);
    else body = graph(scene, step, idx);
    el.innerHTML = `<svg class="dg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
    if (type === 'graph') animate(el, scene, step, idx);
  }

  /* ---------------- dag: a Git commit graph with branch/tag/HEAD labels ---------------- */
  function dag(scene, step) {
    const d = Object.assign({}, scene.dag || {}, (step && step.dag) || {});
    const cs = d.commits || []; const n = cs.length; const LC = ['#1d5bd8', '#16a34a', '#c026d3', '#ea580c'];
    const sd = step && step.dag; const hl = (sd ? sd.hl : d.hl) || [], ghost = (sd ? sd.ghost : d.ghost) || [];
    const sp = n > 1 ? Math.min(140, (W - 220) / (n - 1)) : 0; const x0 = n > 1 ? (W - sp * (n - 1)) / 2 : W / 2;
    const laneY = l => 270 - l * 105;
    const pos = {}; cs.forEach((c, i) => { pos[c.id] = { x: c.x != null ? c.x : x0 + i * sp, y: laneY(c.lane || 0), c }; });
    let s = '';
    if (d.title) s += `<text x="${W / 2}" y="34" text-anchor="middle" class="bigtitle" fill="currentColor">${esc(d.title)}</text>`;
    // edges child -> parent
    cs.forEach(c => (c.p || []).forEach(pid => { const a = pos[c.id], b = pos[pid]; if (!a || !b) return; const gh = ghost.includes(c.id); const col = LC[(c.lane || 0) % 4 < 0 ? 0 : Math.abs(c.lane || 0) % 4];
      const path = a.y === b.y ? `M${b.x + 22} ${b.y} L${a.x - 22} ${a.y}` : `M${b.x + 18} ${b.y + (a.y < b.y ? -12 : 12)} C${(a.x + b.x) / 2} ${b.y}, ${(a.x + b.x) / 2} ${a.y}, ${a.x - 22} ${a.y}`;
      s += `<path d="${path}" fill="none" stroke="${col}" stroke-width="3" ${gh ? 'stroke-dasharray="5 5" opacity=".45"' : ''}/>`; }));
    // commits
    cs.forEach(c => { const P = pos[c.id]; const col = LC[Math.abs(c.lane || 0) % 4]; const h = hl.includes(c.id), gh = ghost.includes(c.id);
      if (h) s += `<circle cx="${P.x}" cy="${P.y}" r="31" fill="#f59e0b" opacity=".25"/>`;
      s += `<circle cx="${P.x}" cy="${P.y}" r="22" fill="var(--panel)" stroke="${h ? '#f59e0b' : col}" stroke-width="${h ? 4 : 3}" ${gh ? 'stroke-dasharray="4 4" opacity=".5"' : ''}/>`;
      if ((c.p || []).length > 1) s += `<circle cx="${P.x}" cy="${P.y}" r="15" fill="none" stroke="${col}" stroke-width="2" ${gh ? 'opacity=".5"' : ''}/>`;
      s += `<text x="${P.x}" y="${P.y + 4}" text-anchor="middle" font-size="11" font-weight="800" font-family="JetBrains Mono, monospace" ${gh ? 'opacity=".5"' : ''}>${esc(c.sha || c.id)}</text>`;
      const m = String(c.msg || ''); s += `<text x="${P.x}" y="${P.y + 42}" text-anchor="middle" font-size="11" class="nsub" ${gh ? 'opacity=".5"' : ''}>${esc(m.length > 18 ? m.slice(0, 17) + '…' : m)}</text>`;
    });
    // refs: stack labels above commits
    const stack = {}; const heads = (d.refs || []).filter(r => r[2] === 'head');
    const drawRef = (name, at, kind) => { const P = pos[at]; if (!P) return null; const k = stack[at] = (stack[at] || 0) + 1; const y = P.y - 32 - k * 26; const w = name.length * 7.4 + 18; const col = kind === 'tag' ? '#ca8a04' : kind === 'remote' ? '#64748b' : kind === 'head' ? '#e11d48' : '#7c3aed';
      return { svg: `<g><rect x="${P.x - w / 2}" y="${y - 15}" width="${w}" height="21" rx="${kind === 'tag' ? 3 : 10}" fill="${kind === 'head' ? col : 'var(--panel)'}" stroke="${col}" stroke-width="2" ${kind === 'remote' ? 'stroke-dasharray="4 3"' : ''}/><text x="${P.x}" y="${y}" text-anchor="middle" font-size="11.5" font-weight="800" font-family="JetBrains Mono, monospace" fill="${kind === 'head' ? '#fff' : col}">${esc((kind === 'tag' ? '🏷 ' : '') + name)}</text></g>`, x: P.x, y }; };
    const refPos = {};
    (d.refs || []).filter(r => r[2] !== 'head').forEach(([name, at, kind]) => { const r = drawRef(name, at, kind); if (r) { s += r.svg; refPos[name] = r; } });
    heads.forEach(([name, at]) => { const target = refPos[at] ? at : null; const commit = target ? (d.refs.find(r => r[0] === at) || [])[1] : at; const r = drawRef('HEAD', commit, 'head'); if (r) s += r.svg; });
    if (d.caption) s += `<text x="${W / 2}" y="${H - 14}" text-anchor="middle" class="caption">${esc(d.caption)}</text>`;
    return s;
  }

  /* ---------------- pipe: data flowing through commands ---------------- */
  function pipe(scene, step) {
    const p = Object.assign({}, scene.pipe || {}, (step && step.pipe) || {});
    const st = p.stages || []; const n = Math.max(st.length, 1); const focus = p.focus == null ? -1 : p.focus;
    const KC = { src: '#0d9488', file: '#0d9488', cmd: '#1d5bd8', out: '#16a34a', err: '#e11d48', var: '#7c3aed', net: '#ea580c' };
    let s = '';
    if (p.title) s += `<text x="${W / 2}" y="40" text-anchor="middle" class="bigtitle" fill="currentColor">${esc(p.title)}</text>`;
    const gap = n > 4 ? 22 : 34; const bw = Math.min(200, (W - 40 - gap * (n - 1)) / n); const total = n * bw + (n - 1) * gap; const x0 = (W - total) / 2;
    const top = p.title ? 78 : 40, bh = 74;
    st.forEach((g, i) => {
      const x = x0 + i * (bw + gap); const c = KC[g.k || 'cmd'] || KC.cmd; const f = i === focus;
      if (i > 0) { const ax = x - gap, ay = top + bh / 2; s += `<path d="M${ax + 2} ${ay} H${x - 6}" stroke="${f || i - 1 === focus ? '#f59e0b' : 'var(--mute)'}" stroke-width="2.4" marker-end="url(#ah)"/>`; s += `<text x="${ax + gap / 2}" y="${ay - 8}" text-anchor="middle" font-size="13" font-weight="800" fill="#f59e0b">${esc(st[i - 1].pipeLabel || (st[i].k === 'file' ? '>' : '|'))}</text>`; }
      s += `<rect x="${x}" y="${top}" width="${bw}" height="${bh}" rx="10" fill="${f ? 'var(--hl)' : 'var(--panel)'}" stroke="${f ? '#f59e0b' : c}" stroke-width="${f ? 3 : 1.8}"/>`;
      s += `<text x="${x + 10}" y="${top + 17}" font-size="9.5" font-weight="800" letter-spacing="1.5" fill="${c}">${esc((g.tag || ({ src: 'INPUT', file: 'FILE', cmd: 'COMMAND', out: 'OUTPUT', err: 'STDERR', var: 'VARIABLE', net: 'NETWORK' })[g.k || 'cmd']).toUpperCase())}</text>`;
      const t = String(g.t || ''); const fs = t.length > bw / 8.8 ? Math.max(10, bw / t.length * 1.6) : 14.5;
      s += `<text x="${x + 10}" y="${top + 43}" font-size="${fs}" font-weight="800" font-family="JetBrains Mono, monospace">${esc(t.length > 34 ? t.slice(0, 33) + '…' : t)}</text>`;
      if (g.sub) s += `<text x="${x + 10}" y="${top + 62}" font-size="11" class="nsub">${esc(g.sub)}</text>`;
      // data panel
      const data = g.data || []; const dy = top + bh + 18; const lh = 20; const maxL = Math.min(data.length, Math.floor((H - dy - (p.err ? 92 : 24)) / lh));
      if (data.length) {
        s += `<rect x="${x}" y="${dy}" width="${bw}" height="${maxL * lh + 12 + (data.length > maxL ? lh : 0)}" rx="6" fill="var(--term, #0b1020)" opacity=".94" stroke="${f ? '#f59e0b' : 'var(--line)'}"/>`;
        const chars = Math.floor((bw - 14) / 7.2);
        data.slice(0, maxL).forEach((ln, k) => { const L = String(ln); const hl = (g.hl || []).indexOf(k) >= 0; if (hl) s += `<rect x="${x + 3}" y="${dy + 5 + k * lh}" width="${bw - 6}" height="${lh}" rx="3" fill="#f59e0b" opacity=".22"/>`; s += `<text x="${x + 7}" y="${dy + 19 + k * lh}" font-size="12" font-family="JetBrains Mono, monospace" fill="${g.k === 'err' ? '#ff8fa3' : hl ? '#fde68a' : '#cfe3ff'}">${esc(L.length > chars ? L.slice(0, chars - 1) + '…' : L)}</text>`; });
        if (data.length > maxL) s += `<text x="${x + 7}" y="${dy + 18 + maxL * lh}" font-size="10.5" fill="#8aa0c8">… ${data.length - maxL} more line${data.length - maxL > 1 ? 's' : ''}</text>`;
      }
    });
    if (p.err) {
      const i = p.err.from || 0; const x = x0 + i * (bw + gap) + bw / 2; const ey = H - 70;
      s += `<path d="M${x} ${top + bh} V${ey - 6}" stroke="#e11d48" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#ahr)"/>`;
      s += `<rect x="${x - 120}" y="${ey}" width="240" height="50" rx="8" fill="var(--panel)" stroke="#e11d48" stroke-width="1.8"/>`;
      s += `<text x="${x - 110}" y="${ey + 18}" font-size="9.5" font-weight="800" letter-spacing="1.5" fill="#e11d48">${esc(p.err.tag || 'STDERR (fd 2)')}</text>`;
      s += `<text x="${x - 110}" y="${ey + 37}" font-size="11" font-family="JetBrains Mono, monospace" fill="#e11d48">${esc(String(p.err.text || '').slice(0, 34))}</text>`;
    }
    if (p.caption) s += `<text x="${W / 2}" y="${H - 10}" text-anchor="middle" class="nsub" font-size="12">${esc(p.caption)}</text>`;
    return `<defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#f59e0b"/></marker><marker id="ahr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#e11d48"/></marker></defs>` + s;
  }

  /* ---------------- graph ---------------- */
  function visibleNodes(scene, step, idx) {
    const extra = (step && step.nodes) || [];
    const hide = (step && step.hide) || [];
    return (scene.nodes || []).concat(extra).filter(n => (n.at == null || idx >= n.at) && hide.indexOf(n.id) < 0);
  }
  function graph(scene, step, idx) {
    const nodes = visibleNodes(scene, step, idx);
    const byId = {}; nodes.forEach(n => byId[n.id] = n);
    const focus = (step && step.focus) || [];
    const flow = step && step.flow;
    const labels = (step && step.labels) || {};
    let s = '';
    if (scene.title) s += `<text x="${W/2}" y="40" text-anchor="middle" class="bigtitle" fill="currentColor">${esc(scene.title)}</text>`;
    const edges = ((scene.edges || []).concat((step && step.edges) || [])).filter(e => (e.at == null || idx >= e.at) && byId[e.a] && byId[e.b]);
    edges.forEach(e => {
      const a = byId[e.a], b = byId[e.b];
      const act = flow && ((flow.from === e.a && flow.to === e.b) || (flow.from === e.b && flow.to === e.a));
      const c = act ? COL[flow.color || 'green'] : '';
      s += `<path class="edge ${e.solid ? 'solid' : ''} ${act ? 'act' : ''}" style="${act ? '--fc:' + c : ''}" d="M${a.x} ${a.y} L${b.x} ${b.y}"/>`;
      if (e.label) s += `<text x="${(a.x+b.x)/2}" y="${(a.y+b.y)/2 - 6}" text-anchor="middle" class="nsub">${esc(e.label)}</text>`;
    });
    // flow edge drawn even if not declared
    if (flow && byId[flow.from] && byId[flow.to] && !edges.some(e => (e.a===flow.from&&e.b===flow.to)||(e.a===flow.to&&e.b===flow.from))) {
      const a = byId[flow.from], b = byId[flow.to];
      s += `<path class="edge act" style="--fc:${COL[flow.color||'green']}" d="M${a.x} ${a.y} L${b.x} ${b.y}"/>`;
    }
    nodes.forEach(n => {
      const L = labels[n.id] || {};
      const dim = focus.length && focus.indexOf(n.id) < 0 && !(flow && (flow.from === n.id || flow.to === n.id));
      const ic = (window.ICONS[n.icon] || window.ICONS.box)();
      const sc = n.scale || 1;
      s += `<g class="node ${dim ? 'dim' : ''}" transform="translate(${n.x},${n.y})">`;
      s += `<rect x="-36" y="-36" width="72" height="72" rx="12" fill="var(--panel)" opacity=".85"/>`;
      if (focus.indexOf(n.id) >= 0) s += `<rect class="focus-ring" x="-42" y="-42" width="84" height="84" rx="14"/>`;
      s += `<g transform="scale(${sc})">${ic}</g>`;
      const lab = L.label != null ? L.label : n.label, sub = L.sub != null ? L.sub : n.sub;
      const ly = n.lp === 'top' ? -50 : 54;
      s += `<text y="${ly}" text-anchor="middle" class="nlabel">${esc(lab)}</text>`;
      if (sub) s += `<text y="${ly + 15}" text-anchor="middle" class="nsub">${esc(sub)}</text>`;
      s += `</g>`;
    });
    if (step && step.badge && byId[step.badge.node]) {
      const n = byId[step.badge.node], t = '● ' + step.badge.text, w = t.length * 7 + 18;
      const bc = COL[step.badge.color || 'green'];
      s += `<g class="badge" transform="translate(${n.x - w/2},${n.y - 82})"><rect width="${w}" height="22" rx="4" style="stroke:${bc}"/><text x="9" y="15" style="fill:${bc}">${esc(t)}</text></g>`;
    }
    if (flow && byId[flow.from] && byId[flow.to]) s += token(byId[flow.from], byId[flow.to], flow);
    if (scene.caption || (step && step.caption)) s += `<text x="${W/2}" y="${H-14}" text-anchor="middle" class="caption">${esc((step && step.caption) || scene.caption)}</text>`;
    return s;
  }
  function token(a, b, f) {
    const c = COL[f.color || 'green'];
    const lines = [].concat(f.detail || []);
    const wch = Math.max(f.label.length + 2, ...lines.map(l => l.length)) * 6.6 + 18;
    const h = 22 + lines.length * 14 + 6;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    let s = `<circle id="tokdot" r="5.5" fill="${c}" stroke="#fff" stroke-width="2" cx="${a.x}" cy="${a.y}"/>`;
    s += `<g class="tok" transform="translate(${mx - wch/2},${my - h - 10})">`;
    s += `<rect width="${wch}" height="${h}" rx="4" fill="var(--panel)" stroke="${c}"/>`;
    s += `<rect width="${wch}" height="19" rx="4" fill="${c}"/><text x="9" y="13.5" class="th">${esc(f.label)}</text>`;
    lines.forEach((l, i) => s += `<text x="9" y="${34 + i*14}">${esc(l)}</text>`);
    s += `</g>`;
    return s;
  }
  function animate(el, scene, step, idx) {
    const f = step && step.flow; if (!f) return;
    const nodes = visibleNodes(scene, step, idx); const a = nodes.find(n => n.id === f.from), b = nodes.find(n => n.id === f.to);
    const dot = el.querySelector('#tokdot'); if (!a || !b || !dot) return;
    const t0 = performance.now(); const dur = 1500;
    const loop = now => {
      let t = ((now - t0) % (dur + 500)) / dur; if (t > 1) t = 1;
      const e = t < .5 ? 2*t*t : 1 - Math.pow(-2*t + 2, 2)/2;
      dot.setAttribute('cx', a.x + (b.x - a.x) * e); dot.setAttribute('cy', a.y + (b.y - a.y) * e);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }

  /* ---------------- tree ---------------- */
  function tree(scene, step, idx) {
    const items = (scene.items || []).filter(it => (it[4] == null || idx >= it[4]) && (it[5] == null || idx < it[5]));
    const focus = (step && step.focus) || [];
    const pin = step && step.pin;
    const rowH = Math.min(27, (H - 80) / Math.max(items.length, 1));
    const x0 = 70, y0 = 62, ind = 34;
    let s = '';
    if (scene.title) s += `<text x="${W - 30}" y="40" text-anchor="end" class="bigtitle">${esc(scene.title)}</text>`;
    // connectors
    const lastAt = {};
    items.forEach((it, i) => {
      const d = it[0];
      if (d > 0) {
        let p = i - 1; while (p >= 0 && items[p][0] >= d) p--;
        if (p >= 0) {
          const px = x0 + (d - 1) * ind + 8, py = y0 + p * rowH + 6, cy = y0 + i * rowH;
          s += `<path class="tree-line" d="M${px} ${py} V${cy} H${px + ind - 14}"/>`;
        }
      }
    });
    items.forEach((it, i) => {
      const [d, name, cm, kind] = it;
      const x = x0 + d * ind, y = y0 + i * rowH;
      const f = focus.indexOf(name) >= 0;
      s += `<g class="tree-row ${f ? 'f' : ''}">`;
      if (f) s += `<rect class="band" x="${x - 10}" y="${y - rowH/2 - 2}" width="${W - x - 40}" height="${rowH}" rx="5"/>`;
      if (kind === 'f') s += `<path d="M${x-6} ${y-8}h8l4 4v12h-12z" fill="var(--panel)" stroke="var(--mute)" stroke-width="1.5"/>`;
      else if (kind === 'l') s += `<text x="${x-6}" y="${y+5}" fill="var(--teal)">↪</text>`;
      else s += `<path d="M${x-8} ${y-7}h6l2 2h8v11h-16z" fill="var(--blueSoft)" stroke="var(--blue)" stroke-width="1.5"/>`;
      s += `<text x="${x + 14}" y="${y + 4.5}" font-weight="${f ? 800 : 600}" fill="${kind==='f'?'var(--ink)':'var(--blue)'}">${esc(name)}</text>`;
      if (cm) s += `<text class="cm" x="${Math.max(x + 30 + name.length * 8, 330)}" y="${y + 4}"># ${esc(cm)}</text>`;
      if (pin === name) s += `<g transform="translate(${x - 34},${y})"><path d="M0 0l-12 -8v16z" fill="#e11d48"/><text x="-20" y="-11" text-anchor="end" font-size="10" font-weight="800" fill="#e11d48">YOU</text></g>`;
      s += `</g>`;
    });
    if (step && step.caption) s += `<text x="${W/2}" y="${H-12}" text-anchor="middle" class="caption">${esc(step.caption)}</text>`;
    return s;
  }

  /* ---------------- perm ---------------- */
  function perm(scene, step) {
    const p = Object.assign({}, scene, (step && step.perm) || {});
    const mode = p.mode || '-rw-r--r--';
    const focus = p.focus || '';
    const triples = [mode.slice(1, 4), mode.slice(4, 7), mode.slice(7, 10)];
    const rows = [
      { k:'owner', t:'OWNER', sub:`(${p.owner || 'alice'})`, ic:'user' },
      { k:'group', t:'GROUP', sub:`(${p.group || 'developers'})`, ic:'users' },
      { k:'others', t:'OTHERS', sub:'(everyone else)', ic:'users' }
    ];
    let s = '';
    // ls -l string
    const segs = [[mode[0], 'type', '#64748b'], [triples[0], 'owner', '#1d5bd8'], [triples[1], 'group', '#16a34a'], [triples[2], 'others', '#f59e0b']];
    let sx = 230;
    s += `<text x="70" y="62" class="nsub" font-size="12">ls -l →</text>`;
    segs.forEach(([txt, k, c]) => {
      const on = !focus || focus === k || (focus === 'special' && /[sStT]/.test(txt));
      s += `<text x="${sx}" y="64" font-size="28" font-weight="800" fill="${c}" opacity="${on ? 1 : .3}">${esc(txt)}</text>`;
      s += `<text x="${sx + (txt.length * 17)/2}" y="84" text-anchor="middle" font-size="10" fill="${c}" opacity="${on ? 1 : .35}">${k}</text>`;
      sx += txt.length * 17 + 14;
    });
    s += `<text x="${sx + 8}" y="64" font-size="17" fill="var(--mute)">${esc(p.owner || 'alice')} ${esc(p.group || 'developers')} ${esc(p.file || 'report.txt')}</text>`;
    // file
    s += `<g transform="translate(125,270)"><g transform="scale(1.6)">${window.ICONS[/\/$/.test(p.file||'')?'folder':(/\.sh$/.test(p.file||'')?'script':'file')]()}</g></g>`;
    s += `<g transform="translate(125,270)">${window.ICONS.lock().replace('<g class="ico">','<g class="ico" transform="translate(28,30) scale(.7)">')}</g>`;
    s += `<rect x="58" y="335" width="134" height="32" rx="5" fill="var(--panel)" stroke="var(--blue)" stroke-width="1.5"/><text x="125" y="356" text-anchor="middle" font-weight="800" font-size="14">${esc(p.file || 'report.txt')}</text>`;
    s += `<path d="M175 270H215" class="edge solid" style="stroke:var(--blue)"/>`;
    s += `<path d="M215 160V380" class="edge solid" style="stroke:var(--blue)"/>`;
    rows.forEach((r, i) => {
      const y = 160 + i * 110;
      const on = !focus || focus === r.k || focus === 'special';
      const t = triples[i];
      const dig = (t[0] !== '-' ? 4 : 0) + (t[1] !== '-' ? 2 : 0) + (/[xst]/.test(t[2]) ? 1 : 0);
      s += `<g opacity="${on ? 1 : .32}">`;
      s += `<path d="M215 ${y}H250" class="edge solid" style="stroke:var(--blue)"/>`;
      s += `<rect x="250" y="${y - 38}" width="250" height="76" rx="7" fill="var(--panel)" stroke="var(--blue)" stroke-width="${focus===r.k?2.6:1.5}"/>`;
      s += `<g transform="translate(296,${y}) scale(.75)">${window.ICONS[r.ic]()}</g>`;
      s += `<text x="340" y="${y - 2}" font-size="18" font-weight="800">${r.t}</text><text x="340" y="${y + 18}" class="nsub" font-size="12">${esc(r.sub)}</text>`;
      s += `<path d="M500 ${y}H525" class="edge solid" style="stroke:var(--blue)"/>`;
      ['R', 'W', 'X'].forEach((L, j) => {
        const ch = t[j]; const lit = ch !== '-';
        const lbl = L === 'X' && /[sStT]/.test(ch) ? ch.toUpperCase() === 'S' ? (ch==='s'?'s':'S') : (ch==='t'?'t':'T') : L;
        const col = ['#1d5bd8', '#16a34a', '#f59e0b'][j];
        const x = 525 + j * 84;
        s += `<rect x="${x}" y="${y - 34}" width="76" height="68" rx="7" fill="${lit ? col : 'var(--panel)'}" fill-opacity="${lit ? .14 : 1}" stroke="${lit ? col : 'var(--faint)'}" stroke-width="1.6" ${lit ? '' : 'stroke-dasharray="4 4"'}/>`;
        s += `<text x="${x + 38}" y="${y + 2}" text-anchor="middle" font-size="22" font-weight="800" fill="${lit ? col : 'var(--faint)'}">${lbl}</text>`;
        s += `<text x="${x + 38}" y="${y + 22}" text-anchor="middle" font-size="9.5" fill="${lit ? col : 'var(--faint)'}">${['READ','WRITE','EXECUTE'][j]} ${lit ? '' : '✕'}</text>`;
      });
      s += `<circle cx="${800}" cy="${y}" r="24" fill="var(--blueSoft)" stroke="var(--blue)" stroke-width="1.5"/><text x="800" y="${y + 8}" text-anchor="middle" font-size="22" font-weight="800" fill="var(--blue)">${dig}</text>`;
      s += `<text x="800" y="${y + 40}" text-anchor="middle" class="nsub">${t[0]!=='-'?4:0}+${t[1]!=='-'?2:0}+${/[xst]/.test(t[2])?1:0}</text>`;
      s += `</g>`;
    });
    if (p.note) s += `<rect x="40" y="${H - 44}" width="${W - 80}" height="30" rx="5" fill="var(--hl)" stroke="var(--amber)"/><text x="${W/2}" y="${H - 24}" text-anchor="middle" font-size="12.5" font-weight="700">${esc(p.note)}</text>`;
    return s;
  }


  /* ---------------- tbl: SQL tables with highlighted rows / columns / joins ---------------- */
  // scene.tbl / step.tbl = { sql, tables:[{n, cols, rows, hlr:[i], dim:[i], hlc:[col], x, y}], result:{n, cols, rows}, links:[[t1,r1,t2,r2]], note }
  function tbl(scene, step) {
    const m = Object.assign({}, scene.tbl || {}, (step && step.tbl) || {});
    const tables = m.tables || []; let s = '';
    let top = 26;
    if (m.sql) { const lines = String(m.sql).split('\n'); const hh = 16 + lines.length * 17;
      s += `<rect x="24" y="${top}" width="${W - 48}" height="${hh}" rx="7" fill="#0b1020" stroke="var(--line)"/>`;
      lines.forEach((ln, i) => { s += `<text x="38" y="${top + 21 + i * 17}" font-size="13" font-family="var(--mono, monospace)" fill="#cfe1ff" xml:space="preserve">${esc(ln)}</text>`; });
      top += hh + 16; }
    const rowH = 25, pos = {};
    const draw = (t, x, y, isRes) => {
      const cols = t.cols || [], rows = t.rows || [];
      const cw = cols.map((c, i) => Math.max(46, Math.min(150, 9 + 7.6 * Math.max(String(c).length, ...rows.map(r => String(r[i] == null ? 'NULL' : r[i]).length)))));
      const tw = cw.reduce((a, b) => a + b, 0);
      const col = isRes ? '#16a34a' : '#2563eb';
      s += `<text x="${x}" y="${y - 8}" font-size="12" font-weight="800" letter-spacing="1.5" fill="${col}">${esc(isRes ? (t.n || 'RESULT') : t.n)}</text>`;
      s += `<rect x="${x}" y="${y}" width="${tw}" height="${rowH * (rows.length + 1)}" rx="5" fill="var(--panel)" stroke="${col}" stroke-width="1.6"/>`;
      let cx = x;
      cols.forEach((c, i) => { const hc = (t.hlc || []).indexOf(c) >= 0;
        s += `<rect x="${cx}" y="${y}" width="${cw[i]}" height="${rowH}" fill="${hc ? '#f59e0b' : col}" opacity="${hc ? .95 : .18}"/>`;
        s += `<text x="${cx + 7}" y="${y + 17}" font-size="11.5" font-weight="800" fill="${hc ? '#111' : 'currentColor'}">${esc(c)}</text>`; cx += cw[i]; });
      rows.forEach((r, ri) => { const ry = y + rowH * (ri + 1); const hl = (t.hlr || []).indexOf(ri) >= 0, dm = (t.dim || []).indexOf(ri) >= 0;
        if (hl) s += `<rect x="${x + 1}" y="${ry}" width="${tw - 2}" height="${rowH}" fill="var(--hl)" stroke="#f59e0b" stroke-width="1.8"/>`;
        s += `<line x1="${x}" y1="${ry}" x2="${x + tw}" y2="${ry}" stroke="var(--line)" stroke-width=".8"/>`;
        let cx2 = x; r.forEach((v, i) => { const txt = v == null ? 'NULL' : String(v); const isNull = v == null || v === 'NULL';
          s += `<text x="${cx2 + 7}" y="${ry + 17}" font-size="11.5" ${isNull ? 'font-style="italic" fill="#94a3b8"' : ''} opacity="${dm ? .3 : 1}">${esc(txt.length > 19 ? txt.slice(0, 18) + '…' : txt)}</text>`; cx2 += cw[i]; });
        if (dm) s += `<line x1="${x + 4}" y1="${ry + rowH / 2}" x2="${x + tw - 4}" y2="${ry + rowH / 2}" stroke="#e11d48" stroke-width="1.2" opacity=".55"/>`;
        pos[(t.n || 'RESULT') + ':' + ri] = { l: x, r: x + tw, y: ry + rowH / 2 };
      });
      return { w: tw, h: rowH * (rows.length + 1) };
    };
    let x = 30, y = top + 22, maxH = 0;
    tables.forEach(t => { const tx = t.x != null ? t.x : x, ty = t.y != null ? t.y : y; const d = draw(t, tx, ty, false); x = tx + d.w + 40; maxH = Math.max(maxH, ty + d.h); });
    (m.links || []).forEach(([a, ra, b, rb]) => { const p = pos[a + ':' + ra], q = pos[b + ':' + rb]; if (!p || !q) return;
      const x1 = p.r < q.l ? p.r : p.l, x2 = p.r < q.l ? q.l : q.r;
      s += `<path d="M${x1} ${p.y} C ${(x1 + x2) / 2} ${p.y}, ${(x1 + x2) / 2} ${q.y}, ${x2} ${q.y}" fill="none" stroke="#7c3aed" stroke-width="2" class="edge act" style="--fc:#7c3aed"/><circle cx="${x1}" cy="${p.y}" r="3.5" fill="#7c3aed"/><circle cx="${x2}" cy="${q.y}" r="3.5" fill="#7c3aed"/>`; });
    if (m.result) { const rx = m.result.x != null ? m.result.x : Math.max(x, 560), ry = m.result.y != null ? m.result.y : top + 22;
      s += `<text x="${rx - 26}" y="${ry + 30}" font-size="20" fill="#16a34a">➜</text>`;
      draw(m.result, rx, ry, true); }
    if (m.note) s += `<rect x="30" y="${H - 44}" width="${W - 60}" height="30" rx="5" fill="var(--hl)" stroke="var(--amber)"/><text x="${W/2}" y="${H - 24}" text-anchor="middle" font-size="12.5" font-weight="700">${esc(m.note)}</text>`;
    return s;
  }

  /* ---------------- box: Go memory model (variables are boxes, pointers are arrows) ---------------- */
  // scene.box / step.box = { frames:[{t:'main()', vars:[[name, type, value, target?]]}], heap:[[id, label, cells|string, {win:[lo,hi], hl:[i..]}]], focus:[names/ids], note }
  function box(scene, step) {
    const m = Object.assign({}, scene.box || {}, (step && step.box) || {});
    const frames = m.frames || [], heap = m.heap || [], focus = m.focus || [];
    const TC = t => /^\*/.test(t) ? '#e11d48' : /^\[\]/.test(t) ? '#0d9488' : /^map/.test(t) ? '#f59e0b' : /^chan/.test(t) ? '#db2777' : /^func/.test(t) ? '#7c3aed' : /string/.test(t) ? '#16a34a' : /bool/.test(t) ? '#7c3aed' : /error|interface|any/.test(t) ? '#be123c' : /^\[\d/.test(t) ? '#0891b2' : /^[A-Z]/.test(t) ? '#7c3aed' : '#1d5bd8';
    let s = `<text x="40" y="34" class="nsub" font-size="12" font-weight="700" letter-spacing="2">VARIABLES (boxes that hold values)</text>`;
    if (heap.length) s += `<text x="520" y="34" class="nsub" font-size="12" font-weight="700" letter-spacing="2">DATA IT POINTS TO</text>`;
    const pos = {}, arrows = []; let y = 48;
    const fw = heap.length ? 420 : 820;
    frames.forEach(fr => {
      const rowH = 50, h = 26 + fr.vars.length * rowH + 4;
      s += `<rect x="30" y="${y}" width="${fw}" height="${h}" rx="9" fill="none" stroke="var(--line)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
      s += `<text x="42" y="${y + 17}" class="nsub" font-weight="800">${esc(fr.t || 'func main()')}</text>`;
      fr.vars.forEach((v, i) => {
        const [name, type, val, tgt] = v; const vy = y + 28 + i * rowH; const f = focus.indexOf(name) >= 0; const c = TC(type || '');
        pos[name] = { x: 150, y: vy + 20, r: fw + 30 };
        s += `<text x="50" y="${vy + 18}" font-size="14" font-weight="800" fill="${f ? '#f59e0b' : 'currentColor'}">${esc(name)}</text>`;
        s += `<text x="50" y="${vy + 34}" font-size="10.5" fill="${c}" font-weight="700">${esc(type || '')}</text>`;
        const bw = fw - 150;
        s += `<rect x="150" y="${vy}" width="${bw}" height="40" rx="6" fill="${f ? 'var(--hl)' : 'var(--panel)'}" stroke="${f ? '#f59e0b' : c}" stroke-width="${f ? 2.6 : 1.6}"/>`;
        const txt = String(val == null ? '' : val);
        s += `<text x="${150 + 12}" y="${vy + 25}" font-size="${txt.length > 36 ? 11.5 : 14.5}" font-weight="700">${esc(txt.length > 50 ? txt.slice(0, 49) + '…' : txt)}</text>`;
        if (tgt) arrows.push({ x: 150 + bw - 14, y: vy + 20, to: tgt, f });
      });
      y += h + 12;
    });
    let hy = 48;
    heap.forEach(o => {
      const [id, label, body, opt] = o; const o2 = opt || {}; const f = focus.indexOf(id) >= 0;
      s += `<text x="520" y="${hy + 13}" class="nsub" font-weight="800">${esc(label)}</text>`;
      if (Array.isArray(body)) {
        const n = body.length, cw = Math.min(62, 340 / Math.max(n, 1)), ch = 40, top = hy + (o2.win ? 40 : 20);
        pos[id] = { x: 520, y: top + ch / 2 };
        body.forEach((c, i) => {
          const inWin = o2.win ? i >= o2.win[0] && i < o2.win[1] : true; const hl = (o2.hl || []).indexOf(i) >= 0;
          s += `<rect x="${520 + i * cw}" y="${top}" width="${cw - 3}" height="${ch}" rx="4" fill="${hl ? 'var(--hl)' : inWin ? 'var(--panel)' : 'transparent'}" stroke="${hl ? '#f59e0b' : inWin ? '#0d9488' : 'var(--faint)'}" stroke-width="${hl ? 2.4 : 1.5}" ${inWin ? '' : 'stroke-dasharray="3 3"'}/>`;
          s += `<text x="${520 + i * cw + (cw - 3) / 2}" y="${top + 25}" text-anchor="middle" font-size="${String(c).length > 6 ? 10 : 13}" font-weight="700" opacity="${inWin ? 1 : .45}">${esc(c)}</text>`;
          s += `<text x="${520 + i * cw + (cw - 3) / 2}" y="${top + ch + 13}" text-anchor="middle" font-size="9.5" class="nsub">${i}</text>`;
        });
        if (o2.win) { const x1 = 520 + o2.win[0] * cw - 2, x2 = 520 + o2.win[1] * cw - 1; s += `<path d="M${x1} ${top - 5}H${x2}" stroke="#0d9488" stroke-width="3"/><text x="${(x1 + x2) / 2}" y="${top - 9}" text-anchor="middle" font-size="10" font-weight="800" fill="#0d9488">${esc(o2.wl || 'the slice sees this part')}</text>`; }
        hy = top + ch + 30;
      } else {
        pos[id] = { x: 520, y: hy + 40 };
        s += `<rect x="520" y="${hy + 20}" width="350" height="40" rx="6" fill="${f ? 'var(--hl)' : 'var(--panel)'}" stroke="${f ? '#f59e0b' : '#7c3aed'}" stroke-width="${f ? 2.6 : 1.6}"/>`;
        s += `<text x="532" y="${hy + 45}" font-size="${String(body).length > 38 ? 11.5 : 14}" font-weight="700">${esc(body)}</text>`;
        hy += 76;
      }
    });
    arrows.forEach(a => { const o = pos[a.to]; if (!o) return; const c = a.f ? '#f59e0b' : '#e11d48';
      if (o.r) { // arrow to another variable (pointer to a variable)
        const tx = 150 + (fw - 150) - 6, mx = fw + 75;
        s += `<path d="M${a.x} ${a.y} C ${mx} ${a.y}, ${mx} ${o.y}, ${tx + 6} ${o.y}" fill="none" stroke="${c}" stroke-width="2.2" class="edge act" style="--fc:${c}"/>`;
        s += `<circle cx="${tx + 6}" cy="${o.y}" r="4.5" fill="${c}"/>`;
      } else {
        s += `<path d="M${a.x} ${a.y} C ${a.x + 80} ${a.y}, ${o.x - 80} ${o.y}, ${o.x - 4} ${o.y}" fill="none" stroke="${c}" stroke-width="2.2" class="edge act" style="--fc:${c}"/>`;
        s += `<circle cx="${o.x - 4}" cy="${o.y}" r="4.5" fill="${c}"/>`;
      }
      s += `<circle cx="${a.x}" cy="${a.y}" r="4" fill="${c}"/>`; });
    if (m.note) s += `<rect x="30" y="${H - 44}" width="${W - 60}" height="30" rx="5" fill="var(--hl)" stroke="var(--amber)"/><text x="${W/2}" y="${H - 24}" text-anchor="middle" font-size="12.5" font-weight="700">${esc(m.note)}</text>`;
    return s;
  }

  /* ---------------- mem: names (labels) -> objects ---------------- */
  function mem(scene, step) {
    const m = Object.assign({}, scene.mem || {}, (step && step.mem) || {});
    const frames = m.frames || [], objs = m.objs || [], focus = m.focus || [];
    const TC = { int:'#1d5bd8', float:'#1d5bd8', str:'#16a34a', bool:'#7c3aed', NoneType:'#64748b', list:'#0d9488', dict:'#f59e0b', tuple:'#0891b2', set:'#db2777', function:'#e11d48', object:'#7c3aed' };
    let s = `<text x="60" y="40" class="nsub" font-size="12" font-weight="700" letter-spacing="2">NAMES (labels)</text><text x="470" y="40" class="nsub" font-size="12" font-weight="700" letter-spacing="2">OBJECTS (in memory)</text>`;
    const pos = {}; let y = 62;
    frames.forEach(fr => {
      const h = 22 + fr.names.length * 46 + 8;
      s += `<rect x="40" y="${y}" width="300" height="${h}" rx="8" fill="none" stroke="var(--line)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
      s += `<text x="52" y="${y + 16}" class="nsub" font-weight="700">${esc(fr.t || 'global')}</text>`;
      fr.names.forEach((n, i) => {
        const ny = y + 28 + i * 46; const f = focus.indexOf(n[0]) >= 0;
        s += `<rect x="70" y="${ny}" width="170" height="34" rx="17" fill="${f ? 'var(--hl)' : 'var(--panel)'}" stroke="${f ? '#f59e0b' : 'var(--blue)'}" stroke-width="${f ? 2.4 : 1.6}"/>`;
        s += `<text x="155" y="${ny + 22}" text-anchor="middle" font-size="15" font-weight="800">${esc(n[0])}</text>`;
        (pos.names = pos.names || []).push({ x: 240, y: ny + 17, to: n[1], f });
      });
      y += h + 14;
    });
    const oh = Math.min(70, (H - 90) / Math.max(objs.length, 1) - 10);
    objs.forEach((o, i) => {
      const [id, type, repr] = o; const oy = 62 + i * (oh + 10); const c = TC[type] || '#1d5bd8'; const f = focus.indexOf(id) >= 0;
      pos[id] = { x: 470, y: oy + oh / 2 };
      s += `<rect x="470" y="${oy}" width="390" height="${oh}" rx="8" fill="var(--panel)" stroke="${c}" stroke-width="${f ? 2.8 : 1.6}"/>`;
      s += `<rect x="470" y="${oy}" width="78" height="${oh}" rx="8" fill="${c}" fill-opacity=".14"/>`;
      s += `<text x="509" y="${oy + oh / 2 + 4}" text-anchor="middle" font-size="11" font-weight="800" fill="${c}">${esc(type)}</text>`;
      const r = String(repr); const fs = r.length > 34 ? 11.5 : 15;
      s += `<text x="562" y="${oy + oh / 2 + 5}" font-size="${fs}" font-weight="700">${esc(r.length > 46 ? r.slice(0, 45) + '…' : r)}</text>`;
    });
    (pos.names || []).forEach(n => { const o = pos[n.to]; if (!o) return;
      const c = n.f ? '#f59e0b' : 'var(--blue)';
      s += `<path d="M${n.x} ${n.y} C ${n.x + 110} ${n.y}, ${o.x - 110} ${o.y}, ${o.x - 6} ${o.y}" fill="none" stroke="${c}" stroke-width="${n.f ? 2.6 : 1.6}" ${n.f ? 'class="edge act" style="--fc:#f59e0b"' : ''}/>`;
      s += `<circle cx="${o.x - 6}" cy="${o.y}" r="4" fill="${c}"/>`; });
    if (m.note) s += `<rect x="40" y="${H - 44}" width="${W - 80}" height="30" rx="5" fill="var(--hl)" stroke="var(--amber)"/><text x="${W/2}" y="${H - 24}" text-anchor="middle" font-size="12.5" font-weight="700">${esc(m.note)}</text>`;
    return s;
  }

  return { render, COL };
})();

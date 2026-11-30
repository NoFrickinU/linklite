const $ = s => document.querySelector(s);
const api = async (url, body) => (await fetch(url, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})).json();
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'})[c]);
function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 3200); }
function modal(html) { closeModal(); document.body.insertAdjacentHTML('beforeend', `<div class="modal" onclick="if(event.target===this)closeModal()"><div class="card">${html}</div></div>`); }
function closeModal() { document.querySelectorAll('.modal').forEach(m => m.remove()); }
function show(p) {
  document.querySelectorAll('nav button[data-p]').forEach(b => b.classList.toggle('active', b.dataset.p === p));
  document.querySelectorAll('.page').forEach(s => s.classList.toggle('active', s.id === 'page-' + p));
  if (p === 'lab') { if (!Lab.level) Lab.open(LEVELS[0]); else Lab.render(); }
  if (p === 'garage') Garage.render();
  if (p === 'doctor') Doctor.files();
  if (p === 'settings') Settings.render();
  if (p === 'projects') Projects.render();
  if (p === 'tune') Tune.render();
  if (p === 'dyno') Dyno.render();
  if (p === 'faults') Faults.render();
}
document.querySelectorAll('nav button[data-p]').forEach(b => b.onclick = () => show(b.dataset.p));
async function openPCLink() { const r = await api('/api/pclink/open', {}); toast(r.ok ? 'Opening PCLink…' : r.msg); }
function openSandbox() { Lab.open(SANDBOX); show('lab'); }

// ---------------- progress / XP ----------------
const Progress = {
  data:{xp:0, levels:{}, circuits:{}, badges:{}, dyno:{}, dynoTune:{}, faults:{}}, timer:null,
  async load() { Object.assign(this.data, await api('/api/progress')); this.chip(); },
  save() { clearTimeout(this.timer); this.timer = setTimeout(() => api('/api/progress', this.data), 400); this.chip(); },
  complete(id, stars) { const prev = this.data.levels[id] || 0; if (stars <= prev) return 0;
    const g = (stars - prev) * 100; this.data.levels[id] = stars; this.data.xp += g; this.save(); return g; },
  badge(key, xp, name) { if (this.data.badges[key]) return; this.data.badges[key] = name; this.data.xp += xp; this.save(); toast(`🏅 ${name}  +${xp} XP`); },
  saveCircuit(id, c) { this.data.circuits[id] = c; this.save(); },
  rank() { let r = RANKS[0], next = null; for (const x of RANKS) { if (this.data.xp >= x[0]) r = x; else { next = x; break; } } return {r, next}; },
  chip() { const {r} = this.rank(); $('#xpchip').textContent = `${r[1]} · ${this.data.xp} XP`; },
};

// ---------------- garage ----------------
const Garage = {
  async render() {
    const {r, next} = Progress.rank(), xp = Progress.data.xp;
    $('#rank').textContent = '🏎️ ' + r[1];
    $('#xpfill').style.width = next ? ((xp - r[0]) / (next[0] - r[0]) * 100) + '%' : '100%';
    $('#xptext').textContent = next ? `${xp} XP · ${next[0] - xp} XP to ${next[1]}` : `${xp} XP · max rank!`;
    const worlds = [...new Set(LEVELS.map(l => l.world))];
    $('#worlds').innerHTML = worlds.map(w => `<div class="card world"><h3>${w}</h3><div class="lvls">${
      LEVELS.map((l, i) => {
        if (l.world !== w) return '';
        const st = Progress.data.levels[l.id] || 0, locked = i > 0 && !Progress.data.levels[LEVELS[i - 1].id];
        return `<div class="lvl ${locked ? 'locked' : ''}" onclick="${locked ? "toast('Finish the level before this one first.')" : `Lab.open(LEVELS[${i}]);show('lab')`}">
          <div class="n">Level ${i + 1}</div><b>${l.title}</b><div class="s">${'★'.repeat(st)}${'☆'.repeat(3 - st)}</div></div>`;
      }).join('')}</div></div>`).join('');
    const s = await api('/api/status'), help = s.help.status === 'ready';
    const B = Progress.data.badges;
    const item = (ok, txt, btn) => `<div class="row" style="margin:3px 0">${ok ? '✅' : '⬜'} ${txt} ${!ok && btn ? btn : ''}</div>`;
    $('#setupcard').innerHTML = `<b>Pit-crew checklist</b> <span class="muted">(each one earns XP)</span>` +
      item(!!s.pclink_dir, `PCLink found ${s.pclink_dir ? `<span class="muted">${esc(s.pclink_dir)}</span>` : ''}`, `<button class="b ghost" onclick="show('settings')">Set folder</button>`) +
      item(help, `Coach has read the PCLink manual <span class="muted">${esc(s.help.msg || '')}</span>`, `<button class="b ghost" onclick="Settings.buildHelp()">Build now</button>`) +
      item(s.models && s.models.length, `Ollama running ${s.models ? `<span class="muted">${s.models.length} model(s)</span>` : ''}`, '<span class="muted">Start Ollama, then reload.</span>') +
      item(Projects.active, 'Created a project for your car', `<button class="b ghost" onclick="show('projects');Projects.newForm()">Create</button>`) +
      item(B.live, 'Watched live data', `<button class="b ghost" onclick="show('live');Live.start('sim')">Try the simulator</button>`) +
      item(B.doctor, 'Diagnosed a log', `<button class="b ghost" onclick="show('doctor');Doctor.sample()">Try a sample</button>`) +
      item(B.table, 'Used the Table Helper', `<button class="b ghost" onclick="show('tables');Tables.sample()">Try it</button>`);
    if (help && s.pclink_dir) Progress.badge('setup', 100, 'Pit crew assembled');
  },
};

// ---------------- live ----------------
const GAUGES = [
  ['rpm', 'Engine Speed', 'RPM', 8000, d => d.rpm > 7400], ['map', 'MAP', 'kPa', 250], ['lambda', 'Lambda', 'λ', 1.4, d => d.map > 110 && d.lambda > 0.9],
  ['lambda_target', 'Lambda Target', 'λ', 1.4], ['ect', 'Coolant', '°C', 130, d => d.ect > 105], ['iat', 'Intake Air', '°C', 90, d => d.iat > 60],
  ['tps', 'Throttle', '%', 100], ['ign', 'Ignition', '°', 50], ['knock1', 'Knock 1', '', 500, d => d.knock1 > 150], ['inj_dc', 'Injector Duty', '%', 100, d => d.inj_dc > 85],
  ['fuel_press', 'Fuel Pressure', 'kPa', 600], ['trig_err', 'Trig 1 Errors', '', 255, d => d.trig_err > 0], ['oil_press', 'Oil Pressure', 'kPa', 800], ['volts', 'Battery', 'V', 16], ['speed', 'Speed', 'km/h', 250], ['gear', 'Gear', '', 6],
];
const Live = {
  data:{}, poll:null,
  async start(mode) { await api('/api/live/start', {mode}); this.watch(); if (mode === 'sim' || mode === 'can') Progress.badge('live', 50, 'Data watcher'); },
  async stop() { await api('/api/live/stop', {}); },
  watch() { clearInterval(this.poll); this.poll = setInterval(() => this.update(), 200); },
  async update() {
    const s = await api('/api/live'); this.data = s.data || {};
    $('#livestatus').textContent = s.mode === 'off' ? (s.error || 'Stopped') : `${s.mode === 'sim' ? 'Simulator' : 'CAN'} · ${s.error || 'receiving'}`;
    if (s.mode === 'off' && !$('#livefeed').checked) { clearInterval(this.poll); this.poll = null; }
    if (!$('#page-live').classList.contains('active')) return;
    const d = this.data;
    $('#gauges').innerHTML = GAUGES.filter(g => d[g[0]] != null).map(([k, l, u, max, bad]) =>
      `<div class="gauge ${bad && bad(d) ? 'alert' : ''}" onclick="Coach.open('Explain ${l} on a Link ECU. It reads ${d[k]} ${u} right now. Is that normal and what affects it?',{topic:'${l}',live:Live.data})">
        <div class="small muted">${l}</div><div class="v">${d[k]}<small class="muted" style="font-size:13px"> ${u}</small></div>
        <div class="bar"><i style="width:${Math.max(0, Math.min(100, d[k] / max * 100))}%"></i></div></div>`).join('') +
      (d.limits?.length ? `<div class="gauge alert"><div class="small muted">Active limits</div><b>${d.limits.join(', ')}</b></div>` : '') ||
      '<p class="muted">No data yet. Start the simulator or your CAN adapter.</p>';
  },
};
$('#livefeed').onchange = e => { if (e.target.checked && !Live.poll) Live.watch(); };

// ---------------- log doctor ----------------
const Doctor = {
  text:'', last:null,
  async files() {
    const [r, pl] = await Promise.all([api('/api/log/files'), api('/api/project/logs')]);
    $('#loglist').innerHTML = `<option value="">${r.dir || pl.length ? 'Pick a log…' : 'Set a logs folder in ⚙️ to list exports'}</option>` +
      pl.map(f => `<option value="p:${esc(f)}">📁 ${esc(f)}</option>`).join('') + r.files.map(f => `<option>${esc(f)}</option>`).join('');
  },
  name:'', async sample() { this.text = await (await fetch('/api/log/sample')).text(); this.name = 'sample'; this.run(); },
  async run(cols) {
    $('#docout').innerHTML = '<p class="muted">Analyzing…</p>';
    const r = await api('/api/log/analyze', {text:this.text, cols, name:this.name, record:this.name !== 'sample'}); this.last = r;
    if (r.header) $('#colmap').innerHTML = ['rpm', 'map', 'lambda', 'target', 'knock', 'ect', 'iat'].map(k =>
      `<label>${k} <select data-col="${k}"><option value="">—</option>${r.header.map((h, i) => `<option value="${i}" ${r.cols[k] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('') +
      `<button class="b ghost" onclick="Doctor.remap()">Re-run</button>`;
    if (r.error) { $('#docout').innerHTML = `<div class="card fail">${esc(r.error)}</div>`; return; }
    Progress.badge('doctor', 50, 'Log reader');
    const heat = v => v == null ? '' : `background:hsl(${v > 0 ? 0 : 210},70%,${Math.max(18, 45 - Math.abs(v) * 2)}%)`;
    let g = `<table class="heat"><tr><th>kPa \\ RPM</th>${r.rpm_axis.map(x => `<th>${x}</th>`).join('')}</tr>`;
    r.map_axis.slice().reverse().forEach((m, ri) => { const i = r.map_axis.length - 1 - ri;
      g += `<tr><th>${m}</th>${r.grid[i].map((v, j) => `<td style="${heat(v)}" title="${r.counts[i][j]} samples">${v == null ? (r.counts[i][j] ? '·' : '') : (v > 0 ? '+' : '') + v}</td>`).join('')}</tr>`; });
    g += '</table>';
    $('#docout').innerHTML = `<div class="card row" style="align-items:flex-start"><div class="grade" style="color:${r.score >= 75 ? 'var(--on)' : r.score >= 50 ? 'var(--warn)' : 'var(--danger)'}">${r.grade}</div>
      <div style="flex:1">${r.project ? `<div class="pill" style="margin-bottom:6px">Saved to project ${esc(r.project)} as safety evidence</div><br>` : ''}<b>Health score ${r.score}/100</b> <span class="muted small">${r.rows} rows, ${r.used} used for fuel analysis${r.assumed_target ? ' · no target column, assumed λ1.00 vacuum / λ0.80 boost' : ''}</span>
      ${r.findings.map(f => `<div class="find ${f.level}"><b>${f.title}</b><br>${f.text}</div>`).join('')}
      <button class="b ghost" onclick="Doctor.ask()">🤖 Ask Coach what to do next</button></div></div>
      <div class="card"><b>Lambda trace</b> <span class="small muted">orange = lambda, grey = target, blue = RPM</span><canvas id="trace" height="160" style="width:100%"></canvas></div>
      <div class="card" style="overflow:auto"><b>Fuel correction map</b> <span class="small muted">% change suggested per cell (red = ran lean, add fuel; blue = rich, remove). Needs 5+ samples. Clamped to ±15%.</span>
      <div style="margin:6px 0"><button class="b ghost" onclick="Doctor.copy()">Copy as table</button> <button class="b ghost" onclick="show('tables');Tables.applyDoctor()">Apply in Table Helper</button> <button class="b" onclick="Doctor.applyTune()">Apply to the tune's Fuel Table 1</button></div>${g}</div>`;
    this.chart(r.series);
  },
  remap() { const c = {}; document.querySelectorAll('[data-col]').forEach(s => c[s.dataset.col] = s.value); this.run(c); },
  chart(s) {
    const c = $('#trace'); if (!c || !s.length) return; c.width = c.clientWidth; const x = c.getContext('2d'), W = c.width, H = c.height;
    const line = (f, lo, hi, col) => { x.strokeStyle = col; x.beginPath(); s.forEach((p, i) => { const X = i / (s.length - 1) * W, Y = H - (f(p) - lo) / (hi - lo) * H; i ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.stroke(); };
    line(p => p[0], 0, 9000, '#58a6ff55'); line(p => p[3], 0.6, 1.3, '#888'); line(p => p[2], 0.6, 1.3, '#d97757');
  },
  copy() { const r = this.last; navigator.clipboard.writeText([['', ...r.rpm_axis].join('\t'), ...r.map_axis.map((m, i) => [m, ...r.grid[i].map(v => v ?? 0)].join('\t'))].join('\n')); toast('Copied'); },
  ask() { const r = this.last; Coach.open('I just analyzed a log in Log Doctor. Explain these results simply and tell me what to fix first in PCLink, safest first.',
    {topic:'fuel table lambda target knock', grade:r.grade, score:r.score, findings:r.findings.map(f => f.title + ': ' + f.text)}); },
};
$('#logfile').onchange = async e => { const f = e.target.files[0]; if (f) { Doctor.text = await f.text(); Doctor.name = f.name; Doctor.run(); } };
$('#loglist').onchange = async e => { const v = e.target.value; if (!v) return; const proj = v.startsWith('p:'), n = proj ? v.slice(2) : v;
  Doctor.text = await (await fetch((proj ? '/api/project/logfile?name=' : '/api/log/file?name=') + encodeURIComponent(n))).text(); Doctor.name = n; Doctor.run(); };

// ---------------- table helper ----------------
const Tables = {
  t:null, hist:[], sel:null, down:false,
  parse(txt) {
    let rows = txt.replace(/\s+$/, '').split(/\r?\n/).map(l => (l.includes('\t') ? l.split('\t') : l.trim().split(/[,;\s]+/)).map(c => c.trim()));
    const num = c => c !== '' && !isNaN(+c);
    if (rows.length > 1 && rows[0].length === rows[1].length - 1) rows[0].unshift('');
    let x = null, y = null, body = rows;
    if (rows.length > 1 && !num(rows[0][0])) { x = rows[0].slice(1).map(Number); body = rows.slice(1); y = body.map(r => +r[0]); body = body.map(r => r.slice(1)); }
    const v = body.map(r => r.filter(num).map(Number)).filter(r => r.length);
    return v.length ? {x, y, v} : null;
  },
  proj:null,
  load() { const t = this.parse($('#tablein').value); if (!t) return toast("Couldn't read that table."); this.t = t; this.hist = []; this.sel = null; this.proj = null; this.render(); Progress.badge('table', 50, 'Map maker'); },
  openProject(key) {
    const tb = Projects.p.tables[key]; if (!tb.v) return toast('Export this table from PCLink into the project inbox first.');
    this.t = {x:tb.xs, y:tb.ys && tb.ys.length ? tb.ys : null, v:JSON.parse(JSON.stringify(tb.v))}; this.hist = []; this.sel = null; this.proj = key; show('tables'); this.render();
  },
  async saveProject() {
    const r = await api('/api/project/table', {name:Projects.p.name, key:this.proj, v:this.t.v}); this.hist = [];
    await Projects.load(); this.render();
    toast(r.blocked.some(b => b.startsWith(Projects.p.tables[this.proj].title)) ? 'Saved, but locked by Safety: not sent to PCLink yet.' : 'Saved and written to PCLink\'s import folder.');
  },
  sample() {
    const x = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000], y = [30, 50, 70, 90, 100, 120, 140, 160, 180];
    $('#tablein').value = ['\t' + x.join('\t'), ...y.map(m => m + '\t' + x.map(r => (45 + r / 160 + m / 6 - (r > 6500 ? (r - 6500) / 100 : 0)).toFixed(1)).join('\t'))].join('\n');
    this.load();
  },
  push() { this.hist.push(JSON.stringify(this.t.v)); },
  undo() { if (this.hist.length) { this.t.v = JSON.parse(this.hist.pop()); this.render(); } },
  cells() { const s = this.sel || {r0:0, c0:0, r1:this.t.v.length - 1, c1:this.t.v[0].length - 1}, out = [];
    for (let r = Math.min(s.r0, s.r1); r <= Math.max(s.r0, s.r1); r++) for (let c = Math.min(s.c0, s.c1); c <= Math.max(s.c0, s.c1); c++) out.push([r, c]); return out; },
  scale(sign) { if (!this.t) return; this.push(); const p = +$('#tpct').value * sign; this.cells().forEach(([r, c]) => this.t.v[r][c] = +(this.t.v[r][c] * (1 + p / 100)).toFixed(2)); this.render(); },
  smooth() { if (!this.t) return; this.push(); const V = JSON.parse(this.hist.at(-1));
    this.cells().forEach(([r, c]) => { let s = 0, n = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const x = V[r + i]?.[c + j]; if (x != null) { s += x * (i || j ? 1 : 4); n += i || j ? 1 : 4; } } this.t.v[r][c] = +(s / n).toFixed(2); });
    this.render(); },
  applyDoctor() {
    const d = Doctor.last; if (!this.t) return toast('Load a table first (Sample table works too).'); if (!d?.grid) return toast('Run Log Doctor first.');
    this.push(); let n = 0;
    const near = (ax, v) => ax.reduce((b, a, i) => Math.abs(a - v) < Math.abs(ax[b] - v) ? i : b, 0);
    this.t.v.forEach((row, r) => row.forEach((val, c) => {
      const mi = this.t.y ? near(d.map_axis, this.t.y[r]) : r, ri = this.t.x ? near(d.rpm_axis, this.t.x[c]) : c;
      const k = d.grid[mi]?.[ri]; if (k) { row[c] = +(val * (1 + k / 100)).toFixed(2); n++; }
    }));
    this.render(); toast(n ? `Applied corrections to ${n} cells. Review them, then copy back to PCLink.` : 'No overlapping cells with corrections.');
  },
  copy() { if (!this.t) return; navigator.clipboard.writeText(this.t.v.map(r => r.join('\t')).join('\n'));
    toast('Copied values. In PCLink select the same cells (whole table) and paste with Ctrl+V.'); },
  render() {
    const {x, y, v} = this.t, all = v.flat(), lo = Math.min(...all), hi = Math.max(...all), orig = this.hist[0] ? JSON.parse(this.hist[0]) : null;
    const cs = this.cells().map(String), sel = this.sel ? new Set(cs) : new Set();
    let h = '<table class="heat">' + (x ? `<tr><th></th>${x.map(a => `<th>${a}</th>`).join('')}</tr>` : '');
    v.forEach((row, r) => h += `<tr>${y ? `<th>${y[r]}</th>` : ''}${row.map((val, c) => {
      const ch = orig && orig[r] && orig[r][c] !== val;
      return `<td data-rc="${r},${c}" class="${sel.has(r + ',' + c) ? 'sel' : ''}" style="background:hsl(${220 - (val - lo) / (hi - lo || 1) * 220},60%,32%);${ch ? 'font-weight:700;text-decoration:underline' : ''}">${val}</td>`; }).join('')}</tr>`);
    $('#tablegrid').innerHTML = h + '</table><p class="small muted">Underlined = changed since you loaded it.</p>';
    const tb = this.proj && Projects.p?.tables[this.proj];
    $('#tableproj').innerHTML = tb ? `📁 Editing <b>${esc(tb.title)}</b> in ${esc(Projects.p.name)} <button class="b" onclick="Tables.saveProject()">💾 Save to project → PCLink</button>
      ${tb.locked ? `<span class="fail">🔒 ${esc(tb.locked)}</span>` : ''}` : (Projects.p ? '<span class="muted">Pasted tables aren\'t linked to a project. Open one from 📁 Projects to save it back.</span>' : '');
  },
};
$('#tablegrid').addEventListener('pointerdown', e => { const td = e.target.closest('td[data-rc]'); if (!td) return; const [r, c] = td.dataset.rc.split(',').map(Number); Tables.sel = {r0:r, c0:c, r1:r, c1:c}; Tables.down = true; Tables.render(); });
$('#tablegrid').addEventListener('pointerover', e => { const td = e.target.closest('td[data-rc]'); if (!td || !Tables.down) return; const [r, c] = td.dataset.rc.split(',').map(Number); Tables.sel.r1 = r; Tables.sel.c1 = c; Tables.render(); });
window.addEventListener('pointerup', () => Tables.down = false);

// ---------------- coach ----------------
function md(t) {   // small, safe markdown: headings, **bold**, *italic*, `code`, lists, paragraphs
  const inline = x => esc(x).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  let out = '', list = null;
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  t.split('\n').forEach(line => {
    let m;
    if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = line.match(/^#{1,4}\s+(.*)/))) { close(); out += `<div style="font-weight:700;margin-top:6px">${inline(m[1])}</div>`; }
    else if (!line.trim()) { close(); out += '<div style="height:6px"></div>'; }
    else { close(); out += `<div>${inline(line)}</div>`; }
  });
  close(); return out;
}
const Coach = {
  hist:[], ctx:null,
  open(q, ctx) { show('coach'); $('#q').value = q; this.ctx = ctx || null; this.ask(); },
  clear() { this.hist = []; $('#chat').innerHTML = ''; },
  add(role, html) { const d = document.createElement('div'); d.className = 'msg ' + role; d.innerHTML = html; $('#chat').append(d); $('#chat').scrollTop = 1e9; return d; },
  async ask() {
    const q = $('#q').value.trim(); if (!q) return; $('#q').value = '';
    this.add('user', esc(q)); const box = this.add('assistant', '<span class="muted">Thinking…</span>');
    const res = await fetch('/api/ask', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({question:q, history:this.hist, context:this.ctx})});
    const rd = res.body.getReader(), dec = new TextDecoder(); let buf = '', text = '', src = [];
    for (;;) { const {done, value} = await rd.read(); if (done) break; buf += dec.decode(value, {stream:true});
      let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line) continue; const m = JSON.parse(line);
        if (m.sources) src = m.sources; if (m.t) { text += m.t; box.innerHTML = md(text); $('#chat').scrollTop = 1e9; } } }
    if (src.length) box.innerHTML += `<div class="src">📖 ${src.map(s => `<a onclick="Coach.page('${esc(s.file)}','${esc(s.title)}')">${esc(s.title)}</a>`).join('')}</div>`;
    this.hist.push({role:'user', content:q}, {role:'assistant', content:text}); this.ctx = null;
  },
  page(file, title) { modal(`<div class="row"><b style="flex:1">${title}</b><button class="b ghost" onclick="closeModal()">Close</button></div><iframe class="help" src="/help/${file}"></iframe>`); },
  async search() {
    const q = $('#hsearch').value.trim(); if (!q) return; const r = await api('/api/help/search?q=' + encodeURIComponent(q));
    this.add('assistant', r.length ? `<b>Manual results for “${esc(q)}”</b><div class="src">${r.map(h => `<div><a onclick="Coach.page('${esc(h.file)}','${esc(h.title)}')">${esc(h.title)}</a><div class="muted">${esc(h.snippet)}…</div></div>`).join('')}</div>`
      : 'No results. Build the help index in ⚙️ Settings first.');
  },
};

// ---------------- settings ----------------
const Settings = {
  fields:[['pclink_dir', 'PCLink folder', 'Blank = auto-detect (e.g. C:\\Link G5\\PCLink G5)'], ['logs_dir', 'CSV export folder', 'Where you save Logging › Export files'],
    ['ollama_url', 'Ollama URL'], ['model', 'AI model', ''], ['can_interface', 'CAN interface', 'slcan (CANable), gs_usb, pcan, kvaser, vector'],
    ['can_channel', 'CAN channel', 'e.g. COM5 for slcan, PCAN_USBBUS1'], ['can_bitrate', 'CAN bit rate', 'Must match PCLink CAN Setup (e.g. 1000000 or 500000)'], ['can_id', 'Generic Dash CAN ID', 'PCLink default 1000']],
  async render() {
    const [s, st] = await Promise.all([api('/api/settings'), api('/api/status')]);
    $('#setform').innerHTML = this.fields.map(([k, l, ph]) => `<label>${l}</label>` + (k === 'model' && st.models
      ? `<select data-k="model"><option value="">(first installed)</option>${st.models.map(m => `<option ${m === s.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`
      : `<input data-k="${k}" value="${esc(s[k] ?? '')}" placeholder="${esc(ph || '')}">`)).join('');
    $('#helpstatus').textContent = st.help.msg;
  },
  async save() { const o = {}; document.querySelectorAll('[data-k]').forEach(i => o[i.dataset.k] = i.dataset.k.startsWith('can_') && i.dataset.k !== 'can_interface' && i.dataset.k !== 'can_channel' ? +i.value : i.value);
    await api('/api/settings', o); toast('Saved'); },
  async buildHelp() {
    await api('/api/help/build', {}); toast('Building help index…');
    const t = setInterval(async () => { const s = (await api('/api/status')).help; const el = $('#helpstatus'); if (el) el.textContent = s.msg;
      if (s.status !== 'working') { clearInterval(t); toast(s.msg); if ($('#page-garage').classList.contains('active')) Garage.render(); } }, 1500);
  },
};

Lab.bind();
Progress.load().then(async () => { await Projects.load(); Garage.render(); });
setInterval(() => Projects.poll(), 5000);

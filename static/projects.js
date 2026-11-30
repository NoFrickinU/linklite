// ===================== Projects (PCLink transfer + safety), Dyno, Fault Finder =====================
const Projects = {
  p:null, safety:null, active:'', report:null,
  async load() {
    const L = await api('/api/projects'); this.list = L; this.active = L.active;
    if (L.active) { const r = await api('/api/project?name=' + encodeURIComponent(L.active)); if (!r.none) { this.p = r.project; this.safety = r.safety; this.events(r.events); } }
    else { this.p = null; this.safety = null; }
    $('#projchip').textContent = this.p ? `📁 ${this.p.name}` : '📁 No project';
    return this.p;
  },
  async poll() { if (!this.active) return; const r = await api('/api/project?name=' + encodeURIComponent(this.active)); if (r.events?.length) { this.p = r.project; this.safety = r.safety; this.events(r.events); if ($('#page-projects').classList.contains('active')) this.render(true); } },
  events(ev) { (ev || []).forEach(e => { e.tables.forEach(t => toast(t.error ? `Couldn't import ${t.file}` : `Imported ${t.table} from PCLink`)); e.logs.forEach(l => toast(`New log ${l} ready in Log Doctor`)); }); },
  async activate(name) { await api('/api/project/activate', {name}); await this.load(); this.render(true); },
  newForm() {
    modal(`<h2>New project</h2><div class="grid" style="grid-template-columns:150px 1fr;align-items:center">
      <label>Name</label><input id="np_name" placeholder="e.g. Integra K24 turbo">
      <label>ECU</label><select id="np_ecu"><option>G4X</option><option>G5</option></select>
      <label>Engine</label><input id="np_engine" placeholder="e.g. K24A2">
      <label>Cylinders</label><input id="np_cyl" type="number" value="4">
      <label>Displacement (L)</label><input id="np_disp" type="number" step="0.1" value="2.4">
      <label>Turbo / supercharged</label><input id="np_turbo" type="checkbox" checked>
      <label>Injectors (cc/min)</label><input id="np_inj" type="number" placeholder="e.g. 1000">
      <label>Fuel</label><select id="np_fuel"><option>Pump 91</option><option>Pump 93</option><option>E85</option><option>Race fuel</option></select>
      <label>Start from tune</label><select id="np_tpl"><option value="">(none: add your own basemap later)</option></select></div>
      <p class="small muted">LinkLite makes a project folder, starter Fuel and Lambda Target tables (safe/rich estimates) and links it to PCLink's import folders.
      Ignition and Boost tables come from your own PCLink basemap: export them into the project inbox.</p>
      <button class="b" onclick="Projects.create()">Create</button> <button class="b ghost" onclick="closeModal()">Cancel</button>`);
    api('/api/tune/templates').then(t => { if (!t.error) $('#np_tpl').innerHTML += t.map(x => `<option ${/K20|Integra/.test(x) ? '' : ''}>${esc(x)}</option>`).join(''); });
  },
  async create() {
    const v = id => $('#' + id).value;
    const r = await api('/api/projects', {name:v('np_name'), ecu:v('np_ecu'), engine:{name:v('np_engine'), cyl:+v('np_cyl'), disp:+v('np_disp'),
      turbo:$('#np_turbo').checked, injectors:+v('np_inj'), fuel:v('np_fuel')}, template:v('np_tpl')});
    if (r.error) return toast(r.error);
    closeModal(); Progress.badge('project', 100, 'Project started'); await this.activate(r.name);
  },
  async open(what) { const r = await api('/api/project/open', {name:this.p.name, what}); if (r.msg) toast(r.msg); },
  async sync() { this.report = await api('/api/project/sync', {name:this.p.name}); await this.load(); this.render(true); toast('Synced to PCLink folders'); },
  async inbox() { const r = await api('/api/project/inbox', {name:this.p.name}); this.events([r]); if (!r.tables.length && !r.logs.length) toast('Inbox is empty'); await this.load(); this.render(true); },
  async manual(step, value) { await api('/api/project/manual', {name:this.p.name, step, value}); await this.load(); this.render(true); },
  async delOutput(n) { await api('/api/project/output', {name:this.p.name, output:{name:n}, delete:true}); await this.load(); this.render(true); },
  async render(noload) {
    if (!noload) await this.load();
    const L = this.list || {projects:[]};
    $('#projsel').innerHTML = `<option value="">${L.projects.length ? 'Choose a project…' : 'No projects yet'}</option>` + L.projects.map(p => `<option ${p.name === L.active ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    $('#projroot').textContent = 'Projects folder: ' + (L.root || '');
    const p = this.p;
    if (!p) { $('#projbody').innerHTML = `<div class="card"><h2>Start a project</h2><p>A project is one car/tune. LinkLite keeps its tables, outputs and safety progress, and writes them straight into PCLink's own import folders.</p><button class="b" onclick="Projects.newForm()">＋ New project</button></div>`; return; }
    const S = this.safety, U = S.unlocked;
    const tables = Object.entries(p.tables).map(([k, t]) => {
      const st = t.status !== 'ready' ? '<span class="pill">needs import</span>' : t.locked ? `<span class="pill fail" title="${esc(t.locked)}">🔒 locked</span>` : '<span class="pill pass">in PCLink folder</span>';
      return `<tr><td><b>${esc(t.title)}</b><div class="small muted">${esc(t.source || 'Export it from PCLink (table Export, save as .lte) into the inbox')}</div>${t.locked ? `<div class="small fail">${esc(t.locked)}</div>` : ''}</td>
        <td>${st}</td><td>${t.v ? `<button class="b ghost" onclick="Tables.openProject('${k}')">Edit</button>` : ''}</td></tr>`;
    }).join('');
    const outs = (p.outputs || []).map(o => `<tr><td><b>${esc(o.name)}</b><div class="small muted">${o.blocks.length} PCLink block(s) · from ${esc(o.level)}</div></td>
      <td><button class="b ghost" onclick="Projects.showOutput('${esc(o.name)}')">View</button> <button class="b ghost" onclick="Projects.delOutput('${esc(o.name)}')">Delete</button></td></tr>`).join('');
    const steps = S.steps.map((s, i) => {
      const prev = i === 0 || S.steps[i - 1].done, man = s.how.includes('manual');
      return `<div class="find ${s.done ? 'good' : prev ? 'warn' : ''}" style="${!s.done && !prev ? 'opacity:.55' : ''}">
        <b>${s.done ? '✅' : prev ? '🔓' : '🔒'} ${i + 1}. ${s.title}</b> <span class="small muted">${s.evidence ? '· ' + esc(s.evidence) : ''}</span>
        <div class="small">${s.why}</div><div class="small muted">To pass: ${s.need}</div>
        ${man ? `<label class="small"><input type="checkbox" ${s.manual_ok ? 'checked' : ''} onchange="Projects.manual('${s.id}',this.checked)"> I've done the hands-on part</label>` : ''}
        ${s.how.includes('log') && !s.done ? ` <button class="b ghost" style="padding:2px 8px" onclick="show('doctor')">Load a log</button>` : ''}
        ${s.id === 'boostnet' && !s.done ? ` <button class="b ghost" style="padding:2px 8px" onclick="Lab.open(LEVELS.find(l=>l.id==='boostsafe'));show('lab')">Play Boost Safety Net</button>` : ''}</div>`;
    }).join('');
    const rep = this.report ? `<div class="card small"><b>Last sync</b><br>${this.report.written.map(w => '✓ ' + esc(w)).join('<br>')}
      ${this.report.blocked.map(w => '<br>🔒 ' + esc(w)).join('')}${this.report.skipped.map(w => '<br>⏭ ' + esc(w)).join('')}${this.report.errors.map(w => '<br><span class="fail">✗ ' + esc(w) + '</span>').join('')}</div>` : '';
    $('#projbody').innerHTML = `
      <div class="card row"><div style="flex:1"><h2>${esc(p.name)}</h2><span class="muted small">${esc(p.ecu)} · ${esc(p.engine?.name || '')} ${p.engine?.disp || ''}L ${p.engine?.turbo ? 'turbo' : 'NA'} · ${esc(p.engine?.fuel || '')}
        · last synced ${p.synced ? new Date(p.synced * 1000).toLocaleString() : 'never'}</span></div>
        <button class="b" onclick="Projects.open('basemap')">Open in PCLink</button>
        <button class="b ghost" onclick="Projects.sync()">⇄ Sync now</button>
        <button class="b ghost" onclick="Projects.inbox()">📥 Check inbox</button>
        <button class="b ghost" onclick="Projects.open('folder')">Folder</button></div>
      <div class="card row" id="tunecard"><span class="muted small">Loading tune…</span></div>
      <div class="card small"><b>How the PCLink link works</b><ol style="margin:4px 0">
        <li><b>PCLink → LinkLite:</b> in PCLink, export a table (.lte) or a log (CSV) into this project's <a onclick="Projects.open('inbox')">inbox folder</a>. LinkLite picks it up within a few seconds.</li>
        <li><b>LinkLite → PCLink:</b> every save writes your tables to <i>PCLink\\Calibrations\\LinkLite - ${esc(p.name)}</i> (where PCLink's table Import opens), adds a <i>LinkLite</i> page to a layout in PCLink's Layouts folder, and updates the setup sheet.</li>
        <li>Basemap settings (outputs, triggers…) live in PCLink's encrypted basemap, so LinkLite can't write them. Use the setup sheet, then Store (F4).</li></ol>
        Save your basemap into the <a onclick="Projects.open('basemap')">basemap folder</a> once (File › Save As) so <b>Open in PCLink</b> opens it.</div>
      ${rep}
      <div class="grid" style="grid-template-columns:1fr 1fr">
        <div>
          <div class="card"><h3>Tables</h3><table class="t">${tables}</table></div>
          <div class="card"><h3>🧩 Features</h3><div class="small muted">Your own ECU jobs, built from logic blocks and written into the tune.</div><div id="pcimport"></div>
            <table class="t" style="margin-top:6px">${(p.features || []).map(f => `<tr><td><b>${esc(f.name)}</b><div class="small muted">${(f.circuit?.nodes || []).filter(n => n.type === 'OUT' || n.type === 'FEAT').length || 1} output(s)${f.written ? ' · written ' + new Date(f.written).toLocaleString() : ' · not written yet'}</div></td>
              <td><button class="b" onclick="Builder.open(Projects.p.features.find(x=>x.name==='${esc(f.name).replace(/'/g, "\\'")}'))">Open</button>
              <button class="b ghost" onclick="Builder.remove('${esc(f.name).replace(/'/g, "\\'")}')">Delete</button></td></tr>`).join('') || '<tr><td class="muted small">No features yet.</td></tr>'}</table>
            <button class="b" style="margin-top:6px" onclick="Builder.newForm()">＋ New feature</button>
            <button class="b ghost" style="margin-top:6px" onclick="Builder.importForm()" title="Bring functions you set up or changed in PCLink into LinkLite as editable features">⇩ From PCLink</button></div>
          <div class="card"><h3>Outputs</h3><table class="t">${outs || '<tr><td class="muted">Build a circuit in Logic Lab (sandbox or any level) and press 💾 Save to project.</td></tr>'}</table>
            <button class="b ghost" style="margin-top:6px" onclick="openSandbox()">Open sandbox</button> <a onclick="Projects.open('pclink')">Open setup sheet folder</a></div>
          <div class="card"><h3>Logs</h3>${(p.logs || []).slice(0, 8).map(l => `<div class="small">${esc(l.name)} · grade ${l.grade} (${l.score}) · peak ${l.max_map} kPa</div>`).join('') || '<span class="muted small">None yet.</span>'}</div>
        </div>
        <div class="card"><h3>🛡️ Safety unlocks</h3>
          <div class="row small" style="margin-bottom:6px">${Object.entries(U).map(([c, ok]) => `<span class="pill ${ok ? 'pass' : 'fail'}">${ok ? '🔓' : '🔒'} ${c} tables</span>`).join('')}</div>
          <div class="small muted">Each step proves something about your car before LinkLite will send riskier tables to PCLink.</div>${steps}</div>
      </div>`;
    this.tuneCard();
    Builder.autoImportCheck();
  },
  async tuneCard() {
    const el = $('#tunecard'); if (!el) return;
    const i = await api('/api/tune/info');
    el.innerHTML = i.error ? `<div style="flex:1"><b>🛠️ Tune file</b><div class="small muted">${esc(i.error)}</div></div>${await Tune.templatePicker()}` :
      `<div style="flex:1"><b>🛠️ ${esc(i.working)}</b><div class="small muted">Real PCLink tune · started from ${esc(i.original)} · firmware ${esc(i.ecu.Firmware || '?')}. LinkLite edits this file directly; the original stays untouched.</div></div>
       <button class="b" onclick="show('tune')">Edit tune</button><button class="b ghost" onclick="Tune.open()">Open in PCLink</button><button class="b ghost" onclick="Tune.info={original:'${esc(i.original)}'};Tune.changes()">Changes</button>`;
  },
  showOutput(n) {
    const o = this.p.outputs.find(o => o.name === n);
    modal(`<h2>${esc(o.name)}</h2>` + o.blocks.map(b => `<div class="card"><b>${esc(b.name)}</b><table class="t pc"><tr><td>Switch Logic</td><td>${b.logic}</td></tr>${
      b.conds.map((c, i) => `<tr><td>SW Parameter ${i + 1}</td><td>${esc(c.p)}</td></tr><tr><td>SW Cond ${i + 1}</td><td>${esc(c.op)}</td></tr><tr><td>SW Value ${i + 1}</td><td>${esc(c.v)} ${esc(c.u || '')}</td></tr>`).join('')
      }<tr><td>On Delay</td><td>${b.onDelay || 0} s</td></tr></table></div>`).join('') + '<button class="b ghost" onclick="closeModal()">Close</button>');
  },
};

Lab.saveToProject = async function () {
  if (!Projects.p) { toast('Create or pick a project first'); return show('projects'); }
  const c = this.compile(); if (c.error) return toast("Can't save yet: " + c.error);
  modal(`<h2>Save to ${esc(Projects.p.name)}</h2><p class="small">Name this output (what it controls on the car):</p>
    <input id="outname" style="width:100%" value="${esc(this.level.output.label)}"><div class="row" style="margin-top:8px">
    <button class="b" onclick="Lab.saveToProject2($('#outname').value)">Save</button><button class="b ghost" onclick="closeModal()">Cancel</button></div>`);
};
Lab.saveToProject2 = async function (name) {
  name = (name || '').trim(); if (!name) return; closeModal();
  const c = this.compile();
  await api('/api/project/output', {name:Projects.p.name, output:{name, level:this.level.title, blocks:c.blocks,
    circuit:{nodes:this.nodes.map(({ref, st, ...n}) => n), wires:this.wires}}});
  await Projects.load(); toast(`Saved “${name}” to ${Projects.p.name}. It's on the setup sheet.`);
};

// ---------------- Dyno ----------------
const Dyno = {
  info:null, stage:1, tune:null, last:null,
  rules(s) {
    const D = Progress.data.dyno || {}, L = Progress.data.levels, F = Object.values(Progress.data.faults || {}).filter(x => x === 'solved').length;
    return {1:[[true, '']], 2:[[(D[1]?.stars || 0) >= 2, 'Stage 1 with 2★ (safe)'], [!!L.boostsafe, 'Logic Lab: Boost Safety Net']],
      3:[[(D[2]?.stars || 0) >= 2, 'Stage 2 with 2★'], [F >= 3, 'Solve 3 Fault Finder cases']],
      4:[[(D[3]?.stars || 0) >= 3, 'Stage 3 with 3★'], [!!L.meth, 'Logic Lab: Water-Meth boss']]}[s];
  },
  unlocked(s) { return this.rules(s).every(r => r[0]); },
  async render() {
    if (!this.info) this.info = await api('/api/dyno/info');
    const D = Progress.data.dyno || {};
    $('#dynostages').innerHTML = '<b>Stage:</b> ' + Object.entries(this.info.stages).map(([k, v]) => {
      const ok = this.unlocked(+k), need = this.rules(+k).filter(r => !r[0]).map(r => r[1]).join(', ');
      return `<button class="b ${+k === this.stage ? '' : 'ghost'}" ${ok ? '' : 'disabled'} title="${ok ? '' : 'Unlock: ' + need}" onclick="Dyno.pick(${k})">${ok ? '' : '🔒 '}${v.name}${D[k] ? ' ' + '★'.repeat(D[k].stars) : ''}</button>`;
    }).join('') + `<span class="small muted" style="width:100%">${this.unlocked(this.stage + 1) || !this.info.stages[this.stage + 1] ? '' : '🔒 Next stage needs: ' + this.rules(this.stage + 1).filter(r => !r[0]).map(r => r[1]).join(' + ')}</span>`;
    this.loadTune(); this.table();
  },
  pick(s) { this.stage = s; this.last = null; this.render(); $('#dynoresult').innerHTML = '<p class="muted">New stage. More boost means more air: add fuel first, then expect less timing before knock.</p>'; },
  loadTune() {
    const saved = (Progress.data.dynoTune || {})[this.stage];
    this.tune = saved ? JSON.parse(JSON.stringify(saved)) : JSON.parse(JSON.stringify(this.info.default));
    const cap = this.info.stages[this.stage].boost;
    $('#dboost').max = cap; $('#dboost').value = this.tune.boost = Math.min(this.tune.boost, cap); $('#dboostv').textContent = this.tune.boost;
  },
  saveTune() { Progress.data.dynoTune = Progress.data.dynoTune || {}; Progress.data.dynoTune[this.stage] = this.tune; Progress.save(); },
  table() {
    const B = this.info.bands, row = (k, l, step) => `<tr><th>${l}</th>${B.map((_, i) => `<td><input type="number" step="${step}" value="${this.tune[k][i]}" style="width:64px" onchange="Dyno.cell('${k}',${i},+this.value)"></td>`).join('')}</tr>`;
    $('#dynotable').innerHTML = `<table class="heat"><tr><th>RPM</th>${B.map(b => `<th>${b}</th>`).join('')}</tr>${row('fuel', 'Fuel (VE %)', 0.5)}${row('ign', 'Ignition (°)', 0.5)}</table>`;
  },
  cell(k, i, v) { this.tune[k][i] = v; this.saveTune(); },
  boost(v) { this.tune.boost = +v; $('#dboostv').textContent = v; this.saveTune(); },
  reset() { (Progress.data.dynoTune = Progress.data.dynoTune || {})[this.stage] = null; this.loadTune(); this.table(); this.saveTune(); },
  apply(i, kind, amt) {
    if (kind === 'lean' || kind === 'rich') this.tune.fuel[i] = +(this.tune.fuel[i] * (1 + amt / 100)).toFixed(1);
    else this.tune.ign[i] = +(this.tune.ign[i] + amt).toFixed(1);
    this.saveTune(); this.table();
  },
  async run() {
    const r = this.last = await api('/api/dyno/pull', {tune:this.tune, stage:this.stage});
    const n = r.rpm.length; let k = 0;
    const anim = () => { k = Math.min(n, k + 3); this.draw(r, k); if (k < n) requestAnimationFrame(anim); else this.result(r); };
    $('#dynoresult').innerHTML = '<p class="muted">Pulling…</p>'; anim();
  },
  draw(r, k) {
    const c1 = $('#dpower'), c2 = $('#dlam'); [c1, c2].forEach(c => c.width = c.clientWidth);
    const X = (c, rpm) => (rpm - 1500) / 6500 * c.width;
    const g = c1.getContext('2d'), h = c1.height, maxP = Math.max(450, ...r.hp, ...r.tq);
    g.strokeStyle = '#ffffff14'; for (let x = 2000; x <= 8000; x += 1000) { g.beginPath(); g.moveTo(X(c1, x), 0); g.lineTo(X(c1, x), h); g.stroke(); g.fillStyle = '#888'; g.fillText(x, X(c1, x) + 2, h - 3); }
    const line = (ctx, c, arr, col, sc, lo, dash) => { ctx.setLineDash(dash || []); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath();
      for (let i = 0; i < k; i++) { const x = X(c, r.rpm[i]), y = c.height - (arr[i] - lo) / sc * c.height; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); ctx.setLineDash([]); };
    line(g, c1, r.tq, '#9097a3', maxP, 0); line(g, c1, r.hp, '#d97757', maxP, 0);
    const l = c2.getContext('2d'), tgt = r.map.map(m => m > 105 ? this.info.targets.boost : this.info.targets.na);
    line(l, c2, tgt, '#888', 0.7, 0.65, [5, 4]); line(l, c2, r.lam, '#d97757', 0.7, 0.65);
    for (let i = 0; i < k; i++) if (r.knock[i] > 0) { l.fillStyle = '#e5534b'; l.fillRect(X(c2, r.rpm[i]) - 2, 0, 4, 10 + r.knock[i] * 8); }
  },
  result(r) {
    const D = Progress.data.dyno = Progress.data.dyno || {}, prev = D[this.stage]?.stars || 0;
    let gained = 0;
    if (r.safe && (!D[this.stage] || r.peak_hp > D[this.stage].hp)) {
      D[this.stage] = {hp:r.peak_hp, stars:Math.max(prev, r.stars)};
      if (r.stars > prev) { gained = (r.stars - prev) * 80; Progress.data.xp += gained; }
      Progress.save();
    }
    const tips = r.tips.map(t => { const amt = t.kind === 'lean' ? +t.text.match(/about (\d+)/)[1] : t.kind === 'rich' ? -t.text.match(/about (\d+)/)[1] : t.kind === 'knock' ? -2 : 1;
      return `<div class="find ${t.kind === 'knock' || t.kind === 'lean' ? 'danger' : 'info'} small">${t.text} <button class="b ghost" style="padding:1px 8px" onclick="Dyno.apply(${t.band},'${t.kind}',${amt})">Apply</button></div>`; }).join('');
    $('#dynoresult').innerHTML = (r.blown ? `<h2 class="fail">💥 Engine blown at ${r.blown} RPM</h2><p class="small">Too lean and/or too much timing under boost. On a real car that's melted pistons or broken ring lands. Fix fuel first, then pull timing where it knocked.</p>` :
      `<h2>${r.peak_hp} hp <span class="muted" style="font-size:14px">${r.peak_tq} Nm</span></h2><div style="font-size:22px;color:#f2c14e">${r.safe ? '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) : '⚠️ unsafe run'}</div>
       <div class="small">${r.pct}% of this stage's potential · knock samples ${r.knocks} · lean-in-boost ${r.leans}${gained ? ` · +${gained} XP` : ''}</div>`) +
      `<div class="xpbar" style="margin:8px 0" title="Engine stress"><i style="width:${r.damage}%;background:${r.damage > 50 ? 'var(--danger)' : 'var(--warn)'}"></i></div><div class="small muted">Engine stress ${r.damage}%</div>
      <h3>Dyno operator says</h3>${tips || '<p class="small">Looks dialed in for this stage.</p>'}
      <button class="b ghost" onclick="Coach.open('Explain this dyno result like a tuner would, and what MBT and knock limit mean.',{topic:'ignition knock lambda',result:{hp:Dyno.last.peak_hp,knocks:Dyno.last.knocks,leans:Dyno.last.leans,blown:Dyno.last.blown,tips:Dyno.last.tips.map(t=>t.text)}})">🤖 Explain</button>`;
    this.render();
  },
};

// ---------------- Fault Finder ----------------
const Faults = {
  list:null, cur:null, tries:0, timer:null,
  async render() {
    if (!this.list) this.list = await api('/api/faults');
    const F = Progress.data.faults || {};
    $('#faultlist').innerHTML = this.list.map(f => `<div class="lvl" onclick="Faults.start('${f.id}')"><div class="n">${F[f.id] === 'solved' ? '✅ solved' : 'case'}</div><b>${f.title}</b></div>`).join('');
  },
  async start(id) {
    this.cur = this.list.find(f => f.id === id); this.tries = 0;
    await api('/api/faults/start', {id}); Live.watch();
    $('#faultcase').innerHTML = `<div class="card"><h2>🔧 ${this.cur.title}</h2><p>${this.cur.story}</p><p class="small muted">The simulator is running with the fault. Watch a few seconds of the gauges (it loops idle → cruise → boost → shift).</p>
      <div class="grid gauges" id="fgauges"></div><h3>What's wrong?</h3><div class="row" id="fopts">${this.cur.options.map((o, i) => `<button class="b ghost" onclick="Faults.answer(${i})">${o}</button>`).join('')}</div><div id="fres"></div></div>`;
    clearInterval(this.timer);
    this.timer = setInterval(() => { if (!$('#page-faults').classList.contains('active')) return; const d = Live.data;
      const el = $('#fgauges'); if (el) el.innerHTML = GAUGES.filter(g => d[g[0]] != null && !['lambda_target', 'gear', 'speed'].includes(g[0])).map(([k, l, u]) =>
        `<div class="gauge"><div class="small muted">${l}</div><div class="v">${d[k]}<small class="muted" style="font-size:13px"> ${u}</small></div></div>`).join(''); }, 250);
  },
  async answer(i) {
    this.tries++;
    const r = await api('/api/faults/answer', {id:this.cur.id, choice:i});
    if (!r.correct && this.tries < 2) { $('#fres').innerHTML = '<p class="fail">Not that. Look again: which gauge is behaving strangely, and when?</p>'; return; }
    const F = Progress.data.faults = Progress.data.faults || {}, first = F[this.cur.id] !== 'solved';
    if (r.correct && first) { F[this.cur.id] = 'solved'; const g = this.tries === 1 ? 75 : 25; Progress.data.xp += g; Progress.save(); toast(`Case solved +${g} XP`); }
    $('#fres').innerHTML = `<div class="find ${r.correct ? 'good' : 'danger'}"><b>${r.correct ? '✅ Correct' : '❌ It was: ' + this.cur.options[r.answer]}</b><br>${r.explain}</div>
      <div class="find info"><b>How to confirm it on the real car</b><br>${r.confirm}</div>
      <button class="b ghost" onclick="Coach.open('Teach me more about diagnosing this: ${this.cur.title}. ${r.explain.replace(/'/g, '')}',{topic:'${this.cur.options[r.answer]}'})">🤖 Learn more</button> <button class="b" onclick="Faults.render();window.scrollTo(0,0)">Next case</button>`;
    this.render();
  },
};

// ===================== Builder: your own features, built like the game, written into the tune =====================
const PRESETS = [
  // [friendly label, runtime caption in PCLink, unit, min, max, step, live key]
  ['Engine Speed (RPM)', 'Engine Speed', 'RPM', 0, 9000, 50, 'rpm'], ['Throttle (TPS)', 'TPS (Main)', '%', 0, 100, 1, 'tps'],
  ['Vehicle speed (driven wheels)', 'Driven Wheel Speed', 'km/h', 0, 250, 1, 'speed'], ['MAP', 'MAP', 'kPa', 0, 300, 1, 'map'],
  ['Coolant temp (ECT)', 'ECT', '°C', -20, 130, 1, 'ect'], ['Intake air temp (IAT)', 'IAT', '°C', -20, 100, 1, 'iat'],
  ['Lambda 1', 'Lambda 1', 'λ', 0.6, 1.5, 0.01, 'lambda'], ['Gear', 'Gear', '', 0, 6, 1, 'gear'],
  ['Battery voltage', 'Batt Voltage', 'V', 8, 16, 0.1, 'volts'], ['Fuel pressure', 'Fuel Pressure', 'kPa', 0, 700, 5, 'fuel_press'],
];
const FALLBACK_RID = {'Engine Speed':1000, 'TPS (Main)':1078, 'Driven Wheel Speed':1463, 'MAP':1001, 'ECT':1004, 'IAT':1011, 'Lambda 1':3040, 'Batt Voltage':1081, 'Fuel Pressure':1013};
const TEMPLATES = {
  blank:{title:'Start empty', desc:'Add your own inputs and outputs.', inputs:[], switches:[], ends:[]},
  flatshift:{title:'⚡ Flat shift', desc:'RPM, TPS, speed and clutch into Flat shift.', inputs:['Engine Speed (RPM)', 'Throttle (TPS)', 'Vehicle speed (driven wheels)'], switches:['Clutch switch'], ends:['flatshift'],
    tip:'Compare RPM &gt; 3000, TPS &gt; 80 and speed &gt; 10, plus the clutch switch, all into one AND, then into “Shift when”.'},
  launch:{title:'🚦 Launch control', desc:'Hold RPM on the line.', inputs:['Throttle (TPS)', 'Vehicle speed (driven wheels)'], switches:['Clutch switch'], ends:['launch'],
    tip:'Clutch switch AND TPS &gt; 80 AND speed &lt; 5 into “Active when”.'},
  antistall:{title:'⬆️ Anti-stall', desc:'Raise the idle when you might stall.', inputs:['Engine Speed (RPM)', 'Vehicle speed (driven wheels)'], switches:['Clutch switch'], ends:['idleup'],
    tip:'Clutch switch AND RPM &lt; 1200 AND speed &gt; 3 into “Raise idle when”.'},
  antirollback:{title:'⛰️ Anti-rollback (hill hold)', desc:'Hold the brakes with a solenoid while stopped on a hill.', inputs:['Vehicle speed (driven wheels)'], switches:['Clutch switch', 'Brake switch'], ends:['gp:Hill hold solenoid'],
    tip:'Speed &lt; 2 AND clutch pressed AND brake pressed into the output pin that drives your line-lock / hill-hold solenoid.'},
};

const Builder = {
  recipes:null, feat:null, timer:null, dis:null, free:[], finputs:null,
  async recipesGet() { return this.recipes || (this.recipes = await api('/api/features/recipes')); },
  def(key) {
    if (this.recipes[key]) return this.recipes[key];
    const path = key.slice(6), parts = path.split(' > ');
    return {title:parts.slice(-2).join(' › '), icon:'🔗', desc:path, note:'Make sure the rest of this function is set up in PCLink.',
      ports:[{id:'on', label:'Active when', role:'enable', natives:[]}], params:[]};
  },

  // ---------- digital inputs ----------
  async loadDIs() {
    const r = await api('/api/tune/dis');
    this.dis = r.error || !r.length ? [...Array(16).keys()].map(i => ({di:'DI ' + (i + 1), used_by:[], free:true, unknown:true})) : r;
  },
  diText(d) {
    if (d.unknown) return `${d.di} (digital input ${d.di.split(' ')[1]})`;
    if (d.special) return `${d.di} · ${d.function} (not for switches)`;
    if (d.used_by.length) return `${d.di} · ${d.used_by.join(', ')}`;
    return `${d.di} · free`;
  },
  diOptions(current, name) {
    const guess = !current || current === 'DI ?' ? this.guessDI(name) : current;
    return `<option value="">Not sure yet</option>` + (this.dis || []).map(d =>
      `<option value="${d.di}" ${d.special ? 'disabled' : ''} ${d.di === guess ? 'selected' : ''}>${esc(this.diText(d))}</option>`).join('');
  },
  guessDI(name) {
    const w = (name || '').toLowerCase().split(/\s+/)[0];
    const d = w && (this.dis || []).find(d => d.used_by.some(u => u.toLowerCase().startsWith(w)));
    return d ? d.di : '';
  },
  diHelp: 'Next to each pin LinkLite shows what your tune already uses it for (e.g. “DI 2 · Clutch Switch”), or “free”. A switch (clutch, brake, button, toggle) is wired to one of the ECU\'s <b>digital input</b> pins, called DI 1, DI 2 and so on. Pick the one your switch is wired to. Not sure? Check your wiring diagram or PCLink › Digital Inputs.',

  // ---------- features ----------
  async newForm() {
    if (!Projects.p) { toast('Create or pick a project first'); return show('projects'); }
    modal(`<h2>New feature</h2><p class="small muted">A feature is one job for the ECU, built from logic blocks like in the game. Add or remove inputs, logic and outputs any time; one feature can drive several outputs.</p>
      <label>Name <input id="bf_name" placeholder="e.g. Launch + anti-stall" style="width:60%"></label>
      <div class="small" style="margin-top:10px">Start from:</div>
      <div class="grid" style="grid-template-columns:repeat(3,1fr)">${Object.entries(TEMPLATES).map(([k, t]) =>
        `<label class="card" style="cursor:pointer;margin:0"><input type="radio" name="bf_tpl" value="${k}" ${k === 'blank' ? 'checked' : ''}> <b>${t.title}</b><div class="small muted">${t.desc}</div></label>`).join('')}</div>
      <div style="margin-top:10px"><button class="b" onclick="Builder.create()">Create</button> <button class="b ghost" onclick="closeModal()">Cancel</button></div>`);
  },
  async create() {
    const name = $('#bf_name').value.trim(), T = TEMPLATES[document.querySelector('[name=bf_tpl]:checked').value];
    if (!name) return toast('Give it a name');
    if ((Projects.p.features || []).some(f => f.name === name)) return toast('A feature with that name exists');
    await this.recipesGet();
    const f = {name, tip:T.tip || '', inputs:T.inputs.map((l, i) => this.presetInput(l, i)), circuit:null};
    T.switches.forEach((s, i) => f.inputs.push({id:'w' + i + Date.now().toString(36), type:'switch', label:s, param:'DI ?', rid:null, needsDI:true}));
    const ends = T.ends.map((e, i) => this.endNode(e, 1050, 160 + i * 260));
    f.circuit = {nodes:[...f.inputs.map((d, k) => ({id:'in_' + d.id, type:d.type === 'switch' ? 'SW' : 'SENS', inputId:d.id, x:30, y:30 + k * 120})), ...ends], wires:[], seq:50};
    closeModal(); await this.saveFeature(f); this.open(f);
  },
  endNode(key, x, y) {
    const id = 'e' + Date.now().toString(36) + Math.floor(Math.random() * 999);
    if (key.startsWith('gp:') || key === 'gp') return {id, type:'OUT', label:key.slice(3) || 'My output', pin:'', x, y};
    return {id, type:'FEAT', recipe:key, params:{}, x, y};
  },
  presetInput(label, i) {
    const p = PRESETS.find(x => x[0] === label);
    return {id:'s' + Date.now().toString(36) + i, type:'sensor', label:p[0], param:p[1], unit:p[2], min:p[3], max:p[4], step:p[5], value:p[3], live:p[6], rid:FALLBACK_RID[p[1]] || null};
  },
  levelFor(f) {
    return {id:'feat:' + f.name, builder:true, feature:f, world:'Builder', title:f.name, par:99,
      palette:{CMP:99, AND:99, OR:99, NOT:99, XOR:99, NAND:99, NOR:99, DELAY:99, HYST:99},
      story:'Add inputs and outputs with ＋ Input / ＋ Output, wire them through logic, then ⬇ Write to tune.',
      goal:f.tip || 'Wire your inputs through logic into one or more outputs.', why:'', tests:[],
      hint:'Every block can be removed: select it and press Delete (or its ✕). One output dot can feed many inputs.',
      inputs:f.inputs, output:{label:f.name, param:'Output'}};
  },
  async open(f) {
    await this.recipesGet(); await this.loadDIs(); this.feat = f;
    const fr = await api('/api/tune/outputs/free'); this.free = fr.error ? [] : fr;
    f.inputs.forEach(i => { if (i.type === 'switch' && i.needsDI) { const g = this.guessDI(i.label); if (g) { i.param = g; i.needsDI = false; } } });
    const L = this.levelFor(f); Lab.level = L; Lab.sel = null;
    Lab.inputs = {}; L.inputs.forEach(i => Lab.inputs[i.id] = i.type === 'switch' ? false : i.value);
    Lab.nodes = f.circuit?.nodes || []; Lab.wires = f.circuit?.wires || []; Lab.seq = f.circuit?.seq || 50;
    if (f.kind && !Lab.nodes.some(n => n.type === 'FEAT' || n.type === 'OUT')) Lab.nodes.push(this.endNode(f.kind === 'gp' ? 'gp' : f.kind, 1050, 220));   // older features
    L.inputs.forEach((d, k) => { if (!Lab.nodes.some(n => n.inputId === d.id)) Lab.nodes.push({id:'in_' + d.id, type:d.type === 'switch' ? 'SW' : 'SENS', inputId:d.id, x:30, y:30 + k * 120}); });
    Lab.nodes.forEach(n => {
      n.fixed = false;
      if (n.inputId) n.ref = L.inputs.find(i => i.id === n.inputId);
      if (n.type === 'FEAT') { n.params = n.params || {}; n.ports = this.def(n.recipe).ports; }
      if (n.type === 'OUT') { n.label = n.label || f.name; n.pin = n.pin || ''; }
    });
    $('#lvlnum').textContent = `📁 ${Projects.p.name} · Feature · saved automatically ✓`; $('#lvltitle').textContent = `🧩 ${f.name}`;
    $('#lvlstory').textContent = L.story; $('#lvlgoal').innerHTML = '🎯 ' + L.goal;
    $('#testbtn').style.display = 'none'; $('#livewrap').style.display = ''; $('#savebtn').style.display = 'none';
    Lab.info('');
    const c = this.conflicts();
    show('lab'); Lab.render();
    if (c.msgs.length || c.other.length) Lab.info('<b>⚠️ Heads up</b><br>' + [...c.msgs, ...c.other].map(esc).join('<br><br>'));
    clearInterval(Lab.tick); Lab.tick = setInterval(() => Lab.step(0.1), 100);
    Lab.nodes.filter(n => n.type === 'FEAT').forEach(n => this.loadParams(n));
  },
  async loadParams(n) {
    if (!this.def(n.recipe).params.length) return;
    const r = await api('/api/tune/feature/params?recipe=' + encodeURIComponent(n.recipe));
    n.paramDefs = r.error ? [] : r; n.paramErr = r.error; Lab.render();
  },
  save() {
    if (!this.feat) return;
    this.feat.circuit = {nodes:Lab.nodes.map(({ref, st, ports, paramDefs, paramErr, portVals, ...n}) => n), wires:Lab.wires, seq:Lab.seq};
    this.feat.inputs = Lab.level.inputs;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.saveFeature(this.feat), 600);
  },
  async saveFeature(f) { await api('/api/project/feature', {name:Projects.p.name, feature:f}); const p = Projects.p; p.features = (p.features || []).filter(x => x.name !== f.name).concat([f]); },
  async remove(name) { await api('/api/project/feature', {name:Projects.p.name, feature:{name}, delete:true}); await Projects.load(); Projects.render(true); },

  // ---------- adding inputs ----------
  addInput() {
    modal(`<h2>＋ Add an input</h2><div class="grid" style="grid-template-columns:1fr 1fr">
      <div class="card"><b>📈 Sensor (a number)</b><div class="small muted">Use a Compare block to turn it into ON/OFF.</div>
        ${PRESETS.map(p => `<div><a onclick="Builder.addSensor('${p[0]}')">${p[0]}</a></div>`).join('')}
        <div class="row" style="margin-top:6px"><input id="rtq2" placeholder="Any other ECU reading…" oninput="Builder.rtSearch(this.value)"></div><div id="rtres" class="small"></div></div>
      <div class="card"><b>🔘 Switch (ON/OFF)</b><div class="small muted">Something wired to the ECU, like a clutch switch, brake switch or button.</div>
        <label>Name <input id="swname" value="Clutch switch" oninput="$('#swdi').innerHTML=Builder.diOptions('',this.value)"></label>
        <div class="small" style="margin-top:6px">Which ECU input is it wired to?</div>
        <select id="swdi" style="width:100%">${this.diOptions('', 'Clutch switch')}</select>
        <div class="small muted" style="margin-top:4px">${this.diHelp}</div>
        <button class="b" style="margin-top:6px" onclick="Builder.addSwitch()">Add switch</button></div></div>
      <button class="b ghost" onclick="closeModal()">Close</button>`);
  },
  async rtSearch(q) {
    const r = await api('/api/tune/runtimes?q=' + encodeURIComponent(q));
    $('#rtres').innerHTML = r.error ? esc(r.error) : r.slice(0, 15).map(x => `<div><a onclick="Builder.addSensor(null,${x.id},'${esc(x.caption).replace(/'/g, '')}')">${esc(x.caption)}</a></div>`).join('');
  },
  addSensor(preset, rid, caption) {
    this.pushInput(preset ? this.presetInput(preset, Lab.level.inputs.length) :
      {id:'s' + Date.now().toString(36), type:'sensor', label:caption, param:caption, unit:'', min:0, max:1000, step:1, value:0, rid});
  },
  addSwitch() {
    const di = $('#swdi').value;
    this.pushInput({id:'w' + Date.now().toString(36), type:'switch', label:$('#swname').value || 'Switch', param:di || 'DI ?', rid:null, needsDI:!di});
  },
  pushInput(d) {
    closeModal(); Lab.level.inputs.push(d); Lab.inputs[d.id] = d.type === 'switch' ? false : d.value;
    const w = $('#boardwrap');
    Lab.nodes.push({id:'in_' + d.id, type:d.type === 'switch' ? 'SW' : 'SENS', inputId:d.id, ref:d, x:w.scrollLeft + 40, y:w.scrollTop + 60 + Math.random() * 200});
    Lab.save(); Lab.render();
  },
  setDI(id, v) { const d = Lab.level.inputs.find(i => i.id === id); d.param = v || 'DI ?'; d.needsDI = !v; d.rid = null; Lab.save(); Lab.render(); },

  // ---------- adding outputs ----------
  async addOutput() {
    const groups = {};
    Object.entries(this.recipes).forEach(([k, r]) => (groups[r.group] = groups[r.group] || []).push([k, r]));
    modal(`<h2>＋ Add an output</h2><p class="small muted">An output is what your logic controls. Add as many as you like to one feature.</p>
      <div class="card" style="cursor:pointer" onclick="Builder.pushEnd('gp')"><b>💡 Switch an output pin</b><div class="small muted">Turn a relay, light, fan, pump or solenoid on/off (anti-rollback solenoid, shift light, warning light…).</div></div>
      <div class="grid" style="grid-template-columns:1fr 1fr">${Object.entries(groups).map(([g, list]) => `<div class="card"><b>${esc(g)}</b>${list.map(([k, r]) =>
        `<div style="margin:4px 0"><a onclick="Builder.pushEnd('${k}')">${r.icon} ${esc(r.title)}</a><div class="small muted">${esc(r.desc)}</div></div>`).join('')}</div>`).join('')}</div>
      <div class="card"><b>🔗 Any other ECU function</b><div class="small muted">Every setting in your tune that can be switched by an input.</div>
        <input id="fiq" placeholder="Search, e.g. cruise, timer, table 2…" style="width:100%;margin-top:6px" oninput="Builder.fiSearch(this.value)"><div id="fires" class="small" style="max-height:220px;overflow:auto"></div></div>
      <button class="b ghost" onclick="closeModal()">Close</button>`);
    if (!this.finputs) { const r = await api('/api/tune/function_inputs'); this.finputs = r.error ? [] : r; }
    this.fiSearch('');
  },
  fiSearch(q) {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = (this.finputs || []).filter(f => w.every(x => f.path.toLowerCase().includes(x))).slice(0, 60);
    $('#fires').innerHTML = hits.map(f => `<div style="padding:2px 0"><a onclick="Builder.pushEnd('input:${esc(f.path).replace(/'/g, "\\'")}')">${esc(f.path)}</a> <span class="muted">now: ${esc(f.value || 'OFF')}</span></div>`).join('') || '<span class="muted">No tune loaded, or nothing matches.</span>';
  },
  pushEnd(key) {
    closeModal();
    const w = $('#boardwrap'), n = this.endNode(key, Math.max(900, w.scrollLeft + 900), w.scrollTop + 80 + Math.random() * 300);
    if (n.type === 'FEAT') { n.ports = this.def(key).ports; this.loadParams(n); }
    Lab.nodes.push(n); Lab.sel = n.id; Lab.save(); Lab.render();
    const c = this.conflicts();
    if (c.msgs.length || c.other.length) Lab.info('<b>⚠️ Heads up</b><br>' + [...c.msgs, ...c.other].map(esc).join('<br><br>'));
  },

  // ---------- conflicts: two blocks driving the same Link setting ----------
  keysOf(n) {
    if (n.type === 'OUT') return n.pin ? ['pin:' + n.pin] : [];
    if (n.recipe.startsWith('input:')) return [n.recipe.slice(6)];
    return this.recipes[n.recipe]?.settings || [n.recipe];
  },
  conflicts() {
    const seen = {}, dup = new Set(), msgs = [];
    this.ends().forEach(n => this.keysOf(n).forEach(k => {
      if (seen[k]) { dup.add(n.id); dup.add(seen[k].id); msgs.push(`“${this.endName(n)}” and “${this.endName(seen[k])}” both drive ${k.replace('pin:', 'output ')}. Link only has one of these, so only the last one written would count. Combine their logic into one block with an OR.`); }
      else seen[k] = n;
    }));
    const other = [];
    (Projects.p?.features || []).filter(f => f.name !== this.feat?.name).forEach(f => (f.circuit?.nodes || []).filter(n => n.type === 'OUT' || n.type === 'FEAT')
      .forEach(n => { const ks = n.type === 'OUT' ? (n.pin ? ['pin:' + n.pin] : []) : (n.recipe.startsWith('input:') ? [n.recipe.slice(6)] : this.recipes[n.recipe]?.settings || []);
        ks.forEach(k => { if (seen[k]) { dup.add(seen[k].id); other.push(`Feature “${f.name}” also drives ${k.replace('pin:', 'output ')}. Whichever is written last wins.`); } }); }));
    this.dup = dup;
    return {msgs, other};
  },
  endName(n) { return n.type === 'OUT' ? n.label : this.def(n.recipe).title; },

  // ---------- compile everything on the board ----------
  ends() { return Lab.nodes.filter(n => n.type === 'OUT' || n.type === 'FEAT'); },
  compilePorts(n) {
    const R = this.def(n.recipe), ports = {};
    R.ports.forEach((P, k) => {
      const src = Lab.src(n.id, k);
      if (!src) { if (P.optional || P.role === 'disable') { ports[P.id] = {}; return; } throw `Nothing is wired into ${R.title} › “${P.label}”`; }
      const e = Lab.norm(Lab.expr(src), false), natives = [], rest = [];
      if (e.t === 'and' || e.t === 'leaf') {
        (e.t === 'and' ? e.k : [e]).forEach(x => {
          const nat = x.t === 'leaf' && (P.natives || []).find(nv => nv.pids.includes(+x.c.pid) && nv.ops.includes(x.c.op) && !natives.some(z => z.what === nv.what));
          if (nat) natives.push({what:nat.what, value:+x.c.v}); else rest.push(x);
        });
      } else rest.push(e);
      const out = {natives};
      if (rest.length === 1 && rest[0].t === 'leaf' && rest[0].c.op === '=' && /^DI \d+$/.test(rest[0].c.p)) out.direct = rest[0].c.p;
      else if (rest.length) {
        const c = Lab.compile(rest.length === 1 ? rest[0] : {t:'and', k:rest}, `${this.feat.name} ${P.id}`);
        if (c.error) throw c.error;
        out.blocks = c.blocks;
      }
      ports[P.id] = out;
    });
    return ports;
  },
  compileAll() {
    const ends = this.ends();
    if (!ends.length) throw 'Add an output first (＋ Output)';
    return ends.map(n => {
      if (n.type === 'OUT') {
        if (!Lab.src(n.id, 0)) throw `Nothing is wired into “${n.label}”`;
        const c = Lab.compile(Lab.expr(n.id), n.label); if (c.error) throw c.error;
        return {kind:'gp', pin:n.pin, label:n.label, blocks:c.blocks, node:n.id};
      }
      return {kind:'recipe', recipe:n.recipe, ports:this.compilePorts(n), params:n.params || {}, node:n.id};
    });
  },
  checkSwitches() {
    const bad = Lab.level.inputs.filter(i => i.type === 'switch' && i.needsDI && Lab.wires.some(w => w.from === 'in_' + i.id));
    if (bad.length) throw `Pick which ECU input “${bad[0].label}” is wired to (the box under its ON/OFF button).`;
  },
  async write(force) {
    if (!Projects.p) return toast('Pick a project first');
    const c = this.conflicts();
    if (c.msgs.length) return modal(`<h2>⚠️ Two blocks drive the same thing</h2>${c.msgs.map(m => `<div class="find danger small">${esc(m)}</div>`).join('')}
      <p class="small muted">The blocks marked ⚠️ on the board are the ones clashing.</p><button class="b ghost" onclick="closeModal()">Back to the board</button>`);
    let items; try { this.checkSwitches(); items = this.compileAll(); } catch (e) { return toast(String(e)); }
    const r = await api('/api/tune/feature/write', {items, label:this.feat.name, prev:this.feat.alloc || {}, force:!!force});
    if (r.warn) return modal(`<h2>⚠️ This would replace something</h2>${r.warn.map(m => `<div class="find warn small">${esc(m)}</div>`).join('')}
      <p class="small">Write anyway, or go back and merge the logic into one feature.</p>
      <button class="b" onclick="closeModal();Builder.write(true)">Write anyway</button> <button class="b ghost" onclick="closeModal()">Back</button>`);
    if (r.error) return toast(r.error);
    if (r.need) return toast('Pick which ECU input “' + r.need[0].param + '” is (use a DI on the switch).');
    this.feat.alloc = r.alloc; this.feat.written = Date.now(); this.saveFeature(this.feat);
    const fr = await api('/api/tune/outputs/free'); this.free = fr.error ? [] : fr; Lab.render();
    modal(`<h2>✅ ${esc(this.feat.name)} written to the tune</h2>${r.notes.map(x => `<div class="small">• ${esc(x)}</div>`).join('')}
      ${r.changes.length ? '' : '<p class="small muted">No changes: the tune already matches this feature.</p>'}<table class="t" style="margin-top:8px">${r.changes.map(c => `<tr><td>${esc(c.label.replace('MotorSport > ', '').replace('Auxiliary Outputs > ', ''))}</td><td>${esc(c.was ?? 'None')}</td><td>→ <b>${esc(c.now ?? 'None')}</b></td></tr>`).join('')}</table>
      <p class="small">${[...new Set(this.ends().filter(n => n.type === 'FEAT').map(n => this.def(n.recipe).note).filter(Boolean))].map(esc).join(' ')}
      Writing again later replaces this feature's earlier settings instead of adding duplicates. Open the tune in PCLink, check these settings, Store (F4) and test it. It's untested until you have.</p>
      <button class="b" onclick="Tune.open()">Open in PCLink</button> <button class="b ghost" onclick="closeModal()">Close</button>`);
  },
};

// ---- hook the builder into the Logic Lab board ----
(() => {
  const nodeHTML = Lab.nodeHTML.bind(Lab), remove = Lab.remove.bind(Lab), save = Lab.save.bind(Lab), palette = Lab.palette.bind(Lab), open = Lab.open.bind(Lab);
  Lab.writeToTuneGP = Lab.writeToTune;
  Lab.writeToTune = function (m) { return this.level?.builder ? Builder.write() : this.writeToTuneGP(m); };
  Lab.open = function (level) { Builder.feat = null; $('#savebtn').style.display = ''; return open(level); };
  Lab.save = function () { return this.level?.builder ? Builder.save() : save(); };
  Lab.remove = function (id) {
    const n = this.nodes.find(n => n.id === id);
    if (this.level?.builder && n) {
      if (n.inputId) { this.level.inputs = this.level.inputs.filter(i => i.id !== n.inputId); Builder.feat.inputs = this.level.inputs; }
      this.nodes = this.nodes.filter(x => x !== n); this.wires = this.wires.filter(w => w.from !== id && w.to !== id);
      this.sel = null; this.save(); Builder.conflicts(); return this.render();
    }
    return remove(id);
  };
  Lab.reset = (orig => function (silent) {
    if (!this.level?.builder) return orig.call(this, silent);
    this.nodes = this.nodes.filter(n => n.inputId || n.type === 'OUT' || n.type === 'FEAT'); this.wires = []; this.save(); this.render();
  })(Lab.reset);
  Lab.palette = function () {
    palette();
    if (this.level?.builder) $('#palette').insertAdjacentHTML('afterbegin', `<div class="pal" onclick="Builder.addInput()"><b style="font-size:18px;line-height:24px">＋</b><small>Input</small></div>
      <div class="pal" onclick="Builder.addOutput()"><b style="font-size:18px;line-height:24px">＋</b><small>Output</small></div>`);
  };
  Lab.nodeHTML = function (n) {
    const X = `<span class="i" title="Remove" onclick="Lab.remove('${n.id}')">✕</span>`;
    if (n.type === 'FEAT') {
      const R = Builder.def(n.recipe), pv = n.portVals || [];
      const ports = n.ports.map((p, k) => `<div class="port in ${pv[k] ? 'on' : ''}" data-n="${n.id}" data-p="${k}" style="top:${this.portY(n, k)}px"></div>
        <div class="small" style="position:absolute;left:14px;top:${this.portY(n, k) - 2}px">${esc(p.label)}</div>`).join('');
      const params = (n.paramDefs || []).map(d => d.error ? `<div class="small fail">${esc(d.label)}: n/a in this tune</div>` :
        `<div class="row small" style="margin:3px 0"><span style="width:120px">${esc(d.label)}</span>${d.kind === 'option'
          ? `<select onchange="Lab.featParam('${n.id}','${esc(d.label)}',this.value)">${d.options.map((o, i) => `<option value="${i}" ${(n.params[d.label] ?? d.value) == i ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
          : `<input type="number" style="width:80px" value="${n.params[d.label] ?? d.value}" onchange="Lab.featParam('${n.id}','${esc(d.label)}',+this.value)"> ${esc(d.units || '')}`}</div>`).join('');
      return `<div class="node outn" data-id="${n.id}" style="width:330px;text-align:left;min-height:${60 + n.ports.length * 46}px">
        <div class="t">${Builder.dup?.has(n.id) ? '<span title="Clashes with another block" style="color:var(--warn)">⚠️</span> ' : ''}${R.icon} ${esc(R.title)}<span><span class="i" onclick="Coach.open('Explain ${esc(R.title).replace(/'/g, '')} on a Link G4X and how to set it up safely.',{topic:'${esc(R.title).replace(/'/g, '')}'})">?</span> ${X}</span></div>
        <div style="height:${n.ports.length * 46 + 6}px"></div><div class="led" style="margin:0 0 6px auto;width:26px;height:26px"></div>${params}${ports}</div>`;
    }
    if (n.type === 'OUT' && this.level?.builder) {
      const opts = [...new Set([n.pin, ...Builder.free].filter(Boolean))];
      return `<div class="node outn" data-id="${n.id}" style="width:230px;height:104px;text-align:left">
        <div class="t">${Builder.dup?.has(n.id) ? '<span style="color:var(--warn)">⚠️</span> ' : ''}💡 Output pin ${X}</div>
        <input value="${esc(n.label)}" style="width:100%;margin-top:4px" onchange="Lab.outProp('${n.id}','label',this.value)" placeholder="What it controls">
        <div class="row" style="margin-top:4px;flex-wrap:nowrap"><select style="flex:1;${n.pin ? '' : 'border-color:var(--warn)'}" onchange="Lab.outProp('${n.id}','pin',this.value)">
          <option value="">Choose pin…</option>${opts.map(o => `<option ${o === n.pin ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
          <div class="led" style="width:22px;height:22px;margin:0 0 0 6px"></div></div>
        <div class="port in" data-n="${n.id}" data-p="0" style="top:${this.portY(n, 0)}px"></div></div>`;
    }
    let h = nodeHTML(n);
    if (this.level?.builder && n.inputId) {
      const d = n.ref;
      h = h.replace(/(<div class="t">[^<]*)/, `$1 ${X}`);
      if (d.type === 'switch') h = h.replace('</button>', `</button><div class="small muted" style="margin-top:4px">ECU input <span class="i" style="cursor:pointer;color:var(--info)" onclick="Lab.info(Builder.diHelp)">?</span></div>
        <select class="small" style="width:100%;${d.needsDI ? 'border-color:var(--warn)' : ''}" onchange="Builder.setDI('${d.id}',this.value)">${Builder.diOptions(d.needsDI ? '' : d.param, d.needsDI ? '' : d.label)}</select>`).replace('style="width:150px"', 'style="width:230px"');
    }
    return h;
  };
  Lab.outProp = function (id, k, v) { const n = this.nodes.find(n => n.id === id); n[k] = v; this.save(); if (k === 'pin') { Builder.conflicts(); this.render(); } };
  Lab.featParam = function (id, label, v) { const n = this.nodes.find(n => n.id === id); n.params[label] = v; this.save(); };
  const showPC = Lab.showPCLink.bind(Lab);
  Lab.showPCLink = function () {
    if (!this.level?.builder) return showPC();
    let items; try { Builder.checkSwitches(); items = Builder.compileAll(); } catch (e) { return toast(String(e)); }
    modal(`<h2>📋 What ⬇ Write to tune will set</h2>` + items.map(it => {
      if (it.kind === 'gp') return `<div class="card small"><b>💡 ${esc(it.label)}</b> → ${esc(it.pin || 'choose a pin')}<br>${it.blocks.length} GP Output${it.blocks.length > 1 ? 's' : ''}: ${it.blocks.map(b => esc(b.logic)).join(', ')}</div>`;
      const R = Builder.def(it.recipe);
      return `<div class="card small"><b>${R.icon} ${esc(R.title)}</b>` + R.ports.map(P => { const d = it.ports[P.id] || {};
        return `<div>${esc(P.label)}: ${[...(d.natives || []).map(n => `${esc(n.what)} = ${n.value}`), d.direct ? 'input ' + esc(d.direct) : '', d.blocks ? 'logic on a free Virtual Aux' : ''].filter(Boolean).join(' · ') || '<span class="muted">nothing wired (off)</span>'}</div>`; }).join('') + '</div>';
    }).join('') + `<button class="b" onclick="closeModal();Builder.write()">⬇ Write to tune</button> <button class="b ghost" onclick="closeModal()">Close</button>`);
  };
})();

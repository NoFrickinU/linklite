// ===================== Logic Lab: gates, board, simulation, tests, PCLink compiler =====================
const GATE_SVG = {
  AND:'M8 6 H40 A22 22 0 0 1 40 50 H8 Z',
  OR:'M6 6 Q30 6 62 28 Q30 50 6 50 Q20 28 6 6 Z',
  NOR:'M6 6 Q30 6 58 28 Q30 50 6 50 Q20 28 6 6 Z',
  XOR:'M14 6 Q36 6 64 28 Q36 50 14 50 Q28 28 14 6 Z M6 6 Q20 28 6 50',
  NAND:'M8 6 H36 A22 22 0 0 1 36 50 H8 Z',
  NOT:'M10 8 L52 28 L10 48 Z',
};
const BUBBLE = {NAND:[62,28], NOR:[62,28], NOT:[56,28]};
const GATES = {
  CMP:  {name:'Compare', ins:1, info:'Turns a number into ON/OFF by comparing it with a value you choose, e.g. RPM &gt; 7000.<br><b>PCLink:</b> one condition: <i>SW Parameter</i>, <i>SW Cond</i> (&lt; &gt; = &lt;= &gt;= /=) and the value.'},
  AND:  {name:'AND', ins:3, svg:1, info:'ON only when <b>all</b> connected inputs are ON (up to 3).<br><b>PCLink:</b> Switch Logic “Cond 1 AND 2 (AND 3)”.<table class="t"><tr><th>A</th><th>B</th><th>Out</th></tr><tr><td>0</td><td>0</td><td>0</td></tr><tr><td>0</td><td>1</td><td>0</td></tr><tr><td>1</td><td>1</td><td>1</td></tr></table>'},
  OR:   {name:'OR', ins:3, svg:1, info:'ON when <b>any</b> connected input is ON.<br><b>PCLink:</b> “Cond 1 OR 2 (OR 3)”.<table class="t"><tr><th>A</th><th>B</th><th>Out</th></tr><tr><td>0</td><td>0</td><td>0</td></tr><tr><td>0</td><td>1</td><td>1</td></tr><tr><td>1</td><td>1</td><td>1</td></tr></table>'},
  NOT:  {name:'NOT', ins:1, svg:1, info:'Flips ON↔OFF.<br><b>PCLink:</b> no NOT block; flip the condition instead (&gt; becomes &lt;=, = becomes /=). LinkLite does this for you.'},
  XOR:  {name:'XOR', ins:2, svg:1, info:'ON when <b>exactly one</b> input is ON (they disagree).<br><b>PCLink:</b> no direct option; built from two Virtual Auxiliaries.'},
  NAND: {name:'NAND', ins:3, svg:1, info:'NOT-AND: OFF only when all inputs are ON.<br><b>PCLink:</b> becomes OR of flipped conditions.'},
  NOR:  {name:'NOR', ins:3, svg:1, info:'NOT-OR: ON only when <b>none</b> of the inputs are ON. Great for “all clear” safety checks.<br><b>PCLink:</b> becomes AND of flipped conditions.'},
  DELAY:{name:'Delay', ins:1, info:'Input must stay ON for N seconds before the output turns ON. Turns OFF right away.<br><b>PCLink:</b> the output\'s <i>On Delay</i>.'},
  HYST: {name:'Hysteresis', ins:1, info:'Memory: turns ON above one value and stays ON until below a lower value. Stops relays chattering.<br><b>PCLink:</b> the output checks its own status: “Cond (1 AND 2) OR 3”.'},
};
const OPS = ['>', '<', '>=', '<=', '=', '/='];
const INV = {'>':'<=', '<':'>=', '>=':'<', '<=':'>', '=':'/=', '/=':'='};
const cmp = (a, op, b) => ({'>':a>b, '<':a<b, '>=':a>=b, '<=':a<=b, '=':Math.abs(a-b)<1e-9, '/=':Math.abs(a-b)>=1e-9})[op];

const Lab = {
  level:null, nodes:[], wires:[], vals:{}, inputs:{}, sel:null, seq:0, drag:null, tick:null,

  open(level) {
    this.level = level; this.sel = null;
    const saved = (window.Progress?.data.circuits || {})[level.id];
    this.inputs = {}; level.inputs.forEach(i => this.inputs[i.id] = i.type === 'switch' ? false : i.value);
    if (saved) { this.nodes = saved.nodes; this.wires = saved.wires; this.seq = saved.seq; this.nodes.forEach(n => { const d = this.def(n); if (d) n.ref = d; }); }
    else this.reset(true);
    const idx = LEVELS.indexOf(level);
    $('#lvlnum').textContent = level.id === 'sandbox' ? 'Free Build' : `${level.world} · Level ${idx + 1}`;
    $('#lvltitle').textContent = level.title;
    $('#lvlstory').textContent = level.story;
    $('#lvlgoal').innerHTML = '🎯 ' + level.goal;
    $('#testbtn').style.display = level.tests.length ? '' : 'none';
    $('#livewrap').style.display = level.inputs.some(i => i.live) ? '' : 'none';
    this.info(level.why ? `<b>Why it matters</b><br>${level.why}` : '');
    this.render();
    clearInterval(this.tick);
    this.tick = setInterval(() => this.step(0.1), 100);
  },
  def(n) { return this.level.inputs.find(i => i.id === n.inputId); },

  reset(silent) {
    const L = this.level, ins = L.inputs;
    this.nodes = ins.map((d, k) => ({id:'in_' + d.id, type:d.type === 'switch' ? 'SW' : 'SENS', inputId:d.id, ref:d, fixed:true,
      x:30, y:30 + k * (ins.length > 5 ? 106 : 120)}));
    this.nodes.push({id:'out', type:'OUT', fixed:true, x:1180, y:300});
    this.wires = []; this.seq = 1;
    if (!silent) { this.save(); this.render(); }
  },

  // ---------- simulation ----------
  src(id, port) { const w = this.wires.find(w => w.to === id && w.port === port); return w ? w.from : null; },
  evaluate(inputs, dt) {
    const memo = {}, visiting = new Set();
    const val = id => {
      if (id == null) return null;
      if (id in memo) return memo[id];
      if (visiting.has(id)) return false;
      visiting.add(id);
      const n = this.nodes.find(n => n.id === id); let v = null;
      const b = p => { const x = val(this.src(id, p)); return x == null ? null : !!x; };
      const conn = k => [...Array(k).keys()].map(b).filter(x => x !== null);
      switch (n.type) {
        case 'SENS': v = +inputs[n.inputId]; break;
        case 'SW': v = !!inputs[n.inputId]; break;
        case 'CMP': { const x = val(this.src(id, 0)); v = x == null ? false : cmp(+x, n.op, +n.v); break; }
        case 'AND': { const a = conn(3); v = a.length > 0 && a.every(Boolean); break; }
        case 'OR': v = conn(3).some(Boolean); break;
        case 'NAND': { const a = conn(3); v = !(a.length > 0 && a.every(Boolean)); break; }
        case 'NOR': v = !conn(3).some(Boolean); break;
        case 'XOR': { const a = conn(2); v = a.filter(Boolean).length === 1; break; }
        case 'NOT': { const a = b(0); v = a === null ? false : !a; break; }
        case 'DELAY': { const a = !!b(0); n.st = n.st || {t:0}; n.st.t = a ? n.st.t + dt : 0; v = a && n.st.t >= n.s - 1e-6; break; }
        case 'HYST': { const x = val(this.src(id, 0)); n.st = n.st || {on:false};
          if (x != null) n.st.on = n.st.on ? +x > +n.off : +x > +n.on; v = n.st.on; break; }
        case 'OUT': v = !!b(0); break;
        case 'FEAT': { n.portVals = n.ports.map((_, k) => b(k)); v = n.ports.every((p, k) => p.role === 'disable' ? !n.portVals[k] : (p.optional && n.portVals[k] === null) || !!n.portVals[k]); break; }
      }
      visiting.delete(id); memo[id] = v; return v;
    };
    this.nodes.forEach(n => val(n.id));
    return memo;
  },
  step(dt) {
    if (!$('#page-lab').classList.contains('active')) return;
    if ($('#livefeed').checked && window.Live?.data) {
      this.level.inputs.forEach(i => { if (i.live && Live.data[i.live] != null) this.inputs[i.id] = Live.data[i.live]; });
      this.syncInputs();
    }
    this.vals = this.evaluate(this.inputs, dt); this.paint();
  },
  resetState() { this.nodes.forEach(n => delete n.st); },

  // ---------- tests ----------
  runTests() {
    const res = this.level.tests.map(tc => {
      this.resetState();
      const ins = {}; this.level.inputs.forEach(i => ins[i.id] = i.type === 'switch' ? false : i.value);
      const steps = tc.steps.map(s => {
        Object.assign(ins, s.set);
        let out = this.evaluate(ins, 0).out;
        for (let t = 0; t < (s.hold || 0) - 1e-9; t += 0.1) out = this.evaluate(ins, 0.1).out;
        return {set:{...s.set}, hold:s.hold, expect:s.expect, got:!!out, ok:!!out === s.expect};
      });
      return {name:tc.name, steps, ok:steps.every(s => s.ok)};
    });
    this.resetState();
    return res;
  },
  gatesUsed() { return this.nodes.filter(n => !n.fixed).length; },
  test() {
    const res = this.runTests(), allOk = res.every(r => r.ok), L = this.level;
    const lbl = id => (L.inputs.find(i => i.id === id) || {}).label || id;
    const fmt = s => Object.entries(s.set).map(([k, v]) => `${lbl(k)} = ${typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : v}`).join(', ') + (s.hold ? ` for ${s.hold}s` : '');
    let h = `<h2>${allOk ? '✅ Level complete!' : '❌ Not quite'}</h2><table class="t"><tr><th>Test</th><th>Inputs</th><th>Expected</th><th>Got</th></tr>`;
    res.forEach(r => r.steps.forEach((s, i) => h += `<tr><td>${i ? '' : r.name}</td><td>${fmt(s)}</td><td>${s.expect ? 'ON' : 'OFF'}</td><td class="${s.ok ? 'pass' : 'fail'}">${s.got ? 'ON' : 'OFF'} ${s.ok ? '✓' : '✗'}</td></tr>`));
    h += '</table>';
    if (allOk) {
      const used = this.gatesUsed(), stars = used <= L.par ? 3 : used <= L.par + 1 ? 2 : 1;
      const gained = Progress.complete(L.id, stars);
      h += `<p style="font-size:22px;color:#f2c14e">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</p>
        <p>${used} block${used === 1 ? '' : 's'} used (par ${L.par}). ${gained ? `+${gained} XP` : ''}${stars < 3 ? ' Can you do it with fewer?' : ''}</p>
        <h3>Now do it for real in PCLink</h3>${this.pclinkHTML()}`;
      const nxt = LEVELS[LEVELS.indexOf(L) + 1];
      h += `<div class="row" style="margin-top:10px">${nxt ? `<button class="b" onclick="closeModal();Lab.open(LEVELS[${LEVELS.indexOf(L) + 1}])">Next level →</button>` : ''}<button class="b ghost" onclick="closeModal()">Stay</button></div>`;
    } else h += `<p class="muted">Tip: change the inputs on the board by hand to see where it goes wrong, or press 💡 Hint.</p><button class="b ghost" onclick="closeModal()">Back to the board</button>`;
    modal(h);
  },
  hint() { this.info(`<b>💡 Hint</b><br>${this.level.hint}`); },
  askCoach() {
    const c = this.compile();
    Coach.open(`I'm on the LinkLite level "${this.level.title}". Explain what this circuit does on a real car and how to set it up in PCLink.`,
      {topic:'general purpose output auxiliary switch logic condition', level:this.level.title, goal:this.level.goal.replace(/<[^>]+>/g, ''), pclink:c.blocks || c.error});
  },

  // ---------- compiler: circuit -> PCLink GP Output settings ----------
  expr(id) {
    const n = this.nodes.find(n => n.id === id); if (!n) return null;
    const k = p => this.expr(this.src(id, p));
    const kids = cnt => [...Array(cnt).keys()].map(p => this.src(id, p)).filter(x => x).map(x => this.expr(x));
    const need = e => { if (!e) throw n.type === 'OUT' ? 'Nothing is wired to the output yet' : `A ${GATES[n.type].name} block has an empty input`; return e; };
    switch (n.type) {
      case 'SW': return {t:'leaf', c:{p:n.ref.param, op:'=', v:'On', pid:n.ref.rid}};
      case 'SENS': throw `${n.ref.label} is a number: run it through a Compare first`;
      case 'CMP': { const s = this.root(this.src(id, 0)); if (!s) throw 'A Compare has nothing plugged in';
        return {t:'leaf', c:{p:s.ref.param, op:n.op, v:n.v, u:s.ref.unit, pid:s.ref.rid}}; }
      case 'AND': case 'OR': case 'NAND': case 'NOR': {
        const a = kids(3); if (!a.length) throw `“${n.type}” has nothing plugged in`;
        const core = a.length === 1 ? a[0] : {t:n.type.includes('AND') ? 'and' : 'or', k:a};
        return n.type.startsWith('N') ? {t:'not', k:[core]} : core; }
      case 'XOR': { const a = need(k(0)), b = need(k(1));
        return {t:'or', k:[{t:'and', k:[a, {t:'not', k:[b]}]}, {t:'and', k:[{t:'not', k:[a]}, b]}]}; }
      case 'NOT': return {t:'not', k:[need(k(0))]};
      case 'DELAY': return {t:'delay', s:+n.s, k:[need(k(0))]};
      case 'HYST': { const s = this.root(this.src(id, 0)); if (!s || s.type !== 'SENS') throw 'Hysteresis needs a sensor';
        return {t:'hyst', p:s.ref.param, on:n.on, off:n.off, u:s.ref.unit}; }
      case 'OUT': return need(k(0));
      case 'FEAT': throw 'This is a feature block: use ⬇ Write to tune';
    }
  },
  norm(e, neg) {
    if (e.t === 'leaf') return neg ? {t:'leaf', c:{...e.c, op:INV[e.c.op]}} : e;
    if (e.t === 'not') return this.norm(e.k[0], !neg);
    if (e.t === 'and' || e.t === 'or') {
      const t = neg ? (e.t === 'and' ? 'or' : 'and') : e.t, k = [];
      e.k.map(x => this.norm(x, neg)).forEach(x => x.t === t ? k.push(...x.k) : k.push(x));
      return {t, k};
    }
    const inner = e.t === 'delay' ? {...e, k:[this.norm(e.k[0], false)]} : e;
    return neg ? {t:'inv', k:[inner]} : inner;
  },
  compile(rootExpr, finalName) {
    try {
      const blocks = [], outName = finalName || `${this.level.output.param} (${this.level.output.label})`;
      let aux = 0;
      const asCond = e => {
        if (e.t === 'leaf') return e.c;
        if (e.t === 'inv') { const b = emit(e.k[0], `Virtual Aux ${++aux}`); return {p:`${b.name} Status`, op:'=', v:'Inactive'}; }
        const b = emit(e, `Virtual Aux ${++aux}`); return {p:`${b.name} Status`, op:'=', v:'Active'};
      };
      const emit = (e, name) => {
        const b = {name, logic:'Cond 1 ONLY', conds:[], onDelay:0};
        if (e.t === 'delay') { const inner = emit(e.k[0], name); blocks.splice(blocks.indexOf(inner), 1); inner.onDelay += e.s; blocks.push(inner); return inner; }
        if (e.t === 'hyst') { b.logic = 'Cond (1 AND 2) OR 3'; b.conds = [{p:e.p, op:'>', v:e.off, u:e.u}, {p:`${name} Status`, op:'=', v:'Active'}, {p:e.p, op:'>', v:e.on, u:e.u}];
          b.note = `On above ${e.on}, stays on until ${e.off} or lower (the output watches its own status).`; }
        else if (e.t === 'leaf' || e.t === 'inv') b.conds = [asCond(e)];
        else {
          const OP = e.t.toUpperCase(), other = e.t === 'and' ? 'or' : 'and';
          let k = e.k;
          const mix = k.length === 2 && k.findIndex(x => x.t === other && x.k.length === 2 && x.k.every(y => y.t === 'leaf'));
          if (mix !== false && mix >= 0) {
            const sub = k[mix], rest = k[1 - mix];
            b.logic = OP === 'OR' ? 'Cond (1 AND 2) OR 3' : 'Cond (1 OR 2) AND 3';
            b.conds = [sub.k[0].c, sub.k[1].c, asCond(rest)];
          } else {
            if (k.length > 3) k = [k[0], k[1], {t:e.t, k:k.slice(2)}];
            b.conds = k.map(asCond);
            b.logic = k.length === 1 ? 'Cond 1 ONLY' : `Cond 1 ${OP} 2` + (k.length === 3 ? ` ${OP} 3` : '');
          }
        }
        blocks.push(b); return b;
      };
      emit(this.norm(rootExpr || this.expr('out'), false), outName);
      return {blocks};
    } catch (err) { return {error:String(err)}; }
  },
  pclinkHTML() {
    const c = this.compile();
    if (c.error) return `<p class="fail">Can't build PCLink settings yet: ${c.error}.</p>`;
    let h = `<p class="small">In PCLink, open <i>Auxiliary Outputs</i>, choose the output (or a spare <i>Virtual Auxiliary</i> for the helper blocks), set its function to <b>General Purpose Output</b> and enter these settings. ${c.blocks.length > 1 ? 'Set up the Virtual Auxes first.' : ''} Press <b>F4</b> to store.</p>`;
    c.blocks.forEach(b => {
      h += `<div class="card"><b>${b.name}</b>${b.note ? `<div class="small muted">${b.note}</div>` : ''}<table class="t pc"><tr><td>Switch Logic</td><td>${b.logic}</td></tr>`;
      b.conds.forEach((x, i) => h += `<tr><td>SW Parameter ${i + 1}</td><td>${x.p}</td></tr><tr><td>SW Cond ${i + 1}</td><td>${x.op.replace('<', '&lt;').replace('>', '&gt;')}</td></tr><tr><td>SW Value ${i + 1}</td><td>${x.v}${x.u ? ' ' + x.u : ''}</td></tr>`);
      h += `<tr><td>On Delay</td><td>${b.onDelay ? b.onDelay + ' s' : '0 s'}</td></tr></table></div>`;
    });
    return h + '<p class="small muted">Sensor and input names can differ slightly on your ECU (e.g. which DI your clutch switch is on). Pick the matching runtime in PCLink.</p>';
  },
  showPCLink() { modal(`<h2>📋 PCLink setup</h2>${this.pclinkHTML()}<button class="b ghost" onclick="closeModal()">Close</button>`); },

  // ---------- board UI ----------
  info(html) { $('#infobox').innerHTML = html ? `<div class="card small">${html}<div style="text-align:right"><a onclick="Lab.info('')">close</a></div></div>` : ''; },
  palette() {
    const P = this.level.palette, used = t => this.nodes.filter(n => n.type === t).length;
    $('#palette').innerHTML = Object.keys(P).map(t => {
      const left = P[t] - used(t), name = GATES[t].name;
      const icon = GATES[t].svg ? this.gateSVG(t, 34, 24) : `<b style="font-size:12px;line-height:24px">${t === 'CMP' ? 'A &gt; B' : t === 'DELAY' ? '⏱' : '↕'}</b>`;
      return `<div class="pal ${left <= 0 ? 'empty' : ''}" onclick="Lab.add('${t}')" onmouseenter="Lab.info(GATES['${t}'].info)">${icon}<small>${name} ×${P[t] > 50 ? '∞' : left}</small></div>`;
    }).join('') + `<span class="muted small" style="margin-left:auto">Drag from a ● output to a ● input to wire. One output can feed as many inputs as you like. Click a wire to delete it. Select a block + Delete to remove it.</span>`;
  },
  gateSVG(t, w = 74, h = 56) {
    const bub = BUBBLE[t] ? `<circle cx="${BUBBLE[t][0]}" cy="${BUBBLE[t][1]}" r="5" fill="#fff" stroke="#000" stroke-width="2"/>` : '';
    return `<svg width="${w}" height="${h}" viewBox="0 0 70 56"><path d="${GATE_SVG[t]}" fill="#f4f4f6" stroke="#111" stroke-width="2.5"/>${bub}</svg>`;
  },
  add(t) {
    const P = this.level.palette;
    if (this.nodes.filter(n => n.type === t).length >= P[t]) return toast('None of those left for this level.');
    const wrap = $('#boardwrap'), n = {id:'n' + this.seq++, type:t, x:wrap.scrollLeft + 420 + Math.random() * 200, y:wrap.scrollTop + 120 + Math.random() * 300};
    if (t === 'CMP') Object.assign(n, {op:'>', v:0});
    if (t === 'DELAY') n.s = 1;
    if (t === 'HYST') Object.assign(n, {on:4000, off:2000});
    this.nodes.push(n); this.sel = n.id; this.save(); this.render(); this.info(GATES[t].info);
  },
  remove(id) {
    const n = this.nodes.find(n => n.id === id); if (!n || n.fixed) return;
    this.nodes = this.nodes.filter(x => x !== n); this.wires = this.wires.filter(w => w.from !== id && w.to !== id);
    this.sel = null; this.save(); this.render();
  },
  ins(n) { return n.type === 'OUT' ? 1 : n.type === 'FEAT' ? n.ports.length : (GATES[n.type]?.ins || 0); },
  connect(from, to, port, fp) {
    const a = this.nodes.find(n => n.id === from), b = this.nodes.find(n => n.id === to);
    if (from === to) return;
    const numIn = b.type === 'CMP' || b.type === 'HYST', r = this.root(from), isNum = r?.type === 'SENS';
    if (r) {
      if (numIn && !isNum) return toast(`${GATES[b.type].name} needs a sensor (a number) plugged in.`);
      if (!numIn && isNum) return toast(`${r.ref.label} is a number. Put a Compare in between to turn it into ON/OFF.`);
    }
    this.wires = this.wires.filter(w => !(w.to === to && w.port === port));
    this.wires.push({from, to, port, fp:fp || 0}); this.save(); this.render();
  },
  root(id) { return this.nodes.find(x => x.id === id) || null; },
  save() { Progress.saveCircuit(this.level.id, {nodes:this.nodes.map(({ref, st, ...n}) => n), wires:this.wires, seq:this.seq}); },

  nodeHTML(n) {
    const I = (k, cls = 'in') => `<div class="port ${cls}" data-n="${n.id}" data-p="${k}" style="top:${this.portY(n, k)}px"></div>`;
    let h = '', ins = '';
    for (let k = 0; k < this.ins(n); k++) ins += I(k);
    const out = n.type === 'OUT' || n.type === 'FEAT' ? '' : `<div class="port out" data-n="${n.id}" data-p="out" data-fp="0" style="top:${this.portY(n, 'out')}px"></div>`;
    if (n.type === 'SENS') { const d = n.ref;
      h = `<div class="node sensor" data-id="${n.id}"><div class="t">${d.label}<span class="i" onclick="Coach.open('What is ${d.label} on a Link ECU and what values are normal?',{topic:'${d.param}'})">?</span></div>
        <div class="v"><span data-val="${n.id}"></span> <small class="muted">${d.unit}</small></div>
        <input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${this.inputs[d.id]}" oninput="Lab.setInput('${d.id}',+this.value)"></div>`;
    } else if (n.type === 'SW') { const d = n.ref;
      h = `<div class="node switch" data-id="${n.id}" style="width:150px"><div class="t">${d.label}</div><button data-sw="${d.id}" onclick="Lab.setInput('${d.id}',!Lab.inputs['${d.id}'])">OFF</button></div>`;
    } else if (n.type === 'OUT') { const o = this.level.output;
      h = `<div class="node outn" data-id="out"><div class="t">${o.param}</div><div class="led"></div><b>${o.label}</b></div>`;
    } else if (n.type === 'CMP') {
      h = `<div class="node cmp" data-id="${n.id}"><div class="t">Compare<span class="i" onclick="Lab.info(GATES.CMP.info)">i</span></div>
        <div class="row"><span class="small muted">in</span><select onchange="Lab.prop('${n.id}','op',this.value)">${OPS.map(o => `<option ${o === n.op ? 'selected' : ''}>${o}</option>`).join('')}</select>
        <input type="number" value="${n.v}" onchange="Lab.prop('${n.id}','v',+this.value)"></div></div>`;
    } else if (n.type === 'DELAY') {
      h = `<div class="node prm" data-id="${n.id}"><div class="t">⏱ Delay<span class="i" onclick="Lab.info(GATES.DELAY.info)">i</span></div>
        <div class="row"><input type="number" step="0.1" min="0" value="${n.s}" onchange="Lab.prop('${n.id}','s',+this.value)"><span class="small">s</span></div></div>`;
    } else if (n.type === 'HYST') {
      h = `<div class="node prm" data-id="${n.id}"><div class="t">↕ Hysteresis<span class="i" onclick="Lab.info(GATES.HYST.info)">i</span></div>
        <div class="row"><span class="small">On &gt;</span><input type="number" value="${n.on}" onchange="Lab.prop('${n.id}','on',+this.value)"></div>
        <div class="row"><span class="small">Off ≤</span><input type="number" value="${n.off}" onchange="Lab.prop('${n.id}','off',+this.value)"></div></div>`;
    } else {
      h = `<div class="node gate" data-id="${n.id}"><div class="lbl">${GATES[n.type].name} <span class="i" style="color:var(--info);cursor:pointer" onclick="Lab.info(GATES['${n.type}'].info)">i</span></div><div class="t" style="display:block">${this.gateSVG(n.type)}</div></div>`;
    }
    return h.replace(/<\/div>$/, ins + out + '</div>');
  },
  portY(n, k) {
    if (n.type === 'FEAT') return 52 + k * 46;
    const H = {SENS:96, SW:62, OUT:104, CMP:62, DELAY:62, HYST:88}[n.type] || 56;
    if (k === 'out') return H / 2 - 7;
    const c = this.ins(n); return c === 1 ? H / 2 - 7 : 4 + k * ((H - 22) / (c - 1));
  },
  migrate() {   // older circuits may contain Splitter blocks: replace them with direct wires
    let sp;
    while ((sp = this.nodes.find(n => n.type === 'SPLIT'))) {
      const inW = this.wires.find(w => w.to === sp.id);
      this.wires = this.wires.filter(w => w.to !== sp.id).map(w => w.from === sp.id ? (inW ? {...w, from:inW.from, fp:inW.fp || 0} : null) : w).filter(Boolean);
      this.nodes = this.nodes.filter(n => n !== sp);
    }
  },
  render() {
    this.migrate();
    const board = $('#board');
    board.querySelectorAll('.node').forEach(e => e.remove());
    this.nodes.forEach(n => {
      board.insertAdjacentHTML('beforeend', this.nodeHTML(n));
      const el = board.lastElementChild; el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      if (this.sel === n.id) el.classList.add('sel');
    });
    this.palette(); this.syncInputs(); this.step(0);
  },
  syncInputs() {
    this.level.inputs.forEach(d => {
      const v = this.inputs[d.id];
      const s = $(`[data-val="in_${d.id}"]`); if (s) s.textContent = +(+v).toFixed(2);
      const r = $(`[data-id="in_${d.id}"] input[type=range]`); if (r && document.activeElement !== r) r.value = v;
      const b = $(`[data-sw="${d.id}"]`); if (b) { b.textContent = v ? 'ON' : 'OFF'; b.classList.toggle('on', !!v); }
    });
  },
  setInput(id, v) { this.inputs[id] = v; this.syncInputs(); this.step(0); },
  prop(id, k, v) { const n = this.nodes.find(n => n.id === id); n[k] = v; this.save(); this.step(0); },
  portXY(id, p, fp) {
    const el = $(`.port[data-n="${id}"][data-p="${p}"]${p === 'out' ? `[data-fp="${fp || 0}"]` : ''}`) || $(`.port[data-n="${id}"][data-p="${p}"]`); if (!el) return [0, 0];
    const r = el.getBoundingClientRect(), b = $('#board').getBoundingClientRect();
    return [r.left - b.left + 7, r.top - b.top + 7];
  },
  curve([x1, y1], [x2, y2]) { const d = Math.max(40, Math.abs(x2 - x1) / 2); return `M${x1} ${y1} C${x1 + d} ${y1} ${x2 - d} ${y2} ${x2} ${y2}`; },
  paint() {
    const svg = $('#wires'); if (!svg) return;
    svg.innerHTML = this.wires.map((w, i) => {
      const v = this.vals[w.from], cls = typeof v === 'number' ? 'num' : v ? 'on' : '';
      return `<path class="${cls}" data-w="${i}" d="${this.curve(this.portXY(w.from, 'out', w.fp), this.portXY(w.to, w.port))}"/>`;
    }).join('') + (this.drag?.wire ? `<path class="temp" d="${this.curve(this.drag.a, this.drag.b)}"/>` : '');
    this.nodes.forEach(n => {
      const v = this.vals[n.id], el = $(`.node[data-id="${n.id}"]`); if (!el) return;
      el.classList.toggle('on', v === true && n.type !== 'SENS');
      el.querySelectorAll('.port.out').forEach(p => p.classList.toggle('on', v === true));
      if (n.type === 'SENS') { const s = $(`[data-val="${n.id}"]`); if (s) s.textContent = +(+v).toFixed(2); }
    });
  },
  bind() {
    const board = $('#board'), pos = e => { const b = board.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    board.addEventListener('pointerdown', e => {
      const port = e.target.closest('.port'), t = e.target.closest('.t'), node = e.target.closest('.node'), wire = e.target.closest('path[data-w]');
      if (wire) { this.wires.splice(+wire.dataset.w, 1); this.save(); this.step(0); return; }
      if (port && port.dataset.p === 'out') { const fp = +port.dataset.fp || 0, a = this.portXY(port.dataset.n, 'out', fp); this.drag = {wire:true, from:port.dataset.n, fp, a, b:a}; e.preventDefault(); return; }
      if (node) {
        this.sel = node.dataset.id; board.querySelectorAll('.node').forEach(x => x.classList.toggle('sel', x === node));
        if (t || node.classList.contains('gate') && !e.target.closest('.i')) {
          const n = this.nodes.find(n => n.id === node.dataset.id), [x, y] = pos(e);
          this.drag = {node:n, el:node, dx:x - n.x, dy:y - n.y}; e.preventDefault();
        }
      } else { this.sel = null; board.querySelectorAll('.node').forEach(x => x.classList.remove('sel')); }
    });
    window.addEventListener('pointermove', e => {
      if (!this.drag) return; const [x, y] = pos(e);
      if (this.drag.wire) { this.drag.b = [x, y]; this.paint(); }
      else { const n = this.drag.node; n.x = Math.max(0, x - this.drag.dx); n.y = Math.max(0, y - this.drag.dy);
        this.drag.el.style.left = n.x + 'px'; this.drag.el.style.top = n.y + 'px'; this.paint(); }
    });
    window.addEventListener('pointerup', e => {
      if (!this.drag) return;
      if (this.drag.wire) { const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.port.in');
        if (el) this.connect(this.drag.from, el.dataset.n, +el.dataset.p, this.drag.fp); }
      else this.save();
      this.drag = null; this.paint();
    });
    window.addEventListener('keydown', e => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
          && $('#page-lab').classList.contains('active')) this.remove(this.sel);
    });
  },
};

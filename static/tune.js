// ===================== Tune editor: the project's real PCLink file (.pclx / .pcl5) =====================
const Tune = {
  info:null, cur:null, tsel:null, tdown:false, hist:[],
  async render() {
    const box = $('#tunebody');
    if (!Projects.p) { box.innerHTML = `<div class="card">Pick or create a project first. <button class="b" onclick="show('projects')">Projects</button></div>`; return; }
    const i = await api('/api/tune/info');
    if (i.error) { box.innerHTML = `<div class="card"><h2>No tune file yet</h2><p class="muted">${esc(i.error)}</p>${await this.templatePicker()}</div>`; return; }
    this.info = i;
    const cats = {};
    i.tree.filter(([k]) => k !== '0').forEach(([k, n]) => { const [top, sub] = k.split(' > '); (cats[top] = cats[top] || []).push([sub || '', n]); });
    box.innerHTML = `<div class="card row"><div style="flex:1"><b>${esc(i.working)}</b> <span class="muted small">from ${esc(i.original)} · ECU firmware ${esc(i.ecu.Firmware || '?')} · ${i.settings} settings</span></div>
      <button class="b" onclick="Tune.open()">Open in PCLink</button><button class="b ghost" onclick="Tune.changes()">Changes</button><button class="b ghost" onclick="Tune.export()">Export a copy</button></div>
      <div class="grid" style="grid-template-columns:250px 330px 1fr;align-items:start">
        <div class="card" style="max-height:70vh;overflow:auto"><input id="tq" placeholder="Search settings…" style="width:100%" onkeydown="if(event.key==='Enter')Tune.list('',this.value)">
          ${Object.entries(cats).map(([top, subs]) => `<details><summary style="cursor:pointer;margin-top:6px"><b>${esc(top)}</b></summary>${subs.map(([s, n]) =>
            `<div class="small" style="cursor:pointer;padding:2px 10px" onclick="Tune.list('${esc((top + (s ? ' > ' + s : '')).replace(/'/g, "\\'"))}','')">${esc(s || top)} <span class="muted">${n}</span></div>`).join('')}</details>`).join('')}</div>
        <div class="card" id="tlist" style="max-height:70vh;overflow:auto"><span class="muted small">Pick a menu or search. Everything PCLink stores in this tune is here.</span></div>
        <div class="card" id="tedit" style="overflow:auto"><span class="muted small">Select a setting to edit it. Edits are saved to <b>${esc(i.working)}</b> straight away; the original is never touched.</span></div></div>`;
  },
  async templatePicker() {
    const t = await api('/api/tune/templates');
    if (t.error) return `<p class="fail">${esc(t.error)}</p>`;
    return `<div class="row"><select id="tpl">${t.map(x => `<option>${esc(x)}</option>`).join('')}</select><button class="b" onclick="Tune.start()">Start from this template</button></div>
      <p class="small muted">Or save your own basemap from PCLink into the project's <a onclick="Projects.open('basemap')">basemap folder</a>, then reload.</p>`;
  },
  async start() { const r = await api('/api/tune/start', {template:$('#tpl').value}); if (r.error) return toast(r.error); toast('Tune created'); this.render(); },
  async open() { const r = await api('/api/tune/open', {}); toast(r.msg || r.error); },
  async export() { const r = await api('/api/tune/export', {name:Projects.p.name}); toast(r.error || 'Saved ' + r.path); },
  async list(prefix, q) {
    const r = await api(`/api/tune/items?prefix=${encodeURIComponent(prefix)}&q=${encodeURIComponent(q)}`);
    $('#tlist').innerHTML = r.error ? esc(r.error) : (r.length ? r.map(x => `<div class="small" style="cursor:pointer;padding:3px 0;border-bottom:1px solid var(--line)" onclick="Tune.edit(${x.id})">
      ${x.kind === 'table' ? '🗺️' : x.kind === 'option' ? '☰' : x.kind === 'parameter' ? '🔗' : '#'} ${esc(x.label.replace(prefix + ' > ', ''))}</div>`).join('') : '<span class="muted">Nothing found</span>');
  },
  async edit(id) {
    const g = this.cur = await api('/api/tune/get?id=' + id); const E = $('#tedit');
    if (g.error) return E.innerHTML = esc(g.error);
    const lock = g.category === 'ignition' || g.category === 'boost' ? (Projects.safety?.unlocked[g.category] ? '' : `<div class="find danger small">🔒 ${g.category} settings are locked by Safety unlocks. You can look but not change.</div>`) : '';
    const head = `<div class="small muted">${esc(g.label.split(' > ').slice(0, -1).join(' > '))}</div><h3 style="margin:2px 0">${esc(g.label.split(' > ').pop())}</h3>${lock}
      <div class="small muted">${g.units ? 'Units: ' + esc(g.units) + ' · ' : ''}${g.min != null ? `Range ${g.min} to ${g.max}` : ''}${g.original != null ? ` · Original: <b>${esc(g.original)}</b>` : ''}</div>
      <button class="b ghost" style="margin:6px 0" onclick="Coach.open('In PCLink, what does ${esc(g.label).replace(/'/g, '')} do and how should I set it?',{topic:'${esc(g.label.split(' > ').pop()).replace(/'/g, '')}'})">🤖 What is this?</button>`;
    let body = '';
    if (g.kind === 'table') { this.tsel = null; this.hist = []; body = '<div id="tgrid"></div>' + this.tableTools(); }
    else if (g.kind === 'option') body = `<select id="tv">${g.options.map((o, i) => `<option value="${i}" ${i === g.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (g.kind === 'parameter') body = `<div class="row"><input id="rtq" placeholder="Search runtimes…" value="${esc(g.value_label || '')}" oninput="Tune.rt(this.value)"><select id="tv"><option value="${g.value}">${esc(g.value_label || 'None')}</option></select></div>`;
    else if (g.kind === 'text') body = `<input id="tv" value="${esc(g.value)}">`;
    else body = `<input id="tv" type="number" step="${g.step || 'any'}" value="${g.value}">`;
    if (g.kind !== 'table') body += ` <button class="b" onclick="Tune.saveValue()">Save</button> <button class="b ghost" onclick="Tune.revert(${g.id})">Revert to original</button>`;
    E.innerHTML = head + body;
    if (g.kind === 'table') this.drawTable();
  },
  async rt(q) { const r = await api('/api/tune/runtimes?q=' + encodeURIComponent(q)); $('#tv').innerHTML = '<option value="0">None</option>' + (r.error ? [] : r).map(x => `<option value="${x.id}">${esc(x.caption)}</option>`).join(''); },
  async saveValue() {
    const r = await api('/api/tune/set', {id:this.cur.id, value:$('#tv').value});
    if (r.error) return toast(r.error);
    toast(`${r.label.split(' > ').pop()}: ${r.was} → ${r.now}`); this.edit(this.cur.id);
  },
  async revert(id) { const r = await api('/api/tune/revert', {id}); toast(r.error || 'Back to original'); this.edit(id); },
  tableTools() {
    return `<div class="row small" style="margin-top:8px">Selection:
      <input id="tval" type="number" style="width:70px" placeholder="value"><button class="b ghost" onclick="Tune.op('set')">Set</button>
      <input id="tpc" type="number" value="2" style="width:56px">%<button class="b ghost" onclick="Tune.op('pct',1)">＋</button><button class="b ghost" onclick="Tune.op('pct',-1)">－</button>
      <button class="b ghost" onclick="Tune.op('smooth')">Smooth</button><button class="b ghost" onclick="Tune.undo()">Undo</button>
      <button class="b" onclick="Tune.saveTable()">💾 Save table</button><button class="b ghost" onclick="Tune.revert(Tune.cur.id)">Revert table</button></div>
      <div class="small muted">Drag to select cells. Underlined = different from the original tune.</div>`;
  },
  drawTable() {
    const g = this.cur, all = g.rows.flat(), lo = Math.min(...all), hi = Math.max(...all), S = this.selSet();
    let h = `<div class="small muted">X: ${esc(g.x_axis_parameter || '-')} · Y: ${esc(g.y_axis_parameter || '-')}</div><div style="overflow:auto;max-height:55vh"><table class="heat">`;
    if (g.x_axis) h += `<tr><th></th>${g.x_axis.map(x => `<th>${x}</th>`).join('')}</tr>`;
    g.rows.forEach((row, r) => h += `<tr>${g.y_axis ? `<th>${g.y_axis[r]}</th>` : ''}${row.map((v, c) => {
      const ch = g.orig_rows && g.orig_rows[r] && Math.abs(g.orig_rows[r][c] - v) > 1e-9;
      return `<td data-tc="${r},${c}" class="${S.has(r + ',' + c) ? 'sel' : ''}" style="background:hsl(${220 - (v - lo) / ((hi - lo) || 1) * 220},60%,32%);${ch ? 'text-decoration:underline;font-weight:700' : ''}">${+v.toFixed(3)}</td>`; }).join('')}</tr>`);
    $('#tgrid').innerHTML = h + '</table></div>';
  },
  selSet() { const s = this.tsel, out = new Set(); if (!s) return out;
    for (let r = Math.min(s.r0, s.r1); r <= Math.max(s.r0, s.r1); r++) for (let c = Math.min(s.c0, s.c1); c <= Math.max(s.c0, s.c1); c++) out.add(r + ',' + c); return out; },
  op(kind, sign) {
    const g = this.cur, S = [...this.selSet()].map(x => x.split(',').map(Number)); if (!S.length) return toast('Select cells first');
    this.hist.push(JSON.stringify(g.rows)); const V = JSON.parse(this.hist.at(-1));
    S.forEach(([r, c]) => {
      if (kind === 'set') g.rows[r][c] = +$('#tval').value;
      if (kind === 'pct') g.rows[r][c] = +(g.rows[r][c] * (1 + sign * $('#tpc').value / 100)).toFixed(3);
      if (kind === 'smooth') { let s = 0, n = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const x = V[r + i]?.[c + j]; if (x != null) { const w = i || j ? 1 : 4; s += x * w; n += w; } } g.rows[r][c] = +(s / n).toFixed(3); }
    });
    this.drawTable();
  },
  undo() { if (this.hist.length) { this.cur.rows = JSON.parse(this.hist.pop()); this.drawTable(); } },
  async saveTable() { const r = await api('/api/tune/table', {id:this.cur.id, rows:this.cur.rows}); if (r.error) return toast(r.error); toast('Table saved to the tune'); this.edit(this.cur.id); },
  async changes() {
    const d = await api('/api/tune/diff');
    modal(`<h2>Changes vs ${esc(this.info.original)}</h2>${d.error ? esc(d.error) : d.length ? `<table class="t">${d.map(x => `<tr><td>${esc(x.label)}</td><td>${esc(x.was)}</td><td>→ <b>${esc(x.now)}</b> ${esc(x.units || '')}</td>
      <td><button class="b ghost" onclick="Tune.revert(${x.id}).then(()=>Tune.changes())">Revert</button></td></tr>`).join('')}</table>` : '<p class="muted">No changes yet.</p>'}
      <p class="small">Open the tune in PCLink, check every change, then store it to the ECU and log the engine. An edited tune is untested until you've done that.</p><button class="b ghost" onclick="closeModal()">Close</button>`);
  },
};
document.addEventListener('pointerdown', e => { const td = e.target.closest('td[data-tc]'); if (!td) return; const [r, c] = td.dataset.tc.split(',').map(Number); Tune.tsel = {r0:r, c0:c, r1:r, c1:c}; Tune.tdown = true; Tune.drawTable(); });
document.addEventListener('pointerover', e => { const td = e.target.closest('td[data-tc]'); if (!td || !Tune.tdown) return; const [r, c] = td.dataset.tc.split(',').map(Number); Tune.tsel.r1 = r; Tune.tsel.c1 = c; Tune.drawTable(); });
window.addEventListener('pointerup', () => Tune.tdown = false);

// Logic Lab -> write the circuit into the tune as GP Outputs
Lab.writeToTune = async function (mapping) {
  if (!Projects.p) { toast('Pick a project first'); return show('projects'); }
  const c = this.compile(); if (c.error) return toast("Can't write yet: " + c.error);
  const free = await api('/api/tune/outputs/free'); if (free.error) return toast(free.error);
  const real = free.filter(o => !o.startsWith('Virtual'));
  this._wt = {blocks:c.blocks, mapping:mapping || {}};
  modal(`<h2>Write “${esc(this.level.output.label)}” into the tune</h2>
    <p class="small">LinkLite uses ${c.blocks.length} free GP Output${c.blocks.length > 1 ? 's' : ''}${c.blocks.length > 1 ? ' (helpers go on free Virtual Auxes)' : ''} and sets the output pin's Function to Off/On.</p>
    <div class="row"><label>Physical output <select id="wto">${real.map(o => `<option>${esc(o)}</option>`).join('')}${free.filter(o => o.startsWith('Virtual')).map(o => `<option>${esc(o)}</option>`).join('')}</select></label>
    <label>Label <input id="wtl" value="${esc(this.level.output.label)}"></label></div>
    <p class="small muted">Only outputs whose pin Function is OFF and that no GP Output uses are listed. Check the pin's drive type and wiring in PCLink.</p>
    <div id="wtneed"></div><button class="b" onclick="Lab.doWrite()">Write to tune</button> <button class="b ghost" onclick="closeModal()">Cancel</button>`);
};
Lab.doWrite = async function () {
  let missing = false;
  document.querySelectorAll('[data-map]').forEach(s => { if (s.value) this._wt.mapping[s.dataset.map] = +s.value; else missing = true; });
  if (missing) return toast('Choose which ECU input each switch is wired to first.');
  const r = await api('/api/tune/outputs/write', {blocks:this._wt.blocks, final_output:$('#wto').value, label:$('#wtl').value, mapping:this._wt.mapping});
  if (r.error) return toast(r.error);
  if (r.need) {
    $('#wtneed').innerHTML = '<div class="find warn small"><b>Which input is this on your car?</b>' + r.need.map(n => `<div class="row">${esc(n.param)} →
      <input placeholder="search, e.g. DI 3 or Clutch" oninput="api('/api/tune/runtimes?q='+encodeURIComponent(this.value)).then(x=>this.nextElementSibling.innerHTML=x.map(o=>'<option value='+o.id+'>'+esc(o.caption)+'</option>').join(''))">
      <select data-map="${esc(n.param)}"><option value="">— choose —</option>${n.suggest.map(o => `<option value="${o.id}">${esc(o.caption)}</option>`).join('')}</select></div>`).join('') + '</div>';
    return;
  }
  modal(`<h2>✅ Written to the tune</h2><p class="small">${Object.entries(r.outputs).map(([a, b]) => `${esc(a)} → <b>${esc(b)}</b>`).join('<br>')}</p>
    <table class="t">${r.changes.map(c => `<tr><td>${esc(c.label.replace('Auxiliary Outputs > ', ''))}</td><td>${esc(c.was ?? 'None')}</td><td>→ <b>${esc(c.now ?? 'None')}</b></td></tr>`).join('')}</table>
    <p class="small">Open it in PCLink to check, then Store (F4).</p><button class="b" onclick="Tune.open()">Open in PCLink</button> <button class="b ghost" onclick="closeModal()">Close</button>`);
  Progress.badge('tunewrite', 100, 'First real output written');
};

// Log Doctor -> Fuel Table 1
Doctor.applyTune = async function () {
  const r = await api('/api/tune/fuel_from_doctor', {doc:this.last});
  toast(r.error || `Adjusted ${r.cells} cells in Fuel Table 1. Review it in 🛠️ Tune, then in PCLink.`);
};

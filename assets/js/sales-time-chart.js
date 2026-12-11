// v99 · "Sales by time of day": amount × time × date in one chart (Dashboard + Sales page).
// One line per day (default: last 10 days), plus the average of the days as a thick dashed line, so the busiest
// times stand out. Filters: period, time step, amount / bills, days of week, hours; a heat-map view as well.
// Data: final sales bills (sales_invoices.created_at, total) — India time.
const TZ = 'Asia/Kolkata';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const istDay = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const istToday = () => istDay(new Date());
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const istStartUtc = d => new Date(`${d}T00:00:00+05:30`).toISOString();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = d => { const [y, m, dd] = d.split('-').map(Number); return `${WD[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]} ${dd} ${MON[m - 1]}`; };
const dayShort = d => { const [, m, dd] = d.split('-').map(Number); return `${dd} ${MON[m - 1]}`; };
const dow = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); };
const rupees = v => '₹' + Math.round(Number(v) || 0).toLocaleString('en-IN');
const rupeesK = v => { v = Number(v) || 0; return v >= 100000 ? `₹${(v / 100000).toFixed(v >= 1e6 ? 0 : 1)}L` : v >= 1000 ? `₹${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `₹${Math.round(v)}`; };
// 12-hour time from minutes after midnight: 570 → "9:30 AM"
const hm = (min, short = false) => { const h = Math.floor(min / 60) % 24, m = min % 60, ap = h < 12 ? 'AM' : 'PM', h12 = h % 12 || 12; return short && !m ? `${h12} ${ap}` : `${h12}:${String(m).padStart(2, '0')} ${ap}`; };
// A colour-blind friendly set; days after the 12th reuse it with a dashed line
const COLORS = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#17becf', '#bcbd22', '#7f7f7f', '#0b5d1e', '#b5179e'];
const MARKS = ['circle', 'square', 'triangle', 'diamond'];

const CSS = `
.stc{position:relative}
.stc-filters{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px}
.stc-filters select,.stc-filters input{height:34px;padding:0 8px;border:1px solid #d6dfe8;border-radius:9px;background:#fff;font:600 12.5px system-ui,Arial,sans-serif;color:#1d2b3a;max-width:100%}
.stc-filters input[type=date]{width:136px;font-weight:500}
.stc-seg{display:inline-flex;border:1px solid #d6dfe8;border-radius:9px;overflow:hidden;background:#fff}
.stc-seg button{height:32px;padding:0 11px;border:0;background:none;font:600 12.5px system-ui,Arial,sans-serif;color:#40505f;cursor:pointer}
.stc-seg button.on{background:#12a01b;color:#fff}
.stc-custom{display:none;gap:6px;align-items:center}.stc.custom .stc-custom{display:inline-flex}
.stc-custom span{font-size:12px;color:#66768a}
.stc-go{height:34px;padding:0 12px;border:0;border-radius:9px;background:#13261b;color:#fff;font:600 12.5px system-ui,Arial,sans-serif;cursor:pointer}
.stc-ins{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 10px}
.stc-ins div{border:1px solid #e3e9ef;border-radius:11px;padding:7px 10px;background:#fbfdfc;min-width:0}
.stc-ins small{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#6a7a8c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stc-ins b{display:block;font-size:14px;color:#0d1b4b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stc-ins span{display:block;font-size:11.5px;color:#5c6b7c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stc-ins .pk b{color:#0f7a3a}
.stc-body{display:grid;grid-template-columns:minmax(0,1fr) 170px;gap:10px;align-items:start}
.stc-plot{position:relative;min-height:240px}
.stc-plot svg{display:block;width:100%;height:auto;overflow:visible}
.stc-plot .ax{font:11px system-ui,Arial,sans-serif;fill:#5c6b7c}
.stc-plot .axt{font:700 11.5px system-ui,Arial,sans-serif;fill:#1d2b3a}
.stc-plot .gl{stroke:#e8edf2;stroke-width:1}
.stc-plot .ln{fill:none;stroke-width:2.2;stroke-linejoin:round;stroke-linecap:round;transition:opacity .15s,stroke-width .15s}
.stc-plot .avg{fill:none;stroke:#0d1b4b;stroke-width:3.4;stroke-dasharray:7 5;stroke-linecap:round}
.stc-plot .pkband{fill:#12a01b;opacity:.08}
.stc-plot.dim .ln,.stc-plot.dim .mk{opacity:.12}
.stc-plot .ln.hi,.stc-plot .mk.hi{opacity:1;stroke-width:3.6}
.stc-plot .hov{stroke:#0d1b4b;stroke-width:1;stroke-dasharray:3 3}
.stc-tip{position:absolute;z-index:5;pointer-events:none;min-width:170px;max-width:240px;padding:8px 10px;border-radius:10px;background:#0d1b4b;color:#fff;font:12px/1.35 system-ui,Arial,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25)}
.stc-tip b{display:block;font-size:12.5px;margin-bottom:4px}
.stc-tip div{display:flex;justify-content:space-between;gap:10px}
.stc-tip i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:-1px}
.stc-tip .t-avg{border-top:1px solid #ffffff40;margin-top:4px;padding-top:4px;font-weight:700}
.stc-leg{display:flex;flex-direction:column;gap:2px;max-height:330px;overflow-y:auto;padding:2px}
.stc-leg h4{margin:0 0 4px;font:700 12px system-ui,Arial,sans-serif;color:#0d1b4b}
.stc-leg button{display:flex;align-items:center;gap:7px;width:100%;padding:4px 6px;border:0;border-radius:7px;background:none;text-align:left;font:500 12.5px system-ui,Arial,sans-serif;color:#1d2b3a;cursor:pointer}
.stc-leg button:hover{background:#f0f5f2}
.stc-leg button.off{opacity:.38;text-decoration:line-through}
.stc-leg svg{flex:none}
.stc-leg small{margin-left:auto;color:#6a7a8c;font-size:11px}
.stc-leg .acts{display:flex;gap:8px;margin-top:6px;font-size:11.5px}
.stc-leg .acts button{width:auto;padding:2px 4px;color:#12801b;font-weight:600}
.stc-heat{width:100%;border-collapse:separate;border-spacing:2px;table-layout:fixed;font:11px system-ui,Arial,sans-serif}
.stc-heat th{font-weight:600;color:#5c6b7c;padding:2px;white-space:nowrap;overflow:hidden;text-overflow:clip}
.stc-heat th.d{text-align:right;width:76px;padding-right:6px}
.stc-heat td{height:24px;border-radius:4px;text-align:center;color:#0d1b4b;font-weight:600;font-size:10.5px;overflow:hidden;white-space:nowrap}
.stc-heat td.hot{color:#fff}
.stc-heat tfoot td{background:none!important;color:#0d1b4b;font-weight:700}
.stc-empty{display:grid;place-items:center;min-height:260px;color:#6a7a8c;font:14px system-ui,Arial,sans-serif;text-align:center}
.stc-note{margin:6px 0 0;font:12px system-ui,Arial,sans-serif;color:#6a7a8c}
@media (max-width:900px){.stc-body{grid-template-columns:minmax(0,1fr)}.stc-leg{flex-direction:row;flex-wrap:wrap;max-height:none}.stc-leg h4{width:100%}.stc-leg button{width:auto}.stc-leg .acts{width:100%}}
@media (max-width:560px){.stc-filters select{flex:1 1 44%}.stc-heat th.d{width:52px}.stc-heat td{font-size:0;height:20px}}
`;
function addCss() {
  if (document.getElementById('stc-css')) return;
  const st = document.createElement('style'); st.id = 'stc-css'; st.textContent = CSS; document.head.appendChild(st);
}
const markSvg = (k, x, y, c, cls = '') => {
  const r = 3.6;
  if (k === 'square') return `<rect class="mk ${cls}" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" fill="${c}"/>`;
  if (k === 'triangle') return `<path class="mk ${cls}" d="M${x} ${y - r - 1}L${x + r + 1} ${y + r}L${x - r - 1} ${y + r}Z" fill="${c}"/>`;
  if (k === 'diamond') return `<path class="mk ${cls}" d="M${x} ${y - r - 1}L${x + r + 1} ${y}L${x} ${y + r + 1}L${x - r - 1} ${y}Z" fill="${c}"/>`;
  return `<circle class="mk ${cls}" cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
};

// mountSalesTimeChart(host, { sb, branchId, days = 10, storageKey })
export function mountSalesTimeChart(host, opts) {
  addCss();
  const el = typeof host === 'string' ? document.querySelector(host) : host;
  if (!el) return null;
  const KEY = opts.storageKey || 'pp_stc';
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* private mode */ }
  const st = { range: saved.range || String(opts.days || 10), step: +saved.step || 60, metric: saved.metric || 'amount', dayset: saved.dayset || 'all', hours: saved.hours || 'shop', view: saved.view || 'lines', from: '', to: '', hidden: new Set(), focus: null };
  let rows = [], loadedKey = '', seq = 0;
  el.classList.add('stc');
  el.innerHTML = `
    <div class="stc-filters" role="group" aria-label="Chart filters">
      <select data-f="range" aria-label="Period"><option value="7">Last 7 days</option><option value="10">Last 10 days</option><option value="15">Last 15 days</option><option value="30">Last 30 days</option><option value="month">This month</option><option value="lastmonth">Last month</option><option value="custom">Custom dates…</option></select>
      <span class="stc-custom"><input type="date" data-f="from" aria-label="From"><span>to</span><input type="date" data-f="to" aria-label="To"><button type="button" class="stc-go" data-go>Apply</button></span>
      <select data-f="step" aria-label="Time step"><option value="60">Every 1 hour</option><option value="30">Every 30 min</option><option value="120">Every 2 hours</option></select>
      <select data-f="metric" aria-label="Show"><option value="amount">Sales amount (₹)</option><option value="bills">Number of bills</option></select>
      <select data-f="dayset" aria-label="Days"><option value="all">All days</option><option value="wk">Mon – Sat</option><option value="sun">Sundays only</option></select>
      <select data-f="hours" aria-label="Hours"><option value="shop">Shop hours</option><option value="full">Full day (24 h)</option></select>
      <span class="stc-seg" role="group" aria-label="View"><button type="button" data-v="lines">Lines</button><button type="button" data-v="heat">Heat map</button></span>
    </div>
    <div class="stc-ins" data-ins></div>
    <div class="stc-body"><div class="stc-plot" data-plot><div class="stc-empty">Loading sales…</div></div><div class="stc-leg" data-leg></div></div>
    <p class="stc-note" data-note></p>`;
  const q = s => el.querySelector(s);
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ range: st.range, step: st.step, metric: st.metric, dayset: st.dayset, hours: st.hours, view: st.view })); } catch { /* ignore */ } };
  const paintFilters = () => {
    q('[data-f="range"]').value = st.range; q('[data-f="step"]').value = String(st.step); q('[data-f="metric"]').value = st.metric; q('[data-f="dayset"]').value = st.dayset; q('[data-f="hours"]').value = st.hours;
    el.classList.toggle('custom', st.range === 'custom');
    el.querySelectorAll('[data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === st.view));
  };
  const window_ = () => {
    const t = istToday();
    if (st.range === 'month') return [t.slice(0, 8) + '01', t];
    if (st.range === 'lastmonth') { const e = addDays(t.slice(0, 8) + '01', -1); return [e.slice(0, 8) + '01', e]; }
    if (st.range === 'custom') { let f = st.from || addDays(t, -9), to = st.to || t; if (to < f) [f, to] = [to, f]; if (to > t) to = t; return [f, to]; }
    const n = Math.max(1, +st.range || 10); return [addDays(t, -(n - 1)), t];
  };
  async function load() {
    const [f, t] = window_(), key = `${f}|${t}`, my = ++seq;
    if (key !== loadedKey) {
      q('[data-plot]').innerHTML = '<div class="stc-empty">Loading sales…</div>';
      const out = [];
      for (let k = 0; k < 60; k++) {
        const { data, error } = await opts.sb.from('sales_invoices').select('total,created_at').eq('branch_id', opts.branchId).eq('status', 'final')
          .gte('created_at', istStartUtc(f)).lt('created_at', istStartUtc(addDays(t, 1))).order('created_at').range(k * 1000, k * 1000 + 999);
        if (my !== seq) return;
        if (error) { q('[data-plot]').innerHTML = `<div class="stc-empty">The sales could not be loaded: ${esc(error.message)}</div>`; return; }
        out.push(...(data || [])); if (!data || data.length < 1000) break;
      }
      rows = out; loadedKey = key; st.hidden.clear();
    }
    draw();
  }
  function build() {
    const [f, t] = window_();
    const days = []; for (let d = f; d <= t; d = addDays(d, 1)) days.push(d);
    const keep = d => st.dayset === 'all' || (st.dayset === 'sun' ? dow(d) === 0 : dow(d) !== 0);
    const shown = days.filter(keep);
    const nB = Math.round(1440 / st.step);
    const grid = new Map(shown.map(d => [d, { amt: new Array(nB).fill(0), n: new Array(nB).fill(0) }]));
    for (const r of rows) {
      const at = new Date(r.created_at), d = istDay(at); const g = grid.get(d); if (!g) continue;
      const [hh, mm] = at.toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false, hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
      const b = Math.floor(((hh % 24) * 60 + mm) / st.step);
      g.amt[b] += Number(r.total) || 0; g.n[b] += 1;
    }
    // hours shown: first → last bucket with any sale (shop hours), or the full day
    let b0 = 0, b1 = nB - 1;
    if (st.hours === 'shop') {
      let lo = nB, hi = -1;
      for (const g of grid.values()) g.n.forEach((v, i) => { if (v) { lo = Math.min(lo, i); hi = Math.max(hi, i); } });
      if (hi >= 0) { b0 = Math.max(0, lo); b1 = Math.min(nB - 1, hi); if (b1 - b0 < 3) { b0 = Math.max(0, b0 - 1); b1 = Math.min(nB - 1, b1 + 2); } }
      else { b0 = Math.floor(540 / st.step); b1 = Math.floor(1260 / st.step) - 1; }
    }
    const val = (g, i) => st.metric === 'bills' ? g.n[i] : g.amt[i];
    const series = shown.map((d, k) => { const g = grid.get(d); const v = []; for (let i = b0; i <= b1; i++) v.push(val(g, i)); return { d, k, v, total: v.reduce((a, x) => a + x, 0), bills: g.n.reduce((a, x) => a + x, 0), amount: g.amt.reduce((a, x) => a + x, 0) }; });
    // the average is of the days the shop sold something (closed days / holidays would pull it down)
    const open = series.filter(s => s.bills > 0), nDays = open.length || 1;
    const avg = []; for (let i = 0; i <= b1 - b0; i++) avg.push(open.reduce((a, s) => a + s.v[i], 0) / nDays);
    return { series, avg, b0, b1, f, t, days: shown, open: open.length };
  }
  function insights(D) {
    const money = st.metric === 'amount', fmt = v => money ? rupees(v) : `${Math.round(v * 10) / 10} bills`;
    if (!D.series.some(s => s.total > 0)) { q('[data-ins]').innerHTML = ''; return; }
    const slot = i => `${hm((D.b0 + i) * st.step, true)} – ${hm((D.b0 + i + 1) * st.step % 1440, true)}`;
    let pi = 0, qi = -1; D.avg.forEach((v, i) => { if (v > D.avg[pi]) pi = i; });
    D.avg.forEach((v, i) => { if (v > 0 && (qi < 0 || v < D.avg[qi])) qi = i; });
    let best = { v: 0 }; for (const s of D.series) s.v.forEach((v, i) => { if (v > best.v) best = { v, s, i }; });
    const topDay = [...D.series].sort((a, b) => b.amount - a.amount)[0];
    const totalAmt = D.series.reduce((a, s) => a + s.amount, 0), totalBills = D.series.reduce((a, s) => a + s.bills, 0);
    const share = D.avg.reduce((a, v) => a + v, 0) ? Math.round(D.avg[pi] / D.avg.reduce((a, v) => a + v, 0) * 100) : 0;
    q('[data-ins]').innerHTML = `
      <div class="pk"><small>Busiest time (average)</small><b>${slot(pi)}</b><span>avg ${fmt(D.avg[pi])} a day · ${share}% of a day's sales</span></div>
      <div><small>Quietest time (with sales)</small><b>${qi >= 0 ? slot(qi) : '—'}</b><span>${qi >= 0 ? `${fmt(D.avg[qi])} a day` : ''}</span></div>
      <div><small>Best single slot</small><b>${best.s ? `${dayShort(best.s.d)} · ${hm((D.b0 + best.i) * st.step, true)}` : '—'}</b><span>${best.s ? fmt(best.v) : ''}</span></div>
      <div><small>Best day</small><b>${topDay ? dayLabel(topDay.d) : '—'}</b><span>${topDay ? `${rupees(topDay.amount)} · ${topDay.bills} bills` : ''}</span></div>
      <div><small>${D.series.length} day${D.series.length === 1 ? '' : 's'} total (${D.open} with sales)</small><b>${rupees(totalAmt)}</b><span>${totalBills} bills · avg ${rupees(totalBills ? totalAmt / totalBills : 0)}/bill</span></div>`;
    return pi;
  }
  function draw() {
    paintFilters();
    const D = build(), plot = q('[data-plot]');
    const pk = insights(D);
    q('[data-note]').textContent = `${dayShort(D.f)} – ${dayShort(D.t)} · ${st.metric === 'amount' ? 'sales amount per' : 'bills per'} ${st.step === 60 ? 'hour' : st.step === 30 ? '30 minutes' : '2 hours'} · India time · cancelled bills not counted${st.view === 'lines' ? ' · click a day to hide or show it; hover a line to pick it out' : ''}`;
    if (!D.series.length || !D.series.some(s => s.total > 0)) {
      plot.innerHTML = `<div class="stc-empty">No sales in ${esc(dayShort(D.f))} – ${esc(dayShort(D.t))}${st.dayset !== 'all' ? ' on these days' : ''}.</div>`; q('[data-leg]').innerHTML = ''; return;
    }
    if (st.view === 'heat') return drawHeat(D, plot);
    const W = Math.max(300, Math.round(plot.clientWidth || 760)), narrow = W < 600;
    const H = Math.round(narrow ? Math.max(260, W * 0.85) : Math.min(380, Math.max(280, W * 0.42)));
    const padL = narrow ? 46 : 58, padR = narrow ? 8 : 14, padT = 14, padB = 46, nX = D.b1 - D.b0 + 1;
    const vis = D.series.filter(s => !st.hidden.has(s.d) && s.bills > 0);   // days without sales: no line
    const max = Math.max(1, ...vis.flatMap(s => s.v), ...D.avg);
    const nice = (() => { const raw = max / 5, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p; const s = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; return { s, top: Math.ceil(max / s) * s }; })();
    const x = i => padL + (nX === 1 ? (W - padL - padR) / 2 : i * (W - padL - padR) / (nX - 1));
    const y = v => padT + (H - padT - padB) * (1 - v / nice.top);
    const labEvery = Math.max(1, Math.ceil(nX / Math.floor((W - padL - padR) / 62)));
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales by time of day, ${D.series.length} days">`;
    // the busiest time on average
    if (pk != null) { const xw = nX > 1 ? (W - padL - padR) / (nX - 1) : 40; svg += `<rect class="pkband" x="${x(pk) - xw / 2}" y="${padT}" width="${xw}" height="${H - padT - padB}"/>`; }
    for (let v = 0; v <= nice.top + 1e-9; v += nice.s) svg += `<line class="gl" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${st.metric === 'amount' ? rupeesK(v) : Math.round(v * 10) / 10}</text>`;
    for (let i = 0; i < nX; i++) { svg += `<line class="gl" x1="${x(i)}" x2="${x(i)}" y1="${padT}" y2="${H - padB}" opacity=".6"/>`; if (i % labEvery === 0) svg += `<text class="ax" x="${x(i)}" y="${H - padB + 16}" text-anchor="middle">${hm((D.b0 + i) * st.step, true)}</text>`; }
    svg += `<text class="axt" x="${(padL + W - padR) / 2}" y="${H - 6}" text-anchor="middle">Time of day</text><text class="axt" transform="translate(13 ${(padT + H - padB) / 2}) rotate(-90)" text-anchor="middle">${st.metric === 'amount' ? 'Sales amount (₹)' : 'Bills'}</text>`;
    svg += `<line x1="${padL}" x2="${padL}" y1="${padT}" y2="${H - padB}" stroke="#1d2b3a"/><line x1="${padL}" x2="${W - padR}" y1="${H - padB}" y2="${H - padB}" stroke="#1d2b3a"/>`;
    for (const s of vis) {
      const c = COLORS[s.k % COLORS.length], dash = s.k >= COLORS.length ? ' stroke-dasharray="5 3"' : '', mk = MARKS[Math.floor(s.k / 3) % MARKS.length];
      svg += `<path class="ln" data-d="${s.d}" stroke="${c}"${dash} d="${s.v.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}"/>`;
      if (nX <= 30 && vis.length <= 15) svg += `<g data-d="${s.d}">${s.v.map((v, i) => markSvg(mk, x(i), y(v), c)).join('')}</g>`;
    }
    svg += `<path class="avg" d="${D.avg.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}"><title>Average of the ${D.open} day(s) with sales</title></path>`;
    svg += `<line class="hov" data-hov x1="0" x2="0" y1="${padT}" y2="${H - padB}" visibility="hidden"/><rect data-hit x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="transparent"/></svg><div class="stc-tip" data-tip hidden></div>`;
    plot.innerHTML = svg;
    // legend
    q('[data-leg]').innerHTML = `<h4>Date</h4>
      ${D.series.map(s => { const c = COLORS[s.k % COLORS.length], mk = MARKS[Math.floor(s.k / 3) % MARKS.length]; if (!s.bills) return `<button type="button" disabled class="off" style="text-decoration:none;cursor:default" title="No sales on this day"><svg width="26" height="12"></svg>${esc(dayLabel(s.d))}<small>no sales</small></button>`; return `<button type="button" data-day="${s.d}" class="${st.hidden.has(s.d) ? 'off' : ''}" title="Click to hide / show"><svg width="26" height="12"><line x1="1" x2="25" y1="6" y2="6" stroke="${c}" stroke-width="2.4"${s.k >= COLORS.length ? ' stroke-dasharray="4 3"' : ''}/>${markSvg(mk, 13, 6, c)}</svg>${esc(dayLabel(s.d))}<small>${st.metric === 'amount' ? rupeesK(s.amount) : s.bills}</small></button>`; }).join('')}
      <button type="button" disabled style="cursor:default"><svg width="26" height="12"><line x1="1" x2="25" y1="6" y2="6" stroke="#0d1b4b" stroke-width="3.2" stroke-dasharray="6 4"/></svg><b>Average</b><small>${D.open} day${D.open === 1 ? '' : 's'}</small></button>
      <div class="acts"><button type="button" data-all="1">Show all</button><button type="button" data-all="0">Hide all</button></div>`;
    // hover: one tooltip for the time slot, with every day's value
    const svgEl = plot.querySelector('svg'), tip = plot.querySelector('[data-tip]'), hov = plot.querySelector('[data-hov]');
    const pos = e => { const r = svgEl.getBoundingClientRect(); return { px: (e.clientX - r.left) * W / r.width, py: (e.clientY - r.top) * H / r.height, r }; };
    plot.querySelector('[data-hit]').addEventListener('mousemove', e => {
      const { px, py, r } = pos(e);
      const i = Math.max(0, Math.min(nX - 1, Math.round((px - padL) / ((W - padL - padR) / Math.max(1, nX - 1)))));
      hov.setAttribute('x1', x(i)); hov.setAttribute('x2', x(i)); hov.setAttribute('visibility', 'visible');
      // the line nearest the pointer is picked out
      let near = null, dist = 18; for (const s of vis) { const dd = Math.abs(y(s.v[i]) - py); if (dd < dist) { dist = dd; near = s.d; } }
      focus(near);
      const fmt = v => st.metric === 'amount' ? rupees(v) : `${v} bill${v === 1 ? '' : 's'}`;
      const list = [...vis].sort((a, b) => b.v[i] - a.v[i]);
      tip.innerHTML = `<b>${hm((D.b0 + i) * st.step)} – ${hm(((D.b0 + i + 1) * st.step) % 1440)}</b>${list.slice(0, 12).map(s => `<div${s.d === near ? ' style="font-weight:700"' : ''}><span><i style="background:${COLORS[s.k % COLORS.length]}"></i>${esc(dayShort(s.d))}</span><span>${fmt(s.v[i])}</span></div>`).join('')}${list.length > 12 ? `<div><span>+ ${list.length - 12} more days</span></div>` : ''}<div class="t-avg"><span>Average</span><span>${st.metric === 'amount' ? rupees(D.avg[i]) : Math.round(D.avg[i] * 10) / 10}</span></div>`;
      tip.hidden = false;
      const sx = r.width / W, left = x(i) * sx, tw = tip.offsetWidth;
      tip.style.left = `${left + 14 + tw > r.width ? left - tw - 14 : left + 14}px`; tip.style.top = `${Math.max(0, py * r.height / H - 40)}px`;
    });
    plot.querySelector('[data-hit]').addEventListener('mouseleave', () => { tip.hidden = true; hov.setAttribute('visibility', 'hidden'); focus(null); });
  }
  function focus(d) {
    if (st.focus === d) return; st.focus = d;
    const plot = q('[data-plot]'); plot.classList.toggle('dim', !!d);
    plot.querySelectorAll('.ln, [data-d] .mk').forEach(n => n.classList.remove('hi'));
    if (d) plot.querySelectorAll(`[data-d="${d}"], [data-d="${d}"] .mk`).forEach(n => n.classList.add('hi'));
  }
  function drawHeat(D, plot) {
    const nX = D.b1 - D.b0 + 1, max = Math.max(1, ...D.series.flatMap(s => s.v));
    const money = st.metric === 'amount';
    const cell = v => { const a = v / max; return `<td class="${a > .55 ? 'hot' : ''}" style="background:${v ? `rgba(18,160,27,${(.1 + a * .85).toFixed(2)})` : '#f3f6f4'}" title="${money ? rupees(v) : `${v} bills`}">${v ? (money ? rupeesK(v).replace('₹', '') : v) : ''}</td>`; };
    const every = Math.max(1, Math.ceil(nX / 14));
    plot.innerHTML = `<table class="stc-heat"><thead><tr><th class="d"></th>${Array.from({ length: nX }, (_, i) => `<th>${i % every === 0 ? hm((D.b0 + i) * st.step, true).replace(':00', '') : ''}</th>`).join('')}</tr></thead>
      <tbody>${D.series.map(s => `<tr><th class="d">${esc(dayShort(s.d))} <small style="font-weight:500">${WD[dow(s.d)]}</small></th>${s.v.map(cell).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th class="d">Average</th>${D.avg.map(v => `<td>${v ? (money ? rupeesK(v).replace('₹', '') : Math.round(v * 10) / 10) : ''}</td>`).join('')}</tr></tfoot></table>`;
    q('[data-leg]').innerHTML = `<h4>Colour</h4><p class="stc-note" style="margin:0">Darker green = more ${money ? 'sales' : 'bills'} in that time slot. Values in ${money ? '₹ (k = thousand)' : 'bills'}.</p>`;
  }
  // events
  el.addEventListener('change', e => {
    const f = e.target.dataset.f; if (!f || f === 'from' || f === 'to') return;
    st[f] = f === 'step' ? +e.target.value : e.target.value;
    save();
    if (f === 'range') { if (st.range === 'custom') { const [a, b] = window_(); q('[data-f="from"]').value = a; q('[data-f="to"]').value = b; paintFilters(); return; } return load(); }
    draw();
  });
  el.addEventListener('click', e => {
    const v = e.target.closest('[data-v]'); if (v) { st.view = v.dataset.v; save(); return draw(); }
    if (e.target.closest('[data-go]')) { st.from = q('[data-f="from"]').value; st.to = q('[data-f="to"]').value; return load(); }
    const d = e.target.closest('[data-day]'); if (d) { const k = d.dataset.day; st.hidden.has(k) ? st.hidden.delete(k) : st.hidden.add(k); return draw(); }
    const a = e.target.closest('[data-all]'); if (a) { if (a.dataset.all === '1') st.hidden.clear(); else build().series.forEach(s => st.hidden.add(s.d)); draw(); }
  });
  let rz; new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => { if (loadedKey) draw(); }, 150); }).observe(q('[data-plot]'));
  paintFilters();
  load();
  return { reload: () => { loadedKey = ''; return load(); }, state: st };
}

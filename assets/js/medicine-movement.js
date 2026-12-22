// v99.1 · Medicine sales & fast movers (Sales → Top Selling Medicines → View All / "Medicine sales").
// From – to dates → every medicine sold in that period: quantity sold (net of returns), bills, sales amount (after item
// and bill discounts), estimated profit, share of sales, sold per day, stock now, days of stock left, a suggested order
// quantity, ABC class and the change against the period before. Sort by quantity (default) or sales amount, profit,
// days left …; filter by dosage form / category / search; also "not sold but in stock" (slow / dead stock).
// Excel and PDF download. Data: sales_medicine_movement (migration 0052).
import { downloadXlsx, downloadPdf } from './export.js?v=100.7.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'Asia/Kolkata';
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const daysIn = (f, t) => Math.round((Date.parse(t) - Date.parse(f)) / 864e5) + 1;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1].slice(2)}` : '—'; };
const my = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})/); return m ? `${m[2]}/${m[1].slice(2)}` : '—'; };
const inr = v => '₹' + (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = v => '₹' + Math.round(Number(v) || 0).toLocaleString('en-IN');
const qty = v => { v = Number(v) || 0; return Number.isInteger(v) ? v.toLocaleString('en-IN') : v.toLocaleString('en-IN', { maximumFractionDigits: 2 }); };
const num = v => Number(v) || 0;

const CSS = `
.mm-dlg{width:min(1320px,97vw);height:min(94vh,980px);max-height:94vh;border:0;border-radius:16px;padding:0;box-shadow:0 24px 60px rgba(0,0,0,.25);font:14px/1.4 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#13261b;overflow:hidden}
.mm-dlg::backdrop{background:rgba(8,20,14,.45)}
.mm{display:flex;flex-direction:column;height:100%}
.mm-head{display:flex;align-items:flex-start;gap:12px;padding:14px 18px 10px;border-bottom:1px solid #e3ebe6}
.mm-head h3{margin:0;font-size:19px}.mm-head p{margin:2px 0 0;color:#5b6f63;font-size:12.5px}
.mm-head .mm-x{margin-left:auto}
.mm-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:10px 18px 0}
.mm-bar input,.mm-bar select{height:34px;padding:0 8px;border:1px solid #cfd8d3;border-radius:8px;font:13px system-ui,Arial,sans-serif;background:#fff;color:#13261b;min-width:0}
.mm-bar input[type=date]{width:140px}
.mm-bar label.mm-l{font-size:12.5px;color:#5b6f63;font-weight:600}
.mm-chips{display:flex;flex-wrap:wrap;gap:4px}
.mm-chips button{height:30px;padding:0 10px;border:1px solid transparent;border-radius:8px;background:#f1f5f3;color:#24382c;font:600 12px system-ui,Arial,sans-serif;cursor:pointer}
.mm-chips button.on{background:#12a01b;color:#fff}
.mm-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:1px solid #cfe0d6;border-radius:9px;background:#fff;color:#13261b;font:600 13px system-ui,Arial,sans-serif;cursor:pointer;white-space:nowrap}
.mm-btn:hover{background:#eef8f1}.mm-btn.solid{background:#12a01b;border-color:#12a01b;color:#fff}.mm-btn.solid:hover{background:#0e8a16}.mm-btn:disabled{opacity:.5;cursor:default}
.mm-bar #mmShow{max-width:300px}.mm-bar #mmSort{max-width:290px}
.mm-chk{display:inline-flex;align-items:center;gap:6px;font-size:13px;cursor:pointer}.mm-chk input{accent-color:#12a01b}
.mm-sp{flex:1}
.mm-kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;padding:10px 18px 0}
.mm-kpi{border:1px solid #e3ebe6;border-radius:11px;padding:7px 10px;background:#fbfdfc;min-width:0}
.mm-kpi small{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#6a7a8c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mm-kpi b{display:block;font-size:16px;color:#0d1b4b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mm-kpi span{display:block;font-size:11.5px;color:#5c6b7c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mm-kpi.warn b{color:#b26a00}.mm-kpi.good b{color:#0f7a3a}
.mm-wrap{flex:1;min-height:0;overflow:auto;margin:10px 18px 0;border:1px solid #e3ebe6;border-radius:12px}
.mm-t{width:100%;border-collapse:collapse;table-layout:fixed;font-size:13px}
.mm-t th{position:sticky;top:0;z-index:1;background:#f3f8f5;color:#4b5f53;font-weight:700;font-size:11.5px;text-align:left;padding:7px 8px;border-bottom:1px solid #e3ebe6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mm-t th[data-s]{cursor:pointer;user-select:none}.mm-t th[data-s]:hover{color:#12801b}
.mm-t th.on{color:#12801b}.mm-t th .ar{font-size:10px;margin-left:3px}
.mm-t td{padding:6px 8px;border-top:1px solid #eef3f0;vertical-align:middle;overflow:hidden;text-overflow:ellipsis}
.mm-t tbody tr:hover td{background:#f7fbf8}
.mm-t .r{text-align:right}.mm-t .c{text-align:center}
.mm-t small{display:block;color:#6a7a8c;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mm-name{display:flex;align-items:center;gap:6px;min-width:0}
.mm-name button{border:0;background:none;padding:0;font:700 13.5px system-ui,Arial,sans-serif;color:#13261b;cursor:pointer;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.mm-name button:hover{color:#12801b;text-decoration:underline}
.mm-rank{flex:none;display:inline-grid;place-items:center;min-width:24px;height:22px;padding:0 4px;border-radius:7px;background:#eef2ef;font-size:11.5px;font-weight:700;color:#40505f}
.mm-rank.t1{background:#ffd76a;color:#5a4200}.mm-rank.t2{background:#dfe5ea;color:#3b4a57}.mm-rank.t3{background:#f2c79e;color:#5c3412}
.mm-abc{flex:none;display:inline-grid;place-items:center;width:20px;height:18px;border-radius:5px;font-size:10.5px;font-weight:800}
.mm-abc.A{background:#12a01b;color:#fff}.mm-abc.B{background:#c9eed1;color:#0f5a22}.mm-abc.C{background:#eef2ef;color:#6a7a8c}
.mm-rx{flex:none;font-size:10px;font-weight:800;color:#b42318;background:#fde8e8;border-radius:5px;padding:0 4px}
.mm-bar2{height:5px;border-radius:9px;background:#eef2ef;margin-top:3px;overflow:hidden}.mm-bar2 i{display:block;height:100%;background:linear-gradient(90deg,#12a01b,#3ddc84)}
.mm-up{color:#0f7a3a;font-weight:700}.mm-down{color:#c0352b;font-weight:700}.mm-new{color:#1f4fb4;font-weight:700}
.mm-days{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11.5px;font-weight:700;background:#e3f6ea;color:#0f7a3a}
.mm-days.low{background:#fff2d6;color:#8a5a00}.mm-days.out{background:#fde8e8;color:#b42318}.mm-days.na{background:#eef2ef;color:#6a7a8c}
.mm-foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 18px 12px;font-size:12.5px;color:#5b6f63}
.mm-foot .mm-sp{flex:1}
.mm-msg{color:#b42318}
.mm-empty{text-align:center;color:#6a7a8c;padding:30px!important}
@media (max-width:1100px){.mm-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.mm-t .h-md{display:none}}
@media (max-width:760px){.mm-dlg{height:96vh;width:100vw;border-radius:0}.mm-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.mm-t .h-sm{display:none}.mm-bar input[type=date]{width:128px}.mm-head h3{font-size:17px}}
`;
function addCss() { if (document.getElementById('mm-css')) return; const s = document.createElement('style'); s.id = 'mm-css'; s.textContent = CSS; document.head.appendChild(s); }

const PRESETS = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['90', 'Last 90 days'], ['year', 'This year']];
function presetRange(k) {
  const t = istToday();
  if (k === 'today') return [t, t];
  if (k === 'month') return [t.slice(0, 8) + '01', t];
  if (k === 'lastmonth') { const e = addDays(t.slice(0, 8) + '01', -1); return [e.slice(0, 8) + '01', e]; }
  if (k === 'year') return [t.slice(0, 5) + '01-01', t];
  return [addDays(t, -(Number(k) - 1)), t];
}
const SORTS = {
  qty: { l: 'Quantity sold — highest first', f: (a, b) => b.net_qty - a.net_qty || b.net_amount - a.net_amount },
  amount: { l: 'Sales amount — highest first', f: (a, b) => b.net_amount - a.net_amount || b.net_qty - a.net_qty },
  profit: { l: 'Profit — highest first', f: (a, b) => b.est_profit - a.est_profit },
  bills: { l: 'Bills — most first', f: (a, b) => b.bills - a.bills || b.net_qty - a.net_qty },
  perday: { l: 'Sold per day — fastest first', f: (a, b) => b.perDay - a.perDay },
  daysleft: { l: 'Days of stock left — fewest first', f: (a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || b.perDay - a.perDay },
  trend: { l: 'Growth vs before — biggest first', f: (a, b) => (b.trend ?? -1e9) - (a.trend ?? -1e9) },
  stock: { l: 'Stock now — most first', f: (a, b) => b.stock_sellable - a.stock_sellable },
  last: { l: 'Last sold — most recent first', f: (a, b) => String(b.last_sold || b.last_sold_ever || '').localeCompare(String(a.last_sold || a.last_sold_ever || '')) },
  name: { l: 'Name A → Z', f: (a, b) => String(a.name).localeCompare(String(b.name)) }
};

// opts: { sb, shop, from, to, onShowBills(name, from, to) }
export function openMedicineMovement(opts) {
  addCss();
  const { sb } = opts;
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('pp_mm_v1') || '{}'); } catch { /* ignore */ }
  const st = { preset: opts.preset || saved.preset || '30', from: '', to: '', sort: saved.sort || 'qty', dir: 1, q: '', form: '', cat: '', show: 'sold', compare: saved.compare ?? true, cover: +saved.cover || 30, rows: [], prev: new Map(), loaded: '' };
  [st.from, st.to] = opts.from && opts.to ? [opts.from, opts.to] : presetRange(st.preset);
  if (opts.from) st.preset = '';
  const d = document.createElement('dialog'); d.className = 'mm-dlg'; d.id = 'medMoveDialog';
  d.innerHTML = `<div class="mm">
    <div class="mm-head"><div><h3>💊 Medicine sales &amp; fast movers</h3><p>Every medicine sold between two dates — quantity, sales amount, profit and stock now. Find your fastest-moving medicines and what to reorder.</p></div>
      <button type="button" class="mm-btn mm-x" data-close>Close</button></div>
    <div class="mm-bar">
      <label class="mm-l" for="mmFrom">From</label><input type="date" id="mmFrom" max="${istToday()}">
      <label class="mm-l" for="mmTo">To</label><input type="date" id="mmTo" max="${istToday()}">
      <button type="button" class="mm-btn solid" data-apply>Show</button>
      <div class="mm-chips" data-chips>${PRESETS.map(([k, l]) => `<button type="button" data-p="${k}">${l}</button>`).join('')}</div>
    </div>
    <div class="mm-bar">
      <input type="search" id="mmQ" placeholder="Search medicine…" aria-label="Search medicine" style="width:190px">
      <select id="mmForm" aria-label="Dosage form"><option value="">All dosage forms</option></select>
      <select id="mmCat" aria-label="Category"><option value="">All categories</option></select>
      <select id="mmShow" aria-label="Show"><option value="sold">Medicines sold</option><option value="reorder">Fast movers to reorder (stock ≤ 15 days)</option><option value="unsold">Not sold in this period but in stock (slow / dead stock)</option><option value="all">Sold + not sold (all with stock)</option></select>
      <select id="mmSort" aria-label="Sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}">Sort: ${v.l}</option>`).join('')}</select>
      <label class="mm-chk" title="Compare every medicine with the same number of days just before"><input type="checkbox" id="mmCmp"> Compare with the period before</label>
      <span class="mm-sp"></span>
      <button type="button" class="mm-btn" data-xls>⬇ Excel</button><button type="button" class="mm-btn" data-pdf>⬇ PDF</button>
    </div>
    <div class="mm-kpis" data-kpis></div>
    <div class="mm-wrap"><table class="mm-t"><colgroup>
        <col style="width:30%"><col style="width:10%"><col class="h-sm" style="width:7%"><col style="width:14%"><col class="h-md" style="width:11%"><col class="h-sm" style="width:10%"><col style="width:11%"><col class="h-md" style="width:9%">
      </colgroup><thead><tr>
        <th data-s="name">#  Medicine</th><th class="r" data-s="qty">Qty sold</th><th class="r h-sm" data-s="bills">Bills</th><th class="r" data-s="amount">Sales amount</th><th class="r h-md" data-s="profit">Est. profit</th><th class="r h-sm" data-s="stock">Stock now</th><th class="c" data-s="daysleft">Days left</th><th class="h-md" data-s="last">Last sold</th>
      </tr></thead><tbody data-rows><tr><td colspan="8" class="mm-empty">Loading…</td></tr></tbody></table></div>
    <div class="mm-foot"><span data-info></span><span class="mm-sp"></span><span>Qty in units (tablets / ml / pieces), returns deducted · amount after item and bill discounts, incl. GST · days left = sellable stock ÷ sold per day · order for <select id="mmCover" aria-label="Order cover days" style="height:26px;border:1px solid #cfd8d3;border-radius:6px"><option value="15">15</option><option value="30">30</option><option value="45">45</option><option value="60">60</option></select> days</span></div>
  </div>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s), $ = id => d.querySelector('#' + id);
  const save = () => { try { localStorage.setItem('pp_mm_v1', JSON.stringify({ preset: st.preset, sort: st.sort, compare: st.compare, cover: st.cover })); } catch { /* ignore */ } };
  const paintBar = () => {
    $('mmFrom').value = st.from; $('mmTo').value = st.to; $('mmSort').value = st.sort; $('mmCmp').checked = st.compare; $('mmShow').value = st.show; $('mmCover').value = String(st.cover);
    d.querySelectorAll('[data-chips] [data-p]').forEach(b => b.classList.toggle('on', b.dataset.p === st.preset));
    d.querySelectorAll('.mm-t th[data-s]').forEach(th => { th.classList.toggle('on', th.dataset.s === st.sort); th.querySelector('.ar')?.remove(); if (th.dataset.s === st.sort) th.insertAdjacentHTML('beforeend', `<span class="ar">${st.dir > 0 ? '▼' : '▲'}</span>`); });
  };
  const say = t => { q('[data-rows]').innerHTML = `<tr><td colspan="8" class="mm-empty">${t}</td></tr>`; };

  async function load() {
    paintBar();
    if (!st.from || !st.to || st.to < st.from) { say('Choose a “from” date that is on or before the “to” date.'); return; }
    const key = `${st.from}|${st.to}|${st.compare}|${st.show !== 'sold' && st.show !== 'reorder'}`;
    if (key === st.loaded) return draw();
    say('Loading sales…');
    const unsold = st.show === 'unsold' || st.show === 'all';
    const len = daysIn(st.from, st.to), pf = addDays(st.from, -len), pt = addDays(st.from, -1);
    const [cur, prev] = await Promise.all([
      sb.rpc('sales_medicine_movement', { p_from: st.from, p_to: st.to, p_include_unsold: unsold }),
      st.compare ? sb.rpc('sales_medicine_movement', { p_from: pf, p_to: pt, p_include_unsold: false }) : Promise.resolve({ data: [] })
    ]);
    if (cur.error) {
      const m = cur.error.message || '';
      say(/sales_medicine_movement|schema cache|does not exist|Could not find/i.test(m) ? 'This needs database migration <b>0052_medicine_sales_movement.sql</b>. Ask the admin to run it once in Supabase (SQL editor).' : esc(m));
      return;
    }
    st.prev = new Map((prev.data || []).map(r => [r.medicine_id, r]));
    st.rows = (cur.data || []).map(r => ({ ...r, ...Object.fromEntries(['qty_sold', 'qty_returned', 'net_qty', 'gross_amount', 'bill_discount', 'returns_amount', 'net_amount', 'est_cost', 'est_profit', 'stock_sellable', 'stock_total', 'reorder_level', 'mrp_now'].map(k => [k, num(r[k])])) }));
    st.loaded = key;
    const forms = [...new Set(st.rows.map(r => r.dosage_form).filter(Boolean))].sort(), cats = [...new Set(st.rows.map(r => r.category).filter(Boolean))].sort();
    $('mmForm').innerHTML = `<option value="">All dosage forms</option>${forms.map(f => `<option${f === st.form ? ' selected' : ''}>${esc(f)}</option>`).join('')}`;
    $('mmCat').innerHTML = `<option value="">All categories</option>${cats.map(f => `<option${f === st.cat ? ' selected' : ''}>${esc(f)}</option>`).join('')}`;
    draw();
  }
  function compute() {
    const len = daysIn(st.from, st.to);
    const rows = st.rows.map(r => {
      const perDay = Math.max(0, r.net_qty) / len;
      const daysLeft = perDay > 0 ? r.stock_sellable / perDay : null;
      const p = st.prev.get(r.medicine_id), pq = p ? num(p.net_qty) : 0;
      const trend = !st.compare ? null : pq > 0 ? (r.net_qty - pq) / pq * 100 : r.net_qty > 0 ? Infinity : null;
      const order = perDay > 0 ? Math.max(0, Math.ceil(perDay * st.cover - r.stock_sellable)) : 0;
      return { ...r, perDay, daysLeft, trend, prevQty: pq, order, margin: r.net_amount > 0 ? r.est_profit / r.net_amount * 100 : null };
    });
    // ABC: A = medicines making the first 80 % of sales amount, B = next 15 %, C = the rest
    const total = rows.reduce((a, r) => a + Math.max(0, r.net_amount), 0);
    let cum = 0;
    [...rows].filter(r => r.net_amount > 0).sort((a, b) => b.net_amount - a.net_amount).forEach(r => { const before = cum; cum += r.net_amount; r.abc = before < total * 0.8 ? 'A' : before < total * 0.95 ? 'B' : 'C'; r.share = total ? r.net_amount / total * 100 : 0; });
    // rank by quantity (fastest first)
    [...rows].filter(r => r.net_qty > 0).sort(SORTS.qty.f).forEach((r, i) => { r.rank = i + 1; });
    return { rows, total, len };
  }
  let view = [];
  function draw() {
    paintBar();
    const { rows, total, len } = compute();
    const qq = st.q.trim().toLowerCase();
    view = rows.filter(r => (!st.form || r.dosage_form === st.form) && (!st.cat || r.category === st.cat)
      && (!qq || `${r.name} ${r.strength || ''} ${r.brand || ''}`.toLowerCase().includes(qq))
      && (st.show === 'sold' ? r.qty_sold > 0 || r.qty_returned > 0 : st.show === 'unsold' ? !(r.qty_sold > 0) && r.stock_total > 0 : st.show === 'reorder' ? r.perDay > 0 && (r.daysLeft ?? 1e9) <= 15 : true));
    const f = SORTS[st.sort]?.f || SORTS.qty.f;
    view.sort((a, b) => f(a, b) * st.dir || String(a.name).localeCompare(String(b.name)));
    // KPIs (for what is shown)
    const sold = view.filter(r => r.net_qty > 0), units = sold.reduce((a, r) => a + r.net_qty, 0), amt = view.reduce((a, r) => a + r.net_amount, 0), prof = view.reduce((a, r) => a + r.est_profit, 0);
    const aCount = rows.filter(r => r.abc === 'A').length, soldAll = rows.filter(r => r.net_amount > 0).length;
    const reorder = rows.filter(r => r.perDay > 0 && (r.daysLeft ?? 1e9) <= 15).length;
    const fastest = [...rows].filter(r => r.net_qty > 0).sort(SORTS.qty.f)[0];
    const prevUnits = [...st.prev.values()].reduce((a, r) => a + num(r.net_qty), 0), allUnits = rows.reduce((a, r) => a + Math.max(0, r.net_qty), 0);
    q('[data-kpis]').innerHTML = `
      <div class="mm-kpi"><small>Medicines sold</small><b>${sold.length.toLocaleString('en-IN')}</b><span>${len} day${len === 1 ? '' : 's'} · ${dmy(st.from)} – ${dmy(st.to)}</span></div>
      <div class="mm-kpi"><small>Units sold (net)</small><b>${qty(units)}</b><span>${st.compare && prevUnits ? `${allUnits >= prevUnits ? '▲' : '▼'} ${Math.abs((allUnits - prevUnits) / prevUnits * 100).toFixed(1)}% vs before` : `${qty(units / len)} a day`}</span></div>
      <div class="mm-kpi good"><small>Sales amount</small><b>${inr0(amt)}</b><span>${inr0(amt / len)} a day</span></div>
      <div class="mm-kpi"><small>Est. profit</small><b>${inr0(prof)}</b><span>${amt > 0 ? `${(prof / amt * 100).toFixed(1)}% margin` : '—'}</span></div>
      <div class="mm-kpi"><small>80% of sales from</small><b>${aCount} medicine${aCount === 1 ? '' : 's'}</b><span>${soldAll ? `${(aCount / soldAll * 100).toFixed(0)}% of medicines sold (class A)` : '—'}</span></div>
      <div class="mm-kpi ${reorder ? 'warn' : ''}"><small>Fast movers to reorder</small><b>${reorder}</b><span>${fastest ? `Fastest: ${esc(fastest.name)} (${qty(fastest.perDay)}/day)` : 'stock ≤ 15 days'}</span></div>`;
    if (!view.length) { say(st.show === 'unsold' ? 'Every medicine in stock sold at least once in this period.' : st.show === 'reorder' ? 'No fast-moving medicine is running low (all have more than 15 days of stock).' : 'No medicines sold in this period.'); q('[data-info]').textContent = ''; return; }
    const maxShare = Math.max(1, ...view.map(r => r.share || 0));
    const trendTxt = r => r.trend == null ? '' : r.trend === Infinity ? '<span class="mm-new">New</span>' : `<span class="${r.trend >= 0 ? 'mm-up' : 'mm-down'}">${r.trend >= 0 ? '▲' : '▼'} ${Math.abs(r.trend).toFixed(0)}%</span>`;
    const days = r => {
      if (r.stock_sellable <= 0) return `<span class="mm-days out">Out of stock</span>${r.perDay > 0 ? `<small>order ~${qty(r.order)}</small>` : ''}`;
      if (r.daysLeft == null) return '<span class="mm-days na">No sales</span>';
      const dl = Math.floor(r.daysLeft);
      return `<span class="mm-days ${dl <= 7 ? 'out' : dl <= 15 ? 'low' : ''}">${dl > 365 ? '365+' : dl} day${dl === 1 ? '' : 's'}</span>${r.order > 0 ? `<small>order ~${qty(r.order)}</small>` : ''}`;
    };
    q('[data-rows]').innerHTML = view.slice(0, 1500).map(r => `<tr data-id="${r.medicine_id}">
      <td><div class="mm-name"><span class="mm-rank ${r.rank <= 3 ? `t${r.rank}` : ''}" title="Rank by quantity sold">${r.rank || '–'}</span>${r.abc ? `<span class="mm-abc ${r.abc}" title="Class ${r.abc}: ${r.abc === 'A' ? 'top 80% of sales' : r.abc === 'B' ? 'next 15% of sales' : 'last 5% of sales'}">${r.abc}</span>` : ''}<button type="button" data-bills="${esc(r.name)}" title="Show the bills with ${esc(r.name)}">${esc(r.name)}${r.strength && !String(r.name).includes(r.strength) ? ` ${esc(r.strength)}` : ''}</button>${r.need_doctor_sheet ? '<span class="mm-rx">Rx</span>' : ''}</div>
        <small>${esc([r.dosage_form, r.brand, r.category].filter(Boolean).join(' · ') || '—')}${r.active ? '' : ' · inactive'}</small></td>
      <td class="r"><b>${qty(r.net_qty)}</b><small>${r.qty_returned > 0 ? `${qty(r.qty_sold)} − ${qty(r.qty_returned)} ret.` : `${qty(r.perDay)}/day`}</small></td>
      <td class="r h-sm">${r.bills}<small>${r.days_sold} day${r.days_sold === 1 ? '' : 's'}</small></td>
      <td class="r"><b>${inr(r.net_amount)}</b><small>${r.share ? `${r.share.toFixed(1)}% ` : ''}${trendTxt(r)}</small>${r.share ? `<div class="mm-bar2"><i style="width:${(r.share / maxShare * 100).toFixed(1)}%"></i></div>` : ''}</td>
      <td class="r h-md">${inr(r.est_profit)}<small>${r.margin == null ? '' : `${r.margin.toFixed(1)}% margin`}</small></td>
      <td class="r h-sm"><b>${qty(r.stock_sellable)}</b><small>${r.next_expiry ? `exp ${my(r.next_expiry)}` : r.stock_total > 0 ? 'expired / blocked' : '—'}</small></td>
      <td class="c">${days(r)}</td>
      <td class="h-md">${dmy(r.last_sold || r.last_sold_ever)}<small>${r.last_sold ? (r.first_sold && r.first_sold !== r.last_sold ? `first ${dmy(r.first_sold)}` : '') : r.last_sold_ever ? 'before this period' : 'never sold'}</small></td>
    </tr>`).join('') + (view.length > 1500 ? `<tr><td colspan="8" class="mm-empty">Showing 1,500 of ${view.length} — narrow the list or download Excel for all.</td></tr>` : '');
    q('[data-info]').textContent = `${view.length} medicine(s) listed · ${SORTS[st.sort].l.toLowerCase()}${st.dir < 0 ? ' (reversed)' : ''}`;
  }
  // downloads (export.js): every listed medicine
  const exportDef = () => ({
    id: 'medicine-sales', title: 'Medicine sales & fast movers', note: `Quantity in units, returns deducted. Amount after item and bill discounts (incl. GST). Days left = sellable stock ÷ sold per day. Order = for ${st.cover} days.`,
    cols: [{ k: 'rank', l: '#', t: 'int', w: 0.5 }, { k: 'abc', l: 'Class', t: 'text', w: 0.6 }, { k: 'medicine', l: 'Medicine', t: 'text', w: 3 }, { k: 'dosage_form', l: 'Form', t: 'text', w: 1.2 },
      { k: 'qty_sold', l: 'Sold', t: 'qty', w: 0.9, sum: true }, { k: 'qty_returned', l: 'Returned', t: 'qty', w: 0.9, sum: true }, { k: 'net_qty', l: 'Net qty', t: 'qty', w: 0.9, sum: true }, { k: 'bills', l: 'Bills', t: 'int', w: 0.7, sum: true },
      { k: 'net_amount', l: 'Sales amount (Rs.)', t: 'money', w: 1.3, sum: true }, { k: 'share', l: 'Share', t: 'pct', w: 0.8 }, { k: 'est_profit', l: 'Est. profit (Rs.)', t: 'money', w: 1.2, sum: true },
      { k: 'per_day', l: 'Per day', t: 'qty', w: 0.8 }, { k: 'stock_sellable', l: 'Stock now', t: 'qty', w: 0.9 }, { k: 'days_left', l: 'Days left', t: 'int', w: 0.8 }, { k: 'order', l: `Order (${st.cover} d)`, t: 'qty', w: 0.9 }, { k: 'last', l: 'Last sold', t: 'date', w: 1.2 }]
  });
  const exportRows = () => view.map(r => ({ rank: r.rank || null, abc: r.abc || '', medicine: `${r.name}${r.strength && !String(r.name).includes(r.strength) ? ` ${r.strength}` : ''}`, dosage_form: r.dosage_form || '', qty_sold: r.qty_sold, qty_returned: r.qty_returned, net_qty: r.net_qty, bills: r.bills, net_amount: r.net_amount, share: r.share ? Math.round(r.share * 100) / 100 : 0, est_profit: r.est_profit, per_day: Math.round(r.perDay * 100) / 100, stock_sellable: r.stock_sellable, days_left: r.daysLeft == null ? null : Math.floor(r.daysLeft), order: r.order, last: r.last_sold || r.last_sold_ever || '' }));
  const meta = () => ({ shop: opts.shop || 'PALLIKKAL PHARMACY', subtitle: `${dmy(st.from)} – ${dmy(st.to)} · ${SORTS[st.sort].l}${st.form ? ` · ${st.form}` : ''}${st.cat ? ` · ${st.cat}` : ''}`, generated: new Date().toLocaleString('en-IN', { timeZone: TZ }), stamp: `${st.from}_to_${st.to}` });
  // events
  d.addEventListener('click', async e => {
    if (e.target.closest('[data-close]')) return d.close();
    const p = e.target.closest('[data-p]'); if (p) { st.preset = p.dataset.p; [st.from, st.to] = presetRange(st.preset); save(); return load(); }
    if (e.target.closest('[data-apply]')) { st.from = $('mmFrom').value; st.to = $('mmTo').value; if (st.to < st.from) [st.from, st.to] = [st.to, st.from]; st.preset = ''; return load(); }
    const th = e.target.closest('th[data-s]'); if (th) { if (st.sort === th.dataset.s) st.dir *= -1; else { st.sort = th.dataset.s; st.dir = 1; } save(); return draw(); }
    const bl = e.target.closest('[data-bills]'); if (bl && opts.onShowBills) { d.close(); return opts.onShowBills(bl.dataset.bills, st.from, st.to); }
    const x = e.target.closest('[data-xls],[data-pdf]');
    if (x) { if (!view.length) return; x.disabled = true; try { await (x.matches('[data-xls]') ? downloadXlsx : downloadPdf)(exportDef(), exportRows(), meta()); } catch (err) { q('[data-info]').innerHTML = `<span class="mm-msg">Download failed: ${esc(err.message || err)}</span>`; } x.disabled = false; }
  });
  d.addEventListener('change', e => {
    const id = e.target.id;
    if (id === 'mmSort') { st.sort = e.target.value; st.dir = 1; save(); return draw(); }
    if (id === 'mmForm') { st.form = e.target.value; return draw(); }
    if (id === 'mmCat') { st.cat = e.target.value; return draw(); }
    if (id === 'mmShow') { st.show = e.target.value; return load(); }
    if (id === 'mmCmp') { st.compare = e.target.checked; save(); return load(); }
    if (id === 'mmCover') { st.cover = +e.target.value; save(); return draw(); }
    if (id === 'mmFrom' || id === 'mmTo') { st.from = $('mmFrom').value; st.to = $('mmTo').value; if (st.from && st.to) { if (st.to < st.from) [st.from, st.to] = [st.to, st.from]; st.preset = ''; load(); } }
  });
  $('mmQ').addEventListener('input', () => { st.q = $('mmQ').value; clearTimeout(draw.t); draw.t = setTimeout(draw, 150); });
  d.addEventListener('close', () => d.remove());
  d.showModal();
  load();
  return d;
}

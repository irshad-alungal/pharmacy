// v100.8 · ORDER — look up one medicine and see where it was bought, at what cost, which supplier is best, how fast it sells and what to order.
//   • "Needs ordering": medicines that sell but are out or running low (stock ÷ sales per day), most urgent first.
//   • Search a medicine → stock, sales speed, days of stock left, best supplier, supplier comparison,
//     price trend and the full purchase history (migration 0064: order_insights / order_needed).
//   • Order list: add medicines, they are grouped by supplier — copy, WhatsApp or print one order per supplier.
// Costs are shown to Admin / Super Admin only (Admin staff see suppliers, quantities, stock and sales but no money).
import { sb } from './supabase-client.js';
import { mountShell } from './navigation.js';
import { esc } from './utils.js';
import { searchBox, mountGlobalSearch } from './global-search.js';
import { registerLive } from './live-updates.js';

const prof = await mountShell('order', 'Order', { layout: 'brand' });
const $ = id => document.getElementById(id);
if (!prof?.branch_id) { $('view').innerHTML = '<p class="notice">Your profile has no assigned branch.</p>'; throw new Error('Missing branch'); }
$('ppSearchSlot').innerHTML = searchBox('ppSearch');
mountGlobalSearch({ sb, prof });

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const money = v => v == null ? '—' : INR.format(num(v));
const qtyf = v => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(num(v));
const DATE = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dmy = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? DATE.format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))) : '—'; };
const MON = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const exp = d => { const m = /^(\d{4})-(\d{2})/.exec(String(d || '')); return m ? `${m[2]}/${m[1].slice(2)}` : '—'; };
const nm = m => `${m.name || ''}${m.strength ? ' ' + m.strength : ''}`.trim();
const utc = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
const daysBetween = (a, b) => Math.round((utc(a) - utc(b)) / 864e5);
const COLORS = ['#12a01b', '#1d4ed8', '#e57c00', '#7c3aed', '#d92d20', '#0891b2', '#a16207', '#be185d'];
const isCost = ['super_admin', 'admin'].includes(prof.role);
const LS_LIST = `pp_order_list_v1:${prof.branch_id}`, LS_RECENT = `pp_order_recent_v1:${prof.branch_id}`;
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
let list = lsGet(LS_LIST, []);          // [{ id, name, qty, supplier, phone }]
let recent = lsGet(LS_RECENT, []);      // [{ id, name }]
let cur = null;                         // insights of the medicine on screen
let cover = 30;                         // days of stock to order for
void isCost;

$('view').innerHTML = `<div class="od">
  <div class="od-hero"><div><h2>Order</h2><p>Where did we buy it, at what cost, who is cheapest, and how much should we order?</p></div>
    <div class="od-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="odQ" type="search" placeholder="Search a medicine to see its purchase history…" autocomplete="off" aria-label="Search medicine"><div class="od-sug" id="odSug" hidden></div></div>
    <button type="button" class="od-btn dark" id="odListBtn">Order list <b id="odCount">0</b></button></div>
  <div class="od-recent" id="odRecent"></div>
  <div id="odBody"></div></div>`;

// ---------------- search
let sugT = null, sugSeq = 0;
$('odQ').addEventListener('input', () => { clearTimeout(sugT); sugT = setTimeout(suggest, 180); });
$('odQ').addEventListener('focus', () => { if ($('odQ').value.trim()) suggest(); });
$('odQ').addEventListener('keydown', e => {
  const items = [...$('odSug').querySelectorAll('button[data-id]')]; let on = items.findIndex(b => b.classList.contains('on'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!items.length) return; items[on]?.classList.remove('on'); on = e.key === 'ArrowDown' ? (on + 1) % items.length : (on - 1 + items.length) % items.length; items[on].classList.add('on'); items[on].scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'Enter') { e.preventDefault(); (items[on] || items[0])?.click(); }
  else if (e.key === 'Escape') $('odSug').hidden = true;
});
document.addEventListener('click', e => { if (!e.target.closest('.od-search')) $('odSug').hidden = true; });
async function suggest() {
  const q = $('odQ').value.trim(), seq = ++sugSeq;
  if (q.length < 2) { $('odSug').hidden = true; return; }
  const s = q.replace(/[%,()]/g, ' ');
  const { data, error } = await sb.from('medicines').select('id,name,strength,brand,mrp,active').eq('branch_id', prof.branch_id).eq('active', true)
    .or(`name.ilike.%${s}%,brand.ilike.%${s}%,generic_name.ilike.%${s}%`).order('name').limit(14);
  if (seq !== sugSeq) return;
  $('odSug').hidden = false;
  $('odSug').innerHTML = error ? `<div class="none">${esc(error.message)}</div>` : (data || []).length
    ? data.map(m => `<button type="button" data-id="${esc(m.id)}" data-name="${esc(nm(m))}"><span>${esc(nm(m))}${m.brand ? ` <small>· ${esc(m.brand)}</small>` : ''}</span><small>MRP ${money(m.mrp)}</small></button>`).join('')
    : '<div class="none">No medicine found.</div>';
}
$('odSug').addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) { $('odSug').hidden = true; $('odQ').value = b.dataset.name; open(b.dataset.id); } });
function renderRecent() {
  $('odRecent').innerHTML = recent.length ? `<span>Recent:</span>${recent.map(r => `<button type="button" class="od-chip" data-open="${esc(r.id)}">${esc(r.name)}</button>`).join('')}` : '';
}
$('odRecent').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) open(b.dataset.open); });

// ---------------- needs ordering
async function showNeeded() {
  cur = null; $('odBody').innerHTML = '<div class="od-card od-empty">Loading…</div>';
  const { data, error } = await sb.rpc('order_needed', { p_limit: 80 });
  if (error) return fail(error);
  const rows = data?.rows || [], cost = !!data?.costs;
  $('odBody').innerHTML = `<div class="od-card"><h3>Needs ordering <small>medicines that sell, but are out of stock or will run out within about two weeks</small></h3>
    ${rows.length ? `<div class="od-wrap"><table><thead><tr><th>Medicine</th><th></th><th class="r">In stock</th><th class="r">Sold 30 d</th><th class="r">Per day</th><th class="r">Days left</th><th>Last bought from</th>${cost ? '<th class="r">Last cost / unit</th>' : ''}<th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td class="nm">${esc(nm(r))}</td><td>${r.state === 'out' ? '<span class="od-tag r">Out of stock</span>' : '<span class="od-tag o">Low</span>'}</td>
        <td class="r">${qtyf(r.on_hand)}</td><td class="r">${qtyf(r.sold_30)}</td><td class="r">${qtyf(r.per_day)}</td><td class="r">${r.days_left == null ? '—' : qtyf(r.days_left)}</td>
        <td>${esc(r.last_supplier || '—')}${r.last_date ? ` <small>· ${dmy(r.last_date)}</small>` : ''}</td>${cost ? `<td class="r">${money(r.last_cost_unit)}</td>` : ''}
        <td><button type="button" class="od-btn" data-open="${esc(r.id)}">Check</button></td></tr>`).join('')}</tbody></table></div>`
      : '<div class="od-empty">Nothing urgent — every medicine that sells has enough stock. Search a medicine above to compare suppliers.</div>'}</div>`;
}
$('odBody').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) open(b.dataset.open); });
const fail = err => { $('odBody').innerHTML = `<div class="od-card od-empty">${/order_insights|order_needed|schema cache|does not exist/i.test(String(err?.message)) ? 'The Order section needs database migration 0064_order_insights.sql (ask the admin to run it once in Supabase).' : esc(err?.message || err)}</div>`; };

// ---------------- one medicine
async function open(id, { quiet = false } = {}) {
  if (!quiet) $('odBody').innerHTML = '<div class="od-card od-empty">Loading purchase history…</div>';
  const { data, error } = await sb.rpc('order_insights', { p_medicine: id });
  if (error) return fail(error);
  cur = data; history.replaceState(null, '', `order.html?med=${encodeURIComponent(id)}`);
  recent = [{ id, name: nm(data.medicine) }, ...recent.filter(r => r.id !== id)].slice(0, 8); lsSet(LS_RECENT, recent); renderRecent();
  draw();
}
const perDay = s => Math.max(num(s.qty_30) / 30, num(s.qty_90) / 90);
function draw() {
  const d = cur, m = d.medicine, st = d.stock, sl = d.sales, sup = d.suppliers || [], hist = d.history || [], cost = !!d.costs;
  const pd = perDay(sl), onHand = num(st.on_hand), daysLeft = pd > 0 ? onHand / pd : null;
  const lastPack = Math.max(1, num(hist[0]?.pack) || num(sup[0]?.last_pack) || 1);
  const recentSup = sup.filter(s => s.last_date && daysBetween(d.today, s.last_date) <= 365);
  const pool = recentSup.length ? recentSup : sup;
  const withCost = pool.filter(s => s.last_cost_unit != null);
  const cheapest = cost && withCost.length ? withCost.reduce((a, b) => num(b.last_cost_unit) < num(a.last_cost_unit) ? b : a) : null;
  const bestAvg = cost && pool.filter(s => s.avg_cost_unit != null).length ? pool.filter(s => s.avg_cost_unit != null).reduce((a, b) => num(b.avg_cost_unit) < num(a.avg_cost_unit) ? b : a) : null;
  const mostFree = pool.filter(s => num(s.free_pct) > 0).sort((a, b) => num(b.free_pct) - num(a.free_pct))[0] || null;
  const fastest = pool.filter(s => s.lead_days != null).sort((a, b) => num(a.lead_days) - num(b.lead_days))[0] || null;
  const dearest = cost && withCost.length > 1 ? withCost.reduce((a, b) => num(b.last_cost_unit) > num(a.last_cost_unit) ? b : a) : null;
  const need = Math.max(0, Math.ceil(pd * cover - onHand)), needPacks = Math.ceil(need / lastPack), needUnits = needPacks * lastPack;
  const tagsFor = s => [cheapest && s === cheapest ? '<span class="od-tag g">Cheapest last time</span>' : '', bestAvg && s === bestAvg ? '<span class="od-tag b">Best average</span>' : '',
    mostFree && s === mostFree ? '<span class="od-tag p">Most free goods</span>' : '', fastest && s === fastest ? '<span class="od-tag o">Fastest</span>' : ''].join('');
  const dl = daysLeft;
  $('odBody').innerHTML = `
  <div class="od-card"><div class="od-head"><div><p class="od-name">${esc(nm(m))}</p>
      <p class="od-sub">${[m.brand, m.generic, m.form, m.shelf ? 'Shelf ' + m.shelf : ''].filter(Boolean).map(esc).join(' · ')} · MRP ${money(m.mrp)}${m.tax_rate != null ? ` · GST ${num(m.tax_rate)}%` : ''}</p></div>
      <button type="button" class="od-btn" id="odBack">← Needs ordering</button></div>
    <div class="od-kpis">
      <div class="od-kpi ${onHand <= 0 ? 'bad' : dl != null && dl < 14 ? 'warn' : 'good'}"><span>In stock</span><b>${qtyf(onHand)}</b><small>${st.nearest_expiry ? `nearest expiry ${exp(st.nearest_expiry)}` : 'units'}${num(st.expired) ? ` · ${qtyf(st.expired)} expired` : ''}</small></div>
      <div class="od-kpi"><span>Sold last 30 days</span><b>${qtyf(sl.qty_30)}</b><small>${qtyf(pd)} / day · ${sl.bills_30} bills</small></div>
      <div class="od-kpi ${dl == null ? '' : dl < 7 ? 'bad' : dl < 14 ? 'warn' : 'good'}"><span>Stock lasts</span><b>${dl == null ? '—' : dl < 1 ? 'under a day' : `${qtyf(dl)} days`}</b><small>at the current selling speed</small></div>
      <div class="od-kpi"><span>Last sold</span><b>${sl.last_sold ? dmy(sl.last_sold) : '—'}</b><small>${qtyf(sl.qty_365)} sold in a year</small></div>
      <div class="od-kpi"><span>Last bought</span><b>${hist[0] ? dmy(hist[0].date) : sup[0]?.last_date ? dmy(sup[0].last_date) : '—'}</b><small>${d.order_every_days != null ? `bought about every ${qtyf(d.order_every_days)} days` : `${sup.reduce((a, s) => a + num(s.orders), 0)} purchase bill(s)`}</small></div>
      ${cost && hist[0]?.margin_pct != null ? `<div class="od-kpi ${num(hist[0].margin_pct) < 10 ? 'warn' : ''}"><span>Margin at last purchase</span><b>${qtyf(hist[0].margin_pct)}%</b><small>MRP without GST − cost</small></div>` : ''}</div></div>

  ${cheapest ? `<div class="od-best"><div><div class="od-tag g">BEST VALUE</div><div class="big">${esc(cheapest.name || 'Supplier')}</div></div>
      <div><p><b>${money(cheapest.last_cost_unit)}</b> per unit · <b>${money(num(cheapest.last_cost_unit) * lastPack)}</b> per pack of ${lastPack} <small>(without GST, after discount and free goods)</small></p>
      <p>Bought ${dmy(cheapest.last_date)} · ${cheapest.orders} time(s) · ${cheapest.last_terms ? 'terms: ' + esc(cheapest.last_terms) : 'terms not recorded'}</p>
      ${dearest && dearest !== cheapest ? `<p>${money(num(dearest.last_cost_unit) - num(cheapest.last_cost_unit))} per unit (${qtyf((num(dearest.last_cost_unit) / num(cheapest.last_cost_unit) - 1) * 100)}%) cheaper than ${esc(dearest.name)}.</p>` : ''}</div></div>` : ''}

  <div class="od-card"><h3>Order this <small>stock ÷ selling speed</small></h3>
    <div class="od-act"><label>Stock for
        <select id="odCover">${[7, 15, 30, 45, 60].map(x => `<option value="${x}" ${x === cover ? 'selected' : ''}>${x} days</option>`).join('')}</select></label>
      <label>Order (units)<input id="odQty" type="number" min="1" step="1" value="${need ? needUnits : lastPack}"></label>
      <label>From<select id="odSup">${sup.length ? sup.map(s => `<option value="${esc(s.distributor_id)}" ${(cheapest || sup[0]) === s ? 'selected' : ''}>${esc(s.name || 'Supplier')}${cost && s.last_cost_unit != null ? ' — ' + money(s.last_cost_unit) + '/unit' : ''}</option>`).join('') : '<option value="">(no supplier yet)</option>'}</select></label>
      <button type="button" class="od-btn solid" id="odAdd">Add to order list</button>
      <button type="button" class="od-btn" id="odBuy">New purchase bill →</button></div>
    <p class="od-note">${need ? `For ${cover} days you need about <b>${qtyf(need)}</b> more units (${needPacks} pack${needPacks === 1 ? '' : 's'} of ${lastPack}).` : `Enough stock for ${cover} days at the current speed.`}</p></div>

  <div class="od-card"><h3>Suppliers compared <small>${sup.length} supplier${sup.length === 1 ? '' : 's'} · all purchases</small></h3>
    ${sup.length ? `<div class="od-wrap"><table><thead><tr><th>Supplier</th><th></th><th class="r">Times bought</th><th>Last bought</th>${cost ? '<th class="r">Last cost / unit</th><th class="r">Average</th><th class="r">Best ever</th><th class="r">Avg discount</th>' : ''}<th class="r">Free goods</th><th class="r">Delivery</th><th>Terms</th></tr></thead><tbody>
      ${sup.map(s => `<tr class="${s === cheapest ? 'best' : ''}"><td class="nm">${esc(s.name || '—')}${s.phone ? `<br><small>${esc(s.phone)}</small>` : ''}</td><td>${tagsFor(s)}</td><td class="r">${s.orders}</td><td>${dmy(s.last_date)}</td>
        ${cost ? `<td class="r">${money(s.last_cost_unit)}</td><td class="r">${money(s.avg_cost_unit)}</td><td class="r">${money(s.best_cost_unit)}</td><td class="r">${s.avg_disc_pct == null ? '—' : qtyf(s.avg_disc_pct) + '%'}</td>` : ''}
        <td class="r">${s.free_pct == null ? '—' : qtyf(s.free_pct) + '%'}</td><td class="r">${s.lead_days == null ? '—' : qtyf(s.lead_days) + ' d'}</td><td>${esc(s.last_terms || '—')}</td></tr>`).join('')}</tbody></table></div>
      ${cost ? '<p class="od-note">Cost per unit = bill line amount ÷ (units bought + free units), without GST — free goods and discounts are included, so different offers can be compared fairly.</p>' : '<p class="od-note">Purchase costs are shown to Admin only.</p>'}` : '<div class="od-empty">This medicine has not been bought yet.</div>'}</div>

  ${cost && hist.length > 1 ? `<div class="od-two"><div class="od-card"><h3>Cost per unit over time</h3>${chart(hist)}</div>
    <div class="od-card"><h3>Selling speed <small>units per month</small></h3>${bars(sl.months || [])}</div></div>` : `<div class="od-card"><h3>Selling speed <small>units per month</small></h3>${bars(sl.months || [])}</div>`}

  <div class="od-card"><h3>Purchase history <small>${hist.length} line(s)${hist.length >= 150 ? ' · latest 150' : ''}</small></h3>
    ${hist.length ? `<div class="od-wrap"><table><thead><tr><th>Date</th><th>Supplier</th><th>Bill</th><th>Batch</th><th>Expiry</th><th class="r">Packs</th><th class="r">Free</th><th class="r">MRP / pack</th>${cost ? '<th class="r">Rate / pack</th><th class="r">Discount</th>' : ''}<th class="r">GST</th>${cost ? '<th class="r">Cost / unit</th><th class="r">Margin</th>' : ''}</tr></thead><tbody>
      ${hist.map(h => `<tr><td>${dmy(h.date)}</td><td class="nm">${esc(h.supplier || '—')}</td><td>${esc(h.invoice_no || '')}${h.purchase_no ? ` <small>· PO ${h.purchase_no}</small>` : ''}</td><td>${esc(h.batch_no || '—')}</td><td>${exp(h.expiry)}</td>
        <td class="r">${qtyf(h.packs)}${num(h.pack) > 1 ? ` <small>×${h.pack}</small>` : ''}</td><td class="r">${num(h.free_packs) ? qtyf(h.free_packs) : '—'}</td><td class="r">${money(h.mrp_pack)}</td>
        ${cost ? `<td class="r">${money(h.rate_pack)}</td><td class="r">${num(h.discount) ? money(h.discount) : '—'}</td>` : ''}<td class="r">${h.tax_rate == null ? '—' : num(h.tax_rate) + '%'}</td>
        ${cost ? `<td class="r"><b>${money(h.cost_unit)}</b></td><td class="r">${h.margin_pct == null ? '—' : qtyf(h.margin_pct) + '%'}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="od-empty">No purchase history.</div>'}</div>`;
  $('odBack').onclick = () => { history.replaceState(null, '', 'order.html'); $('odQ').value = ''; showNeeded(); };
  $('odCover').onchange = () => { cover = +$('odCover').value; draw(); };
  $('odAdd').onclick = () => addToList();
  $('odBuy').onclick = () => { location.href = 'purchases.html?new=bill'; };
}
function chart(hist) {
  const pts = hist.filter(h => h.cost_unit != null && h.date).map(h => ({ t: utc(h.date), v: num(h.cost_unit), s: h.supplier || '—' })).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return '<div class="od-empty">Not enough purchases for a trend.</div>';
  const names = [...new Set(pts.map(p => p.s))], col = n => COLORS[names.indexOf(n) % COLORS.length];
  const W = 560, H = 230, L = 52, R = 14, T = 12, B = 30, t0 = pts[0].t, t1 = pts.at(-1).t || t0 + 1, vmax = Math.max(...pts.map(p => p.v)), vmin = Math.min(...pts.map(p => p.v));
  const lo = Math.max(0, vmin - (vmax - vmin) * .2 - .01), hi = vmax + (vmax - vmin) * .2 + .01;
  const x = t => L + (t1 === t0 ? .5 : (t - t0) / (t1 - t0)) * (W - L - R), y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const grid = [0, .5, 1].map(f => { const v = lo + (hi - lo) * f; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e5eaf1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="#66748a">₹${v.toFixed(2)}</text>`; }).join('');
  const line = names.map(n => { const p = pts.filter(q => q.s === n); return `<polyline fill="none" stroke="${col(n)}" stroke-width="2" points="${p.map(q => `${x(q.t)},${y(q.v)}`).join(' ')}"/>`; }).join('');
  const dots = pts.map(p => `<circle cx="${x(p.t)}" cy="${y(p.v)}" r="4" fill="${col(p.s)}"><title>${esc(p.s)} · ${dmy(iso(p.t))} · ${money(p.v)} per unit</title></circle>`).join('');
  const lab = `<text x="${L}" y="${H - 8}" font-size="10" fill="#66748a">${dmy(iso(t0))}</text><text x="${W - R}" y="${H - 8}" font-size="10" fill="#66748a" text-anchor="end">${dmy(iso(t1))}</text>`;
  return `<svg class="od-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cost per unit over time">${grid}${line}${dots}${lab}</svg><div class="od-legend">${names.map(n => `<span><i style="background:${col(n)}"></i>${esc(n)}</span>`).join('')}</div>`;
}
function bars(months) {
  if (!months.length) return '<div class="od-empty">No sales in the last 6 months.</div>';
  const W = 420, H = 180, L = 30, B = 26, T = 10, max = Math.max(...months.map(m => num(m.qty)), 1), bw = (W - L - 10) / months.length;
  return `<svg class="od-chart" viewBox="0 0 ${W} ${H}" style="height:200px" role="img" aria-label="Units sold per month">${months.map((m, i) => { const h = (H - T - B) * num(m.qty) / max, x = L + i * bw + bw * .15; const [yy, mm] = m.month.split('-');
    return `<rect x="${x}" y="${H - B - h}" width="${bw * .7}" height="${h}" rx="4" fill="#12a01b" opacity=".85"><title>${m.month}: ${qtyf(m.qty)} units</title></rect><text x="${x + bw * .35}" y="${H - B - h - 4}" font-size="10" text-anchor="middle" fill="#344054">${qtyf(m.qty)}</text><text x="${x + bw * .35}" y="${H - 8}" font-size="10" text-anchor="middle" fill="#66748a">${MON.format(new Date(Date.UTC(+yy, +mm - 1, 1)))}</text>`; }).join('')}</svg>`;
}

// ---------------- order list (kept on this computer)
const count = () => { $('odCount').textContent = String(list.length); };
function addToList() {
  const m = cur.medicine, qty = Math.max(1, Math.round(num($('odQty').value))), sid = $('odSup').value, s = (cur.suppliers || []).find(x => x.distributor_id === sid);
  const i = list.findIndex(x => x.id === m.id);
  const row = { id: m.id, name: nm(m), qty, supplier: s?.name || 'No supplier chosen', phone: s?.phone || '' };
  if (i >= 0) list[i] = row; else list.push(row);
  lsSet(LS_LIST, list); count(); $('odAdd').textContent = 'Added ✓'; setTimeout(() => { if ($('odAdd')) $('odAdd').textContent = 'Add to order list'; }, 1500);
}
function orderText(sup, rows) {
  return `Order — PALLIKKAL PHARMACY\n${sup}\n${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}\n\n${rows.map((r, i) => `${i + 1}. ${r.name} — ${r.qty}`).join('\n')}\n\nThank you.`;
}
function openList() {
  document.getElementById('odDlg')?.remove();
  const d = document.createElement('dialog'); d.id = 'odDlg'; d.className = 'od-dlg';
  const groups = [...new Set(list.map(r => r.supplier))];
  d.innerHTML = `<div class="in"><h3>Order list</h3><p class="od-note">One order per supplier. Saved on this computer.</p>
    ${groups.length ? groups.map(g => { const rows = list.filter(r => r.supplier === g), phone = rows[0].phone;
      return `<div class="od-grp" data-g="${esc(g)}"><header><span>${esc(g)} <small>· ${rows.length} item${rows.length === 1 ? '' : 's'}</small></span><span>
        <button type="button" class="od-btn" data-copy>Copy</button> ${phone ? '<button type="button" class="od-btn solid" data-wa>WhatsApp</button>' : ''} <button type="button" class="od-btn" data-print>Print</button></span></header>
        ${rows.map(r => `<div class="row" data-id="${esc(r.id)}"><span>${esc(r.name)}</span><input type="number" min="1" value="${r.qty}" aria-label="Quantity"><button type="button" class="od-x" aria-label="Remove">×</button></div>`).join('')}</div>`; }).join('')
      : '<div class="od-empty">The order list is empty. Open a medicine and press “Add to order list”.</div>'}
    <div class="od-act" style="justify-content:flex-end"><button type="button" class="od-btn" data-clear ${list.length ? '' : 'disabled'}>Clear list</button><button type="button" class="od-btn solid" data-close>Close</button></div></div>`;
  document.body.appendChild(d); d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => {
    const t = e.target, g = t.closest('.od-grp');
    if (t.closest('[data-close]')) return d.close();
    if (t.closest('[data-clear]')) { if (confirm('Clear the whole order list?')) { list = []; lsSet(LS_LIST, list); count(); openList(); } return; }
    if (t.closest('.od-x')) { const id = t.closest('.row').dataset.id; list = list.filter(r => r.id !== id); lsSet(LS_LIST, list); count(); return openList(); }
    if (!g) return;
    const sup = g.dataset.g, rows = list.filter(r => r.supplier === sup), txt = orderText(sup, rows);
    if (t.closest('[data-copy]')) { navigator.clipboard?.writeText(txt).then(() => { t.textContent = 'Copied ✓'; }); }
    else if (t.closest('[data-wa]')) { const ph = String(rows[0].phone).replace(/\D/g, ''); window.open(`https://wa.me/${ph.length === 10 ? '91' + ph : ph}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener'); }
    else if (t.closest('[data-print]')) { const w = window.open('', '_blank'); if (w) { w.document.write(`<pre style="font:15px/1.6 Arial;padding:24px">${esc(txt)}</pre><script>onload=()=>{print();close()}<\/script>`); w.document.close(); } }
  });
  d.addEventListener('change', e => { const row = e.target.closest('.row'); if (row && e.target.matches('input')) { const r = list.find(x => x.id === row.dataset.id); if (r) { r.qty = Math.max(1, Math.round(num(e.target.value))); lsSet(LS_LIST, list); } } });
  d.showModal();
}
$('odListBtn').onclick = openList;

// ---------------- start
count(); renderRecent();
const med = new URLSearchParams(location.search).get('med');
if (med) await open(med); else await showNeeded();
registerLive(() => cur ? open(cur.medicine.id, { quiet: true }) : showNeeded());

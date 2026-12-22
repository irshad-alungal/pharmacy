// v99.15 · END OF DAY REPORT (Reports → End Of Day Report; migration 0060, eod_report)
// Search by: From · To · Cashier · Payment mode · Report type — Summary · Detail · Invoice · POS Sale Return.
// Shows the report on screen (like a report viewer) and exports it as Excel, A4 PDF or print.
//   Summary — one line per day.            Detail  — one line per bill.
//   Invoice — every bill with its medicines.  POS Sale Return — sales returns of the period.
//   Cost, Margin and Margin % are for Admin only. Cancelled bills are left out.
import { fmt, downloadPdf, downloadXlsx } from './export.js?v=100.7.0';
import { cachedSettings } from './app-settings.js?v=100.7.0';

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(num(v) * 100) / 100;
const TZ = 'Asia/Kolkata';
const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dmy = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const stamp = v => v ? new Date(v).toLocaleString('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).replace(',', '').replace(/\b(am|pm)\b/, x => x.toUpperCase()) : '';
const nowLabel = () => new Date().toLocaleString('en-IN', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
const MODES = [['', 'All'], ['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['credit', 'Credit']];
export const TYPES = { summary: ['Summary', 'End Of Day Summary Report'], detail: ['Detail', 'End Of Day Detail Report'], invoice: ['Invoice', 'End Of Day Invoice Report'], return: ['POS Sale Return', 'End Of Day POS Sale Return Report'] };
const LIMIT_DAYS = { summary: 400, detail: 92, invoice: 31, return: 400 };

const T = (k, l, w = 2) => ({ k, l, t: 'text', w }), D = (k, l) => ({ k, l, t: 'date', w: 1.5 }), I = (k, l) => ({ k, l, t: 'int', w: .8 });
const Q = (k, l) => ({ k, l, t: 'qty', w: .9 }), M = (k, l, w = 1.2) => ({ k, l, t: 'money', w }), P = (k, l) => ({ k, l, t: 'pct', w: .9 });
const pct = (a, b) => b > 0 ? r2(a / b * 100) : null;

// ---------------------------------------------------------------------------
// Turns the data from eod_report into { def, rows } (the same shape the other reports use,
// so the Excel / PDF export of the Reports page can be reused)
// ---------------------------------------------------------------------------
export function buildReport(type, d, admin) {
  const cost = admin ? [M('cost', 'Cost'), M('margin', 'Margin'), P('mpct', 'Margin %')] : [];
  const id = `eod-${type}`, title = TYPES[type][1];
  if (type === 'summary') {
    const ret = new Map(); for (const r of d.returns || []) ret.set(r.day, (ret.get(r.day) || 0) + num(r.total));
    const days = new Map((d.days || []).map(x => [x.day, x]));
    for (const k of ret.keys()) if (!days.has(k)) days.set(k, { day: k, bills: 0, gross: 0, disc: 0, net: 0, cash: 0, upi: 0, card: 0, credit: 0, sales_ex: 0, gst: 0, cost: admin ? 0 : null, margin: admin ? 0 : null });
    const rows = [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map(x => ({ ...x, day: dmy(x.day), returns: r2(ret.get(x.day) || 0), mpct: pct(num(x.margin), num(x.sales_ex)), netex: r2(x.sales_ex) }));
    const sum = k => r2(rows.reduce((a, r) => a + num(r[k]), 0)), g = { day: 'Grand Total', bills: rows.reduce((a, r) => a + num(r.bills), 0), style: 'b' };
    for (const k of ['gross', 'disc', 'net', 'cash', 'upi', 'card', 'credit', 'returns', 'cost', 'margin', 'gst', 'netex']) g[k] = admin || !['cost', 'margin'].includes(k) ? sum(k) : null;
    g.mpct = admin ? pct(num(g.margin), num(g.netex)) : null;
    return { def: { id, title, cols: [T('day', 'Date', 1.5), I('bills', 'Bills'), M('gross', 'Gross Sale'), M('disc', 'Disc', .9), M('net', 'Net'), M('cash', 'Cash'), M('upi', 'UPI'), M('card', 'Card'), M('credit', 'Credit'), M('returns', 'Returns'), ...cost, M('gst', 'GST', .9), M('netex', 'Net-GST')] }, rows: rows.length ? [...rows, g] : [], grand: g };
  }
  if (type === 'detail') {
    const rows = (d.bills || []).map((b, i) => ({ sr: i + 1, no: b.invoice_no, at: stamp(b.at), cashier: b.cashier, customer: b.customer || 'Walk-in', gross: b.gross, disc: b.disc, net: b.net, cash: b.cash, upi: b.upi, card: b.card, credit: b.credit, cost: b.cost, margin: admin ? r2(num(b.sales_ex) - num(b.cost)) : null, mpct: admin ? pct(num(b.sales_ex) - num(b.cost), num(b.sales_ex)) : null, gst: b.gst, netex: b.sales_ex }));
    const sum = k => r2(rows.reduce((a, r) => a + num(r[k]), 0)), g = { sr: null, no: 'Grand Total', style: 'b' };
    for (const k of ['gross', 'disc', 'net', 'cash', 'upi', 'card', 'credit', 'cost', 'margin', 'gst', 'netex']) g[k] = admin || !['cost', 'margin'].includes(k) ? sum(k) : null;
    g.mpct = admin ? pct(num(g.margin), num(g.netex)) : null;
    return { def: { id, title, cols: [I('sr', 'Sr.'), T('no', 'Bill No', 2.1), T('at', 'Bill Date', 2.1), T('cashier', 'Cashier', 1.4), T('customer', 'Customer', 1.6), M('gross', 'Gross Sale', 1), M('disc', 'Disc', .8), M('net', 'Net', 1), M('cash', 'Cash', 1), M('upi', 'UPI', 1), M('card', 'Card', 1), M('credit', 'Credit', 1), ...(admin ? [M('cost', 'Cost', 1), M('margin', 'Margin', 1), P('mpct', 'Margin %')] : []), M('gst', 'GST', .8), M('netex', 'Net-GST', 1)] }, rows: rows.length ? [...rows, g] : [], grand: g };
  }
  if (type === 'invoice') {
    const rows = []; let total = 0;
    for (const b of d.bills || []) {
      const pay = [['Cash', b.cash], ['UPI', b.upi], ['Card', b.card], ['Credit', b.credit]].filter(([, v]) => num(v) > 0).map(([l, v]) => `${l} ${r2(v).toFixed(2)}`).join(' + ');
      rows.push({ a: b.invoice_no, b: stamp(b.at), c: `${b.cashier || '—'} · ${b.customer || 'Walk-in'}${pay ? ' · ' + pay : ''}`, qty: null, rate: null, gst: null, amount: b.net, style: 'b' });
      for (const x of b.items || []) rows.push({ a: `   ${x.name}`, b: x.batch || '', c: '', qty: x.qty, rate: x.rate, gst: x.gst, amount: x.amount });
      total += num(b.net);
    }
    const g = { a: 'Grand Total', b: '', c: `${(d.bills || []).length} bills`, amount: r2(total), style: 'b' };
    return { def: { id, title, cols: [T('a', 'Bill No / Medicine', 3), T('b', 'Date & Time / Batch', 2), T('c', 'Cashier · Customer · Payment', 3.6), Q('qty', 'Qty'), M('rate', 'Rate'), P('gst', 'GST'), M('amount', 'Amount')] }, rows: rows.length ? [...rows, g] : [], grand: g };
  }
  const rows = (d.returns || []).map((r, i) => ({ sr: i + 1, no: r.return_no, at: stamp(r.at), inv: r.invoice_no || '', customer: r.customer || 'Walk-in', method: String(r.method || '').toUpperCase(), reason: r.reason || '', amount: r.total }));
  const g = { sr: null, no: 'Grand Total', amount: r2(rows.reduce((a, r) => a + num(r.amount), 0)), style: 'b' };
  return { def: { id, title, cols: [I('sr', 'Sr.'), T('no', 'Return No', 2), T('at', 'Return Date', 2), T('inv', 'Bill No', 2), T('customer', 'Customer', 2), T('method', 'Refund by', 1.2), T('reason', 'Reason', 3), M('amount', 'Amount')] }, rows: rows.length ? [...rows, g] : [], grand: g };
}

// ---------------------------------------------------------------------------
// Loading: long periods are read in pieces (the server accepts 400 days per call)
// ---------------------------------------------------------------------------
const nice = err => {
  const m = String(err?.message || err || '');
  if (/eod_report|schema cache|does not exist|Could not find/i.test(m)) return 'The End Of Day Report needs database migration 0060_end_of_day_report.sql. Ask the admin to run it once in Supabase.';
  return m.replace(/^.*?ERROR:\s*/, '');
};
export async function loadEod(sb, { from, to, cashier = null, mode = null, type = 'summary' }) {
  const detail = type === 'detail' || type === 'invoice', items = type === 'invoice';
  const out = { days: [], bills: [], returns: [], cashiers: [], credit_received: 0, cancelled: 0, admin: false };
  for (let f = from; f <= to;) {
    const t = addDays(f, 399) < to ? addDays(f, 399) : to;
    const { data, error } = await sb.rpc('eod_report', { p_from: f, p_to: t, p_cashier: cashier || null, p_mode: mode || null, p_detail: detail, p_items: items });
    if (error) throw error;
    out.admin = !!data.admin; out.days.push(...(data.days || [])); out.bills.push(...(data.bills || [])); out.returns.push(...(data.returns || []));
    out.credit_received += num(data.credit_received); out.cancelled += num(data.cancelled);
    for (const c of data.cashiers || []) if (!out.cashiers.some(x => x.id === c.id)) out.cashiers.push(c);
    f = addDays(t, 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Screen / print
// ---------------------------------------------------------------------------
function tableHtml(def, rows) {
  const num_ = c => c.t !== 'text' && c.t !== 'date';
  const cell = (c, r) => `<td class="${num_(c) ? 'r' : ''}">${e(fmt(c, r[c.k]))}</td>`;
  return `<table class="eod-t"><thead><tr>${def.cols.map(c => `<th class="${num_(c) ? 'r' : ''}">${e(c.l)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr class="${r.style === 'b' ? 'b' : ''}${r.no === 'Grand Total' || r.a === 'Grand Total' || r.day === 'Grand Total' ? ' g' : ''}">${def.cols.map(c => cell(c, r)).join('')}</tr>`).join('')}</tbody></table>`;
}
function printHtml(rep) {
  const { def, rows, meta } = rep;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(def.title)}</title><style>
    @page{size:A4 landscape;margin:10mm}body{font:10.5px Arial,Helvetica,sans-serif;color:#10213d}h1{margin:0;text-align:center;font-size:17px;color:#12801f}h2{margin:2px 0 6px;text-align:center;font-size:13px}
    .m{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 18px;margin-bottom:6px;font-weight:700;font-size:10.5px}
    table{width:100%;border-collapse:collapse}th{background:#e8f5ea;color:#12801f;padding:4px 5px;text-align:left;border:1px solid #cfd8d3}td{padding:3px 5px;border:1px solid #dfe5e1}
    .r{text-align:right}tr.b td{font-weight:700;background:#f6f9f7}tr.g td{background:#e8f5ea;border-top:2px solid #12801f}thead{display:table-header-group}tr{page-break-inside:avoid}
    .f{margin-top:8px;font-weight:700}</style></head><body><h1>${e(meta.shop)}</h1><h2>${e(def.title)}</h2>
    <div class="m"><span>${e(meta.subtitle)}</span><span>Printed ${e(meta.generated)}</span></div>${tableHtml(def, rows)}
    <p class="f">${e(def.note || '')}</p><script>onload=()=>{print();setTimeout(()=>close(),400)}<\/script></body></html>`;
}

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const st = document.createElement('style');
  st.textContent = `.eod-dlg{border:0;border-radius:16px;padding:0;width:min(1240px,98vw);max-height:95vh;box-shadow:0 24px 70px rgba(13,27,75,.3);color:#10213d}
  .eod-dlg::backdrop{background:rgba(13,27,75,.45)}.eod{display:flex;flex-direction:column;max-height:95vh;font:500 14px/1.45 Inter,system-ui,sans-serif}
  .eod-top{display:flex;align-items:center;gap:10px;padding:12px 18px;border-bottom:1px solid #e8edf3}.eod-top h3{margin:0;font-size:1.1rem;margin-right:auto}.eod-top h3 i{font-style:normal;background:#12a01b;color:#fff;border-radius:8px;padding:2px 8px;font-size:.76rem;margin-left:6px}
  .eod-x{border:0;background:none;font-size:1.5rem;line-height:1;cursor:pointer;color:#66748a}
  .eod-form{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 14px;padding:14px 18px;background:#f6f8fb;border-bottom:1px solid #e8edf3;align-items:end}
  .eod-form label{display:flex;flex-direction:column;gap:3px;font-size:.78rem;font-weight:700;color:#344054;min-width:0}
  .eod-form input,.eod-form select{min-height:38px;border:1px solid #d0d7e2;border-radius:9px;padding:0 9px;font:inherit;background:#fff;min-width:0}
  .eod-types{grid-column:span 2;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:.86rem;font-weight:700}.eod-types label{flex-direction:row;align-items:center;gap:5px;font-size:.86rem}.eod-types input{min-height:0}
  .eod-quick{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px;align-items:center}.eod-quick span{font-size:.78rem;font-weight:700;color:#344054;margin-right:2px}
  .eod-b{min-height:38px;border-radius:9px;border:1px solid #d0d7e2;background:#fff;padding:0 14px;font:700 .86rem Inter,system-ui,sans-serif;color:#0d1b4b;cursor:pointer;white-space:nowrap}
  .eod-b.q{min-height:30px;padding:0 10px;font-size:.78rem}.eod-b.solid{background:#12a01b;border-color:#12a01b;color:#fff}.eod-b.dark{background:#0d1b4b;border-color:#0d1b4b;color:#fff}.eod-b:disabled{opacity:.5;cursor:default}
  .eod-acts{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px}
  .eod-msg{padding:6px 18px 0;min-height:1.4em;font-size:.86rem}.eod-msg.bad{color:#d92d20}.eod-msg.ok{color:#0b7a14}
  .eod-view{overflow:auto;padding:10px 18px 18px;background:#fff}
  .eod-h{text-align:center;margin:4px 0 8px}.eod-h b{display:block;font-size:1.02rem}.eod-h span{display:block;color:#66748a;font-size:.84rem}
  .eod-meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 18px;font-size:.82rem;font-weight:700;margin-bottom:6px}
  .eod-t{border-collapse:collapse;width:100%;font-size:.8rem;min-width:900px}.eod-t th{position:sticky;top:0;background:#e8f5ea;color:#12801f;padding:6px 7px;text-align:left;border:1px solid #cfe3d3;white-space:nowrap}
  .eod-t td{padding:5px 7px;border:1px solid #e3e8ef;white-space:nowrap}.eod-t .r{text-align:right;font-variant-numeric:tabular-nums}.eod-t tr.b td{font-weight:700;background:#f6f9f7}.eod-t tr.g td{background:#e8f5ea;border-top:2px solid #12a01b}
  .eod-foot{margin-top:10px;display:inline-block;background:#eef2f7;border-radius:6px;padding:5px 12px;font-weight:700;font-size:.86rem}
  .eod-empty{padding:34px;text-align:center;color:#66748a}
  @media (max-width:860px){.eod-form{grid-template-columns:repeat(2,minmax(0,1fr))}.eod-types{grid-column:1/-1}}`;
  document.head.appendChild(st);
}

export async function openEndOfDay({ sb, prof } = {}) {
  css();
  const admin = ['super_admin', 'admin'].includes(String(prof?.role || '').toLowerCase());
  const shop = (cachedSettings().branding?.pharmacy_name || 'PALLIKKAL PHARMACY');
  const dlg = document.createElement('dialog'); dlg.className = 'eod-dlg';
  const t0 = todayIST();
  dlg.innerHTML = `<div class="eod">
    <div class="eod-top"><h3>🧾 End Of Day Report <i>Search by</i></h3><button type="button" class="eod-x" data-close aria-label="Close">×</button></div>
    <div class="eod-form">
      <label>From<input type="date" data-from value="${t0}" max="${t0}"></label>
      <label>To<input type="date" data-to value="${t0}" max="${t0}"></label>
      <label>Cashier Name<select data-cashier><option value="">All</option></select></label>
      <label>Payment Mode<select data-mode>${MODES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      <div class="eod-types" role="radiogroup" aria-label="Report type"><span>Report Type:</span>${Object.entries(TYPES).map(([k, [l]], i) => `<label><input type="radio" name="eodType" value="${k}" ${i === 1 ? 'checked' : ''}>${l}</label>`).join('')}</div>
      <div class="eod-quick"><span>Quick:</span><button type="button" class="eod-b q" data-q="today">Today</button><button type="button" class="eod-b q" data-q="yesterday">Yesterday</button><button type="button" class="eod-b q" data-q="week">This Week</button><button type="button" class="eod-b q" data-q="month">This Month</button><button type="button" class="eod-b q" data-q="last">Last Month</button></div>
      <div class="eod-acts"><button type="button" class="eod-b solid" data-gen>Generate</button><button type="button" class="eod-b" data-xls disabled>Export (Excel)</button><button type="button" class="eod-b" data-pdf disabled>PDF</button><button type="button" class="eod-b" data-print disabled>Print</button><button type="button" class="eod-b" data-close>Close</button></div>
    </div>
    <p class="eod-msg" data-msg role="status"></p>
    <div class="eod-view" data-view><p class="eod-empty">Choose the dates and report type, then press <b>Generate</b>.</p></div></div>`;
  document.body.appendChild(dlg); dlg.addEventListener('close', () => dlg.remove()); dlg.showModal();
  const q = s => dlg.querySelector(s);
  const msg = (t, k = '') => { q('[data-msg]').className = `eod-msg ${k}`; q('[data-msg]').textContent = t || ''; };
  let rep = null;

  // cashier names for the filter (Admin can read the staff list; others get the names after Generate)
  const fillCashiers = list => { const sel = q('[data-cashier]'), cur = sel.value; const have = new Set([...sel.options].map(o => o.value)); for (const c of list) if (c.id && !have.has(c.id)) sel.add(new Option(c.name, c.id)); sel.value = cur; };
  try { const { data } = await sb.from('profiles').select('id,full_name').eq('branch_id', prof.branch_id).order('full_name'); fillCashiers((data || []).map(x => ({ id: x.id, name: x.full_name || 'Unnamed' }))); } catch { /* names appear after Generate */ }

  const setRange = k => {
    const t = todayIST(); let f = t, to = t;
    if (k === 'yesterday') f = to = addDays(t, -1);
    if (k === 'week') f = addDays(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7));
    if (k === 'month') f = t.slice(0, 8) + '01';
    if (k === 'last') { const e0 = addDays(t.slice(0, 8) + '01', -1); f = e0.slice(0, 8) + '01'; to = e0; }
    q('[data-from]').value = f; q('[data-to]').value = to;
  };
  const buttons = on => ['[data-xls]', '[data-pdf]', '[data-print]'].forEach(s => { q(s).disabled = !on; });

  const generate = async () => {
    let from = q('[data-from]').value, to = q('[data-to]').value;
    const type = dlg.querySelector('input[name="eodType"]:checked').value;
    if (!from || !to) return msg('Choose both dates.', 'bad');
    if (to < from) [from, to] = [to, from];
    if (to > todayIST()) to = todayIST();
    if ((new Date(to) - new Date(from)) / 864e5 + 1 > LIMIT_DAYS[type]) return msg(`${TYPES[type][0]} report: choose ${LIMIT_DAYS[type]} days or less${type === 'detail' || type === 'invoice' ? ' (use Summary for longer periods)' : ''}.`, 'bad');
    q('[data-gen]').disabled = true; buttons(false); msg('Preparing the report…');
    q('[data-view]').innerHTML = '<p class="eod-empty">Loading…</p>';
    const cashier = q('[data-cashier]').value || null, mode = q('[data-mode]').value || null;
    try {
      const data = await loadEod(sb, { from, to, cashier, mode, type });
      fillCashiers(data.cashiers);
      const built = buildReport(type, data, data.admin);
      const cName = cashier ? q('[data-cashier]').selectedOptions[0].text : 'All', mName = mode ? q('[data-mode]').selectedOptions[0].text : 'All';
      const subtitle = `From: ${dmy(from)} 12:00 AM  To: ${dmy(to)} 11:59 PM · Payment Mode: ${mName} · Cashier: ${cName}`;
      const note = `Credit Received: ${fmt({ t: 'money' }, data.credit_received)}${data.cancelled ? ` · ${data.cancelled} cancelled bill(s) not counted` : ''}${data.admin ? '' : ' · Cost and margin are shown to Admin only'}`;
      rep = { type, def: { ...built.def, note }, rows: built.rows, meta: { shop, subtitle, generated: nowLabel(), stamp: `${from}_to_${to}` } };
      const count = type === 'summary' ? data.days.length : type === 'return' ? data.returns.length : data.bills.length;
      q('[data-view]').innerHTML = built.rows.length
        ? `<div class="eod-h"><b>${e(shop)}</b><span>${e(rep.def.title)}</span></div><div class="eod-meta"><span>${e(subtitle)}</span><span>Print Date: ${e(rep.meta.generated)}</span></div>${tableHtml(rep.def, rep.rows)}<span class="eod-foot">${e(note)}</span>`
        : `<p class="eod-empty">No ${type === 'return' ? 'sale returns' : 'bills'} for these dates and filters.${data.credit_received ? ` Credit received: ${fmt({ t: 'money' }, data.credit_received)}.` : ''}</p>`;
      msg(built.rows.length ? `${count} ${type === 'summary' ? 'day(s)' : type === 'return' ? 'return(s)' : 'bill(s)'} · ${dmy(from)} – ${dmy(to)}` : '', 'ok');
      buttons(built.rows.length > 0);
    } catch (err) { q('[data-view]').innerHTML = ''; msg(nice(err), 'bad'); }
    q('[data-gen]').disabled = false;
  };

  dlg.addEventListener('click', async ev => {
    const t = ev.target;
    if (t.closest('[data-close]') || t === dlg) return dlg.close();
    const qk = t.closest('[data-q]'); if (qk) { setRange(qk.dataset.q); return generate(); }
    if (t.closest('[data-gen]')) return generate();
    if (!rep) return;
    try {
      if (t.closest('[data-pdf]')) { await downloadPdf(rep.def, rep.rows, rep.meta); msg('PDF downloaded.', 'ok'); }
      else if (t.closest('[data-xls]')) { await downloadXlsx(rep.def, rep.rows, rep.meta); msg('Excel file downloaded.', 'ok'); }
      else if (t.closest('[data-print]')) { const w = window.open('', '_blank'); if (w) { w.document.write(printHtml(rep)); w.document.close(); } else msg('Allow pop-ups to print.', 'bad'); }
    } catch (err) { msg(String(err?.message || err), 'bad'); }
  });
  dlg.querySelectorAll('input[name="eodType"],[data-cashier],[data-mode],[data-from],[data-to]').forEach(el => el.addEventListener('change', () => { buttons(false); }));
  return dlg;
}

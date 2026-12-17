// v99.15 · Every purchase bill is copied to the Google Sheet as its own tab named "PO No <number>"
// (same layout as the purchase bill view: header cards, medicines table, totals box, payments).
//  • Bill posted / edited / paid / returned → the tab is created or rewritten (safe to repeat).
//  • A failed send (no internet, Google busy) is kept on this device and retried on the next page load.
//  • Admins only: the bill view shows costs only to admins, so only an admin's browser can write the tab.
//    Bills entered by staff are copied the next time an admin opens Purchases ("catch-up").
import { SHEET_SYNC } from './sheet-config.js';

const QKEY = 'pp_sheet_queue';
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const cfg = () => ({ url: (lsGet('pp_sheet_url') || SHEET_SYNC.url || '').trim(), token: (lsGet('pp_sheet_token') || SHEET_SYNC.token || '').trim() });
export const sheetEnabled = () => !!cfg().url;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(num(v) * 100) / 100;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
const dmy = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}` : ''; };
const when = v => { if (!v) return ''; const t = new Date(v); return t.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + t.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }); };

// ---- queue of bills that could not be sent
const getQ = () => { try { return JSON.parse(lsGet(QKEY) || '[]'); } catch { return []; } };
const setQ = q => lsSet(QKEY, JSON.stringify(q.slice(-200)));
const queue = job => { const q = getQ().filter(x => x.id !== job.id); q.push(job); setQ(q); };
const unqueue = id => setQ(getQ().filter(x => x.id !== id));
export const pendingCount = () => getQ().length;

// ---- Apps Script calls. The script answers JSON; if the browser cannot read the answer
//      the request is repeated without reading it (the tab is rewritten, so repeating is harmless).
async function post(payload) {
  const { url, token } = cfg();
  const body = JSON.stringify({ ...payload, token });
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow' });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || 'Google Sheet refused the data');
    return j;
  } catch (e) {
    if (e instanceof TypeError) { await fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body }); return { ok: true, unverified: true }; }
    throw e;
  }
}
export async function sheetNames() {
  const { url, token } = cfg();
  const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}action=list&token=${encodeURIComponent(token)}`, { redirect: 'follow' });
  const j = await res.json();
  if (!j.ok) throw new Error(j.error || 'Google Sheet refused the request');
  return j.sheets || [];
}

// ---- build what the sheet needs from purchase_detail (the same data as the bill view)
export async function buildPayload(sb, id, { pno = null, returned = 0 } = {}) {
  const { data, error } = await sb.rpc('purchase_detail', { p_invoice: id });
  if (error) throw error;
  if (!data?.can_see_costs) return null;                       // staff view: no costs, nothing worth copying
  const i = data.invoice;
  if (pno == null) { const { data: r } = await sb.from('purchase_invoices').select('purchase_no').eq('id', id).maybeSingle(); pno = r?.purchase_no; }
  if (pno == null) throw new Error('This bill has no purchase order number yet.');
  const balance = Math.max(0, r2(num(i.balance) - num(returned)));
  return {
    action: 'upsert', po: Number(pno), invoiceId: id,
    status: i.status === 'cancelled' ? 'Cancelled' : 'Received',
    title: `PO No. ${pno} · Purchase ${i.supplier_invoice_no}`,
    cards: [
      ['Purchase order no.', String(pno)], ['Supplier', i.distributor?.name || ''], ['Invoice number', i.supplier_invoice_no || ''],
      ['Invoice date', dmy(i.invoice_date)], ['Payment terms', i.payment_terms || ''], ['Supplier GSTIN', i.distributor?.gstin || ''],
      ['Entered by', i.created_by || ''], ['Entered at', when(i.created_at)], ['Invoice total', r2(i.total)],
      ['Paid', r2(num(i.total) - num(i.balance))], ['Balance payable', balance],
      ...(num(returned) ? [['Returned to supplier', r2(returned)]] : []),
      ...(i.due_date ? [['Due date', dmy(i.due_date)]] : []),
      ...(i.order_no ? [['Order', [i.order_no, i.order_date ? dmy(i.order_date) : ''].filter(Boolean).join(' · ')]] : [])
    ],
    items: (data.items || []).map(x => ({
      medicine: `${x.medicine || ''} ${x.strength || ''}`.trim(), batch: x.batch_no || '', expiry: dmy(x.expiry),
      qty: num(x.qty), free: num(x.free_qty), pack: num(x.pack), stockUnits: num(x.stock_units), mrp: x.mrp == null ? '' : r2(x.mrp),
      gst: num(x.tax_rate) / 100, rate: r2(x.unit_price), discount: r2(x.line_discount), net: r2(x.line_net)
    })),
    totals: [['Taxable subtotal', r2(i.subtotal)], ['GST', r2(i.tax)], ['Invoice discount', r2(i.discount)], ['Freight', r2(i.freight)], ['Round off', r2(i.round_off)], ['Total', r2(i.total)]],
    payments: (data.payments || []).map(p => ({ no: p.payment_no || '', amount: r2(p.amount), method: String(p.method || '').toUpperCase(), reference: p.reference || '', paidOn: dmy(p.paid_date || p.created_at), status: p.status || '' })),
    notes: i.notes || '', sentAt: when(new Date().toISOString())
  };
}

// ---- send one bill. Returns { ok, skipped?, error?, po? }
export async function syncPurchase(sb, id, opts = {}) {
  if (!sheetEnabled()) return { ok: false, skipped: 'off' };
  try {
    const payload = await buildPayload(sb, id, opts);
    if (!payload) return { ok: false, skipped: 'no-access' };
    await post(payload);
    unqueue(id);
    return { ok: true, po: payload.po };
  } catch (e) {
    queue({ id, pno: opts.pno ?? null, returned: opts.returned || 0 });
    return { ok: false, error: String(e?.message || e) };
  }
}
// ---- retry bills kept from earlier failures
export async function flushQueue(sb) {
  if (!sheetEnabled()) return { sent: 0, left: 0 };
  let sent = 0;
  for (const j of getQ().slice(0, 15)) { const r = await syncPurchase(sb, j.id, { pno: j.pno, returned: j.returned }); if (r.ok) sent++; else if (r.skipped) unqueue(j.id); }
  return { sent, left: getQ().length };
}
// ---- admin catch-up: bills newer than the newest tab (entered by staff, or while offline) are copied.
//      all = true copies every bill that has no tab yet (first-time fill of the older bills).
export async function catchUp(sb, rows, { all = false, limit = 12, onProgress } = {}) {
  if (!sheetEnabled()) return { sent: 0, missing: 0 };
  const names = await sheetNames();
  const have = new Set(names.map(n => /^PO No (\d+)$/.exec(n)?.[1]).filter(Boolean).map(Number));
  const newest = have.size ? Math.max(...have) : 0;
  const todo = rows.filter(r => r.pno != null && r.status !== 'cancelled' && !have.has(Number(r.pno)) && (all || Number(r.pno) > newest))
    .sort((a, b) => a.pno - b.pno);
  let sent = 0;
  for (const r of todo.slice(0, all ? 500 : limit)) {
    const x = await syncPurchase(sb, r.id, { pno: r.pno, returned: r.returned });
    if (x.ok) sent++; else if (x.skipped === 'no-access') break;
    onProgress?.(sent, todo.length);
  }
  return { sent, missing: Math.max(0, todo.length - sent) };
}

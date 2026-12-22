// Admin edit dialogs (v87, migration 0043): sales bill, purchase bill, sales return, purchase return.
// The server does all the work in one transaction (stock, FIFO cost, payments, ledger difference, audit).
// Usage: openSaleEdit(sb, invoiceId, { onSaved }) · openPurchaseEdit(sb, purchaseId, { onSaved })
//        openReturnEdit(sb, 'sales' | 'purchase', returnId, { onSaved })
import { attachSuggest } from './suggest.js?v=100.7.0';

if (typeof document !== 'undefined' && !document.querySelector('link[href$="bill-edit.css"]')) {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'assets/css/bill-edit.css'; document.head.appendChild(l);
}

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const money = v => '₹' + new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num(v));
const qtyFmt = v => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(num(v));
const dateIN = v => { if (!v) return ''; const d = new Date(String(v).length <= 10 ? v + 'T00:00:00' : v); return isNaN(d) ? String(v) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }); };
const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const nice = e => {
  const m = String(e?.message || e || '');
  if (/sale_edit|purchase_edit|return_edit|edit_medicine_search|_edit_admin|schema cache|does not exist/i.test(m) && /function|schema|exist/i.test(m)) return 'Editing needs database migration 0043_admin_bill_edits.sql. Ask the admin to run it in Supabase.';
  return m.replace(/^.*?ERROR:\s*/, '');
};
const SV = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  edit: SV('<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'),
  x: SV('<path d="M18 6 6 18M6 6l12 12"/>'),
  plus: SV('<path d="M12 5v14M5 12h14"/>'),
  warn: SV('<path d="M12 3 2 21h20L12 3Z"/><path d="M12 10v5M12 18h.01"/>'),
  trash: SV('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')
};
export const EDIT_ICON = I.edit;
export const SALES_REASONS = [['wrong_medicine', 'Wrong medicine'], ['adverse_reaction', 'Adverse reaction'], ['expired', 'Expired'], ['damaged', 'Damaged'], ['doctor_changed', 'Doctor changed prescription'], ['not_needed', 'Not needed'], ['other', 'Other']];
export const PURCHASE_REASONS = [['expired', 'Expired'], ['damaged', 'Damaged'], ['wrong_item', 'Wrong item'], ['excess', 'Excess stock'], ['recall', 'Recall'], ['other', 'Other']];

// Same maths as billing_calc_line() on the server.
export function calcLine(mrp, qty, discPct, gstPct, incl = true) {
  const base = r2(num(mrp) * num(qty)), disc = r2(base * num(discPct) / 100), after = r2(base - disc), g = num(gstPct);
  if (incl) { const gst = r2(after * g / (100 + g)); return { base, disc, taxable: r2(after - gst), gst, total: after }; }
  const gst = r2(after * g / 100); return { base, disc, taxable: after, gst, total: r2(after + gst) };
}

function shell(title, sub) {
  const d = document.createElement('dialog');
  d.className = 'be-dlg';
  d.innerHTML = `<form class="be" novalidate autocomplete="off">
    <div class="be-head"><span class="be-ic">${I.edit}</span><div><h3>${esc(title)}</h3><p>${sub}</p></div><button type="button" class="be-x" data-close aria-label="Close">✕</button></div>
    <div class="be-body"><p class="be-load">Loading…</p></div>
    <div class="be-msg" role="alert"></div>
    <div class="be-foot"></div></form>`;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target.closest('[data-close]')) d.close(); });
  d.showModal();
  const q = s => d.querySelector(s);
  return { d, q, form: q('form'), body: q('.be-body'), foot: q('.be-foot'), msg: (t, kind) => { const el = q('.be-msg'); el.textContent = t || ''; el.classList.toggle('ok', kind === 'ok'); } };
}
function blockedView(ui, text) {
  ui.body.innerHTML = `<div class="be-blocked">${I.warn}<p>${esc(text)}</p></div>`;
  ui.foot.innerHTML = '<button type="button" class="be-btn" data-close>Close</button>';
}
const reasonField = (label = 'Why is it being edited?') => `<div class="be-f be-wide be-reason"><label for="beReason">${esc(label)} <em>· required, saved in the audit log</em></label><input id="beReason" maxlength="500" placeholder="e.g. Wrong quantity entered at the counter"></div>`;

// =====================================================================================================
// Sales bill
// =====================================================================================================
export async function openSaleEdit(sb, id, { onSaved } = {}) {
  const ui = shell('Edit bill', 'Admin only · stock, payments and accounts are corrected automatically');
  const { data: L, error } = await sb.rpc('sale_edit_load', { p_invoice: id });
  if (error) { ui.body.innerHTML = `<p class="be-err">${esc(nice(error))}</p>`; ui.foot.innerHTML = '<button type="button" class="be-btn" data-close>Close</button>'; return; }
  const inv = L.invoice;
  ui.q('.be-head h3').textContent = `Edit bill ${inv.invoice_no}`;
  ui.q('.be-head p').innerHTML = `${esc(dateIN(inv.created_at))} · Admin only · stock, payments and accounts are corrected automatically${inv.edit_count ? ` · edited ${inv.edit_count}×` : ''}`;
  if (L.blocked) return blockedView(ui, L.blocked);
  const S = {
    customer: L.customer || null,
    lines: L.items.map(x => ({ ...x, key: x.sales_item_id, batches: null })),
    discount: num(inv.discount),
    pay: { cash: num(L.payments.cash), upi: num(L.payments.upi), card: num(L.payments.card) },
    maxDisc: num(L.max_discount_pct) || 30
  };
  ui.body.innerHTML = `
    ${L.day_closed ? `<p class="be-note">${I.warn}<span>The day of this bill is already closed. Cash changes will show as a difference in that day's closing.</span></p>` : ''}
    <div class="be-grid">
      <div class="be-f be-wide"><label for="beCust">Customer <em>· type name or phone, empty = walk-in</em></label>
        <div class="be-inline"><input id="beCust" value="${esc(S.customer?.name || '')}" placeholder="Walk-in customer"><button type="button" class="be-btn sm" id="beCustClr">Walk-in</button></div>
        <small id="beCustInfo" class="be-hint">${S.customer ? esc(`${S.customer.phone || ''} · credit limit ${money(S.customer.credit_limit)}`) : ''}</small></div>
    </div>
    <h4 class="be-sub">Medicines</h4>
    <div id="beLines" class="be-lines"></div>
    <div class="be-add"><label for="beAddMed">${I.plus}<span>Add medicine</span></label><input id="beAddMed" placeholder="Type a medicine name (in-stock only)"></div>
    <div class="be-grid be-pay">
      <div class="be-f"><label for="beDisc">Bill discount (₹)</label><input id="beDisc" type="number" min="0" step="0.01" inputmode="decimal" value="${S.discount || ''}" placeholder="0"></div>
      <div class="be-f"><label for="bePayCash">Cash (₹)</label><input id="bePayCash" type="number" min="0" step="0.01" inputmode="decimal" value="${S.pay.cash || ''}" placeholder="0"></div>
      <div class="be-f"><label for="bePayUpi">UPI (₹)</label><input id="bePayUpi" type="number" min="0" step="0.01" inputmode="decimal" value="${S.pay.upi || ''}" placeholder="0"></div>
      <div class="be-f"><label for="bePayCard">Card (₹)</label><input id="bePayCard" type="number" min="0" step="0.01" inputmode="decimal" value="${S.pay.card || ''}" placeholder="0"></div>
    </div>
    <div class="be-tot" id="beTot"></div>
    <details class="be-more"><summary>Patient / prescription details</summary>
      <div class="be-grid">
        <div class="be-f"><label for="bePName">Patient name</label><input id="bePName" maxlength="120" value="${esc(inv.patient_name || '')}"></div>
        <div class="be-f"><label for="bePPhone">Patient phone</label><input id="bePPhone" maxlength="20" inputmode="tel" value="${esc(inv.patient_phone || '')}"></div>
        <div class="be-f"><label for="beDoc">Doctor</label><input id="beDoc" maxlength="120" value="${esc(inv.doctor_name || '')}"></div>
        <div class="be-f"><label for="bePAddr">Address</label><input id="bePAddr" maxlength="300" value="${esc(inv.patient_address || '')}"></div>
        <div class="be-f be-wide"><label for="beDiag">Diagnosis / notes</label><input id="beDiag" maxlength="500" value="${esc(inv.diagnosis || '')}"></div>
      </div></details>
    <div class="be-grid">${reasonField()}</div>`;
  ui.foot.innerHTML = `<button type="button" class="be-btn" data-close>Cancel</button><button type="submit" class="be-btn solid" id="beSave">Save changes</button>`;
  const q = ui.q;

  const drawLines = () => {
    q('#beLines').innerHTML = S.lines.map((x, i) => {
      const c = calcLine(x.mrp, x.qty, x.discount_pct, x.gst_pct, x.price_includes_tax !== false);
      const opts = (x.batches || [{ batch_id: x.batch_id, batch_no: x.batch_no, expiry: x.expiry, available: x.max_qty }])
        .map(b => `<option value="${esc(b.batch_id)}"${b.batch_id === x.batch_id ? ' selected' : ''}>${esc(b.batch_no)} · exp ${esc(String(b.expiry || '').slice(0, 7))} · ${qtyFmt(b.available)} avl</option>`).join('');
      return `<div class="be-line" data-i="${i}">
        <div class="be-line-h"><b>${esc(x.name)}</b>${x.strength ? ` <span>${esc(x.strength)}</span>` : ''}${x.expired ? ' <em class="be-tag bad">batch expired</em>' : ''}${x.sales_item_id ? '' : ' <em class="be-tag new">new</em>'}
          <button type="button" class="be-rm" data-rm="${i}" title="Remove this medicine">${I.trash}</button></div>
        <div class="be-line-g">
          <label class="be-f be-batch"><span>Batch</span><select data-k="batch_id">${opts}</select></label>
          <label class="be-f"><span>Qty</span><input data-k="qty" type="number" min="0.001" step="any" inputmode="decimal" value="${x.qty}"></label>
          <label class="be-f"><span>Price (MRP)</span><input data-k="mrp" type="number" min="0" step="0.01" inputmode="decimal" value="${x.mrp}"></label>
          <label class="be-f"><span>Disc %</span><input data-k="discount_pct" type="number" min="0" max="${S.maxDisc}" step="0.01" inputmode="decimal" value="${x.discount_pct}"></label>
          <label class="be-f"><span>GST %</span><input data-k="gst_pct" type="number" min="0" max="40" step="0.01" inputmode="decimal" value="${x.gst_pct}"></label>
          <div class="be-f be-amt"><span>Amount</span><b>${money(c.total)}</b></div>
        </div></div>`;
    }).join('') || '<p class="be-empty">No medicines on the bill — add at least one.</p>';
    totals();
  };
  const totals = () => {
    const sub = r2(S.lines.reduce((a, x) => a + calcLine(x.mrp, x.qty, x.discount_pct, x.gst_pct, x.price_includes_tax !== false).total, 0));
    const disc = r2(q('#beDisc').value), tot = r2(sub - disc);
    const paid = r2(num(q('#bePayCash').value) + num(q('#bePayUpi').value) + num(q('#bePayCard').value)), due = r2(tot - paid);
    q('#beTot').innerHTML = `<span>Items <b>${money(sub)}</b></span>${disc ? `<span>Bill discount <b>−${money(disc)}</b></span>` : ''}
      <span class="big">New total <b>${money(tot)}</b></span><span>Was <b>${money(inv.total)}</b></span>
      <span>Paid now <b>${money(paid)}</b></span>${due > 0.004 ? `<span class="due">On credit <b>${money(due)}</b>${S.customer ? '' : ' — choose a customer'}</span>` : due < -0.004 ? `<span class="due">Paid more than total by <b>${money(-due)}</b></span>` : ''}
      ${num(L.notes_total) ? `<span>Credit notes on this bill <b>${money(L.notes_total)}</b></span>` : ''}`;
    S.total = tot;
  };
  const loadBatches = async x => {
    if (x.batches) return x.batches;
    const { data } = await sb.rpc('sale_edit_batches', { p_invoice: id, p_medicine: x.medicine_id });
    x.batches = (data || []).map(b => ({ ...b, available: num(b.available) }));
    if (x.batch_id && !x.batches.some(b => b.batch_id === x.batch_id)) x.batches.unshift({ batch_id: x.batch_id, batch_no: x.batch_no, expiry: x.expiry, available: x.max_qty, mrp: x.batch_mrp });
    return x.batches;
  };
  q('#beLines').addEventListener('focusin', async e => {
    const sel = e.target.closest('select[data-k="batch_id"]'); if (!sel) return;
    const x = S.lines[+sel.closest('.be-line').dataset.i]; if (x.batches) return;
    await loadBatches(x);
    sel.innerHTML = x.batches.map(b => `<option value="${esc(b.batch_id)}"${b.batch_id === x.batch_id ? ' selected' : ''}>${esc(b.batch_no)} · exp ${esc(String(b.expiry || '').slice(0, 7))} · ${qtyFmt(b.available)} avl</option>`).join('');
  });
  q('#beLines').addEventListener('input', e => {
    const f = e.target.closest('[data-k]'); if (!f || f.dataset.k === 'batch_id') return;
    const x = S.lines[+f.closest('.be-line').dataset.i];
    x[f.dataset.k] = f.value === '' ? '' : num(f.value);
    const c = calcLine(x.mrp, x.qty, x.discount_pct, x.gst_pct, x.price_includes_tax !== false);
    f.closest('.be-line').querySelector('.be-amt b').textContent = money(c.total);
    totals();
  });
  q('#beLines').addEventListener('change', e => {
    const sel = e.target.closest('select[data-k="batch_id"]'); if (!sel) return;
    const x = S.lines[+sel.closest('.be-line').dataset.i], b = (x.batches || []).find(v => v.batch_id === sel.value);
    if (!b) return;
    if (S.lines.some(v => v !== x && v.batch_id === b.batch_id)) { ui.msg('That batch is already on the bill — change the quantity on that line instead.'); sel.value = x.batch_id; return; }
    Object.assign(x, { batch_id: b.batch_id, batch_no: b.batch_no, expiry: b.expiry, max_qty: b.available, expired: false });
    if (b.mrp != null) x.mrp = num(b.mrp);
    if (b.gst_pct != null) x.gst_pct = num(b.gst_pct);
    if (b.price_includes_tax != null) x.price_includes_tax = b.price_includes_tax;
    drawLines();
  });
  q('#beLines').addEventListener('click', e => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    S.lines.splice(+b.dataset.rm, 1); drawLines();
  });
  ['#beDisc', '#bePayCash', '#bePayUpi', '#bePayCard'].forEach(s => q(s).addEventListener('input', totals));

  attachSuggest(ui.form, '#beAddMed', async s => {
    const { data } = await sb.rpc('edit_medicine_search', { p_q: s, p_in_stock: true });
    return (data || []).map(m => ({ label: m.name + (m.strength ? ' ' + m.strength : ''), sub: `${qtyFmt(m.stock)} in stock · MRP ${money(m.mrp)}`, value: m.name, data: m }));
  }, async (input, it) => {
    input.value = '';
    const x = { key: 'n' + Date.now(), medicine_id: it.data.id, name: it.data.name, strength: it.data.strength, qty: 1, discount_pct: 0, gst_pct: num(it.data.tax_rate), mrp: num(it.data.mrp), price_includes_tax: true };
    const bs = (await loadBatches(x)).filter(b => b.available > 0 && !S.lines.some(v => v.batch_id === b.batch_id));
    if (!bs.length) { ui.msg(`${it.data.name}: no batch with stock left (or already on the bill).`); return; }
    const b = bs[0];
    Object.assign(x, { batch_id: b.batch_id, batch_no: b.batch_no, expiry: b.expiry, max_qty: b.available, mrp: num(b.mrp), gst_pct: num(b.gst_pct), discount_pct: num(b.discount_pct), price_includes_tax: b.price_includes_tax !== false });
    S.lines.push(x); drawLines(); ui.msg('');
  }, { min: 2, limit: 12 });

  attachSuggest(ui.form, '#beCust', async s => {
    const k = s.replace(/[%,()]/g, ' ').trim(); if (k.length < 2) return [];
    const { data } = await sb.from('customers').select('id,name,phone,credit_limit,active').or(`name.ilike.%${k}%,phone.ilike.%${k}%`).eq('active', true).order('name').limit(8);
    return (data || []).map(c => ({ label: c.name, sub: c.phone || '', value: c.name, data: c }));
  }, (input, it) => { input.value = it.value; input.dataset.picked = it.value; S.customer = it.data; q('#beCustInfo').textContent = `${it.data.phone || ''} · credit limit ${money(it.data.credit_limit)}`; totals(); }, { min: 2, limit: 8 });
  q('#beCust').addEventListener('input', e => { if (e.isTrusted && e.target.value !== e.target.dataset.picked && e.target.value !== (S.customer?.name || '')) { S.customer = null; q('#beCustInfo').textContent = e.target.value ? 'Pick the customer from the list' : ''; totals(); } });
  q('#beCustClr').onclick = () => { S.customer = null; q('#beCust').value = ''; q('#beCustInfo').textContent = ''; totals(); };

  drawLines();
  ui.form.onsubmit = async e => {
    e.preventDefault(); ui.msg('');
    const reason = q('#beReason').value.trim();
    if (!S.lines.length) return ui.msg('Add at least one medicine.');
    const badQty = S.lines.find(x => !(num(x.qty) > 0));
    if (badQty) return ui.msg(`Enter a quantity for ${badQty.name}.`);
    const over = S.lines.find(x => num(x.qty) > num(x.max_qty) + 1e-9 && x.max_qty != null);
    if (over) return ui.msg(`${over.name}: only ${qtyFmt(over.max_qty)} available in batch ${over.batch_no}.`);
    if (!reason) { q('#beReason').focus(); return ui.msg('Write why the bill is being edited.'); }
    const p = {
      reason, customer_id: S.customer?.id || null, discount: r2(q('#beDisc').value),
      items: S.lines.map(x => ({ sales_item_id: x.sales_item_id || null, batch_id: x.batch_id, qty: num(x.qty), mrp: num(x.mrp), discount_pct: num(x.discount_pct), gst_pct: num(x.gst_pct) })),
      payments: [['cash', '#bePayCash'], ['upi', '#bePayUpi'], ['card', '#bePayCard']].map(([m, s]) => ({ method: m, amount: r2(q(s).value) })).filter(x => x.amount > 0),
      patient: { patient_name: q('#bePName').value, patient_phone: q('#bePPhone').value, doctor_name: q('#beDoc').value, patient_address: q('#bePAddr').value, diagnosis: q('#beDiag').value }
    };
    const btn = q('#beSave'); btn.disabled = true; btn.textContent = 'Saving…';
    const { data, error: err } = await sb.rpc('sale_edit', { p_invoice: id, p });
    btn.disabled = false; btn.textContent = 'Save changes';
    if (err) return ui.msg(nice(err));
    ui.d.close();
    onSaved?.(data);
  };
}

// =====================================================================================================
// Purchase bill
// =====================================================================================================
// Expiry typed like on the purchase form: MM/YY (06/28), MM/YYYY, DD/MM/YYYY or YYYY-MM-DD (v94.1)
const okDateE = (y, mo, d) => { const dt = new Date(Date.UTC(y, mo - 1, d)); return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null; };
export function parseExpiry(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return okDateE(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/))) return okDateE(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[\/\-.\s]?(\d{2}|\d{4})$/))) { const y = m[2].length === 2 ? 2000 + +m[2] : +m[2], mo = +m[1]; if (mo < 1 || mo > 12) return null; return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); }
  return null;
}
export const expiryShow = iso => { const v = String(iso || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return String(iso || ''); const [y, mo, d] = v.split('-').map(Number); const last = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return d === last ? `${String(mo).padStart(2, '0')}/${String(y).slice(2)}` : `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}`; };
// What is missing on a purchase line (empty list = fine)
function purchaseLineProblems(x) {
  const p = [];
  if (!String(x.batch_no || '').trim()) p.push(['batch_no', 'batch no.']);
  const ex = parseExpiry(x.expiry_text ?? x.expiry);
  if (!ex) p.push(['expiry', ex === null ? `expiry “${x.expiry_text}” (type MM/YY, e.g. 06/28)` : 'expiry']);
  if (!(num(x.pack) >= 1)) p.push(['pack', 'pack']);
  if (!(num(x.qty) > 0)) p.push(['qty', 'quantity']);
  if (x.price === '' || x.price == null || !(num(x.price) >= 0)) p.push(['price', 'rate']);
  if (x.tax_rate === '' || x.tax_rate == null || !(num(x.tax_rate) >= 0)) p.push(['tax_rate', 'GST %']);
  return p;
}
const XL_DOWN = SV('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>');
const XL_UP = SV('<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>');
// ---- Purchase bill lines ⇄ Excel (v97). The sheet only fills the edit form; Save changes does the rest (same checks as typing).
const XL_HEAD = ['Line ID', 'Row', 'Medicine', 'Batch', 'Expiry (MM/YY)', 'Pack', 'Qty (packs)', 'Free (packs)', 'Rate / pack', 'Discount (₹ or %)', 'GST %', 'MRP / pack', 'HSN', 'Net (₹)', 'Sold units', 'Lowest Qty (packs)', 'Remove'];
const XL_KEYS = { id: ['line id', 'id'], row: ['row', 'sl', 'sl no', '#'], med: ['medicine', 'item', 'item name', 'product'], batch: ['batch', 'batch no', 'batch no.'],
  exp: ['expiry (mm/yy)', 'expiry', 'exp'], pack: ['pack', 'pack size'], qty: ['qty (packs)', 'qty', 'quantity'], free: ['free (packs)', 'free', 'free qty'],
  price: ['rate / pack', 'rate', 'price', 'prate'], disc: ['discount (₹ or %)', 'discount', 'disc'], gst: ['gst %', 'gst', 'tax'], mrp: ['mrp / pack', 'mrp'],
  hsn: ['hsn', 'hsn code'], remove: ['remove', 'delete'] };
const xlNum = v => { if (v === '' || v == null) return NaN; const n = Number(String(v).replace(/[,₹\s]/g, '')); return Number.isFinite(n) ? n : NaN; };
const xlExp = v => {
  if (v instanceof Date && !Number.isNaN(+v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400e3)); return xlExp(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
  return parseExpiry(v);
};
export async function openPurchaseEdit(sb, id, { onSaved, uploadFiles } = {}) {
  const ui = shell('Edit purchase bill', 'Admin only · every detail can change · stock, cost, payments and the distributor balance are corrected automatically');
  const { data: L, error } = await sb.rpc('purchase_edit_load', { p_invoice: id });
  if (error) { ui.body.innerHTML = `<p class="be-err">${esc(nice(error))}</p>`; ui.foot.innerHTML = '<button type="button" class="be-btn" data-close>Close</button>'; return; }
  const inv = L.invoice;
  ui.q('.be-head h3').textContent = `Edit purchase ${inv.purchase_no != null ? 'PO No. ' + inv.purchase_no + ' · ' : ''}${inv.supplier_invoice_no}`;
  if (L.blocked) return blockedView(ui, L.blocked);
  const { data: dists } = await sb.from('distributors').select('id,name,active').order('name').limit(2000);
  const S = {
    lines: L.items.map(x => ({ ...x, pack: num(x.pack) || 1, expiry: String(x.expiry || '').slice(0, 10), expiry_text: expiryShow(x.expiry), price: x.price ?? '', tax_rate: x.tax_rate ?? '',
      key: x.purchase_item_id, orig: { medicine_id: x.medicine_id, pack: num(x.pack), batch_no: x.batch_no } })),
    pays: (L.payments || []).map(x => ({ ...x, amount: num(x.amount) })),
    files: []
  };
  const t = todayIST();
  const opt = (v, l, cur) => `<option value="${v}"${String(cur ?? '') === v ? ' selected' : ''}>${l}</option>`;
  ui.body.innerHTML = `
    <h4 class="be-sub" style="margin-top:0">Bill details</h4>
    <div class="be-grid">
      <div class="be-f"><label for="beDist">Distributor</label><select id="beDist"${L.can_change_distributor ? '' : ' disabled title="Debit / credit notes are made against this bill"'}>${(dists || []).filter(x => x.active || x.id === inv.distributor_id).map(x => `<option value="${esc(x.id)}"${x.id === inv.distributor_id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div class="be-f"><label for="beNo">Supplier invoice no.</label><input id="beNo" maxlength="60" value="${esc(inv.supplier_invoice_no)}"></div>
      <div class="be-f"><label for="beDate">Invoice date</label><input id="beDate" type="date" max="${t}" value="${esc(inv.invoice_date || '')}"></div>
      <div class="be-f"><label for="beTerms">Payment terms</label><select id="beTerms">${opt('credit', 'Credit', inv.payment_terms)}${opt('cash', 'Cash', inv.payment_terms)}${opt('other', 'Other', inv.payment_terms)}</select></div>
      <div class="be-f"><label for="beDue">Due date <em>· optional</em></label><input id="beDue" type="date" value="${esc(inv.due_date || '')}"></div>
      <div class="be-f"><label for="beOrd">Supplier order ref. <em>· optional</em></label><input id="beOrd" maxlength="60" value="${esc(inv.order_no || '')}"></div>
      <div class="be-f"><label for="beOrdDate">Order date <em>· optional</em></label><input id="beOrdDate" type="date" max="${t}" value="${esc(inv.order_date || '')}"></div>
      <div class="be-f"><label for="bePrinted">Net amount on bill (₹) <em>· to cross-check</em></label><input id="bePrinted" type="number" min="0" step="0.01" value="${inv.printed_total ?? ''}" placeholder="As printed"></div>
    </div>
    <h4 class="be-sub">Medicines <em>· quantities in packs · rate before GST · discount in ₹ or % (e.g. 5%)</em></h4>
    <div class="be-xl">
      <button type="button" class="be-btn sm" id="beXlExport" title="All medicine lines of this bill in an Excel sheet">${XL_DOWN}<span>Export lines to Excel</span></button>
      <label class="be-btn sm be-xl-up" for="beXlFile" title="Upload the changed sheet: the changes are put into this form for you to check">${XL_UP}<span>Bulk update from Excel</span></label><input id="beXlFile" type="file" accept=".xlsx,.xls" hidden>
      <span class="be-hint">Export → change the sheet → upload → check the highlighted lines → <b>Save changes</b>.</span>
    </div>
    <div id="beLines" class="be-lines"></div>
    <div class="be-add"><label for="beAddMed">${I.plus}<span>Add medicine</span></label><input id="beAddMed" placeholder="Type a medicine name"></div>
    <div class="be-grid be-pay">
      <div class="be-f"><label for="beDisc">Bill discount (₹)</label><input id="beDisc" type="number" min="0" step="0.01" value="${num(inv.discount) || ''}" placeholder="0"></div>
      <div class="be-f"><label for="beFreight">Freight / other (₹)</label><input id="beFreight" type="number" min="0" step="0.01" value="${num(inv.freight) || ''}" placeholder="0"></div>
      <div class="be-f"><label for="beRound">Round off (₹)</label><input id="beRound" type="number" min="-100" max="100" step="0.01" value="${num(inv.round_off) || ''}" placeholder="0"></div>
      <div class="be-f"><label for="beNotes">Notes <em>· optional</em></label><input id="beNotes" maxlength="300" value="${esc(inv.notes || '')}"></div>
    </div>
    <div class="be-tot" id="beTot"></div>
    <h4 class="be-sub">Payments for this bill <em>· a changed or removed payment is reversed in Finance, never deleted</em></h4>
    <div id="bePays" class="be-pays"></div>
    <button type="button" class="be-btn sm" id="beAddPay">${I.plus}<span>Add payment</span></button>
    <h4 class="be-sub">Bill copy</h4>
    <div class="be-files"><label class="be-btn sm" for="beFiles">${I.plus}<span>Add PDF / images</span></label><input id="beFiles" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple hidden>
      <span id="beFileList" class="be-hint">Files already attached stay. New files are added when you save (PDF, JPG, PNG or WEBP, up to 15 MB each).</span></div>
    <div class="be-grid">${reasonField()}</div>`;
  ui.foot.innerHTML = `<button type="button" class="be-btn" data-close>Cancel</button><button type="submit" class="be-btn solid" id="beSave">Save changes</button>`;
  const q = ui.q;
  const discOf = x => { const v = String(x.discount ?? '').trim(); return /%$/.test(v) ? r2(num(x.qty) * num(x.price) * num(v.slice(0, -1)) / 100) : num(v); };
  const net = x => r2(num(x.qty) * num(x.price) - discOf(x));
  const lineHtml = (x, i) => {
    const sold = num(x.sold_base), pk = num(x.pack) || 1, used = !!x.used && x.purchase_item_id;
    const lock = used ? ' readonly title="Stock from this line is already sold — this cannot change"' : '';
    return `<div class="be-line" data-i="${i}">
      <div class="be-line-h"><b class="be-med">${esc(x.name)}</b>${x.strength ? ` <span>${esc(x.strength)}</span>` : ''}${x.purchase_item_id ? '' : ' <em class="be-tag new">new</em>'}
        ${sold > 0 ? `<em class="be-tag">${qtyFmt(sold)} unit(s) sold — qty can't go below ${qtyFmt(Math.ceil(sold / pk))} pack(s)</em>` : ''}
        <button type="button" class="be-btn sm be-chg" data-chg="${i}"${used ? ' disabled title="Stock from this line is already sold"' : ''}>Change medicine</button>
        <button type="button" class="be-rm" data-rm="${i}" title="${used ? 'Sold stock — cannot remove' : 'Remove this line'}"${used ? ' disabled' : ''}>${I.trash}</button></div>
      <div class="be-chgbox" data-box="${i}" hidden><input data-chgin="${i}" placeholder="Type the right medicine name"></div>
      <div class="be-line-g pur">
        <label class="be-f"><span>Batch no.</span><input data-k="batch_no" maxlength="40" value="${esc(x.batch_no || '')}"></label>
        <label class="be-f"><span>Expiry <em>MM/YY</em></span><input data-k="expiry" placeholder="MM/YY" maxlength="10" inputmode="numeric" value="${esc(x.expiry_text ?? expiryShow(x.expiry))}"></label>
        <label class="be-f"><span>Pack</span><input data-k="pack" type="number" min="1" step="1" value="${pk}"${lock}></label>
        <label class="be-f"><span>Qty</span><input data-k="qty" type="number" min="0.001" step="any" value="${x.qty}"></label>
        <label class="be-f"><span>Free</span><input data-k="free_qty" type="number" min="0" step="any" value="${num(x.free_qty) || ''}" placeholder="0"></label>
        <label class="be-f"><span>Rate / pack</span><input data-k="price" type="number" min="0" step="0.01" value="${x.price ?? ''}"></label>
        <label class="be-f"><span>Discount</span><input data-k="discount" inputmode="decimal" value="${x.discount === 0 || x.discount === '0' ? '' : esc(x.discount ?? '')}" placeholder="0 or 5%"></label>
        <label class="be-f"><span>GST %</span><input data-k="tax_rate" type="number" min="0" max="40" step="0.01" value="${x.tax_rate ?? ''}"></label>
        <label class="be-f"><span>MRP / pack</span><input data-k="mrp" type="number" min="0" step="0.01" value="${x.mrp ?? ''}"></label>
        <label class="be-f"><span>HSN</span><input data-k="hsn" maxlength="12" value="${esc(x.hsn || '')}"></label>
        <div class="be-f be-amt"><span>Net</span><b>${money(net(x))}</b></div>
      </div></div>`;
  };
  const drawLines = () => { q('#beLines').innerHTML = S.lines.map(lineHtml).join('') || '<p class="be-empty">No lines — add at least one.</p>'; totals(); };
  const drawPays = () => {
    q('#bePays').innerHTML = S.pays.map((x, i) => `<div class="be-payrow" data-p="${i}">
      <label class="be-f"><span>${x.payment_no ? esc(x.payment_no) + ' · ' + esc(dateIN(x.created_at)) : 'New payment'}</span><input data-pk="amount" type="number" min="0" step="0.01" value="${x.amount || ''}" placeholder="Amount ₹"></label>
      <label class="be-f"><span>Mode</span><select data-pk="method">${opt('cash', 'Cash', x.method)}${opt('upi', 'UPI', x.method)}</select></label>
      <label class="be-f"><span>Paid date</span><input data-pk="paid_date" type="date" max="${todayIST()}" value="${esc(x.paid_date || '')}"></label>
      <label class="be-f"><span>Reference</span><input data-pk="reference" maxlength="80" value="${esc(x.reference || '')}" placeholder="UPI ref / cheque no."></label>
      <button type="button" class="be-rm" data-prm="${i}" title="Remove this payment">${I.trash}</button></div>`).join('') || '<p class="be-hint">No payment recorded for this bill (credit purchase).</p>';
    totals();
  };
  const totals = () => {
    const sub = r2(S.lines.reduce((a, x) => a + net(x), 0)), tax = r2(S.lines.reduce((a, x) => a + r2(net(x) * num(x.tax_rate) / 100), 0));
    const tot = r2(sub + tax - num(q('#beDisc').value) + num(q('#beFreight').value) + num(q('#beRound').value));
    const paid = r2(S.pays.reduce((a, x) => a + num(x.amount), 0)), printed = q('#bePrinted').value === '' ? null : num(q('#bePrinted').value);
    q('#beTot').innerHTML = `<span>Taxable <b>${money(sub)}</b></span><span>GST <b>${money(tax)}</b></span>
      <span class="big">New total <b>${money(tot)}</b></span><span>Was <b>${money(inv.total)}</b></span>
      <span>Paid <b>${money(paid)}</b></span><span class="${tot - paid < -0.004 ? 'due' : ''}">Balance <b>${money(tot - paid)}</b></span>
      ${printed != null ? `<span class="${Math.abs(printed - tot) > 1 ? 'due' : ''}">Bill says <b>${money(printed)}</b>${Math.abs(printed - tot) > 1 ? ' — does not match' : ' ✓'}</span>` : ''}
      ${num(L.notes_total) ? `<span>Notes on this bill <b>${money(L.notes_total)}</b></span>` : ''}`;
  };
  q('#beLines').addEventListener('input', e => {
    const f = e.target.closest('[data-k]'); if (!f) return;
    const x = S.lines[+f.closest('.be-line').dataset.i];
    if (f.dataset.k === 'expiry') { x.expiry_text = f.value; x.expiry = parseExpiry(f.value) || ''; f.classList.remove('be-bad'); }
    else x[f.dataset.k] = ['batch_no', 'discount', 'hsn'].includes(f.dataset.k) ? f.value : (f.value === '' ? '' : num(f.value));
    f.classList.remove('be-bad');
    f.closest('.be-line').querySelector('.be-amt b').textContent = money(net(x));
    totals();
  });
  q('#beLines').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]'); if (rm && !rm.disabled) { S.lines.splice(+rm.dataset.rm, 1); drawLines(); return; }
    const ch = e.target.closest('[data-chg]'); if (!ch || ch.disabled) return;
    const i = +ch.dataset.chg, box = q(`[data-box="${i}"]`); box.hidden = !box.hidden;
    if (!box.hidden) {
      const inp = box.querySelector('input'); inp.focus();
      if (!inp.dataset.wired) {
        inp.dataset.wired = '1';
        attachSuggest(box, `[data-chgin="${i}"]`, async s => {
          const { data } = await sb.rpc('edit_medicine_search', { p_q: s, p_in_stock: false });
          return (data || []).map(m => ({ label: m.name + (m.strength ? ' ' + m.strength : ''), sub: `pack ${qtyFmt(m.pack)}`, value: m.name, data: m }));
        }, (input, it) => { Object.assign(S.lines[i], { medicine_id: it.data.id, name: it.data.name, strength: it.data.strength }); drawLines(); }, { min: 2, limit: 12 });
      }
    }
  });
  q('#beLines').addEventListener('change', e => {
    const f = e.target.closest('[data-k="expiry"]'); if (!f) return;
    const iso = parseExpiry(f.value);
    if (iso) f.value = expiryShow(iso);
    else if (f.value.trim()) f.classList.add('be-bad');
  });
  q('#bePays').addEventListener('input', e => { const f = e.target.closest('[data-pk]'); if (!f) return; S.pays[+f.closest('[data-p]').dataset.p][f.dataset.pk] = f.dataset.pk === 'amount' ? num(f.value) : f.value; totals(); });
  q('#bePays').addEventListener('change', e => { const f = e.target.closest('select[data-pk]'); if (f) S.pays[+f.closest('[data-p]').dataset.p].method = f.value; });
  q('#bePays').addEventListener('click', e => { const b = e.target.closest('[data-prm]'); if (b) { S.pays.splice(+b.dataset.prm, 1); drawPays(); } });
  q('#beAddPay').onclick = () => { S.pays.push({ amount: 0, method: 'cash', reference: '', paid_date: todayIST() }); drawPays(); q(`#bePays [data-p="${S.pays.length - 1}"] [data-pk="amount"]`)?.focus(); };
  ['#beDisc', '#beFreight', '#beRound', '#bePrinted'].forEach(s => q(s).addEventListener('input', totals));
  q('#beFiles').onchange = e => {
    const ok = [...e.target.files].filter(f => /^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.type) && f.size <= 15 * 1024 * 1024);
    S.files.push(...ok); e.target.value = '';
    q('#beFileList').textContent = S.files.length ? `${S.files.length} new file(s): ${S.files.map(f => f.name).join(', ')}` : 'No new files.';
  };
  attachSuggest(ui.form, '#beAddMed', async s => {
    const { data } = await sb.rpc('edit_medicine_search', { p_q: s, p_in_stock: false });
    return (data || []).map(m => ({ label: m.name + (m.strength ? ' ' + m.strength : ''), sub: `pack ${qtyFmt(m.pack)} · last rate ${money(num(m.purchase_price) * num(m.pack || 1))}`, value: m.name, data: m }));
  }, (input, it) => {
    input.value = '';
    const pk = num(it.data.pack) || 1;
    S.lines.push({ key: 'n' + Date.now(), medicine_id: it.data.id, name: it.data.name, strength: it.data.strength, batch_no: '', expiry: '', expiry_text: '', pack: pk, qty: 1, free_qty: 0,
      price: r2(num(it.data.purchase_price) * pk), discount: '', tax_rate: num(it.data.tax_rate), mrp: r2(num(it.data.mrp) * pk) || '' });
    drawLines();
    q(`#beLines .be-line[data-i="${S.lines.length - 1}"] [data-k="batch_no"]`)?.focus();
  }, { min: 2, limit: 12 });
  drawLines(); drawPays();

  // ---------------------------------------------------------------- Excel export / bulk update of the lines (v97)
  const discText = x => { const v = String(x.discount ?? '').trim(); return v === '' || v === '0' ? '' : v; };
  q('#beXlExport').onclick = () => {
    if (!window.XLSX) return ui.msg('The Excel tool did not load. Check the internet connection and refresh the page.');
    const X = window.XLSX, wb = X.utils.book_new();
    const aoa = [XL_HEAD, ...S.lines.map((x, i) => {
      const pk = num(x.pack) || 1, sold = num(x.sold_base);
      return [x.purchase_item_id || '', i + 1, `${x.name}${x.strength ? ` ${x.strength}` : ''}`, x.batch_no || '', expiryShow(parseExpiry(x.expiry_text ?? x.expiry) || x.expiry),
        pk, num(x.qty), num(x.free_qty) || 0, x.price === '' ? '' : num(x.price), discText(x), x.tax_rate === '' ? '' : num(x.tax_rate), x.mrp === '' || x.mrp == null ? '' : num(x.mrp),
        x.hsn || '', net(x), sold || 0, sold > 0 ? Math.ceil(sold / pk) : '', ''];
    })];
    const ws = X.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [38, 5, 32, 14, 14, 7, 11, 11, 11, 16, 7, 11, 10, 11, 10, 16, 9].map(wch => ({ wch }));
    ws['!autofilter'] = { ref: `A1:Q${aoa.length}` };
    X.utils.book_append_sheet(wb, ws, 'Bill lines');
    const g = X.utils.aoa_to_sheet([['How to bulk-update this purchase bill'],
      ['1. Change the values: Batch, Expiry (MM/YY, e.g. 06/28), Pack, Qty (packs), Free (packs), Rate / pack (before GST), Discount (₹ amount or a % like 5%), GST %, MRP / pack, HSN.'],
      ['2. Keep the Line ID — it tells which line is which. Lines you do not change stay as they are.'],
      ['3. To add a medicine, add a line with an empty Line ID and the medicine name exactly as in Medicines.'],
      ['4. To remove a line, type Yes in Remove. Lines whose stock is already sold cannot be removed, and their Pack cannot change.'],
      ['5. Qty cannot be less than “Lowest Qty (packs)” — that stock is already sold.'],
      ['6. Purchases → open the bill → Edit → “Bulk update from Excel” → choose this file → check the changes → Save changes (with a reason).'],
      ['Net, Sold units and Lowest Qty are for reading only. Bill discount, freight, payments and invoice details are changed in the form.']]);
    g['!cols'] = [{ wch: 120 }];
    X.utils.book_append_sheet(wb, g, 'How to update');
    X.writeFile(wb, `Purchase_${String(q('#beNo').value || inv.supplier_invoice_no || 'bill').replace(/[^\w.-]+/g, '_')}_lines.xlsx`);
    ui.msg('');
  };
  const xlRead = async file => {
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const sh = wb.Sheets[wb.SheetNames[0]];
    const raw = sh ? window.XLSX.utils.sheet_to_json(sh, { header: 1, defval: '', raw: true }) : [];
    if (raw.length < 2) throw new Error('The sheet has no lines below the heading row.');
    const head = raw[0].map(v => String(v ?? '').trim().toLowerCase());
    const ix = Object.fromEntries(Object.entries(XL_KEYS).map(([k, names]) => [k, head.findIndex(h => names.includes(h))]));
    const miss = ['med', 'batch', 'exp', 'qty', 'price'].filter(k => ix[k] < 0);
    if (miss.length) throw new Error(`Columns missing in the sheet: ${miss.map(k => XL_KEYS[k][0]).join(', ')}. Use “Export lines to Excel” and change that sheet.`);
    const out = [];
    for (let i = 1; i < raw.length; i++) {
      const c = raw[i]; if (!c.some(v => String(v ?? '').trim() !== '')) continue;
      const get = k => ix[k] >= 0 ? c[ix[k]] : undefined;
      out.push({ line: i + 1, id: String(get('id') ?? '').trim() || null, med: String(get('med') ?? '').trim(), batch: String(get('batch') ?? '').trim(),
        expRaw: get('exp'), exp: xlExp(get('exp')), pack: get('pack'), qty: get('qty'), free: get('free'), price: get('price'), disc: get('disc'), gst: get('gst'), mrp: get('mrp'), hsn: get('hsn'),
        remove: /^(y|yes|true|1|remove|delete)$/i.test(String(get('remove') ?? '').trim()) });
    }
    return out;
  };
  const lc = v => String(v ?? '').trim().toLowerCase();
  const fullName = x => `${x.name}${x.strength ? ` ${x.strength}` : ''}`;
  const xlPlan = async rows => {
    const byId = new Map(S.lines.filter(x => x.purchase_item_id).map((x, i) => [x.purchase_item_id, x]));
    const byKey = new Map(S.lines.map(x => [`${lc(fullName(x))}|${lc(x.batch_no)}`, x]));
    const seen = new Set(), plan = [];
    const unknown = [...new Set(rows.filter(r => !r.remove && !(r.id && byId.get(r.id)) && !byKey.get(`${lc(r.med)}|${lc(r.batch)}`)).map(r => r.med).filter(Boolean))];
    const meds = new Map();
    for (const name of unknown) {   // new lines: the medicine must already exist (exact name, or name + strength)
      const { data } = await sb.rpc('edit_medicine_search', { p_q: name, p_in_stock: false });
      const hit = (data || []).find(m => lc(`${m.name}${m.strength ? ` ${m.strength}` : ''}`) === lc(name) || lc(m.name) === lc(name));
      if (hit) meds.set(lc(name), hit);
    }
    for (const r of rows) {
      const probs = [];
      let x = r.id ? byId.get(r.id) : byKey.get(`${lc(r.med)}|${lc(r.batch)}`);
      if (r.id && !x) probs.push('Line ID not found in this bill (clear it to add a new line)');
      if (x) { if (seen.has(x)) { plan.push({ r, kind: 'error', probs: ['This line appears twice in the sheet'] }); continue; } seen.add(x); }
      const sold = x ? num(x.sold_base) : 0, used = !!(x && x.used && x.purchase_item_id);
      if (r.remove) {
        if (!x) probs.push('Remove = Yes, but the line is not in this bill');
        else if (used) probs.push(`${qtyFmt(sold)} unit(s) already sold — this line cannot be removed`);
        plan.push({ r, x, kind: probs.length ? 'error' : 'remove', probs }); continue;
      }
      const v = { batch_no: r.batch, expiry: r.exp, pack: r.pack === undefined || String(r.pack).trim() === '' ? (x ? num(x.pack) : 1) : xlNum(r.pack),
        qty: xlNum(r.qty), free_qty: r.free === undefined || String(r.free).trim() === '' ? 0 : xlNum(r.free), price: xlNum(r.price),
        discount: String(r.disc ?? '').trim(), tax_rate: r.gst === undefined ? (x ? num(x.tax_rate) : NaN) : xlNum(r.gst),
        mrp: r.mrp === undefined || String(r.mrp).trim() === '' ? '' : xlNum(r.mrp), hsn: r.hsn === undefined ? (x?.hsn || '') : String(r.hsn ?? '').trim() };
      if (!x && !meds.get(lc(r.med))) probs.push(r.med ? `“${r.med}” is not in Medicines — add it there first, or type its exact name` : 'Medicine is empty');
      if (x && r.med && lc(r.med) !== lc(fullName(x)) && lc(r.med) !== lc(x.name)) probs.push('To change the medicine of a line use “Change medicine” in the form');
      if (!v.batch_no) probs.push('Batch is empty');
      if (!v.expiry) probs.push(`Expiry “${String(r.expRaw ?? '')}” is not valid (type MM/YY, e.g. 06/28)`);
      if (!(v.pack >= 1)) probs.push('Pack must be 1 or more');
      if (!(v.qty > 0)) probs.push('Qty must be more than 0');
      if (!(v.free_qty >= 0)) probs.push('Free must be 0 or more');
      if (!(v.price >= 0)) probs.push('Rate must be 0 or more');
      if (!(v.tax_rate >= 0 && v.tax_rate <= 40)) probs.push('GST % must be 0 to 40');
      if (v.mrp !== '' && !(v.mrp >= 0)) probs.push('MRP must be a number');
      if (v.discount !== '' && !/^\d+(\.\d+)?%?$/.test(v.discount.replace(/[₹,\s]/g, ''))) probs.push('Discount must be a ₹ amount or a % like 5%');
      v.discount = v.discount.replace(/[₹,\s]/g, '');
      if (used && x && v.pack !== num(x.pack)) probs.push('Stock from this line is already sold — the pack cannot change');
      if (x && sold > 0 && v.qty * (v.pack || 1) + (v.free_qty || 0) * (v.pack || 1) < sold) probs.push(`${qtyFmt(sold)} unit(s) already sold — Qty cannot be less than ${qtyFmt(Math.ceil(sold / (v.pack || 1)))} pack(s)`);
      if (probs.length) { plan.push({ r, x, kind: 'error', probs }); continue; }
      if (!x) { plan.push({ r, kind: 'add', v, m: meds.get(lc(r.med)) }); continue; }
      const ch = [];
      const cmp = (label, a, b, isNum = true) => { if (isNum ? Math.abs(num(a) - num(b)) > 0.0005 || (a === '' && b !== '') || (b === '' && a !== '') : lc(a) !== lc(b)) ch.push([label, a, b]); };
      cmp('Batch', x.batch_no, v.batch_no, false);
      const curExp = parseExpiry(x.expiry_text ?? x.expiry) || String(x.expiry || '').slice(0, 10);
      if (curExp !== v.expiry) ch.push(['Expiry', expiryShow(curExp), expiryShow(v.expiry)]);
      cmp('Pack', x.pack, v.pack); cmp('Qty', x.qty, v.qty); cmp('Free', num(x.free_qty), v.free_qty); cmp('Rate', x.price, v.price);
      if (lc(discText(x)) !== lc(v.discount) && !(discOf(x) === discOf({ ...x, ...v }))) ch.push(['Discount', discText(x) || '0', v.discount || '0']);
      cmp('GST %', x.tax_rate, v.tax_rate); cmp('MRP', x.mrp ?? '', v.mrp); cmp('HSN', x.hsn || '', v.hsn, false);
      if (ch.length) plan.push({ r, x, kind: 'change', v, ch });
    }
    return plan;
  };
  const xlPreview = plan => new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'be-dlg be-xl-dlg';
    const errs = plan.filter(p => p.kind === 'error'), okp = plan.filter(p => p.kind !== 'error');
    const n = k => plan.filter(p => p.kind === k).length;
    const row = p => `<tr class="k-${p.kind}"><td>${p.r.line}</td><td class="c-what">${{ change: 'Change', add: 'New line', remove: 'Remove', error: 'Problem' }[p.kind]}</td>
      <td><b>${esc(p.x ? fullName(p.x) : p.r.med)}</b><small>Batch ${esc(p.x?.batch_no || p.r.batch || '—')}</small></td>
      <td>${p.kind === 'error' ? `<span class="be-err">${esc(p.probs.join(' · '))}</span>`
        : p.kind === 'add' ? `Qty ${esc(p.v.qty)} × ${esc(p.v.pack)} · Exp ${esc(expiryShow(p.v.expiry))} · Rate ${esc(p.v.price)} · GST ${esc(p.v.tax_rate)}%`
        : p.kind === 'remove' ? 'The line and its unsold stock are removed'
        : p.ch.map(([l, a, b]) => `<span class="be-chg-i"><b>${esc(l)}</b> ${esc(String(a ?? '') || '—')} → <ins>${esc(String(b ?? '') || '—')}</ins></span>`).join(' ')}</td></tr>`;
    d.innerHTML = `<form method="dialog" class="be-xl-form"><h3>Bulk update from Excel</h3>
      <p>${n('change')} line(s) to change · ${n('add')} new · ${n('remove')} to remove${errs.length ? ` · <b class="be-err">${errs.length} with problems</b>` : ''}. Lines that are the same are left as they are.</p>
      ${errs.length ? '<p class="be-note">Fix the lines marked “Problem” in the sheet and upload it again. Nothing is changed while there are problems.</p>' : ''}
      <div class="be-xl-wrap"><table class="be-xl-table"><colgroup><col style="width:64px"><col style="width:84px"><col style="width:32%"><col></colgroup>
        <thead><tr><th>Excel row</th><th>What</th><th>Medicine</th><th>Change</th></tr></thead>
        <tbody>${[...errs, ...okp].map(row).join('') || '<tr><td colspan="4" class="be-empty">No changes found — the sheet is the same as the bill.</td></tr>'}</tbody></table></div>
      <div class="be-foot"><button type="button" class="be-btn" data-x>Cancel</button><button type="submit" class="be-btn solid" ${errs.length || !okp.length ? 'disabled' : ''}>Put ${okp.length} change(s) into the form</button></div></form>`;
    document.body.append(d);
    const done = v => { d.close(); d.remove(); resolve(v); };
    d.querySelector('[data-x]').onclick = () => done(false);
    d.oncancel = e => { e.preventDefault(); done(false); };
    d.querySelector('form').onsubmit = e => { e.preventDefault(); done(true); };
    d.showModal();
  });
  q('#beXlFile').onchange = async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (!window.XLSX) return ui.msg('The Excel tool did not load. Check the internet connection and refresh the page.');
    ui.msg('');
    let plan;
    try { plan = await xlPlan(await xlRead(file)); } catch (err) { return ui.msg(err.message || String(err)); }
    if (!(await xlPreview(plan))) return;
    const touched = new Set();
    const rm = new Set(plan.filter(p => p.kind === 'remove').map(p => p.x));
    for (const p of plan) {
      if (p.kind === 'change') {
        Object.assign(p.x, { batch_no: p.v.batch_no, expiry: p.v.expiry, expiry_text: expiryShow(p.v.expiry), pack: p.v.pack, qty: p.v.qty, free_qty: p.v.free_qty,
          price: p.v.price, discount: p.v.discount, tax_rate: p.v.tax_rate, mrp: p.v.mrp, hsn: p.v.hsn });
        touched.add(p.x);
      } else if (p.kind === 'add') {
        const nl = { key: 'n' + Date.now() + Math.random(), medicine_id: p.m.id, name: p.m.name, strength: p.m.strength, batch_no: p.v.batch_no, expiry: p.v.expiry, expiry_text: expiryShow(p.v.expiry),
          pack: p.v.pack, qty: p.v.qty, free_qty: p.v.free_qty, price: p.v.price, discount: p.v.discount, tax_rate: p.v.tax_rate, mrp: p.v.mrp, hsn: p.v.hsn };
        S.lines.push(nl); touched.add(nl);
      }
    }
    S.lines = S.lines.filter(x => !rm.has(x));
    drawLines();
    S.lines.forEach((x, i) => { if (touched.has(x)) q(`#beLines .be-line[data-i="${i}"]`)?.classList.add('be-xl-chg'); });
    const c = plan.filter(p => p.kind === 'change').length, a = plan.filter(p => p.kind === 'add').length;
    q('#beReason').value ||= 'Bulk update from Excel';
    ui.msg(`From Excel: ${c} line(s) changed, ${a} added, ${rm.size} removed (highlighted). Check them and press Save changes.`, 'ok');
    q('#beLines .be-xl-chg')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  ui.form.onsubmit = async e => {
    e.preventDefault(); ui.msg('');
    const reason = q('#beReason').value.trim();
    if (!S.lines.length) return ui.msg('Add at least one line.');
    q('#beLines').querySelectorAll('.be-bad').forEach(el => el.classList.remove('be-bad'));
    const badI = S.lines.findIndex(x => purchaseLineProblems(x).length);
    if (badI >= 0) {
      const bad = S.lines[badI], probs = purchaseLineProblems(bad), line = q(`#beLines .be-line[data-i="${badI}"]`);
      probs.forEach(([k]) => line?.querySelector(`[data-k="${k}"]`)?.classList.add('be-bad'));
      const first = line?.querySelector(`[data-k="${probs[0][0]}"]`);
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' }); first?.focus();
      return ui.msg(`${bad.name}${bad.batch_no ? ` (batch ${bad.batch_no})` : ''}: check ${probs.map(p => p[1]).join(', ')}.`);
    }
    S.lines.forEach(x => { x.expiry = parseExpiry(x.expiry_text ?? x.expiry) || x.expiry; });
    const badD = S.lines.find(x => discOf(x) < 0 || net(x) < 0);
    if (badD) return ui.msg(`${badD.name}: the discount is more than the line amount.`);
    const badP = S.pays.find(x => num(x.amount) < 0);
    if (badP) return ui.msg('Payment amounts cannot be negative.');
    const badPayDate = S.pays.find(x => num(x.amount) > 0 && (!x.paid_date || x.paid_date > todayIST()));
    if (badPayDate) return ui.msg('Choose a paid date for each payment (not in the future).');
    if (!q('#beNo').value.trim()) return ui.msg('Enter the supplier invoice number.');
    if (!reason) { q('#beReason').focus(); return ui.msg('Write why the bill is being edited.'); }
    const p = {
      reason, distributor_id: q('#beDist').value, invoice_no: q('#beNo').value.trim(), invoice_date: q('#beDate').value || null, due_date: q('#beDue').value || '',
      payment_terms: q('#beTerms').value, order_no: q('#beOrd').value.trim(), order_date: q('#beOrdDate').value || '', printed_total: q('#bePrinted').value === '' ? '' : num(q('#bePrinted').value),
      notes: q('#beNotes').value, discount: r2(q('#beDisc').value), freight: r2(q('#beFreight').value), round_off: r2(q('#beRound').value),
      items: S.lines.map(x => ({ purchase_item_id: x.purchase_item_id || null, medicine_id: x.medicine_id, batch_no: String(x.batch_no).trim(), expiry: String(x.expiry).slice(0, 10),
        pack: num(x.pack) || 1, qty: num(x.qty), free_qty: num(x.free_qty), price: num(x.price), discount: discOf(x), tax_rate: num(x.tax_rate),
        mrp: x.mrp === '' || x.mrp == null ? null : num(x.mrp), hsn: x.hsn || null })),
      payments: S.pays.filter(x => num(x.amount) > 0).map(x => ({ id: x.id || null, amount: r2(x.amount), method: x.method || 'cash', reference: (x.reference || '').trim(), paid_date: x.paid_date || todayIST() }))
    };
    const btn = q('#beSave'); btn.disabled = true; btn.textContent = 'Saving…';
    const { data, error: err } = await sb.rpc('purchase_edit', { p_invoice: id, p });
    if (err) { btn.disabled = false; btn.textContent = 'Save changes'; return ui.msg(nice(err)); }
    let failed = [];
    if (S.files.length && uploadFiles) { btn.textContent = 'Uploading files…'; failed = await uploadFiles(S.files, id, data.distributor_id, data.invoice_date) || []; }
    ui.d.close();
    onSaved?.({ ...data, files: S.files.length, failed });
  };
}

// =====================================================================================================
// Sales return / purchase return
// =====================================================================================================
export async function openReturnEdit(sb, kind, id, { onSaved } = {}) {
  const sales = kind === 'sales';
  const ui = shell(sales ? 'Edit sales return' : 'Edit purchase return', 'Admin only · stock and accounts are corrected automatically');
  const { data: L, error } = await sb.rpc(sales ? 'sales_return_edit_load' : 'purchase_return_edit_load', { p_return: id });
  if (error) { ui.body.innerHTML = `<p class="be-err">${esc(nice(error))}</p>`; ui.foot.innerHTML = '<button type="button" class="be-btn" data-close>Close</button>'; return; }
  const r = L.return, factor = num(L.factor) || 1;
  ui.q('.be-head h3').textContent = `Edit ${sales ? 'return' : 'purchase return'} ${r.return_no}`;
  ui.q('.be-head p').textContent = `${dateIN(r.created_at)} · against ${sales ? 'bill ' + (r.invoice_no || '') : 'invoice ' + (r.invoice_no || '')}${sales ? (r.customer ? ' · ' + r.customer : ' · Walk-in') : ' · ' + (r.distributor || '')} · Admin only`;
  const S = { lines: L.items.map(x => ({ ...x, qty: num(x.qty), disposition: x.disposition || 'restock' })) };
  const maxOf = x => sales ? r2(num(x.sold) - num(x.returned_elsewhere)) : r2(num(x.purchased) - num(x.returned_elsewhere));
  const value = x => sales ? r2(num(x.unit_price) * num(x.qty) * factor) : r2(num(x.unit_value) * num(x.qty));
  const reasons = sales ? SALES_REASONS : PURCHASE_REASONS;
  ui.body.innerHTML = `
    <p class="be-hint">Set the quantity for each medicine. 0 = not on this return.${sales ? ' “Back to stock” puts it back for sale; “Damaged” does not.' : ' Quantities are in packs.'}</p>
    <div id="beLines" class="be-lines"></div>
    <div class="be-grid">
      ${sales ? `<div class="be-f"><label for="beMethod">Refund by</label><select id="beMethod"><option value="cash"${r.refund_method === 'cash' ? ' selected' : ''}>Cash</option><option value="upi"${r.refund_method === 'upi' ? ' selected' : ''}>UPI</option></select></div>
      <div class="be-f"><label for="beType">Type</label><select id="beType"><option value="refund"${r.refund_type !== 'exchange' ? ' selected' : ''}>Refund</option><option value="exchange"${r.refund_type === 'exchange' ? ' selected' : ''}>Exchange</option></select></div>` : ''}
      <div class="be-f"><label for="beCode">Return reason</label><select id="beCode">${reasons.map(([v, l]) => `<option value="${v}"${(r.reason_code || 'other') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="be-f"><label for="beText">Details</label><input id="beText" maxlength="300" value="${esc(r.reason || '')}"></div>
    </div>
    <div class="be-tot" id="beTot"></div>
    <div class="be-grid">${reasonField('Why is it being edited or deleted?')}</div>`;
  ui.foot.innerHTML = `<button type="button" class="be-btn bad" id="beDel">${I.trash}<span>Delete this return</span></button><span class="be-sp"></span><button type="button" class="be-btn" data-close>Cancel</button><button type="submit" class="be-btn solid" id="beSave">Save changes</button>`;
  const q = ui.q;
  const drawLines = () => {
    q('#beLines').innerHTML = S.lines.map((x, i) => `<div class="be-line${x.qty > 0 ? '' : ' off'}" data-i="${i}">
      <div class="be-line-h"><b>${esc(x.name)}</b>${x.strength ? ` <span>${esc(x.strength)}</span>` : ''}<span class="be-meta">Batch ${esc(x.batch_no || '')} · ${sales ? `sold ${qtyFmt(x.sold)}` : `bought ${qtyFmt(x.purchased)} × ${qtyFmt(x.pack)}`}${num(x.returned_elsewhere) ? ` · ${qtyFmt(x.returned_elsewhere)} on other returns` : ''}</span></div>
      <div class="be-line-g ret">
        <label class="be-f"><span>Return qty <em>(max ${qtyFmt(maxOf(x))})</em></span><input data-k="qty" type="number" min="0" max="${maxOf(x)}" step="any" value="${x.qty || 0}"></label>
        ${sales ? `<label class="be-f"><span>Condition</span><select data-k="disposition"><option value="restock"${x.disposition === 'restock' ? ' selected' : ''}>Back to stock</option><option value="damaged"${x.disposition === 'damaged' ? ' selected' : ''}>Damaged</option></select></label>` : ''}
        <div class="be-f be-amt"><span>${sales ? 'Refund' : 'Value'}</span><b>${money(value(x))}</b></div>
      </div></div>`).join('');
    totals();
  };
  const totals = () => {
    const t = r2(S.lines.reduce((a, x) => a + value(x), 0));
    q('#beTot').innerHTML = `<span class="big">New total <b>${money(t)}</b></span><span>Was <b>${money(sales ? r.total : r.total_value)}</b></span>`;
  };
  q('#beLines').addEventListener('input', e => {
    const f = e.target.closest('[data-k]'); if (!f) return;
    const row = f.closest('.be-line'), x = S.lines[+row.dataset.i];
    x[f.dataset.k] = f.dataset.k === 'qty' ? num(f.value) : f.value;
    row.classList.toggle('off', !(x.qty > 0));
    row.querySelector('.be-amt b').textContent = money(value(x));
    totals();
  });
  q('#beLines').addEventListener('change', e => { const f = e.target.closest('select[data-k]'); if (f) S.lines[+f.closest('.be-line').dataset.i][f.dataset.k] = f.value; });
  drawLines();
  const send = async del => {
    ui.msg('');
    const reason = q('#beReason').value.trim();
    if (!reason) { q('#beReason').focus(); return ui.msg(del ? 'Write why the return is being deleted.' : 'Write why the return is being edited.'); }
    if (!del) {
      const over = S.lines.find(x => x.qty > maxOf(x) + 1e-9);
      if (over) return ui.msg(`${over.name}: at most ${qtyFmt(maxOf(over))} can be returned.`);
      if (!S.lines.some(x => x.qty > 0)) return ui.msg('Keep at least one medicine — or use “Delete this return”.');
    } else if (!confirm(`Delete return ${r.return_no}? Its stock and money will be reversed. This cannot be undone.`)) return;
    const p = { edit_reason: reason, delete: del, reason_code: q('#beCode').value, reason: q('#beText').value,
      items: S.lines.filter(x => x.qty > 0).map(x => sales ? { sales_item_id: x.sales_item_id, qty: x.qty, disposition: x.disposition } : { purchase_item_id: x.purchase_item_id, qty: x.qty }) };
    if (sales) Object.assign(p, { refund_method: q('#beMethod').value, refund_type: q('#beType').value });
    const btn = del ? q('#beDel') : q('#beSave'); btn.disabled = true;
    const { data, error: err } = await sb.rpc(sales ? 'sales_return_edit' : 'purchase_return_edit', { p_return: id, p });
    btn.disabled = false;
    if (err) return ui.msg(nice(err));
    ui.d.close();
    onSaved?.(data);
  };
  q('#beDel').onclick = () => send(true);
  ui.form.onsubmit = e => { e.preventDefault(); send(false); };
}

// =====================================================================================================
// Change the payment of a saved sales bill (v94, migration 0049)
// Admin: any bill · Staff: today's bills before Day Close. Total stays the same; only the payment split changes.
// =====================================================================================================
const PAY_M = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['credit', 'Credit']];
export const PAY_ICON = SV('<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M2.5 10h19M6.5 15h4"/><path d="m16 13.5 2 2 3-3" stroke-width="2.1"/>');
export async function openPaymentChange(sb, id, { onSaved } = {}) {
  const ui = shell('Change payment', 'Fix a wrong payment option · the bill total does not change');
  ui.d.classList.add('be-pay-dlg');
  ui.q('.be-ic').innerHTML = PAY_ICON;
  const { data: L, error } = await sb.rpc('sale_payment_load', { p_invoice: id });
  if (error) {
    const m = String(error.message || '');
    return blockedView(ui, /sale_payment_load|schema cache|does not exist/i.test(m) ? 'Changing the payment needs database migration 0049_sale_change_payment.sql. Ask the admin to run it in Supabase.' : nice(error));
  }
  const inv = L.invoice, total = r2(inv.total), cust = L.customer;
  ui.q('.be-head h3').textContent = `Change payment · ${inv.invoice_no}`;
  ui.q('.be-head p').textContent = `${dateIN(inv.created_at)} · Bill total ${money(total)} · the total does not change`;
  if (L.blocked) return blockedView(ui, L.blocked);
  const cur = Object.fromEntries(PAY_M.map(([m]) => [m, r2(L.payments?.[m])]));
  const curText = PAY_M.filter(([m]) => cur[m] > 0).map(([m, l]) => `${l} ${money(cur[m])}`).join(' + ') || '—';
  const used = PAY_M.filter(([m]) => cur[m] > 0).map(([m]) => m);
  const S = { mode: used.length === 1 ? used[0] : 'split', amt: { ...cur } };
  const credOK = !!cust;
  ui.body.innerHTML = `
    ${L.day_closed ? `<p class="be-note">${I.warn}<span>This day is already closed (Day Close). Changing Cash ↔ UPI/Card changes that day's cash total.</span></p>` : ''}
    <p class="be-paynow">Now saved as: <b>${esc(curText)}</b></p>
    <div class="be-paym" role="radiogroup" aria-label="New payment">
      ${[...PAY_M, ['split', 'Split']].map(([m, l]) => `<button type="button" role="radio" data-pm="${m}" ${m === 'credit' && !credOK ? 'disabled title="Credit needs a customer on the bill"' : ''}>${l}</button>`).join('')}
    </div>
    <div class="be-paysplit" id="bePaySplit" hidden>
      ${PAY_M.map(([m, l]) => `<div class="be-f"><label for="bePc_${m}">${l} (₹)</label><input id="bePc_${m}" data-amt="${m}" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0" ${m === 'credit' && !credOK ? 'disabled' : ''}></div>`).join('')}
    </div>
    <p class="be-hint" id="bePayLeft"></p>
    ${cust ? `<p class="be-hint">Customer: <b>${esc(cust.name)}</b> · balance ${money(cust.outstanding)} · credit limit ${money(cust.credit_limit)}</p>` : '<p class="be-hint">Walk-in bill: Credit is not available.</p>'}
    <div class="be-f be-wide be-reason"><label for="beReason">Why is it being changed? <em>· saved in the audit log</em></label>
      <input id="beReason" maxlength="500" value="Wrong payment option selected">
      <div class="be-reasons">${['Wrong payment option selected', 'Customer paid by UPI', 'Customer paid in cash', 'Customer paid by card', 'Paid later — not credit'].map(t => `<button type="button" data-rs="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>`;
  ui.foot.innerHTML = '<button type="button" class="be-btn" data-close>Cancel</button><button type="submit" class="be-btn solid" id="beSave">Save payment</button>';
  const q = ui.q;
  const newPays = () => S.mode === 'split' ? PAY_M.map(([m]) => ({ method: m, amount: r2(S.amt[m]) })).filter(x => x.amount > 0) : [{ method: S.mode, amount: total }];
  const draw = () => {
    ui.d.querySelectorAll('[data-pm]').forEach(b => { const on = b.dataset.pm === S.mode; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    q('#bePaySplit').hidden = S.mode !== 'split';
    if (S.mode === 'split') PAY_M.forEach(([m]) => { const el = q(`#bePc_${m}`); if (document.activeElement !== el) el.value = S.amt[m] ? S.amt[m] : ''; });
    const sum = r2(newPays().reduce((a, x) => a + x.amount, 0)), left = r2(total - sum);
    const el = q('#bePayLeft');
    el.className = 'be-hint ' + (left === 0 ? 'ok' : 'bad');
    el.textContent = S.mode !== 'split' ? `${PAY_M.find(x => x[0] === S.mode)[1]} ${money(total)}` : left === 0 ? `Adds up to ${money(total)} ✓` : left > 0 ? `${money(left)} still to assign` : `${money(-left)} more than the bill total`;
  };
  ui.d.querySelector('.be-paym').onclick = e => {
    const b = e.target.closest('[data-pm]'); if (!b || b.disabled) return;
    S.mode = b.dataset.pm;
    if (S.mode === 'split' && r2(Object.values(S.amt).reduce((a, v) => a + v, 0)) !== total) S.amt = { ...cur };
    draw();
    if (S.mode === 'split') q('#bePc_cash').focus();
  };
  q('#bePaySplit').addEventListener('input', e => { const m = e.target.dataset.amt; if (m) { S.amt[m] = num(e.target.value); draw(); } });
  q('.be-reasons').onclick = e => { const b = e.target.closest('[data-rs]'); if (b) q('#beReason').value = b.dataset.rs; };
  draw();
  ui.form.onsubmit = async e => {
    e.preventDefault(); ui.msg('');
    const p = newPays(), sum = r2(p.reduce((a, x) => a + x.amount, 0)), reason = q('#beReason').value.trim();
    if (sum !== total) return ui.msg(`The payments (${money(sum)}) must add up to the bill total ${money(total)}.`);
    if (reason.length < 3) { q('#beReason').focus(); return ui.msg('Write why the payment is being changed.'); }
    if (p.some(x => x.method === 'credit') && !credOK) return ui.msg('Credit needs a customer on the bill.');
    const btn = q('#beSave'); btn.disabled = true; btn.textContent = 'Saving…';
    const { data, error: err } = await sb.rpc('sale_change_payment', { p_invoice: id, p_payments: p, p_reason: reason });
    btn.disabled = false; btn.textContent = 'Save payment';
    if (err) return ui.msg(nice(err));
    ui.d.close();
    onSaved?.({ ...data, text: p.map(x => `${PAY_M.find(m => m[0] === x.method)[1]} ${money(x.amount)}`).join(' + ') });
  };
}

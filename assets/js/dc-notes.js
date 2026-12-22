// Debit / Credit Notes (v85, migration 0042) — money adjustments with distributors and customers
// without returning goods (goods going back still use Returns).
//   Distributor: Debit note to distributor (we owe less) · Credit note received (we owe less) · Debit note received (we owe more)
//   Customer:    Credit note (customer pays less / refund) · Debit note (customer pays more / collected)
// Every note posts to the finance ledger; balances, customer dues and the day's expected cash follow automatically.
// Distributor notes are Admin only (like purchase returns); staff make and see customer notes.
// Admin can cancel a note (the reverse entry is posted; nothing is deleted). Notes print on 80 mm or A4.
import { sb } from './supabase-client.js?v=100.7.0';
import { mountShell } from './navigation.js?v=100.7.0';
import { esc } from './utils.js?v=100.7.0';
import { safeQ } from './ui.js?v=100.7.0';
import { searchBox, mountGlobalSearch } from './global-search.js?v=100.7.0';
import { attachSuggest, matchNames } from './suggest.js?v=100.7.0';
import { showDcNote, dcnEffect } from './invoice.js?v=100.7.0';
import { fmtDateWith, cachedSettings } from './app-settings.js?v=100.7.0';
import { registerLive } from './live-updates.js?v=100.7.0';

const prof = await mountShell('dc-notes', 'Debit / Credit Notes', { layout: 'brand' });
const $ = id => document.getElementById(id);
if (!prof?.branch_id) { $('view').innerHTML = '<p class="notice">Your profile has no assigned branch.</p>'; throw new Error('Missing branch'); }
document.getElementById('ppSearchSlot').innerHTML = searchBox('ppSearch');
mountGlobalSearch({ sb, prof });

const isAdmin = ['super_admin', 'admin'].includes(String(prof.role || '').toLowerCase());
const SV = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  doc: SV('<path d="M5 3h10l4 4v14H5Z"/><path d="M15 3v4h4"/><path d="M8 12h4M10 10v4"/><path d="M13 17h4"/>'),
  truck: SV('<path d="M2 6h11v10H2z"/><path d="M13 9h4.5l3.5 3.5V16h-8"/><circle cx="6" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>'),
  user: SV('<circle cx="12" cy="8" r="4"/><path d="M4.5 21c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>'),
  down: SV('<path d="M12 5v14M5 12l7 7 7-7"/>'),
  up: SV('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  search: SV('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  print: SV('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>'),
  wa: SV('<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.1A8.5 8.5 0 1 1 21 11.5Z"/>'),
  x: SV('<path d="M18 6 6 18M6 6l12 12"/>'),
  csv: SV('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
  info: SV('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>')
};
export const TYPES = {
  dn_distributor: { party: 'distributor', short: 'Debit note', label: 'Debit note to distributor', help: 'We issue it — we owe them less (rate difference, short supply, damage…)', tone: 'navy', sign: -1 },
  cn_from_distributor: { party: 'distributor', short: 'Credit note received', label: 'Credit note from distributor', help: 'They sent us a credit note — we owe them less (scheme, claim, rate difference…)', tone: 'green', sign: -1 },
  dn_from_distributor: { party: 'distributor', short: 'Debit note received', label: 'Debit note from distributor', help: 'They sent us a debit note — we owe them more (undercharged, freight…)', tone: 'amber', sign: 1 },
  cn_customer: { party: 'customer', short: 'Credit note', label: 'Credit note to customer', help: 'Customer pays less — reduce their dues or refund by Cash / UPI', tone: 'green', sign: -1 },
  dn_customer: { party: 'customer', short: 'Debit note', label: 'Debit note to customer', help: 'Customer pays more — add to their dues or collect by Cash / UPI', tone: 'amber', sign: 1 }
};
const REASONS = {
  distributor: [['rate_difference', 'Rate difference'], ['short_supply', 'Short supply (not received)'], ['damaged', 'Damaged / breakage (not returned)'], ['expiry_claim', 'Expiry claim'], ['scheme', 'Scheme / discount'], ['billing_error', 'Billing error'], ['other', 'Other']],
  customer: [['overcharged', 'Overcharged on bill'], ['discount', 'Discount after billing'], ['undercharged', 'Undercharged on bill'], ['service', 'Service / delivery charge'], ['billing_error', 'Billing error'], ['other', 'Other']]
};
const SETTLE = { ledger: 'Dues', cash: 'Cash', upi: 'UPI' };
const TZ = 'Asia/Kolkata';
const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const monthStart = (iso, back = 0) => { const [y, m] = iso.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - back, 1)); return d.toISOString().slice(0, 10); };
const monthEnd = (iso, back = 0) => { const [y, m] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - back, 0)).toISOString().slice(0, 10); };
const R = n => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+n || 0);
const money = n => '₹' + R(n);
const dayLabel = iso => iso ? fmtDateWith(iso, cachedSettings().general.date_format) : '';
const nice = e => {
  const m = String(e?.message || e || '');
  if (/dc_note|does not exist|schema cache/i.test(m)) return 'Debit / Credit Notes need database migration 0042_debit_credit_notes.sql. Ask the admin to run it in Supabase.';
  return m.replace(/^.*?ERROR:\s*/, '');
};
const params = new URLSearchParams(location.search);
const S = { party: isAdmin ? '' : 'customer', type: '', status: '', period: 'month', q: '', list: [], partyId: params.get('party') || null, dists: [] };

$('view').innerHTML = `
<div class="pos nt dc">
  <section class="pos-head">
    <div class="pos-title"><span class="pos-title-ic nt-title-ic">${I.doc}</span>
      <div><h1>Debit / Credit Notes</h1><p>Money adjustments with ${isAdmin ? 'distributors and ' : ''}customers — no stock changes. Goods going back use <a href="returns.html">Returns</a>.</p></div></div>
    <div class="pos-head-actions nt-head-actions">
      ${isAdmin ? `<button type="button" class="pos-btn nt-btn-navy" id="newDist">${I.truck}<span>Distributor Note</span></button>` : ''}
      <button type="button" class="pos-btn pos-btn-solid" id="newCust">${I.user}<span>Customer Note</span></button>
      <button type="button" class="pos-btn" id="csvBtn">${I.csv}<span>Export</span></button>
    </div>
  </section>

  <section class="nt-kpis${isAdmin ? '' : ' two'}">
    <div class="nt-kpi blue">${I.doc}<span><small>Notes in this period</small><strong id="kCount">–</strong><em id="kCountN"></em></span></div>
    ${isAdmin ? `<div class="nt-kpi green">${I.down}<span><small>We owe distributors less</small><strong id="kLess">–</strong><em>debit notes + credit notes received</em></span></div>
    <div class="nt-kpi amber">${I.up}<span><small>We owe distributors more</small><strong id="kMore">–</strong><em>debit notes received</em></span></div>` : ''}
    <div class="nt-kpi red">${I.user}<span><small>Customers: credit / debit</small><strong id="kCust">–</strong><em id="kCustN">credit notes / debit notes</em></span></div>
  </section>

  <section class="nt-bar">
    ${isAdmin ? `<div class="nt-tabs" role="tablist">
      <button type="button" data-party="" class="on">All</button>
      <button type="button" data-party="distributor">${I.truck}Distributors</button>
      <button type="button" data-party="customer">${I.user}Customers</button>
    </div>` : '<div></div>'}
    <div class="nt-filters">
      <label class="nt-search">${I.search}<input id="q" type="search" placeholder="Note no., bill no., party, reason…"></label>
      <select id="type" aria-label="Type"><option value="">All types</option>${Object.entries(TYPES).filter(([, t]) => isAdmin || t.party === 'customer').map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}</select>
      <select id="period" aria-label="Period"><option value="month">This month</option><option value="last">Last month</option><option value="3m">Last 3 months</option><option value="year">This year</option><option value="all">All dates</option></select>
      <select id="status" aria-label="Status"><option value="">Posted + cancelled</option><option value="posted">Posted</option><option value="cancelled">Cancelled</option></select>
    </div>
  </section>
  <div id="partyBar" class="dc-partybar" hidden></div>
  <div id="msg" class="nt-msg" role="status"></div>
  <div class="dc-wrap"><table class="dc-table"><thead><tr><th>Note No.</th><th>Date</th><th>Type</th><th>Party</th><th>Against bill</th><th>Reason</th><th class="r">Amount</th><th>Status</th><th class="r">Actions</th></tr></thead>
    <tbody id="rows"><tr><td colspan="9" class="dc-empty">Loading…</td></tr></tbody></table></div>
</div>`;

// ---------------------------------------------------------------- data
const range = () => {
  const t = todayIST();
  return { month: [monthStart(t), t], last: [monthStart(t, 1), monthEnd(t, 1)], '3m': [monthStart(t, 2), t], year: [t.slice(0, 4) + '-01-01', t], all: [null, null] }[S.period];
};
async function loadSummary() {
  const [f, t] = range();
  const { data, error } = await sb.rpc('dc_note_summary', { p_from: f, p_to: t });
  if (error) return;
  $('kCount').textContent = data.count; $('kCountN').textContent = `${data.is_admin ? `${data.distributor_count} distributor · ` : ''}${data.customer_count} customer${data.cancelled ? ` · ${data.cancelled} cancelled` : ''}`;
  if (data.is_admin) {
    $('kLess').textContent = money(data.payable_less); $('kMore').textContent = money(data.payable_more);
    $('kCust').textContent = `${money(data.customer_credit)} / ${money(data.customer_debit)}`;
  } else {
    const c = k => S.list.filter(n => n.status === 'posted' && n.note_type === k).length;
    $('kCust').textContent = `${c('cn_customer')} / ${c('dn_customer')}`; $('kCustN').textContent = 'credit notes / debit notes (count)';
  }
}
async function load() {
  const [f, t] = range();
  const { data, error } = await sb.rpc('dc_note_list', { p_from: f, p_to: t, p_party: S.party || null, p_type: S.type || null, p_status: S.status || null, p_search: S.q || null, p_party_id: S.partyId, p_limit: 2000 });
  if (error) { $('rows').innerHTML = `<tr><td colspan="9" class="dc-empty bad">${esc(nice(error))}</td></tr>`; return; }
  S.list = (data || []).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));   // v96: latest entered first
  render(); loadSummary();
}

// ---------------------------------------------------------------- list
function render() {
  if (S.partyId) {
    const n = S.list[0];
    $('partyBar').hidden = false;
    $('partyBar').innerHTML = `Showing notes for <b>${esc(n?.party || 'this party')}</b> <button type="button" id="allParties">Show all parties</button>`;
    $('allParties').onclick = () => { S.partyId = null; history.replaceState(null, '', 'dc-notes.html'); $('partyBar').hidden = true; load(); };
  }
  $('rows').innerHTML = S.list.map(n => {
    const t = TYPES[n.note_type] || {}, cx = n.status === 'cancelled';
    const sign = t.sign < 0 ? '−' : '+';
    return `<tr class="${cx ? 'cx' : ''}" data-id="${esc(n.id)}">
      <td data-l="Note No."><b>${esc(n.note_no)}</b>${n.party_note_no ? `<small>Their no. ${esc(n.party_note_no)}</small>` : ''}</td>
      <td data-l="Date">${esc(dayLabel(n.note_date))}</td>
      <td data-l="Type"><span class="dc-type ${t.tone || ''}">${esc(t.short || n.type_label)}</span><small>${n.party_type === 'distributor' ? 'Distributor' : 'Customer'}${n.party_type === 'customer' ? ` · ${SETTLE[n.settlement] || ''}` : ''}</small></td>
      <td data-l="Party">${esc(n.party)}${n.party_phone ? `<small>${esc(n.party_phone)}</small>` : ''}</td>
      <td data-l="Against bill">${n.bill_no ? esc(n.bill_no) : '<span class="dc-muted">—</span>'}</td>
      <td data-l="Reason">${esc(n.reason_label)}${n.reason ? `<small>${esc(n.reason)}</small>` : ''}</td>
      <td data-l="Amount" class="r"><b class="dc-amt ${t.sign < 0 ? 'less' : 'more'}" title="${t.sign < 0 ? 'reduces the balance' : 'adds to the balance'}">${sign} ${money(n.amount)}</b>${+n.gst_rate ? `<small>incl. GST ${+n.gst_rate}%</small>` : ''}</td>
      <td data-l="Status">${cx ? `<span class="dc-st cx" title="${esc(n.cancel_reason || '')}">Cancelled</span>` : '<span class="dc-st ok">Posted</span>'}</td>
      <td class="r dc-acts"><button type="button" class="nt-act" data-act="view" title="View / print">${I.print}<span>Print</span></button>
        ${waUrl(n) ? `<button type="button" class="nt-act wa" data-act="wa" title="Send on WhatsApp">${I.wa}<span>WhatsApp</span></button>` : ''}
        ${n.can_cancel ? `<button type="button" class="nt-act bad" data-act="cancel" title="Cancel this note">${I.x}<span>Cancel</span></button>` : ''}</td></tr>`;
  }).join('') || `<tr><td colspan="9" class="dc-empty"><div class="nt-none">${I.doc}<h3>No notes${S.period !== 'all' ? ' in this period' : ''}</h3><p>Use <b>Distributor Note</b> or <b>Customer Note</b> to add one.</p></div></td></tr>`;
}
const waUrl = n => {
  let p = String(n.party_phone || '').replace(/\D/g, ''); if (p.length === 10) p = '91' + p;
  if (p.length < 11 || n.status === 'cancelled') return '';
  const t = TYPES[n.note_type] || {};
  const msg = [`PALLIKKAL PHARMACY`, `${t.label || 'Note'} ${n.note_no} dated ${dayLabel(n.note_date)}`, n.party_note_no ? `Your note no.: ${n.party_note_no}` : '',
    n.bill_no ? `Against bill: ${n.bill_no}` : '', `Reason: ${n.reason_label}${n.reason ? ' — ' + n.reason : ''}`, `Amount: ₹${R(n.amount)}${+n.gst_rate ? ` (incl. GST ${+n.gst_rate}%)` : ''}`,
    dcnEffect(n), 'Thank you.'].filter(Boolean).join('\n');
  return `https://wa.me/${p}?text=${encodeURIComponent(msg)}`;
};
async function openNote(id, auto = false) {
  const { data, error } = await sb.rpc('dc_note_get', { p_id: id });
  if (error) { flash(nice(error), true); return; }
  showDcNote(data, { auto, onWhatsApp: waUrl(data) ? d => window.open(waUrl(d), '_blank', 'noopener') : null });
}
function flash(t, bad = false) { const m = $('msg'); m.textContent = t; m.className = 'nt-msg ' + (bad ? 'bad' : 'ok'); clearTimeout(flash.t); flash.t = setTimeout(() => { m.textContent = ''; }, 6000); }

$('rows').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const n = S.list.find(x => x.id === b.closest('tr').dataset.id); if (!n) return;
  if (b.dataset.act === 'view') openNote(n.id);
  if (b.dataset.act === 'wa') window.open(waUrl(n), '_blank', 'noopener');
  if (b.dataset.act === 'cancel') cancelNote(n);
});
function cancelNote(n) {
  const d = document.createElement('dialog'); d.className = 'dn-dlg';
  d.innerHTML = `<form class="dn" novalidate><div class="dn-head"><h3>Cancel ${esc(n.note_no)}?</h3><button type="button" class="dn-x" data-close aria-label="Close">✕</button></div>
    <div class="dn-body"><p class="dn-hint">${esc(TYPES[n.note_type]?.label || '')} · ${esc(n.party)} · <b>${money(n.amount)}</b>. The reverse entry is posted in Finance and the note stays in the list as <b>Cancelled</b>.</p>
      <div class="dn-f"><label for="cxR">Why is it cancelled?</label><input id="cxR" maxlength="300" placeholder="e.g. Entered twice"></div></div>
    <div class="dn-msg" id="cxMsg"></div>
    <div class="dn-foot"><button type="button" class="dn-btn" data-close>Keep note</button><button type="submit" class="dn-btn bad">Cancel note</button></div></form>`;
  document.body.appendChild(d); d.showModal(); d.querySelector('#cxR').focus();
  d.addEventListener('close', () => d.remove());
  d.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => d.close(); });
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const btn = d.querySelector('[type="submit"]'); btn.disabled = true;
    const { error } = await sb.rpc('dc_note_cancel', { p_id: n.id, p_reason: d.querySelector('#cxR').value.trim() });
    btn.disabled = false;
    if (error) { d.querySelector('#cxMsg').textContent = nice(error); return; }
    d.close(); flash(`${n.note_no} cancelled — the reverse entry is posted.`); load();
  };
}

// ---------------------------------------------------------------- new note form
async function distributors() {
  if (S.dists.length) return S.dists;
  const { data } = await sb.from('distributors').select('id,name,phone,active').eq('branch_id', prof.branch_id).order('name').limit(2000);
  S.dists = data || []; return S.dists;
}
async function openForm(party = 'distributor', seed = {}) {
  if (!isAdmin) party = 'customer';
  const dists = isAdmin ? await distributors() : [];
  const t = todayIST();
  const d = document.createElement('dialog'); d.className = 'dn-dlg';
  d.innerHTML = `<form class="dn" data-party="${party}" novalidate autocomplete="off">
    <div class="dn-head"><h3>New debit / credit note</h3><button type="button" class="dn-x" data-close aria-label="Close">✕</button></div>
    <div class="dn-body">
      <div class="dn-seg" role="tablist"${isAdmin ? '' : ' hidden'}><button type="button" data-p="distributor">${I.truck}Distributor</button><button type="button" data-p="customer">${I.user}Customer</button></div>
      <div class="dn-types" id="dnTypes"></div>
      <div class="dn-grid">
        <div class="dn-f wide" data-only="distributor"><label for="dnDist">Distributor</label>
          <input id="dnDist" placeholder="Type the distributor name"><input type="hidden" id="dnDistId"></div>
        <div class="dn-f wide" data-only="distributor"><label for="dnPBill">Against purchase bill <em>· optional</em></label>
          <select id="dnPBill" disabled><option value="">Choose the distributor first</option></select></div>
        <div class="dn-f" data-only="customer"><label for="dnCust">Customer <em>· type name or phone</em></label>
          <input id="dnCust" placeholder="Saved customer (or leave empty for walk-in)"><input type="hidden" id="dnCustId"></div>
        <div class="dn-f" data-only="customer"><label for="dnSBill">Against bill <em>· optional, type the bill no.</em></label>
          <input id="dnSBill" placeholder="e.g. INV-1024"><input type="hidden" id="dnSBillId"></div>
        <div class="dn-f" data-only="received"><label for="dnPNo">Distributor's note no.</label><input id="dnPNo" maxlength="40" placeholder="Number printed on their note"></div>
        <div class="dn-f" data-only="received"><label for="dnPDate">Their note date <em>· optional</em></label><input id="dnPDate" type="date" max="${t}"></div>
        <div class="dn-f"><label for="dnReason">Reason</label><select id="dnReason"></select></div>
        <div class="dn-f"><label for="dnDate">Note date</label><input id="dnDate" type="date" max="${t}" value="${t}"></div>
        <div class="dn-f wide"><label for="dnDetails">Details <em id="dnDetReq">· optional</em></label><input id="dnDetails" maxlength="300" placeholder="e.g. Dolo 650 billed at ₹32 instead of ₹30 — 75 strips"></div>
        <div class="dn-f"><label for="dnAmt">Amount <em>· including GST</em></label><input id="dnAmt" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00"></div>
        <div class="dn-f"><label for="dnGst">GST %</label><select id="dnGst">${[0, 5, 12, 18, 28].map(g => `<option value="${g}">${g === 0 ? 'No GST / not split' : g + '%'}</option>`).join('')}</select></div>
        <div class="dn-split wide" id="dnSplit"></div>
        <div class="dn-f wide" data-only="customer"><label>Settle by</label>
          <div class="dn-pay" id="dnPay">${Object.entries({ ledger: 'Customer dues', cash: 'Cash', upi: 'UPI' }).map(([v, l], k) => `<label><input type="radio" name="dnSettle" value="${v}"${k === 0 ? ' checked' : ''}>${l}</label>`).join('')}</div>
          <small class="dn-hint" id="dnPayHint"></small></div>
        <div class="dn-f wide" data-only="walkin" id="dnWalkF"><label for="dnWalk">Walk-in customer name <em>· optional</em></label><input id="dnWalk" maxlength="80" placeholder="Printed on the note"></div>
      </div>
      <p class="dn-effect" id="dnEffect"></p>
    </div>
    <div class="dn-msg" id="dnMsg"></div>
    <div class="dn-foot"><button type="button" class="dn-btn" data-close>Cancel</button><button type="submit" class="dn-btn solid" id="dnSave">Save &amp; print</button></div>
  </form>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s), form = q('form');
  d.addEventListener('close', () => d.remove());
  d.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => d.close(); });
  let type = seed.type && TYPES[seed.type]?.party === party ? seed.type : party === 'distributor' ? 'dn_distributor' : 'cn_customer';

  const setParty = p => {
    party = p; form.dataset.party = p;
    if (TYPES[type].party !== p) type = p === 'distributor' ? 'dn_distributor' : 'cn_customer';
    d.querySelectorAll('.dn-seg button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
    q('#dnReason').innerHTML = REASONS[p].map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
    drawTypes();
  };
  const drawTypes = () => {
    q('#dnTypes').innerHTML = Object.entries(TYPES).filter(([, x]) => x.party === party).map(([k, x]) => `<label class="dn-type ${x.tone}${k === type ? ' on' : ''}"><input type="radio" name="dnType" value="${k}"${k === type ? ' checked' : ''}><b>${esc(x.label)}</b><small>${esc(x.help)}</small></label>`).join('');
    form.dataset.received = String(type === 'cn_from_distributor' || type === 'dn_from_distributor');
    update();
  };
  let autoCash = false;
  const settle = () => d.querySelector('[name="dnSettle"]:checked')?.value || 'ledger';
  const update = () => {
    const walk = party === 'customer' && !q('#dnCustId').value;
    form.dataset.walkin = String(walk);
    const adj = d.querySelector('[name="dnSettle"][value="ledger"]');
    if (walk && adj.checked) { d.querySelector('[name="dnSettle"][value="cash"]').checked = true; autoCash = true; }
    else if (!walk && autoCash) { adj.checked = true; autoCash = false; }
    adj.disabled = walk;
    adj.closest('label').title = walk ? 'Choose a saved customer to adjust their dues' : '';
    q('#dnPayHint').textContent = walk ? 'Walk-in customer: settle by Cash or UPI.' : settle() === 'ledger' ? (type === 'cn_customer' ? 'Reduces what the customer owes (or becomes an advance).' : 'Added to what the customer owes.') : type === 'cn_customer' ? `Give the money back by ${SETTLE[settle()]}.` : `Collect the money by ${SETTLE[settle()]}.`;
    const other = q('#dnReason').value === 'other';
    q('#dnDetReq').textContent = other ? '· required for "Other"' : '· optional';
    const amt = +q('#dnAmt').value || 0, g = +q('#dnGst').value;
    const tx = g ? Math.round(amt * 10000 / (100 + g)) / 100 : amt;
    q('#dnSplit').innerHTML = amt > 0 && g ? `Taxable <b>${money(tx)}</b> + GST ${g}% <b>${money(amt - tx)}</b> = <b>${money(amt)}</b>` : '';
    q('#dnEffect').innerHTML = `${I.info}<span>${esc(dcnEffect({ note_type: type, settlement: party === 'customer' ? settle() : 'ledger' }))}${party === 'distributor' ? ' Stock does not change.' : ' Stock does not change — use Returns if medicines come back.'}</span>`;
  };

  // distributor picker + purchase bills
  attachSuggest(form, '#dnDist', s => matchNames(dists, s).map(x => ({ label: x.name, sub: [x.phone, x.active === false ? 'inactive' : ''].filter(Boolean).join(' · '), value: x.name, data: x })),
    (input, it) => { input.value = it.value; input.dataset.picked = it.value; q('#dnDistId').value = it.data.id; loadPBills(it.data.id); });
  q('#dnDist').addEventListener('input', e => { if (e.isTrusted && e.target.value !== e.target.dataset.picked) { q('#dnDistId').value = ''; q('#dnPBill').disabled = true; q('#dnPBill').innerHTML = '<option value="">Choose the distributor first</option>'; } });
  const loadPBills = async (id, pick = '') => {
    const sel = q('#dnPBill'); sel.disabled = true; sel.innerHTML = '<option value="">Loading bills…</option>';
    const { data } = await sb.rpc('dc_note_bills', { p_party_type: 'distributor', p_party_id: id, p_search: null });
    sel.innerHTML = '<option value="">No bill (general note)</option>' + (data || []).map(b => `<option value="${esc(b.id)}">${esc(b.bill_no)}${b.purchase_no ? ` · PO ${b.purchase_no}` : ''} · ${esc(dayLabel(b.date))} · ${money(b.total)}</option>`).join('');
    sel.disabled = false; if (pick) sel.value = pick;
  };
  // customer picker + sales bills
  attachSuggest(form, '#dnCust', async s => {
    const k = safeQ(s); if (k.length < 2) return [];
    const { data } = await sb.from('customers').select('id,name,phone').eq('branch_id', prof.branch_id).or(`name.ilike.%${k}%,phone.ilike.%${k}%`).order('name').limit(8);
    return (data || []).map(c => ({ label: c.name, value: c.name, sub: c.phone || '', data: c }));
  }, (input, it) => { input.value = it.value; input.dataset.picked = it.value; q('#dnCustId').value = it.data.id; update(); }, { min: 2, limit: 8 });
  q('#dnCust').addEventListener('input', e => { if (e.isTrusted && e.target.value !== e.target.dataset.picked) { q('#dnCustId').value = ''; update(); } });
  attachSuggest(form, '#dnSBill', async s => {
    const { data } = await sb.rpc('dc_note_bills', { p_party_type: 'customer', p_party_id: q('#dnCustId').value || null, p_search: s });
    return (data || []).map(b => ({ label: b.bill_no, value: b.bill_no, sub: `${dayLabel(b.date)} · ${money(b.total)}${b.customer ? ' · ' + b.customer : ' · Walk-in'}`, data: b }));
  }, (input, it) => {
    input.value = it.value; input.dataset.picked = it.value; q('#dnSBillId').value = it.data.id;
    if (it.data.customer_id && !q('#dnCustId').value) { q('#dnCust').value = it.data.customer; q('#dnCust').dataset.picked = it.data.customer; q('#dnCustId').value = it.data.customer_id; }
    update();
  }, { min: 1, limit: 10 });
  q('#dnSBill').addEventListener('input', e => { if (e.isTrusted && e.target.value !== e.target.dataset.picked) q('#dnSBillId').value = ''; });

  d.querySelectorAll('.dn-seg button').forEach(b => { b.onclick = () => setParty(b.dataset.p); });
  form.addEventListener('change', e => { if (e.target.name === 'dnSettle') autoCash = false; if (e.target.name === 'dnType') { type = e.target.value; drawTypes(); } else update(); });
  form.addEventListener('input', e => { if (['dnAmt'].includes(e.target.id)) update(); });

  form.onsubmit = async e => {
    e.preventDefault();
    const msg = q('#dnMsg'); msg.textContent = '';
    const amt = Math.round((+q('#dnAmt').value || 0) * 100) / 100;
    const p = {
      note_type: type, reason_code: q('#dnReason').value, reason: q('#dnDetails').value.trim(), amount: amt, gst_rate: +q('#dnGst').value,
      note_date: q('#dnDate').value || t
    };
    if (party === 'distributor') {
      if (!q('#dnDistId').value) { msg.textContent = 'Choose the distributor from the list.'; q('#dnDist').focus(); return; }
      Object.assign(p, { distributor_id: q('#dnDistId').value, purchase_invoice_id: q('#dnPBill').value || null });
      if (form.dataset.received === 'true') {
        if (!q('#dnPNo').value.trim()) { msg.textContent = 'Enter the distributor\'s note number.'; q('#dnPNo').focus(); return; }
        Object.assign(p, { party_note_no: q('#dnPNo').value.trim(), party_note_date: q('#dnPDate').value || null });
      }
    } else {
      if (q('#dnSBill').value.trim() && !q('#dnSBillId').value) { msg.textContent = 'Pick the bill from the list (or clear the bill box).'; q('#dnSBill').focus(); return; }
      if (q('#dnCust').value.trim() && !q('#dnCustId').value) { msg.textContent = 'Pick the customer from the list (or clear the box for a walk-in customer).'; q('#dnCust').focus(); return; }
      Object.assign(p, { customer_id: q('#dnCustId').value || null, sales_invoice_id: q('#dnSBillId').value || null, settlement: settle(), party_name: q('#dnWalk').value.trim() });
    }
    if (!(amt > 0)) { msg.textContent = 'Enter the note amount.'; q('#dnAmt').focus(); return; }
    if (p.reason_code === 'other' && !p.reason) { msg.textContent = 'Write the reason in Details.'; q('#dnDetails').focus(); return; }
    const btn = q('#dnSave'); btn.disabled = true; btn.textContent = 'Saving…';
    const { data, error } = await sb.rpc('dc_note_create', { p });
    btn.disabled = false; btn.textContent = 'Save & print';
    if (error) { msg.textContent = nice(error); return; }
    d.close();
    flash(`${data.note_no} saved — ${dcnEffect(data).toLowerCase()}`);
    await load();
    openNote(data.id, true);
  };

  setParty(party);
  if (seed.distributor) { const x = dists.find(v => v.id === seed.distributor); if (x) { q('#dnDist').value = x.name; q('#dnDist').dataset.picked = x.name; q('#dnDistId').value = x.id; loadPBills(x.id, seed.bill || ''); } }
  if (seed.customer) {
    const { data: c } = await sb.from('customers').select('id,name').eq('id', seed.customer).maybeSingle();
    if (c) { q('#dnCust').value = c.name; q('#dnCust').dataset.picked = c.name; q('#dnCustId').value = c.id; }
  }
  if (seed.bill && party === 'customer') {
    const { data: b } = await sb.from('sales_invoices').select('id,invoice_no,customer_id').eq('id', seed.bill).maybeSingle();
    if (b) { q('#dnSBill').value = b.invoice_no; q('#dnSBill').dataset.picked = b.invoice_no; q('#dnSBillId').value = b.id; }
  }
  update();
  d.showModal();
}

// ---------------------------------------------------------------- export
function exportCsv() {
  const rows = [['Note No.', 'Date', 'Type', 'Party type', 'Party', 'Their note no.', 'Against bill', 'Reason', 'Details', 'Settled by', 'GST %', 'Taxable', 'GST', 'Amount', 'Effect', 'Status', 'Cancel reason', 'Created by']];
  for (const n of S.list) rows.push([n.note_no, n.note_date, n.type_label, n.party_type, n.party, n.party_note_no || '', n.bill_no || '', n.reason_label, n.reason || '',
    n.party_type === 'customer' ? SETTLE[n.settlement] : '', +n.gst_rate, +n.taxable_amount, +n.gst_amount, +n.amount, TYPES[n.note_type]?.sign < 0 ? 'Reduces balance' : 'Adds to balance', n.status, n.cancel_reason || '', n.created_by_name || '']);
  const csv = rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `Pallikkal_Debit_Credit_Notes_${todayIST()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- events
document.querySelectorAll('.nt-tabs [data-party]').forEach(b => b.onclick = () => {
  S.party = b.dataset.party; document.querySelectorAll('.nt-tabs [data-party]').forEach(x => x.classList.toggle('on', x === b)); load();
});
let qt; $('q').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value.trim(); load(); }, 250); };
$('type').onchange = e => { S.type = e.target.value; load(); };
$('period').onchange = e => { S.period = e.target.value; load(); };
$('status').onchange = e => { S.status = e.target.value; load(); };
if ($('newDist')) $('newDist').onclick = () => openForm('distributor');
$('newCust').onclick = () => openForm('customer');
$('csvBtn').onclick = exportCsv;
if (S.partyId) { S.period = 'all'; $('period').value = 'all'; }
await load();
registerLive(() => Promise.all([load(), loadSummary()]));   // v100.7: reload when a DC note or bill changes
// Links from other pages: dc-notes.html?new=distributor&distributor=<id>&bill=<id> · ?new=customer&customer=<id>&bill=<id>
if (params.get('new')) openForm(params.get('new') === 'customer' ? 'customer' : 'distributor', { distributor: params.get('distributor'), customer: params.get('customer'), bill: params.get('bill'), type: params.get('type') });

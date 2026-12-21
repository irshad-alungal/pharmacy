// Inventory → Initial (opening) stock. Administrators enter the stock that was on the shelves when the
// pharmacy started using the system: by hand or from Excel, saved as a draft, then confirmed once.
// v78: GST % (shown in billing as entered), optional Distributor, type-ahead suggestions for medicine and
// distributor names, sized columns, and every column in the Excel template.
// Unit price for billing = Srate (MRP per pack) ÷ pack. GST is not added on top (MRP includes GST).
// v82: Net Amount per row = (Prate ÷ Pack) × Qty (initial stock purchase expense), with a total; the sheet fits the
// screen (no sideways scrolling) and becomes stacked cards on narrow screens.
// v91: Qty is the TOTAL stock in units (not packs; never Pack × Qty). Pack is used only for prices
// (Urate = Srate ÷ Pack, unit cost = Prate ÷ Pack). After submitting, Admin can edit every row, add and remove rows.
import { sb, esc } from './supabase-client.js?v=100.6.0';
import { friendly } from './ui.js?v=100.6.0';
import { attachSuggest, matchNames } from './suggest.js?v=100.6.0';

// Column order on screen and in Excel.
const COLS = [
  ['serial', 'Sl No', 'sl no'], ['item', 'Item Name', 'item name'], ['distributor', 'Distributor', 'distributor'], ['batch', 'Batch', 'batch'],
  ['pack', 'Pack', 'pack'], ['qty', 'Qty', 'qty'], ['exp', 'Exp', 'exp'], ['srate', 'Srate', 'srate'], ['prate', 'Prate', 'prate'],
  ['urate', 'Urate', 'urate'], ['gst', 'GST %', 'gst %']
];
const HEADERS = COLS.map(c => c[1]);
// Older templates and common spellings that are still accepted when uploading.
const ALIASES = { serial: ['sl no', 'sl.no', 'slno', 'serial', 's no'], item: ['item name', 'item', 'medicine', 'medicine name'], distributor: ['distributor', 'royal distributor', 'supplier', 'distributor name'],
  batch: ['batch', 'batch no', 'batch no.'], pack: ['pack', 'pack size'], qty: ['qty', 'quantity', 'total qty', 'qty (units)', 'total units', 'stock'], exp: ['exp', 'expiry', 'expiry date'],
  srate: ['srate', 'mrp', 'mrp per pack', 'sales rate'], prate: ['prate', 'purchase rate', 'purchase rate per pack'], urate: ['urate', 'unit mrp', 'unit rate'], gst: ['gst %', 'gst', 'gst%', 'tax', 'tax %'] };
const ADMIN_ROLES = ['super_admin', 'admin'];

const toDate = value => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  if (typeof value === 'number' && window.XLSX?.SSF) {
    const d = window.XLSX.SSF.parse_date_code(value);
    if (d) return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  let m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[\/.-](\d{4})$/);            // MM/YYYY → last day of the month
  if (m) { const y = +m[2], mo = +m[1]; const last = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return `${y}-${String(mo).padStart(2, '0')}-${last}`; }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};
const num = v => v === '' || v === null || v === undefined ? NaN : Number(String(v).replace(/,/g, '').replace(/%$/, '').trim());
const round4 = n => Math.round((n + Number.EPSILON) * 10000) / 10000;
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
// Net Amount (initial stock purchase expense) = (Prate ÷ Pack) × Qty
export const netAmount = (prate, pack, qty) => { const p = Number(prate), k = Number(pack), q = Number(qty); return p >= 0 && k > 0 && q > 0 ? round2(p / k * q) : 0; };
const rupees = n => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function mountInitialStock(panel, prof) {
  if (!ADMIN_ROLES.includes(String(prof?.role || '').toLowerCase())) {
    panel.innerHTML = '<p class="notice">Only Admin and Super Admin can enter the initial stock.</p>';
    return;
  }
  const needExcel = () => {
    if (window.XLSX) return true;
    alert('The Excel reader did not load. Check your internet connection and refresh the page. You can still enter rows manually.');
    return false;
  };

  let medicines = [], distributors = [], rows = [], saved = null, busy = false, has37 = true, editing = false, editOrig = [];   // editOrig: rows as saved when editing started
  const submitted = () => (saved?.status || '') === 'submitted';
  const msg = (text, kind = '') => { const el = panel.querySelector('#os-msg'); if (el) { el.textContent = text; el.className = `os-status ${kind}`; } };
  const loadMasters = async () => {
    const [m, d] = await Promise.all([
      sb.from('medicines').select('id,name,strength,mrp,selling_price,active,tax_rate').eq('branch_id', prof.branch_id).eq('active', true).order('name').limit(10000),
      sb.from('distributors').select('id,name,active').eq('branch_id', prof.branch_id).order('name').limit(5000)
    ]);
    if (m.error) throw m.error;
    medicines = m.data || []; distributors = (d.data || []).filter(x => x.active !== false);
  };
  const fromItem = (x, i) => ({
    serial: x.serial_no ?? i + 1, item: x.medicine_name || medicines.find(m => m.id === x.medicine_id)?.name || '', medicine_id: x.medicine_id,
    distributor: x.distributor_name || distributors.find(d => d.id === x.distributor_id)?.name || '',
    batch: x.batch_no || '', pack: x.pack_size ?? 1, qty: x.qty ?? '', exp: toDate(x.expiry),
    srate: x.srate ?? x.mrp ?? '', prate: x.prate ?? (Number(x.unit_cost || 0) * Number(x.pack_size || 1)), urate: x.urate ?? x.mrp ?? '',
    gst: x.tax_rate ?? '', batch_id: x.batch_id || null, item_id: x.id || null,
    stock_now: x.stock_now ?? null, used: Number(x.used || 0)
  });
  const loadDraft = async () => {
    const { data, error } = await sb.rpc('opening_stock_get_draft');
    if (error) throw error;
    saved = data || null;
    has37 = !saved?.items?.length || 'tax_rate' in saved.items[0];
    rows = (saved?.items || []).map(fromItem);
  };
  const template = () => {
    if (!needExcel()) return;
    const X = window.XLSX, wb = X.utils.book_new();
    const samples = [[1, 'Paracetamol 500 mg', 'Bismik Medical Agencies', 'PCM001', 10, 200, '31-12-2027', 50, 35, 5, 12],
                     [2, 'Vitamin C 500 mg', '', 'VC2209', 15, 60, '30-06-2027', 120, 90, 8, 5]];
    const ws = X.utils.aoa_to_sheet([[...HEADERS, 'Net Amount'], ...samples.map(r => [...r, netAmount(r[8], r[4], r[5])])]);
    samples.forEach((_, k) => { ws[`L${k + 2}`] = { t: 'n', f: `ROUND(I${k + 2}/E${k + 2}*F${k + 2},2)`, v: netAmount(samples[k][8], samples[k][4], samples[k][5]) }; });
    ws['!cols'] = [6, 30, 26, 14, 7, 7, 13, 9, 9, 9, 8, 12].map(wch => ({ wch }));
    X.utils.book_append_sheet(wb, ws, 'Initial Stock');
    const guide = [['Column', 'What to enter'],
      ['Sl No', 'Serial number (optional)'],
      ['Item Name', 'Medicine name (required). A new name is added to Medicines automatically.'],
      ['Distributor', 'Optional. Supplier of this stock. A new name is added to Distributors.'],
      ['Batch', 'Batch number (required)'],
      ['Pack', 'Units in one strip / pack (required, e.g. 10 tablets). Used only to work out the unit prices.'],
      ['Qty', 'TOTAL stock in units (required), e.g. 200 tablets — not the number of packs'],
      ['Net Amount', 'Worked out for you: (Prate ÷ Pack) × Qty. Not read when uploading.'],
      ['Exp', 'Expiry date: DD-MM-YYYY, MM/YYYY or an Excel date (required)'],
      ['Srate', 'MRP per pack (required)'],
      ['Prate', 'Purchase rate per pack (required, 0 if not known)'],
      ['Urate', 'Unit MRP = Srate ÷ Pack (optional — worked out if empty). This is the price per unit in billing.'],
      ['GST %', 'GST percentage (required, 0 if none). Shown in billing as entered; not added to the price.'],
      ['Stock', 'Units added = Qty (it is NOT multiplied by Pack)']];
    const g = X.utils.aoa_to_sheet(guide); g['!cols'] = [{ wch: 14 }, { wch: 95 }];
    X.utils.book_append_sheet(wb, g, 'How to fill');
    X.writeFile(wb, 'PALLIKKAL_Initial_Stock_Template.xlsx');
  };
  const medicineFor = async name => {
    const key = name.trim().toLocaleLowerCase();
    const found = medicines.find(m => m.name.trim().toLocaleLowerCase() === key);
    if (found) return found;
    // v88: a medicine with this name may exist but be inactive — switch it back on instead of failing.
    const { data: old } = await sb.from('medicines').select('id,name,strength,mrp,selling_price,active,tax_rate').eq('branch_id', prof.branch_id).ilike('name', name.trim()).limit(1);
    if (old?.length) {
      if (old[0].active === false) await sb.from('medicines').update({ active: true }).eq('id', old[0].id);
      const m = { ...old[0], active: true }; medicines.push(m); return m;
    }
    const { data, error } = await sb.from('medicines').insert({ branch_id: prof.branch_id, name: name.trim(), mrp: 0, selling_price: 0, tax_rate: 0, price_includes_tax: true, active: true })
      .select('id,name,strength,mrp,selling_price,active,tax_rate').single();
    if (error) throw new Error(`Could not add medicine "${name}": ${friendly(error)}`);
    medicines.push(data);
    return data;
  };
  const parseWorkbook = async file => {
    if (!window.XLSX) throw new Error('The Excel reader did not load. Check your internet connection and refresh the page.');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) throw new Error('The Excel file has no worksheet.');
    const raw = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
    if (!raw.length) throw new Error('The worksheet is empty.');
    const head = raw[0].map(v => String(v ?? '').trim().toLowerCase());
    const idx = Object.fromEntries(Object.entries(ALIASES).map(([k, names]) => [k, head.findIndex(h => names.includes(h))]));
    const need = ['item', 'batch', 'pack', 'qty', 'exp', 'srate', 'prate', 'gst'];
    const missing = need.filter(k => idx[k] < 0).map(k => COLS.find(c => c[0] === k)[1]);
    if (missing.length) throw new Error(`These columns are missing: ${missing.join(', ')}. Download the template and use its headings: ${HEADERS.join(', ')}.`);
    const out = [];
    for (let i = 1; i < raw.length; i++) {
      const cells = raw[i];
      if (!cells.some(v => String(v ?? '').trim() !== '')) continue;
      const get = k => idx[k] >= 0 ? cells[idx[k]] : '';
      const n = i + 1, item = String(get('item') ?? '').trim();
      if (!item) throw new Error(`Row ${n}: Item Name is required.`);
      const pack = num(get('pack')), qty = num(get('qty')), srate = num(get('srate')), prate = num(get('prate')), gst = num(get('gst')), exp = toDate(get('exp'));
      if (!(pack > 0)) throw new Error(`Row ${n}: Pack must be more than zero.`);
      if (!(qty > 0)) throw new Error(`Row ${n}: Qty must be more than zero.`);
      if (!exp) throw new Error(`Row ${n}: Exp is not a valid date.`);
      if (!(srate >= 0) || !(prate >= 0)) throw new Error(`Row ${n}: Srate and Prate must be 0 or more.`);
      if (!(gst >= 0 && gst <= 100)) throw new Error(`Row ${n}: GST % is required (0 to 100; enter 0 if none).`);
      const urate = round4(srate / pack), given = num(get('urate'));
      if (Number.isFinite(given) && Math.abs(given - urate) > 0.02) throw new Error(`Row ${n}: Urate should be Srate ÷ Pack = ${urate}.`);
      const batch = String(get('batch') ?? '').trim();
      if (!batch) throw new Error(`Row ${n}: Batch is required.`);
      out.push({ serial: get('serial') || out.length + 1, item, distributor: String(get('distributor') ?? '').trim(), batch, pack, qty, exp, srate, prate, urate, gst, medicine_id: null, batch_id: null });
    }
    if (!out.length) throw new Error('No stock rows were found below the heading row.');
    if (out.length > 2000) throw new Error('Up to 2,000 rows per upload.');
    return out;
  };
  const a = v => esc(v ?? '');
  const rowMarkup = (r, i, locked = false) => `<tr data-index="${i}">
    <td data-label="Sl No" class="c-serial"><input class="os-serial" data-field="serial" value="${a(r.serial)}" ${locked ? 'disabled' : ''} aria-label="Sl No"></td>
    <td data-label="Item Name" class="c-item"><input class="os-item" data-field="item" value="${a(r.item)}" ${locked ? 'disabled' : ''} required autocomplete="off" placeholder="Type medicine name" aria-label="Item name"></td>
    <td data-label="Distributor" class="c-distributor"><input class="os-dist" data-field="distributor" value="${a(r.distributor)}" ${locked ? 'disabled' : ''} autocomplete="off" placeholder="Optional" aria-label="Distributor"></td>
    <td data-label="Batch" class="c-batch"><input data-field="batch" value="${a(r.batch)}" ${locked ? 'disabled' : ''} required aria-label="Batch"></td>
    <td data-label="Pack" class="c-pack"><input data-field="pack" type="number" min="0.001" step="any" value="${a(r.pack)}" ${locked ? 'disabled' : ''} required aria-label="Pack"></td>
    <td data-label="Qty" class="c-qty"><input data-field="qty" type="number" min="${r.used > 0 ? r.used : 0.001}" step="any" value="${a(r.qty)}" ${locked ? 'disabled' : ''} required aria-label="Qty (total units)" title="Total stock in units — not packs${r.used > 0 ? ` · ${r.used} sold / used, so not less than ${r.used}` : ''}">${r.used > 0 ? `<small class="os-used" title="Units already sold or used from this batch">${r.used} sold</small>` : ''}</td>
    <td data-label="Exp" class="c-exp"><input data-field="exp" type="date" value="${a(r.exp)}" ${locked ? 'disabled' : ''} required aria-label="Expiry"></td>
    <td data-label="Srate" class="c-srate"><input data-field="srate" type="number" min="0" step="0.01" value="${a(r.srate)}" ${locked ? 'disabled' : ''} required aria-label="Srate (MRP per pack)"></td>
    <td data-label="Prate" class="c-prate"><input data-field="prate" type="number" min="0" step="0.01" value="${a(r.prate)}" ${locked ? 'disabled' : ''} required aria-label="Prate (purchase rate per pack)"></td>
    <td data-label="Urate" class="c-urate"><input data-field="urate" type="number" min="0" step="0.0001" value="${a(r.urate)}" ${locked ? 'disabled' : ''} required aria-label="Urate (unit MRP)" title="Srate ÷ Pack"></td>
    <td data-label="GST %" class="c-gst"><input data-field="gst" type="number" min="0" max="100" step="0.01" value="${a(r.gst)}" ${locked ? 'disabled' : ''} required placeholder="0" aria-label="GST %"></td>
    <td data-label="Net Amount" class="c-net"><output data-net>${rupees(netAmount(r.prate, r.pack, r.qty))}</output></td>
    <td class="c-act">${locked ? (r.batch_id ? '<span class="os-posted">Posted</span>' : 'Submitted') : '<button type="button" class="sec os-remove os-danger" aria-label="Remove row">✕</button>'}</td>
  </tr>`;
  const colgroup = `<colgroup><col class="w-sl"><col class="w-item"><col class="w-dist"><col class="w-batch"><col class="w-pack"><col class="w-qty"><col class="w-exp"><col class="w-rate"><col class="w-rate"><col class="w-rate"><col class="w-gst"><col class="w-net"><col class="w-act"></colgroup>`;
  const render = () => {
    const isPosted = submitted();
    const units = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    const locked = isPosted && !editing;
    const netTotal = round2(rows.reduce((s, r) => s + netAmount(r.prate, r.pack, r.qty), 0));
    panel.innerHTML = `<section class="os-wrap">
      <header><h3>Initial Stock</h3>
        <p class="os-help">Enter the stock on your shelves when you start: type the rows or upload the Excel template, save a draft, then confirm once. <b>Qty</b> is the total stock in units (e.g. 200 tablets), not the number of packs.
        <b>Urate</b> (Srate ÷ Pack) is the price per unit in billing, and <b>GST %</b> is shown in billing as entered. Distributor is optional.</p></header>
      ${has37 ? '' : '<div class="os-status error">Run database migration 0037 to save the GST % and distributor of each row.</div>'}
      <div id="os-msg" class="os-status" role="status" aria-live="polite"></div>
      <div class="os-toolbar">
        <button type="button" id="os-template" class="os-secondary">↓ Download Excel template</button>
        ${rows.some(r => r.item_id) ? '<button type="button" id="os-export" class="os-secondary" title="All initial stock rows with the qty entered, the qty sold / used and the stock left now">↓ Export initial stock (Excel)</button>' : ''}
        ${isPosted ? (locked ? '<label class="sec os-file os-bulk-btn" for="os-bulk-file" title="Change many rows at once: export, edit the sheet, upload it here">↑ Bulk update from Excel</label><input id="os-bulk-file" type="file" accept=".xlsx,.xls" hidden>' : '')
          : '<label class="sec os-file" for="os-file">↑ Upload Excel file</label><input id="os-file" type="file" accept=".xlsx,.xls" hidden>'}
        <span class="spacer"></span><strong>Status: ${isPosted ? 'Submitted' : saved ? 'Draft saved' : 'Not started'}</strong>
      </div>
      ${saved?.submitted_at ? `<div class="os-status">Initial stock submitted on ${esc(new Date(saved.submitted_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}. ${editing ? 'You are editing the submitted stock — change any row, add or remove rows, then save with a reason.' : 'Press <b>Edit initial stock</b> to correct it.'}</div>` : ''}
      <label class="os-notes">Notes / reference<input id="os-notes" value="${a(saved?.notes)}" ${locked ? 'disabled' : ''} placeholder="Optional"></label>
      <div class="os-summary"><span>Rows: <strong id="os-count">${rows.length}</strong></span><span>Units: <strong id="os-total">${units.toLocaleString('en-IN')}</strong></span><span class="os-net-total">Total Net Amount (stock purchase cost): <strong id="os-net">${rupees(netTotal)}</strong></span></div>
      <div class="os-table-wrap"><table class="os-table os-grid">${colgroup}<thead><tr>${HEADERS.map((h, i) => `<th${i > 3 && i !== 6 ? ' class="c-r"' : ''} title="${esc(h)}">${esc(h === 'Sl No' ? 'Sl' : h)}</th>`).join('')}<th class="c-r" title="(Prate ÷ Pack) × Qty">Net Amount</th><th></th></tr></thead>
        <tbody id="os-rows">${rows.map((r, i) => rowMarkup(r, i, locked)).join('') || `<tr class="os-empty"><td colspan="13">No rows yet — press <b>＋ Add row</b> or upload the Excel template.</td></tr>`}</tbody></table></div>
      ${locked ? `<p class="os-small">Submitted stock is live in billing. Corrections are audited.</p><div class="os-actions"><button type="button" id="os-edit-start" class="os-primary">✎ Edit initial stock</button></div>`
        : isPosted ? `<div class="os-actions os-edit-actions">
        <button type="button" id="os-add">＋ Add row</button>
        <label class="os-reason">Reason for the change <input id="os-reason" maxlength="500" placeholder="e.g. Qty entered as packs instead of units"></label>
        <button type="button" id="os-edit-cancel" class="os-secondary">Cancel</button>
        <button type="button" id="os-edit-save-all" class="os-primary">Save changes</button></div>
        <p class="os-small">A row whose stock is already sold can't be removed or moved to another medicine, and its qty can't go below what is sold. Everything else can change.</p>` : `<div class="os-actions">
        <button type="button" id="os-add">＋ Add row</button>
        <button type="button" id="os-save" class="os-secondary">Save draft</button>
        <button type="button" id="os-submit" class="os-primary">Review &amp; confirm initial stock</button></div>`}
    </section>`;
  };
  const collect = () => [...panel.querySelectorAll('#os-rows tr[data-index]')].map(tr => {
    const v = f => tr.querySelector(`[data-field="${f}"]`)?.value ?? '';
    const old = rows[Number(tr.dataset.index)] || {};
    return { serial: v('serial'), item: v('item').trim(), distributor: v('distributor').trim(), batch: v('batch').trim(), pack: num(v('pack')), qty: num(v('qty')), exp: v('exp'),
      srate: num(v('srate')), prate: num(v('prate')), urate: num(v('urate')), gst: num(v('gst')), medicine_id: old.item === v('item').trim() ? old.medicine_id || null : null, batch_id: old.batch_id || null, item_id: old.item_id || null };
  });
  const validate = data => {
    if (!data.length) throw new Error('Add at least one stock row.');
    const seen = new Set();
    data.forEach((r, i) => {
      const n = i + 1;
      if (!r.item) throw new Error(`Row ${n}: type the item (medicine) name.`);
      if (!r.batch) throw new Error(`Row ${n}: Batch is required.`);
      if (!r.exp) throw new Error(`Row ${n}: Exp (expiry date) is required.`);
      if (!(r.pack > 0) || !(r.qty > 0)) throw new Error(`Row ${n}: Pack and Qty must be more than zero.`);
      if (!(r.srate >= 0) || !(r.prate >= 0) || !(r.urate >= 0)) throw new Error(`Row ${n}: Srate, Prate and Urate must be 0 or more.`);
      if (!(r.gst >= 0 && r.gst <= 100)) throw new Error(`Row ${n}: enter GST % (0 if none).`);
      if (Math.abs(r.urate - round4(r.srate / r.pack)) > 0.02) throw new Error(`Row ${n}: Urate must be Srate ÷ Pack = ${round4(r.srate / r.pack)}.`);
      const key = `${r.item.toLowerCase()}|${r.batch.toLowerCase()}`;
      if (seen.has(key)) throw new Error(`Row ${n}: the same medicine and batch is entered twice.`);
      seen.add(key);
    });
  };
  const prepare = async data => {
    const out = [];
    for (const r of data) {
      const med = await medicineFor(r.item);
      out.push({ item_id: r.item_id || null, medicine_id: med.id, batch_no: r.batch, expiry: r.exp, qty: round4(r.qty), unit_cost: round4(r.prate / r.pack),
        mrp: round2(r.urate), selling_price: round2(r.urate), serial_no: String(r.serial), pack_size: r.pack, pack_qty: round4(r.qty / r.pack),
        srate: r.srate, prate: r.prate, urate: r.urate, tax_rate: r.gst, distributor_name: r.distributor || null });
    }
    return out;
  };

  // ---------------------------------------------------------------- v96: change detection, Excel export, bulk update
  const same = (x, y) => Math.abs(Number(x) - Number(y)) < 0.0005;
  const lc = v => String(v ?? '').trim().toLowerCase();
  function rowChanged(o, r) {
    if (!o) return true;
    return lc(o.item) !== lc(r.item) || lc(o.batch) !== lc(r.batch) || lc(o.distributor) !== lc(r.distributor) || String(o.exp) !== String(r.exp)
      || !same(o.pack, r.pack) || !same(o.qty, r.qty) || !same(o.srate, r.srate) || !same(o.prate, r.prate) || !same(o.urate, r.urate)
      || !same(o.gst === '' ? 0 : o.gst, r.gst) || String(o.serial ?? '') !== String(r.serial ?? '');
  }
  const dmyOut = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
  const EXPORT_HEAD = ['Row ID', 'Sl No', 'Item Name', 'Distributor', 'Batch', 'Pack', 'Qty', 'Exp', 'Srate', 'Prate', 'Urate', 'GST %', 'Net Amount', 'Sold / used (units)', 'Stock now (units)', 'Lowest Qty allowed', 'Remove'];
  const exportStock = () => {
    if (!needExcel()) return;
    const X = window.XLSX, wb = X.utils.book_new();
    const list = rows.filter(r => r.item_id);
    const aoa = [EXPORT_HEAD, ...list.map(r => [r.item_id, r.serial, r.item, r.distributor, r.batch, Number(r.pack), Number(r.qty), dmyOut(r.exp), Number(r.srate), Number(r.prate), Number(r.urate),
      r.gst === '' ? '' : Number(r.gst), netAmount(r.prate, r.pack, r.qty), Number(r.used || 0), r.stock_now == null ? '' : Number(r.stock_now), Math.max(Number(r.used || 0), 0), ''])];
    const ws = X.utils.aoa_to_sheet(aoa);
    list.forEach((_, k) => { const n = k + 2; ws[`M${n}`] = { t: 'n', f: `ROUND(J${n}/F${n}*G${n},2)`, v: aoa[k + 1][12] }; });
    ws['!cols'] = [38, 6, 30, 24, 14, 7, 9, 12, 9, 9, 9, 7, 12, 12, 12, 12, 9].map(wch => ({ wch }));
    ws['!autofilter'] = { ref: `A1:Q${list.length + 1}` };
    X.utils.book_append_sheet(wb, ws, 'Initial Stock');
    const guide = [['How to bulk-update the initial stock'],
      ['1. Change the values in this sheet: Item Name, Distributor, Batch, Pack, Qty, Exp, Srate, Prate, Urate, GST %.'],
      ['2. Do not change the Row ID — it tells the system which row is which. Rows you do not change are left as they are.'],
      ['3. Qty = TOTAL stock in units (not packs). It cannot be less than "Sold / used (units)" — that stock has already gone out.'],
      ['4. To add a new batch, add a new line and leave Row ID empty.'],
      ['5. To remove a row, type Yes in the Remove column (only rows with nothing sold / used can be removed).'],
      ['6. Exp: DD-MM-YYYY, MM/YYYY or an Excel date. Urate = Srate ÷ Pack (worked out if empty).'],
      ['7. Inventory → Initial Stock → "Bulk update from Excel" → choose this file → check the list of changes → Apply.'],
      ['Sold / used, Stock now, Lowest Qty allowed and Net Amount are for reading only; they are not uploaded.']];
    const g = X.utils.aoa_to_sheet(guide); g['!cols'] = [{ wch: 110 }];
    X.utils.book_append_sheet(wb, g, 'How to update');
    const t = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    X.writeFile(wb, `PALLIKKAL_Initial_Stock_${t}.xlsx`);
    msg(`${list.length} row(s) exported. Change the sheet and upload it with “Bulk update from Excel”.`, 'success');
  };
  // Read an exported (or template) sheet; every problem is collected per row instead of stopping at the first.
  const UPD_ALIASES = { ...ALIASES, id: ['row id', 'id', 'item id'], remove: ['remove', 'delete', 'remove (yes)'] };
  const readUpdateSheet = async file => {
    if (!window.XLSX) throw new Error('The Excel reader did not load. Check your internet connection and refresh the page.');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const raw = sheet ? window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true }) : [];
    if (raw.length < 2) throw new Error('The sheet has no rows below the heading row.');
    const head = raw[0].map(v => String(v ?? '').trim().toLowerCase());
    const idx = Object.fromEntries(Object.entries(UPD_ALIASES).map(([k, names]) => [k, head.findIndex(h => names.includes(h))]));
    const need = ['item', 'batch', 'pack', 'qty', 'exp', 'srate', 'prate', 'gst'];
    const missing = need.filter(k => idx[k] < 0).map(k => COLS.find(c => c[0] === k)[1]);
    if (missing.length) throw new Error(`These columns are missing: ${missing.join(', ')}. Use “Export initial stock (Excel)” and change that sheet.`);
    const out = [];
    for (let i = 1; i < raw.length; i++) {
      const cells = raw[i];
      if (!cells.some(v => String(v ?? '').trim() !== '')) continue;
      const get = k => idx[k] >= 0 ? cells[idx[k]] : '';
      const pack = num(get('pack')), qty = num(get('qty')), srate = num(get('srate')), prate = num(get('prate')), gstRaw = get('gst'), gst = num(gstRaw);
      const urateGiven = num(get('urate'));
      const r = { line: i + 1, item_id: String(get('id') ?? '').trim() || null, remove: /^(y|yes|true|1|remove|delete)$/i.test(String(get('remove') ?? '').trim()),
        serial: String(get('serial') ?? '').trim(), item: String(get('item') ?? '').trim(), distributor: String(get('distributor') ?? '').trim(),
        batch: String(get('batch') ?? '').trim(), pack, qty, exp: toDate(get('exp')), srate, prate,
        urate: Number.isFinite(urateGiven) ? urateGiven : (pack > 0 && srate >= 0 ? round4(srate / pack) : NaN), gst, problems: [] };
      if (!r.remove) {
        if (!r.item) r.problems.push('Item Name is empty');
        if (!r.batch) r.problems.push('Batch is empty');
        if (!(pack > 0)) r.problems.push('Pack must be more than 0');
        if (!(qty > 0)) r.problems.push('Qty must be more than 0');
        if (!r.exp) r.problems.push('Exp is not a valid date');
        if (!(srate >= 0) || !(prate >= 0)) r.problems.push('Srate and Prate must be 0 or more');
        if (!(gst >= 0 && gst <= 100)) r.problems.push('GST % must be 0 to 100');
        if (pack > 0 && srate >= 0 && Number.isFinite(r.urate) && Math.abs(r.urate - round4(srate / pack)) > 0.02) r.problems.push(`Urate should be Srate ÷ Pack = ${round4(srate / pack)}`);
      }
      out.push(r);
    }
    return out;
  };
  // Compare the sheet with the saved stock → list of changes
  const planUpdate = sheet => {
    const byId = new Map(rows.filter(r => r.item_id).map(r => [r.item_id, r]));
    const byKey = new Map(rows.filter(r => r.item_id).map(r => [`${lc(r.item)}|${lc(r.batch)}`, r]));
    const seen = new Set(), plan = [];
    for (const r of sheet) {
      let o = r.item_id ? byId.get(r.item_id) : byKey.get(`${lc(r.item)}|${lc(r.batch)}`);
      if (r.item_id && !o) r.problems.push('Row ID not found (was the row removed?). Clear the Row ID to add it as a new row.');
      if (o) {
        if (seen.has(o.item_id)) { r.problems.push('This row appears twice in the sheet'); plan.push({ r, o, kind: 'error' }); continue; }
        seen.add(o.item_id);
      }
      if (r.remove) {
        if (!o) { r.problems.push('Remove = Yes, but the row is not in the initial stock'); plan.push({ r, kind: 'error' }); continue; }
        if (o.used > 0) r.problems.push(`${o.used} unit(s) already sold or used — this row cannot be removed`);
        plan.push({ r, o, kind: r.problems.length ? 'error' : 'remove' });
        continue;
      }
      if (o && o.used > 0 && r.qty < o.used) r.problems.push(`${o.used} unit(s) already sold or used, so Qty cannot be less than ${o.used}`);
      if (r.problems.length) { plan.push({ r, o, kind: 'error' }); continue; }
      if (!o) { plan.push({ r, kind: 'add' }); continue; }
      const cur = { ...r, serial: r.serial || o.serial, gst: r.gst };
      if (rowChanged(o, cur)) plan.push({ r: cur, o, kind: 'change' });
    }
    return plan;
  };
  const diffText = (o, r) => {
    const f = [];
    const put = (label, a, b, isNum = true) => { if (isNum ? !same(a, b) : lc(a) !== lc(b)) f.push(`<span class="os-chg"><b>${esc(label)}</b> ${esc(String(a ?? '') || '—')} → <ins>${esc(String(b ?? '') || '—')}</ins></span>`); };
    put('Item', o.item, r.item, false); put('Batch', o.batch, r.batch, false); put('Qty', o.qty, r.qty); put('Pack', o.pack, r.pack);
    if (String(o.exp) !== String(r.exp)) f.push(`<span class="os-chg"><b>Exp</b> ${esc(dmyOut(o.exp))} → <ins>${esc(dmyOut(r.exp))}</ins></span>`);
    put('Srate', o.srate, r.srate); put('Prate', o.prate, r.prate); put('GST %', o.gst === '' ? 0 : o.gst, r.gst); put('Distributor', o.distributor, r.distributor, false);
    if (String(o.serial ?? '') !== String(r.serial ?? '')) f.push(`<span class="os-chg"><b>Sl</b> ${esc(o.serial)} → <ins>${esc(r.serial)}</ins></span>`);
    return f.join(' ');
  };
  const bulkDialog = plan => new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'os-bulk-dlg';
    const errs = plan.filter(p => p.kind === 'error'), ok = plan.filter(p => p.kind !== 'error');
    const n = k => plan.filter(p => p.kind === k).length;
    const row = p => `<tr class="k-${p.kind}"><td class="c-line">${p.r.line}</td><td class="c-what">${{ change: 'Change', add: 'New row', remove: 'Remove', error: 'Problem' }[p.kind]}</td>
      <td class="c-med"><b>${esc(p.o?.item || p.r.item)}</b><small>Batch ${esc(p.o?.batch || p.r.batch)}${p.o?.used > 0 ? ` · ${p.o.used} sold` : ''}</small></td>
      <td class="c-chg">${p.kind === 'error' ? `<span class="os-err">${esc(p.r.problems.join(' · '))}</span>` : p.kind === 'add' ? `Qty <ins>${esc(p.r.qty)}</ins> · Pack ${esc(p.r.pack)} · Exp ${esc(dmyOut(p.r.exp))} · Srate ${esc(p.r.srate)} · Prate ${esc(p.r.prate)} · GST ${esc(p.r.gst)}%` : p.kind === 'remove' ? 'The row and its unsold stock are removed' : diffText(p.o, p.r)}</td></tr>`;
    d.innerHTML = `<form method="dialog" class="os-bulk">
      <header><h3>Bulk update from Excel</h3><p>${n('change')} row(s) to change · ${n('add')} new · ${n('remove')} to remove${errs.length ? ` · <b class="os-err">${errs.length} with problems</b>` : ''}. Rows that are the same are left as they are.</p></header>
      ${errs.length ? '<p class="os-status error">Fix the rows marked “Problem” in the Excel sheet and upload it again. Nothing is saved while there are problems.</p>' : ''}
      <div class="os-bulk-wrap"><table class="os-bulk-table"><colgroup><col class="w1"><col class="w2"><col class="w3"><col class="w4"></colgroup>
        <thead><tr><th>Excel row</th><th>What</th><th>Medicine</th><th>Change</th></tr></thead>
        <tbody>${[...errs, ...ok].map(row).join('') || '<tr><td colspan="4" class="os-empty">No changes found — the sheet is the same as the saved stock.</td></tr>'}</tbody></table></div>
      <label class="os-reason">Reason for the change <input id="os-bulk-reason" maxlength="500" placeholder="e.g. Stock count corrected" ${errs.length || !ok.length ? 'disabled' : ''}></label>
      <footer><button type="button" class="os-secondary" data-x>Cancel</button><button type="submit" class="os-primary" id="os-bulk-apply" ${errs.length || !ok.length ? 'disabled' : ''}>Apply ${ok.length} change(s)</button></footer>
    </form>`;
    document.body.append(d);
    const done = v => { d.close(); d.remove(); resolve(v); };
    d.querySelector('[data-x]').onclick = () => done(null);
    d.oncancel = e => { e.preventDefault(); done(null); };
    d.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const reason = d.querySelector('#os-bulk-reason').value.trim();
      if (!reason) { d.querySelector('#os-bulk-reason').focus(); d.querySelector('#os-bulk-reason').classList.add('bad'); return; }
      done({ reason, plan: ok });
    };
    d.showModal();
    (errs.length || !ok.length ? d.querySelector('[data-x]') : d.querySelector('#os-bulk-reason')).focus();
  });
  const bulkUpdate = async file => {
    msg('Reading the Excel file…');
    await loadMasters(); await loadDraft();
    const plan = planUpdate(await readUpdateSheet(file));
    msg('');
    const pick = await bulkDialog(plan);
    if (!pick) { msg('Bulk update cancelled — nothing changed.'); return; }
    msg('Saving…');
    const send = [];
    for (const p of pick.plan.filter(x => x.kind !== 'remove')) {
      const r = p.r, med = await medicineFor(r.item);
      send.push({ row: String(r.line), item_id: p.o?.item_id || null, medicine_id: med.id, batch_no: r.batch, expiry: r.exp, qty: round4(r.qty), pack_size: r.pack,
        srate: r.srate, prate: r.prate, urate: r.urate, tax_rate: r.gst, serial_no: String(r.serial || p.o?.serial || ''), distributor_name: r.distributor || null });
    }
    const remove = pick.plan.filter(x => x.kind === 'remove').map(x => x.o.item_id);
    const { data: res, error } = await sb.rpc('opening_stock_bulk_update', { p: { reason: pick.reason, rows: send, remove, source: 'excel' } });
    if (error) {
      if (/opening_stock_bulk_update|schema cache|does not exist/i.test(error.message || '')) throw new Error('Bulk update needs database migration 0051_mrp_search_purchase_history_stock_bulk.sql. Ask the admin to run it in Supabase.');
      throw error;
    }
    await loadMasters(); await loadDraft(); render();
    msg(`Initial stock updated from Excel (audited): ${res.changed} row(s) changed, ${res.added} added, ${res.removed} removed.`, 'success');
  };

  try { await loadMasters(); await loadDraft(); }
  catch (error) { panel.innerHTML = `<p class="notice">Could not load Initial Stock: ${esc(friendly(error))}</p>`; return; }
  render();

  // type-ahead suggestions
  attachSuggest(panel, 'input[data-field="item"]', q => matchNames(medicines, q).map(m => ({ label: m.name, sub: m.strength || '', value: m.name, data: m })),
    (input, it) => { const tr = input.closest('tr'), g = tr?.querySelector('[data-field="gst"]'); if (g && g.value === '' && Number(it.data?.tax_rate) > 0) g.value = Number(it.data.tax_rate); });
  attachSuggest(panel, 'input[data-field="distributor"]', q => matchNames(distributors, q).map(d => ({ label: d.name, value: d.name })));

  panel.addEventListener('input', e => {
    if (e.target.matches('[data-field="srate"],[data-field="pack"]')) {
      const tr = e.target.closest('tr');
      const s = num(tr.querySelector('[data-field="srate"]').value), p = num(tr.querySelector('[data-field="pack"]').value);
      if (s >= 0 && p > 0) tr.querySelector('[data-field="urate"]').value = round4(s / p);
    }
    if (e.target.matches('[data-field="pack"],[data-field="qty"]')) {
      const units = collect().reduce((s, r) => s + (r.qty > 0 ? r.qty : 0), 0);
      const t = panel.querySelector('#os-total'); if (t) t.textContent = units.toLocaleString('en-IN');
    }
    // Net Amount = (Prate ÷ Pack) × Qty, live for the row and the total
    if (e.target.matches('[data-field="pack"],[data-field="qty"],[data-field="prate"]')) {
      const tr = e.target.closest('tr'), f = k => tr.querySelector(`[data-field="${k}"]`)?.value;
      const out = tr.querySelector('[data-net]'); if (out) out.textContent = rupees(netAmount(num(f('prate')), num(f('pack')), num(f('qty'))));
      const tot = round2(collect().reduce((s, r) => s + netAmount(r.prate, r.pack, r.qty), 0));
      const t = panel.querySelector('#os-net'); if (t) t.textContent = rupees(tot);
    }
  });
  panel.addEventListener('click', async e => {
    const target = e.target.closest('button, label') || e.target;
    if (target.id === 'os-template') { template(); return; }
    if (target.id === 'os-export') { exportStock(); return; }
    if (target.id === 'os-add') {
      rows = collect(); rows.push({ serial: rows.length + 1, pack: 1, gst: '' }); render();
      panel.querySelector(`#os-rows tr[data-index="${rows.length - 1}"] [data-field="item"]`)?.focus(); return;
    }
    if (target.classList.contains('os-remove')) { const data = collect(); data.splice(Number(target.closest('tr').dataset.index), 1); rows = data; render(); return; }
    if (target.id === 'os-save' || target.id === 'os-submit') {
      if (busy) return;
      try {
        const data = collect(); validate(data);
        busy = true; target.disabled = true; msg('Saving…');
        // v88: always read the medicine list fresh, so a list deleted/changed since the page opened
        // (e.g. after the go-live reset) never sends old medicine ids. Missing medicines are created by name.
        await loadMasters();
        const prepared = await prepare(data);
        const { error } = await sb.rpc('opening_stock_save_draft', { p_items: prepared, p_notes: panel.querySelector('#os-notes').value });
        if (error) throw error;
        await loadMasters(); await loadDraft();
        if (target.id === 'os-submit') {
          const summary = data.map((r, i) => `${i + 1}. ${r.item} / ${r.batch} — ${r.qty} units (pack ${r.pack}) · Exp ${r.exp} · MRP ₹${r.srate}/pack · GST ${r.gst}% · Net ${rupees(netAmount(r.prate, r.pack, r.qty))}${r.distributor ? ` · ${r.distributor}` : ''}`).join('\n');
          if (!confirm(`CONFIRM INITIAL STOCK\n\n${summary}\n\nTotal Net Amount (stock purchase cost): ${rupees(round2(data.reduce((s, r) => s + netAmount(r.prate, r.pack, r.qty), 0)))}\n\nThis creates live stock batches and cannot be undone from this screen. Continue?`)) { render(); msg('Draft saved. Not submitted.'); return; }
          const { error: submitError } = await sb.rpc('opening_stock_submit');
          if (submitError) throw submitError;
          await loadDraft(); render(); msg('Initial stock submitted. It is now available in billing.', 'success');
        } else { render(); msg('Draft saved. You can continue later.', 'success'); }
      } catch (error) { msg(friendly(error) || error.message || 'Could not save the initial stock.', 'error'); }
      finally { busy = false; const b = panel.querySelector(`#${target.id}`); if (b) b.disabled = false; }
      return;
    }
    if (target.id === 'os-edit-start') { editing = true; editOrig = rows.map(r => ({ ...r })); render(); msg('Edit any row, add or remove rows, then press Save changes.'); return; }
    if (target.id === 'os-edit-cancel') { editing = false; await loadDraft(); render(); msg('Changes discarded.'); return; }
    if (target.id === 'os-edit-save-all') {
      if (busy) return;
      const reason = panel.querySelector('#os-reason')?.value.trim();
      try {
        const data = collect(); validate(data);
        if (!reason) { panel.querySelector('#os-reason')?.focus(); throw new Error('Write the reason for the change.'); }
        busy = true; target.disabled = true; msg('Saving…');
        await loadMasters();
        const prepared = await prepare(data);
        // v96: send only what changed (fast for thousands of rows); fall back to the full edit before migration 0051
        const before = new Map(editOrig.filter(r => r.item_id).map(r => [r.item_id, r]));   // compare with the saved rows, not the edited grid
        const changed = prepared.filter((pr, i) => !pr.item_id || rowChanged(before.get(pr.item_id), data[i]));
        const keep = new Set(prepared.map(pr => pr.item_id).filter(Boolean));
        const remove = [...before.keys()].filter(id => !keep.has(id));
        const tooLow = data.find(r => r.item_id && before.get(r.item_id)?.used > 0 && r.qty < before.get(r.item_id).used);
        if (tooLow) throw new Error(`${tooLow.item} (batch ${tooLow.batch}): ${before.get(tooLow.item_id).used} unit(s) already sold or used, so the qty cannot be less than ${before.get(tooLow.item_id).used}.`);
        let { data: res, error } = await sb.rpc('opening_stock_bulk_update', { p: { reason, notes: panel.querySelector('#os-notes').value, rows: changed, remove, source: 'edit' } });
        if (error && /opening_stock_bulk_update|schema cache|does not exist/i.test(error.message || '')) {
          ({ data: res, error } = await sb.rpc('opening_stock_edit', { p: { reason, notes: panel.querySelector('#os-notes').value, rows: prepared } }));
        }
        if (error) throw error;
        editing = false; await loadMasters(); await loadDraft(); render();
        msg(`Initial stock updated (audited): ${res.changed} row(s) changed, ${res.added} added, ${res.removed} removed.`, 'success');
      } catch (error) { msg(friendly(error) || error.message || 'Could not save the changes.', 'error'); }
      finally { busy = false; const b = panel.querySelector('#os-edit-save-all'); if (b) b.disabled = false; }
      return;
    }
  });
  panel.addEventListener('change', async e => {
    if (e.target.id === 'os-bulk-file') {
      const file = e.target.files?.[0]; if (!file) return;
      if (busy) return;
      busy = true;
      try { await bulkUpdate(file); } catch (error) { msg(error.message || friendly(error), 'error'); }
      finally { busy = false; e.target.value = ''; }
      return;
    }
    if (e.target.id !== 'os-file') return;
    const file = e.target.files?.[0]; if (!file) return;
    try {
      msg('Reading the Excel file…');
      await loadMasters();
      const imported = await parseWorkbook(file);
      let created = 0;
      for (const r of imported) {
        const exists = medicines.some(m => m.name.trim().toLowerCase() === r.item.toLowerCase());
        r.medicine_id = (await medicineFor(r.item)).id;
        if (!exists) created++;
      }
      rows = [...collect().filter(r => r.item), ...imported].map((r, i) => ({ ...r, serial: r.serial || i + 1 }));
      render();
      msg(`${imported.length} row(s) added from Excel${created ? `, ${created} new medicine(s) created` : ''}. Check the rows, then Save draft.`, 'success');
    } catch (error) { msg(error.message || friendly(error), 'error'); }
    finally { e.target.value = ''; }
  });
}

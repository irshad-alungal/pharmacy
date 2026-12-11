// v98 · Compact medicine profile used in Billing (👁 on a row) and Medicines (View).
// Photo gallery (click = zoom / rotate viewer), name, brand, tags, price + stock tiles, every detail in a tight grid,
// and the batches. Everything fits the dialog width — no sideways scrolling.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => '₹' + new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);
const count = v => Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const monthYear = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})/); return m ? `${m[2]}/${m[1].slice(2)}` : '—'; };
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const IC = {
  pill: svg('<path d="M10.5 20.5 3.5 13.5a5 5 0 0 1 7-7l7 7a5 5 0 0 1-7 7Z"/><path d="m8.5 8.5 7 7"/>'),
  zoom: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>')
};

const CSS = `
.mc{--mc-g:#1f7a45;--mc-line:#e2ebe5;--mc-mut:#617469;font:13.5px/1.4 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#13261b}
.mc *{box-sizing:border-box}
.mc-head{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;align-items:start}
.mc-photos{display:grid;gap:6px;width:132px}
.mc.compact .mc-photos{width:104px}
.mc-photo{position:relative;width:100%;aspect-ratio:1/1;border:1px solid var(--mc-line);border-radius:12px;overflow:hidden;background:#f5f8f6;display:grid;place-items:center}
.mc-photo img{width:100%;height:100%;object-fit:contain;background:#fff;cursor:zoom-in}
.mc-photo .mc-zoom{position:absolute;right:5px;bottom:5px;width:24px;height:24px;border-radius:7px;background:#0009;color:#fff;display:grid;place-items:center;pointer-events:none}
.mc-photo .mc-zoom svg{width:14px;height:14px}
.mc-ph{display:grid;place-items:center;gap:4px;color:#8aa596;font-size:11px;text-align:center;padding:8px}
.mc-ph svg{width:34px;height:34px}
.mc-thumbs{display:flex;gap:4px;flex-wrap:wrap}
.mc-thumbs img{width:30px;height:30px;object-fit:cover;border-radius:6px;border:1px solid var(--mc-line);cursor:zoom-in;background:#fff}
.mc-title h3{margin:0;font-size:18px;line-height:1.25;word-break:break-word}
.mc.compact .mc-title h3{font-size:16.5px}
.mc-sub{margin:2px 0 6px;color:var(--mc-mut);font-size:13px}
.mc-sub b{color:#13261b;font-weight:600}
.mc-tags{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}
.mc-tags span{padding:2px 8px;border-radius:999px;background:#eef5f1;color:#2d4a39;font-size:11.5px;font-weight:600}
.mc-tags .rx{background:#fde8e8;color:#b42318}.mc-tags .off{background:#eceff1;color:#5f6b73}.mc-tags .disc{background:#fff4dc;color:#8a5a00}
.mc-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:6px}
.mc-tile{border:1px solid var(--mc-line);border-radius:10px;padding:6px 9px;background:#fbfdfc;min-width:0}
.mc-tile small{display:block;color:var(--mc-mut);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-tile b{display:block;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-tile.in b{color:#0f7a3a}.mc-tile.low b{color:#b26a00}.mc-tile.out b{color:#c0352b}
.mc-sec{margin:12px 0 0}
.mc-sec h4{margin:0 0 6px;font-size:11.5px;letter-spacing:.06em;text-transform:uppercase;color:var(--mc-g)}
.mc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));border:1px solid var(--mc-line);border-radius:10px;overflow:hidden}
.mc-grid>div{padding:6px 10px;border-right:1px solid var(--mc-line);border-bottom:1px solid var(--mc-line);min-width:0;margin:0 -1px -1px 0}
.mc-grid small{display:block;color:var(--mc-mut);font-size:11px}
.mc-grid b{display:block;font-weight:600;font-size:13px;word-break:break-word}
.mc-grid .wide{grid-column:1/-1}
.mc-batches{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12.5px}
.mc-batches th{position:sticky;top:0;background:#f3f8f5;color:var(--mc-mut);font-weight:600;text-align:left;padding:5px 8px;font-size:11.5px}
.mc-batches td{padding:5px 8px;border-top:1px solid var(--mc-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mc-batches .r{text-align:right}
.mc-bwrap{max-height:190px;overflow-y:auto;border:1px solid var(--mc-line);border-radius:10px}
.mc.compact .mc-bwrap{max-height:132px}
.mc-st{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600}
.mc-st.in{background:#e3f6ea;color:#0f7a3a}.mc-st.low{background:#fff2d6;color:#8a5a00}.mc-st.out{background:#fde8e8;color:#b42318}.mc-st.off{background:#eceff1;color:#5f6b73}
.mc-batches tr.cur td{background:#f0faf4;font-weight:600}
.mc-muted{color:var(--mc-mut);font-size:12px;margin:6px 0 0}
.mc-err{color:#b42318}
@media (max-width:560px){.mc-head{grid-template-columns:minmax(0,1fr)}.mc-photos{width:100%;grid-template-columns:120px 1fr;align-items:start}.mc.compact .mc-photos{width:100%}.mc-batches .h-sm{display:none}
  .mc-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.mc-tiles{grid-template-columns:repeat(3,minmax(0,1fr))}.mc-tile{padding:5px 7px}.mc-tile b{font-size:13.5px}
  .mc-batches{table-layout:auto}.mc-batches td,.mc-batches th{padding:5px 6px}.mc-st{font-size:10.5px;padding:1px 5px}}
`;
function addCss() {
  if (document.getElementById('mc-css')) return;
  const st = document.createElement('style'); st.id = 'mc-css'; st.textContent = CSS; document.head.appendChild(st);
}

const MED_COLS = ['id', 'name', 'strength', 'brand', 'generic_name', 'composition', 'ingredients', 'dosage_form', 'barcode', 'sku', 'mrp', 'selling_price', 'tax_rate', 'reorder_level', 'shelf_location', 'rack', 'active', 'need_doctor_sheet', 'category_id', 'manufacturer_id', 'discount_percentage', 'discount_amount', 'price_includes_tax', 'created_at'];

// Loads everything the card shows. Missing optional columns (older databases) are dropped and retried.
export async function fetchMedicineCard(sb, branchId, id, { today = istToday(), photoTtl = 3600 } = {}) {
  let cols = [...MED_COLS], m = null, err = null;
  for (let k = 0; k < 6; k++) {
    const r = await sb.from('medicines').select(cols.join(',')).eq('branch_id', branchId).eq('id', id).maybeSingle();
    if (!r.error) { m = r.data; err = null; break; }
    err = r.error;
    const bad = cols.find(c => c !== 'id' && c !== 'name' && new RegExp(`\\b${c}\\b`).test(r.error.message || ''));
    if (!bad) break;
    cols = cols.filter(c => c !== bad);
  }
  if (!m) return { error: err || new Error('Medicine not found') };
  const [bRes, pRes, cRes, mRes] = await Promise.all([
    sb.from('medicine_batches').select('id,batch_no,expiry,qty,mrp,quarantined,stock_status').eq('branch_id', branchId).eq('medicine_id', id).order('expiry'),
    sb.from('medicine_images').select('path,file_name,is_primary,sort_order').eq('branch_id', branchId).eq('medicine_id', id).order('is_primary', { ascending: false }).order('sort_order'),
    m.category_id ? sb.from('categories').select('name').eq('id', m.category_id).maybeSingle() : Promise.resolve({ data: null }),
    m.manufacturer_id ? sb.from('manufacturers').select('name').eq('id', m.manufacturer_id).maybeSingle() : Promise.resolve({ data: null })
  ]);
  const photos = [];
  for (const p of (pRes.data || []).slice(0, 8)) {
    try {
      const { data } = await sb.storage.from('medicine-images').createSignedUrl(p.path, photoTtl);
      if (data?.signedUrl && /^(https?:|blob:|data:image)/.test(data.signedUrl)) photos.push({ src: data.signedUrl, name: p.file_name || m.name, primary: !!p.is_primary });
    } catch { /* skip */ }
  }
  const batches = (bRes.data || []).map(b => {
    const usable = String(b.expiry || '') > today && !b.quarantined && (b.stock_status || 'active') === 'active';
    const near = usable && String(b.expiry || '') <= addDays(today, 90);
    return { ...b, qty: Number(b.qty) || 0, usable, near, state: !usable ? (String(b.expiry || '') <= today ? 'Expired' : b.quarantined ? 'Quarantined' : String(b.stock_status || 'Blocked')) : Number(b.qty) > 0 ? (near ? 'Near expiry' : 'Sellable') : 'Empty' };
  });
  return { m, batches, photos, today, category: cRes.data?.name || '', manufacturer: mRes.data?.name || '', batchError: bRes.error || null };
}
function addDays(d, n) { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }

export function medicineSummary(c) {
  const { m, batches } = c;
  const sellable = batches.filter(b => b.usable && b.qty > 0);
  const stock = sellable.reduce((s, b) => s + b.qty, 0), total = batches.reduce((s, b) => s + Math.max(0, b.qty), 0);
  const next = sellable[0] || null;
  const mrp = next?.mrp != null ? Number(next.mrp) : Number(m.mrp) > 0 ? Number(m.mrp) : null;
  const pct = Number(m.discount_percentage) > 0 ? Number(m.discount_percentage) : 0, amt = Number(m.discount_amount) > 0 ? Number(m.discount_amount) : 0;
  const selling = mrp == null ? null : pct ? Math.round(mrp * (100 - pct)) / 100 : amt ? Math.max(0, Math.round((mrp - amt) * 100) / 100) : mrp;
  const lvl = Number(m.reorder_level) || 0;
  const status = !m.active ? 'off' : stock <= 0 ? 'out' : lvl > 0 && stock <= lvl ? 'low' : 'in';
  return { stock, total, next, mrp, selling, pct, amt, status, batchCount: batches.filter(b => b.qty > 0).length };
}

// opts: { compact, currentBatch, showBatches = true, extraTiles: [[label, value, cls]] }
export function medicineCardHTML(c, opts = {}) {
  addCss();
  if (c.error) return `<p class="mc-err">${esc(c.error.message || c.error)}</p>`;
  const { m, batches, photos } = c, s = medicineSummary(c), compact = !!opts.compact;
  const nm = `${m.name}${m.strength && !String(m.name).includes(m.strength) ? ` ${m.strength}` : ''}`;
  const brand = m.brand || c.manufacturer || '';
  const discText = s.pct ? `${+s.pct.toFixed(2)}% off` : s.amt ? `${money(s.amt)} off / unit` : '';
  const STL = { in: 'In stock', low: 'Low stock', out: 'Out of stock', off: 'Inactive' };
  const photo = photos.length
    ? `<div class="mc-photo"><img src="${esc(photos[0].src)}" alt="${esc(nm)}" data-name="${esc(photos[0].name || nm)}" data-viewer><span class="mc-zoom">${IC.zoom}</span></div>
       ${photos.length > 1 ? `<div class="mc-thumbs">${photos.map((p, k) => `<img src="${esc(p.src)}" alt="${esc(nm)} photo ${k + 1}" data-name="${esc(p.name || nm)}" data-k="${k}" data-viewer>`).join('')}</div>` : ''}`
    : `<div class="mc-photo"><div class="mc-ph">${IC.pill}<span>No photo</span></div></div>`;
  const kv = (l, v, wide) => v === '' || v == null ? '' : `<div class="${wide ? 'wide' : ''}"><small>${l}</small><b>${v}</b></div>`;
  const facts = [
    kv('Generic name', esc(m.generic_name || '')), kv('Brand', esc(m.brand || '')), kv('Manufacturer', esc(c.manufacturer || '')), kv('Category', esc(c.category || '')),
    kv('Dosage form', esc(m.dosage_form || '')), kv('Strength', esc(m.strength || '')), kv('Barcode', esc(m.barcode || '')), kv('SKU', esc(m.sku || '')),
    kv('Rack / shelf', esc([m.rack, m.shelf_location].filter(Boolean).join(' · '))), kv('Minimum stock', Number(m.reorder_level) ? count(m.reorder_level) : ''),
    kv('Price', m.price_includes_tax === false ? 'GST extra' : 'GST included'), kv('Doctor sheet', m.need_doctor_sheet ? 'Required' : 'Not required'),
    kv('Composition', esc(m.composition || ''), true), kv('Ingredients', esc(m.ingredients || ''), true)
  ].join('');
  // in Billing the batch being billed decides the MRP shown
  const cur = opts.currentBatch ? batches.find(x => x.id === opts.currentBatch) : null;
  const mrpShown = cur?.mrp != null ? Number(cur.mrp) : s.mrp;
  const sellShown = mrpShown == null ? null : s.pct ? Math.round(mrpShown * (100 - s.pct)) / 100 : s.amt ? Math.max(0, Math.round((mrpShown - s.amt) * 100) / 100) : mrpShown;
  const tiles = [
    [cur ? `MRP · batch ${cur.batch_no}` : 'MRP', mrpShown == null ? '—' : money(mrpShown)], ['Selling price', sellShown == null ? '—' : money(sellShown)], ['GST', `${Number(m.tax_rate ?? 0)}%`],
    ['Stock', count(s.stock), s.status === 'off' ? '' : s.status], ['Next expiry', s.next ? monthYear(s.next.expiry) : '—', s.next?.near ? 'low' : ''],
    ...(opts.extraTiles || [])
  ].map(([l, v, cls]) => `<div class="mc-tile ${cls || ''}"><small>${esc(l)}</small><b title="${esc(String(v).replace(/<[^>]+>/g, ''))}">${v}</b></div>`).join('');
  const shownBatches = batches.filter(b => b.qty > 0 || b.id === opts.currentBatch);
  const batchHtml = opts.showBatches === false ? '' : `<div class="mc-sec"><h4>Batches in store (${shownBatches.length})</h4>${c.batchError ? `<p class="mc-err">${esc(c.batchError.message || '')}</p>` : shownBatches.length ? `<div class="mc-bwrap"><table class="mc-batches">
      <colgroup><col style="width:30%"><col style="width:17%"><col class="h-sm" style="width:17%"><col style="width:15%"><col style="width:21%"></colgroup>
      <thead><tr><th>Batch</th><th>Expiry</th><th class="r h-sm">MRP</th><th class="r">Stock</th><th>Status</th></tr></thead><tbody>
      ${shownBatches.map(b => `<tr class="${b.id === opts.currentBatch ? 'cur' : ''}"><td title="${esc(b.batch_no)}">${esc(b.batch_no)}${b.id === opts.currentBatch ? ' ◂' : ''}</td><td>${monthYear(b.expiry)}</td><td class="r h-sm">${b.mrp == null ? '—' : money(b.mrp)}</td><td class="r">${count(b.qty)}</td><td><span class="mc-st ${!b.usable ? 'out' : b.near ? 'low' : 'in'}">${esc(b.state)}</span></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="mc-muted">No stock in any batch.</p>'}
    ${s.total !== s.stock ? `<p class="mc-muted">${count(s.total)} units in store · ${count(s.stock)} sellable · ${count(s.total - s.stock)} expired / blocked.</p>` : ''}</div>`;
  return `<div class="mc${compact ? ' compact' : ''}" data-viewer-group>
    <div class="mc-head"><div class="mc-photos">${photo}</div>
      <div class="mc-title"><h3>${esc(nm)}</h3>
        <p class="mc-sub">${brand ? `<b>${esc(brand)}</b>` : 'No brand set'}${c.manufacturer && c.manufacturer !== brand ? ` · ${esc(c.manufacturer)}` : ''}${m.generic_name ? ` · ${esc(m.generic_name)}` : ''}</p>
        <div class="mc-tags">${m.dosage_form ? `<span>${esc(m.dosage_form)}</span>` : ''}${c.category ? `<span>${esc(c.category)}</span>` : ''}${m.need_doctor_sheet ? '<span class="rx">Rx · prescription</span>' : ''}${discText ? `<span class="disc">${esc(discText)}</span>` : ''}<span class="${s.status === 'off' ? 'off' : ''}">${STL[s.status]}</span></div>
        <div class="mc-tiles">${tiles}</div></div></div>
    ${facts ? `<div class="mc-sec"><h4>Details</h4><div class="mc-grid">${facts}</div></div>` : ''}
    ${batchHtml}
  </div>`;
}

// Bill printing for Pallikkal Pharmacy: sales bills, return bills (sales + purchase) and "All Bills for Today".
// Input for a sales bill is the JSON from invoice_detail() (no shelf, no purchase price).
// Thermal 80 mm: bold, dark black text (thermal heads print thin fonts faintly), logo, pharmacy details,
// GSTIN and drug licence (Settings → Business Information), thank-you note and QR code (Settings → Print & Invoice).
import { cachedSettings, fmtDateTime, fmtDateWith, fmtTimeWith } from './app-settings.js?v=100.7.0';
import qrcode from './vendor/qrcode.js?v=100.7.0';

const R = n => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+n || 0);
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = d => fmtDateTime(d);
const PM = { cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Credit (due)', wallet: 'Wallet' };
export const LOGO_PRINT = new URL('../images/brand/logo-print.png', import.meta.url).href;
export const LOGO_COLOR = new URL('../images/brand/logo-horizontal-dark.png', import.meta.url).href;
export const THANKS_DEFAULT = 'Thank you for shopping with us! Get well soon.';
const QR_CAPTION = { whatsapp: 'Scan to order on WhatsApp', upi: 'Scan to pay by UPI', link: 'Scan me' };

// Drug licence may come as a list (branches.drug_licence_nos) or as text.
const licText = v => Array.isArray(v) ? v.map(x => String(x || '').trim()).filter(Boolean).join(', ') : String(v ?? '').trim();
const digits = v => String(v || '').replace(/\D/g, '');

// Patient / prescription lines saved with the bill (finalize_sale_v3).
const patientLines = (i, S = cachedSettings()) => S.invoice.show_patient === false ? [] : [
  i.patient_name ? `Patient: ${i.patient_name}${i.patient_phone ? ' (' + i.patient_phone + ')' : ''}` : (i.patient_phone ? `Patient phone: ${i.patient_phone}` : ''),
  i.patient_address ? `Address: ${i.patient_address}` : '',
  i.doctor_name ? `Doctor: ${i.doctor_name}` : '',
  i.diagnosis ? `Diagnosis: ${i.diagnosis}` : ''
].filter(Boolean);
const gstLabel = d => (d.items || []).some(x => x.price_includes_tax === false) ? 'GST' : 'GST included';
const defFmt = () => cachedSettings().invoice.default_format === 'a4' ? 'a4' : 'thermal';
const extras = (S = cachedSettings()) => {
  const out = [];
  if (S.invoice.show_upi && S.payments.upi_id) out.push(`Pay by UPI: ${S.payments.upi_id}${S.payments.upi_name ? ' (' + S.payments.upi_name + ')' : ''}`);
  if (S.invoice.terms) out.push(S.invoice.terms);
  return out;
};

// ---------------------------------------------------------------- shared print pieces
// Thermal: bold Arial, pure black, dashed rules. A4: regular weight.
export const PRINT_CSS = `<style>
.ppb{width:72mm;margin:0 auto;padding:1.5mm 1mm;font:700 12.5px/1.38 Arial,Helvetica,sans-serif;color:#000;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;text-rendering:geometricPrecision}
.ppb *{color:#000!important;box-sizing:border-box}
.ppb hr{border:0;border-top:1.6px dashed #000;margin:5px 0;height:0}
.ppb .c{text-align:center}.ppb .r{display:flex;justify-content:space-between;gap:6px}.ppb .r>span:last-child{text-align:right;white-space:nowrap}
.ppb .nm{font-size:13.5px;font-weight:800}.ppb .sm{font-size:11.5px;font-weight:700}
.ppb .ttl{font-size:14.5px;font-weight:900;letter-spacing:.6px;margin:2px 0}
.ppb .shop{font-size:16px;font-weight:900}
.ppb .tot{font-size:17px;font-weight:900}
.ppb .lg{display:block;margin:0 auto 4px;max-width:62mm;max-height:19mm;height:auto}
.ppb .qr{margin:6px auto 2px;width:30mm}.ppb .qr svg{display:block;width:30mm;height:30mm}
.ppb .thx{font-size:13.5px;font-weight:900;margin-top:6px}
.ppb .soc{font-size:12px;font-weight:800;margin-top:3px;line-height:1.35;word-break:break-word}
.ppb .it{margin:3px 0}.ppb .cut{border-top:2px dashed #000;margin:10px 0 8px;text-align:center;font-size:11px}
.ppb table{width:100%;border-collapse:collapse}.ppb td,.ppb th{padding:2px 1px;vertical-align:top;text-align:left;font-size:11.5px}
.ppb th{border-bottom:1.6px solid #000}.ppb td.n,.ppb th.n{text-align:right}
.ppa{width:190mm;font:13px/1.45 Arial,Helvetica,sans-serif;color:#000;background:#fff;padding:2mm}
.ppa hr{border:0;border-top:1px solid #000;margin:6px 0}.ppa .c{text-align:center}.ppa .r{display:flex;justify-content:space-between;gap:8px}
.ppa .lg{display:block;margin:0 auto 4px;max-height:56px;max-width:220px}.ppa .shop{font-size:20px;font-weight:800}.ppa .ttl{font-size:16px;font-weight:800;letter-spacing:.5px}
.ppa .tot{font-size:16px;font-weight:800}.ppa .qr{width:28mm;margin:6px auto 2px}.ppa .qr svg{display:block;width:28mm;height:28mm}.ppa .thx{font-weight:700;margin-top:8px}.ppa .soc{font-size:12px;font-weight:600;margin-top:3px}
.ppa table{width:100%;border-collapse:collapse}.ppa th{border-bottom:1px solid #000;text-align:left}.ppa td.n,.ppa th.n{text-align:right}
</style>`;

// QR as crisp SVG squares (no network needed).
export function qrSvg(text) {
  if (!text) return '';
  try {
    const q = qrcode(0, 'M'); q.addData(String(text), 'Byte'); q.make();
    const n = q.getModuleCount(), m = 2; let p = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) p += `M${x + m} ${y + m}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${p}" fill="#000"/></svg>`;
  } catch { return ''; }
}
// What the QR on the bill opens (Settings → Print & Invoice → QR code).
export function qrFor(shop = {}, S = cachedSettings(), amount = null, ref = '') {
  const iv = S.invoice || {}, mode = iv.qr_mode || 'whatsapp';
  let text = '';
  if (mode === 'upi' && S.payments.upi_id) {
    text = `upi://pay?pa=${encodeURIComponent(S.payments.upi_id)}&pn=${encodeURIComponent(S.payments.upi_name || shop.name || 'Pallikkal Pharmacy')}&cu=INR${amount > 0 ? `&am=${(+amount).toFixed(2)}` : ''}${ref ? `&tn=${encodeURIComponent('Bill ' + ref)}` : ''}`;
  } else if (mode === 'link' && String(iv.qr_link || '').trim()) text = String(iv.qr_link).trim();
  else if (mode === 'whatsapp') {
    let d = digits(iv.qr_phone || shop.phone); if (d.length === 10) d = '91' + d;
    if (d.length >= 11) text = `https://wa.me/${d}`;
  }
  return text ? { text, caption: String(iv.qr_caption || '').trim() || QR_CAPTION[mode] || '' } : null;
}
export function logoSrc(S = cachedSettings(), th = true) {
  if (S.general.invoice_logo === false) return '';
  const up = S.branding.logo_url && /^(https?:|data:)/.test(S.branding.logo_url) ? S.branding.logo_url : '';
  return up || (th ? LOGO_PRINT : LOGO_COLOR);
}
// Header: logo, pharmacy name, address, phone, e-mail, GSTIN, drug licence, document title.
export function shopHeader(shop = {}, S = cachedSettings(), th = true, title = '') {
  const lg = logoSrc(S, th), dl = licText(shop.drug_licence), uploaded = lg && lg !== LOGO_PRINT && lg !== LOGO_COLOR;
  const addr = [shop.address, shop.city, shop.pincode].filter(Boolean).filter((x, k, a) => !(k > 0 && String(a[0]).includes(String(x)))).join(', ');
  return `<div class="c">${lg ? `<img class="lg" src="${e(lg)}" alt="${e(shop.name || 'Pallikkal Pharmacy')}"${uploaded && th ? ' style="filter:grayscale(1) contrast(1.6)"' : ''}>` : ''}
    ${!lg || uploaded ? `<div class="shop">${e(shop.name || 'PALLIKKAL PHARMACY')}</div>` : ''}
    ${addr ? `<div>${e(addr)}</div>` : ''}${shop.phone ? `<div>Ph: ${e(shop.phone)}</div>` : ''}${shop.email ? `<div class="sm">${e(shop.email)}</div>` : ''}
    ${shop.gstin && S.invoice.show_gstin !== false ? `<div>GSTIN: ${e(shop.gstin)}</div>` : ''}${dl && S.invoice.show_drug_licence !== false ? `<div>D.L. No: ${e(dl)}</div>` : ''}
    ${title ? `<div class="ttl">${title}</div>` : ''}</div><hr>`;
}
// Instagram ID and website printed in the footer (Settings → Print & Invoice).
export const igHandle = v => String(v || '').trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@+/, '');
export const webText = v => String(v || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
export function socialLines(S = cachedSettings()) {
  const iv = S.invoice || {}, ig = igHandle(iv.instagram), w = webText(iv.website), out = [];
  if (ig) out.push(`Instagram: @${ig}`);
  if (w) out.push(`Website: ${w}`);
  return out;
}
// Footer: thank-you note, Instagram / website and QR code.
export function shopFooter(shop = {}, S = cachedSettings(), qr = null, { thanks = true } = {}) {
  const t = String(shop.footer_note || '').trim() || THANKS_DEFAULT;
  const soc = socialLines(S);
  return `${thanks ? `<div class="c thx">${e(t)}</div>` : ''}${soc.length ? `<div class="c soc">${soc.map(x => `<div>${e(x)}</div>`).join('')}</div>` : ''}${qr ? `<div class="c"><div class="qr">${qrSvg(qr.text)}</div>${qr.caption ? `<div class="sm">${e(qr.caption)}</div>` : ''}</div>` : ''}`;
}
const wrap = (th, inner) => `${PRINT_CSS}<div class="${th ? 'ppb' : 'ppa'}" style="${th ? 'width:72mm' : 'width:190mm'}">${inner}</div>`;

// ---------------------------------------------------------------- sales bill
function billBody(d, th, S, compact = false) {
  const s = d.shop || {}, i = d.invoice, c = d.customer;
  const cancelled = i.status && i.status !== 'final';
  const title = cancelled ? '*** CANCELLED BILL ***' : (s.gstin && S.invoice.show_gstin !== false ? 'TAX INVOICE' : 'INVOICE');
  const info = `<div class="r"><span>Bill No: <b>${e(i.invoice_no)}</b></span></div>
    <div>Date: ${e(`${fmtDateWith(i.created_at, S.general.date_format)}, ${fmtTimeWith(i.created_at, S.general.time_format)}`)}</div>
    <div>Customer: ${c ? e(c.name) + (c.phone ? ' (' + e(c.phone) + ')' : '') : 'Walk-in'}</div>${patientLines(i, S).map(l => `<div>${e(l)}</div>`).join('')}<hr>`;
  const qtyTotal = (d.items || []).reduce((a, x) => a + (+x.qty || 0), 0);
  const items = th
    ? `<div class="r sm"><span>Item · Qty x MRP</span><span>Amount</span></div><hr>` + d.items.map((x, k) => `<div class="it"><div class="nm">${k + 1}. ${e(x.name)} ${e(x.strength || '')}</div>
        <div class="sm">Batch ${e(x.batch_no)} · Exp ${e(String(x.expiry || '').slice(5, 7) + '/' + String(x.expiry || '').slice(2, 4))}${+x.tax_rate ? ` · GST ${+x.tax_rate}%` : ''}</div>
        <div class="r"><span>${x.qty} x ${R(x.unit_price)}${+x.discount_pct > 0 ? ` (-${+x.discount_pct}%)` : ''}${x.price_includes_tax === false ? ` +GST` : ''}</span><span>${R(x.line_total)}</span></div></div>`).join('')
    : `<table><tr><th>#</th><th>Item</th><th>Batch</th><th>Exp</th><th class="n">Qty</th><th class="n">MRP</th><th class="n">Disc%</th><th class="n">GST%</th><th class="n">Amount</th></tr>${d.items.map((x, k) => `<tr><td>${k + 1}</td><td>${e(x.name)} ${e(x.strength || '')}</td><td>${e(x.batch_no)}</td><td>${e(String(x.expiry).slice(0, 7))}</td><td class="n">${x.qty}</td><td class="n">${R(x.unit_price)}</td><td class="n">${+x.discount_pct || 0}</td><td class="n">${x.tax_rate}${x.price_includes_tax === false ? '+' : ''}</td><td class="n">${R(x.line_total)}</td></tr>`).join('')}</table>`;
  const row = (a, b, cls = '') => `<div class="r ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const tot = `<hr>${row(`Items: ${d.items.length}`, `Qty: ${qtyTotal}`, 'sm')}${+i.line_discount > 0 ? row('You saved', '₹' + R(i.line_discount)) : ''}${row('Subtotal', R(i.subtotal))}${+i.discount > 0 ? row('Bill discount', '-' + R(i.discount)) : ''}${row(gstLabel(d), R(i.tax))}${row('NET TOTAL', '₹' + R(i.total), 'tot')}<hr>
    ${(d.payments || []).map(p => row('Paid by ' + (PM[p.method] || e(p.method)), R(p.amount))).join('')}
    ${(d.tax_summary || []).length ? `<div class="sm" style="margin-top:4px">${d.tax_summary.map(t => `GST ${t.rate}%: taxable ${R(t.taxable)}, tax ${R(t.tax)}`).join('<br>')}</div>` : ''}
    ${extras(S).filter(x => !compact || x !== S.invoice.terms).map(x => `<div class="sm" style="margin-top:4px">${e(x)}</div>`).join('')}
    ${!th && S.invoice.signature_line ? '<div style="margin-top:36px;text-align:right">Authorised signatory<br>________________________</div>' : ''}<hr>`;
  if (compact) return `${cancelled ? `<div class="c ttl">${title}</div>` : ''}${info}${items}${tot}`;
  return shopHeader(s, S, th, title) + info + items + tot + shopFooter(s, S, cancelled ? null : qrFor(s, S, i.total, i.invoice_no));
}
// S: settings to use (Settings → Print & Invoice passes unsaved values for its live preview).
export function invoiceHTML(d, fmt = defFmt(), S = cachedSettings()) {
  const th = fmt === 'thermal';
  return wrap(th, billBody(d, th, S));
}

// ---------------------------------------------------------------- printing (hidden frame; waits for the logo)
// v100.6 · FAST PRINTING. The print page is built in a hidden frame ahead of time (as soon as a bill is shown) so that the
// Print button only has to open the printer window. Without a ready frame it prints as soon as the page and its images are
// there — no fixed waiting any more (it used to wait 150 ms, and up to 2.5 s for the logo).
export function prepareDoc(html, title, fmt = 'thermal') {
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; f.tabIndex = -1; document.body.appendChild(f);
  const doc = f.contentDocument; doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${e(title)}</title><style>@page{size:${fmt === 'thermal' ? '80mm auto' : 'A4'};margin:${fmt === 'thermal' ? '2mm 3mm' : '12mm'}}html,body{margin:0;background:#fff}</style></head><body>${html}</body></html>`); doc.close();
  const imgs = [...doc.images];
  const ready = Promise.race([Promise.all(imgs.map(im => im.complete ? 1 : (im.decode ? im.decode().catch(() => 1) : new Promise(r => { im.onload = im.onerror = r; })))), new Promise(r => setTimeout(r, 700))]);
  let gone = false;
  const discard = () => { if (!gone) { gone = true; f.remove(); } };
  const print = () => {
    if (gone) return false;
    const back = document.activeElement;
    return ready.then(() => new Promise(go => {
      let fired = false;
      const fire = () => {
        if (fired) return; fired = true;
        try { f.contentWindow.focus(); f.contentWindow.print(); } catch { /* ignore */ }
        // print() returns when the print window closes: give the keyboard back to the page (v98 — shortcuts keep working)
        setTimeout(() => { try { window.focus(); if (back && back !== document.body && back.isConnected) back.focus({ preventScroll: true }); else f.blur(); } catch { /* ignore */ } go(true); }, 0);
      };
      try { f.contentWindow.requestAnimationFrame(fire); } catch { /* ignore */ }
      setTimeout(fire, 40);   // if the browser does not draw frames (hidden tab), do not wait
    }));
  };
  setTimeout(discard, 10 * 60000);
  return { print, discard };
}
export function printDoc(html, title, fmt = 'thermal') {
  const p = prepareDoc(html, title, fmt);
  p.print().then(() => setTimeout(p.discard, 60000));
}
export function printInvoice(d, fmt = defFmt()) { printDoc(invoiceHTML(d, fmt), d.invoice.invoice_no, fmt); }
export function printHTML(html, title, fmt = 'thermal') { printDoc(html, title, fmt); }

// ---------------------------------------------------------------- PDF (text, bold on thermal)
// jsPDF's built-in fonts have no rupee glyph, so the PDF uses "Rs.".
async function imgData(url) {
  try {
    const b = await (await fetch(url)).blob();
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
    const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = data; });
    return { data, ratio: im.naturalHeight / im.naturalWidth };
  } catch { return null; }
}
export function buildPdf(JsPDF, d, fmt, assets = {}) {
  const th = fmt === 'thermal', W = th ? 80 : 210, M = th ? 4 : 14, X2 = W - M, s = d.shop || {}, i = d.invoice, c = d.customer, S = cachedSettings();
  const run = doc => {
    let y = M + 3;
    const T = (txt, x, o = {}) => { doc.setFont('helvetica', o.b || th ? 'bold' : 'normal'); doc.setFontSize(o.s || (th ? 8.8 : 10)); doc.text(String(txt), x, y, { align: o.a || 'left' }); };
    const nl = (h = th ? 3.9 : 5) => { y += h; }, rule = () => { doc.setLineWidth(th ? 0.35 : 0.2); doc.line(M, y - 2, X2, y - 2); nl(2); };
    const wrapT = (txt, w, o = {}) => { doc.setFont('helvetica', o.b || th ? 'bold' : 'normal'); for (const l of doc.setFontSize(o.s || (th ? 8.8 : 10)).splitTextToSize(String(txt), w)) { T(l, o.a === 'center' ? W / 2 : M, o); nl(); } };
    const pair = (a, b, o = {}) => { T(a, M, o); T(b, X2, { ...o, a: 'right' }); nl(); };
    if (assets.logo) { const lw = th ? 56 : 70, lh = lw * assets.logo.ratio; doc.addImage(assets.logo.data, 'PNG', (W - lw) / 2, y - 3, lw, lh); y += lh + 2; }
    else wrapT(s.name || 'PALLIKKAL PHARMACY', W - 2 * M, { a: 'center', b: 1, s: th ? 12 : 16 });
    const addr = [s.address, s.city, s.pincode].filter(Boolean).join(', ');
    if (addr) wrapT(addr, W - 2 * M, { a: 'center' }); if (s.phone) wrapT('Ph: ' + s.phone, W, { a: 'center' });
    if (s.gstin && S.invoice.show_gstin !== false) wrapT('GSTIN: ' + s.gstin, W, { a: 'center' });
    const dl = licText(s.drug_licence); if (dl && S.invoice.show_drug_licence !== false) wrapT('D.L. No: ' + dl, W - 2 * M, { a: 'center' });
    wrapT(s.gstin ? 'TAX INVOICE' : 'INVOICE', W, { a: 'center', b: 1, s: th ? 10 : 12 });
    rule(); T('Bill No: ' + i.invoice_no, M, { b: 1 }); nl(); T('Date: ' + when(i.created_at), M); nl(); T('Customer: ' + (c ? `${c.name} (${c.phone})` : 'Walk-in'), M); nl(); for (const l of patientLines(i)) wrapT(l, W - 2 * M); rule();
    if (th) for (const x of d.items) {
      wrapT(`${x.name} ${x.strength || ''}`, W - 2 * M, { b: 1, s: 9.4 }); T(`Batch ${x.batch_no}  Exp ${String(x.expiry).slice(0, 7)}`, M, { s: 7.8 }); nl(3.4);
      pair(`${x.qty} x ${R(x.unit_price)}${+x.discount_pct > 0 ? ` (-${+x.discount_pct}%)` : ''}`, R(x.line_total));
    } else {
      const H = ['Item', 'Batch', 'Exp', 'Qty', 'Rate', 'GST%', 'Amount'], cx = [M, 92, 122, 146, 164, 178, X2], al = ['left', 'left', 'left', 'right', 'right', 'right', 'right'];
      H.forEach((h, k) => T(h, cx[k], { b: 1, a: al[k] })); nl(); rule();
      for (const x of d.items) {
        if (y > 270) { doc.addPage(); y = M + 3; }
        const nm = doc.splitTextToSize(`${x.name} ${x.strength || ''}`, 74), y0 = y;
        [x.batch_no, String(x.expiry).slice(0, 7), x.qty, R(x.unit_price), x.tax_rate, R(x.line_total)].forEach((v, k) => T(v, cx[k + 1], { a: al[k + 1] }));
        nm.forEach(l => { T(l, M); nl(); }); y = Math.max(y, y0 + 5);
      }
    }
    wrapT('Amounts in INR', W - 2 * M, { a: 'right', s: th ? 7.5 : 9 }); rule(); pair('Subtotal', R(i.subtotal)); if (+i.discount > 0) pair('Discount', '-' + R(i.discount)); if (+i.line_discount > 0) pair('You saved', R(i.line_discount)); pair(gstLabel(d), R(i.tax));
    pair('NET TOTAL', 'Rs. ' + R(i.total), { b: 1, s: th ? 11 : 13 }); rule();
    for (const p of d.payments) pair('Paid by ' + (PM[p.method] || p.method), R(p.amount));
    nl(1); for (const t of d.tax_summary) { T(`GST ${t.rate}%: taxable ${R(t.taxable)}, tax ${R(t.tax)}`, M, { s: th ? 7.8 : 9 }); nl(); }
    for (const x of extras()) wrapT(x, W - 2 * M, { s: th ? 7.8 : 9 });
    nl(2); wrapT(String(s.footer_note || '').trim() || THANKS_DEFAULT, W - 2 * M, { a: 'center', b: 1, s: th ? 9.4 : 11 });
    for (const x of socialLines(S)) wrapT(x, W - 2 * M, { a: 'center', b: 1, s: th ? 8.4 : 9.5 });
    const qr = qrFor(s, S, i.total, i.invoice_no);
    if (qr) {
      try {
        const q = qrcode(0, 'M'); q.addData(qr.text, 'Byte'); q.make(); const n = q.getModuleCount(), size = th ? 26 : 30, cell = size / n, x0 = (W - size) / 2;
        doc.setFillColor(0, 0, 0); for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) doc.rect(x0 + k * cell, y + r * cell, cell, cell, 'F');
        y += size + 4; if (qr.caption) wrapT(qr.caption, W - 2 * M, { a: 'center', s: th ? 8 : 9 });
      } catch { /* no QR */ }
    }
    return y;
  };
  if (th) { const h = run(new JsPDF({ unit: 'mm', format: [W, 3000] })); const doc = new JsPDF({ unit: 'mm', format: [W, Math.max(h + 4, 60)] }); run(doc); return doc; }
  const doc = new JsPDF({ unit: 'mm', format: 'a4' }); run(doc); return doc;
}
export async function downloadPDF(d, fmt = defFmt()) {
  const { jsPDF } = await import('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/+esm');
  const lg = logoSrc(cachedSettings(), fmt === 'thermal');
  buildPdf(jsPDF, d, fmt, { logo: lg ? await imgData(lg) : null }).save(`${d.invoice.invoice_no}-${fmt}.pdf`);
}
export function showInvoice(d, onClose, extra = {}) {
  const dlg = document.createElement('dialog');
  const canWa = typeof extra.whatsapp === 'function' && !!String(d.customer?.phone || d.invoice?.patient_phone || '').replace(/\D/g, '');
  dlg.innerHTML = `<div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:.5rem"><select id="fm"><option value="thermal">Thermal 80mm</option><option value="a4"${defFmt() === 'a4' ? ' selected' : ''}>A4</option></select>
  <button id="pr">Print</button><button id="pd" class="sec">Download PDF</button>${canWa ? '<button id="wa" class="sec inv-wa" style="background:#12a01b;color:#fff;border-color:#12a01b">Send on WhatsApp</button>' : ''}<button id="cl" class="sec">Close</button>
  ${canWa ? `<span id="was" role="status" style="font-size:.85rem;color:#0f7a16">${e(extra.status || '')}</span>` : ''}</div><div id="pv" style="overflow:auto;max-height:72vh;background:#fff"></div>`;
  document.body.appendChild(dlg); const q = s => dlg.querySelector(s), fmt = () => q('#fm').value;
  // the print page is prepared while the bill is on screen, so Print starts the printer at once (v100.6)
  let warm = null;
  const prepare = () => { warm?.discard(); const f = fmt(); warm = prepareDoc(invoiceHTML(d, f), d.invoice.invoice_no, f); };
  const draw = () => { q('#pv').innerHTML = invoiceHTML(d, fmt()); prepare(); };
  const doPrint = () => { const p = warm; if (!p) return printInvoice(d, fmt()); p.print().then(() => { p.discard(); if (dlg.isConnected) prepare(); }); };
  q('#fm').onchange = draw; q('#pr').onclick = doPrint; q('#pd').onclick = () => downloadPDF(d, fmt());
  if (canWa) q('#wa').onclick = () => extra.whatsapp(d, m => { q('#was').textContent = m; });
  q('#cl').onclick = () => { warm?.discard(); dlg.close(); dlg.remove(); onClose?.(); }; draw(); dlg.showModal();
  if (extra.autoPrint) doPrint();   // v98: Ctrl + P in billing = save and print
}

// ---------------------------------------------------------------- return bills
// d = return_detail(): { kind: 'sales'|'purchase', shop, note, items, customer | distributor, invoice_no, invoice_date }
// note.reason_label: reason text prepared by the Returns page.
const REFUND = { cash: 'Cash', upi: 'UPI', card: 'Card', reduce_dues: 'Adjusted against dues', credit: 'Adjusted against dues' };
export function returnBillHTML(d, fmt = 'thermal', S = cachedSettings()) {
  const th = fmt === 'thermal', s = d.shop || {}, n = d.note || {}, sales = d.kind !== 'purchase';
  const title = sales ? 'SALES RETURN BILL' : 'PURCHASE RETURN BILL', sub = sales ? 'Credit note' : 'Debit note';
  const rate = x => +x.unit_price > 0 ? +x.unit_price : (+x.qty ? (+x.line_total || 0) / +x.qty : 0);
  const ds = d.distributor || {}, c = d.customer;
  const party = sales
    ? `<div>Customer: ${c ? e(c.name) + (c.phone ? ' (' + e(c.phone) + ')' : '') : 'Walk-in'}</div>`
    : `<div>To: <b>${e(ds.name || '')}</b></div>${ds.address ? `<div class="sm">${e(ds.address)}</div>` : ''}${ds.phone ? `<div class="sm">Ph: ${e(ds.phone)}</div>` : ''}${ds.gstin ? `<div class="sm">GSTIN: ${e(ds.gstin)}</div>` : ''}${ds.drug_licence ? `<div class="sm">D.L. No: ${e(licText(ds.drug_licence))}</div>` : ''}`;
  const info = `<div>Return No: <b>${e(n.return_no || '')}</b> <span class="sm">(${sub})</span></div><div>Date: ${e(when(n.created_at))}</div>
    <div>${sales ? 'Against bill' : 'Against supplier invoice'}: <b>${e(d.invoice_no || '—')}</b>${d.invoice_date ? ` <span class="sm">dated ${e(fmtDateWith(d.invoice_date, S.general.date_format))}</span>` : ''}</div>
    ${party}${n.reason_label || n.reason ? `<div>Reason: ${e(n.reason_label || n.reason)}</div>` : ''}<hr>`;
  const items = d.items || [];
  const lines = th
    ? `<div class="r sm"><span>Item · Qty x Rate</span><span>Amount</span></div><hr>` + items.map((x, k) => `<div class="it"><div class="nm">${k + 1}. ${e(x.name)} ${e(x.strength || '')}</div>
        <div class="sm">${x.batch_no ? `Batch ${e(x.batch_no)}` : ''}${x.expiry ? ` · Exp ${e(String(x.expiry).slice(0, 7))}` : ''}${sales && x.disposition ? ` · ${x.disposition === 'damaged' ? 'Damaged' : 'Back to stock'}` : ''}</div>
        <div class="r"><span>${+x.qty} x ${R(rate(x))}</span><span>${R(x.line_total)}</span></div></div>`).join('')
    : `<table><tr><th>#</th><th>Medicine</th><th>Batch</th><th>Expiry</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr>${items.map((x, k) => `<tr><td>${k + 1}</td><td>${e(x.name)} ${e(x.strength || '')}</td><td>${e(x.batch_no || '')}</td><td>${e(String(x.expiry || '').slice(0, 7))}</td><td class="n">${+x.qty}</td><td class="n">${R(rate(x))}</td><td class="n">${R(x.line_total)}</td></tr>`).join('')}</table>`;
  const qty = items.reduce((a, x) => a + (+x.qty || 0), 0);
  const row = (a, b, cls = '') => `<div class="r ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const tot = `<hr>${row(`Items: ${items.length}`, `Qty: ${qty}`, 'sm')}${+n.tax ? row('GST included', R(n.tax)) : ''}${row(sales ? 'REFUND TOTAL' : 'RETURN VALUE', '₹' + R(n.total), 'tot')}
    ${sales && n.refund_method ? row(n.refund_type === 'exchange' ? 'Exchange value' : 'Refund by', e(REFUND[n.refund_method] || n.refund_method)) : ''}
    ${!sales ? '<div class="sm" style="margin-top:3px">Value credited against this distributor (payables).</div>' : ''}<hr>
    <div class="r sm" style="margin-top:${th ? 18 : 30}px"><span>${sales ? 'Customer' : 'Received by (distributor)'}<br>__________________</span><span>For ${e(s.name || 'Pallikkal Pharmacy')}<br>__________________</span></div>`;
  return wrap(th, shopHeader(s, S, th, title) + info + lines + tot + (sales ? shopFooter(s, S, null) : ''));
}
export function showReturnBill(d, { auto = false } = {}) {
  const dlg = document.createElement('dialog'), title = d.kind === 'purchase' ? 'Purchase return bill' : 'Sales return bill';
  dlg.className = 'pp-print-dlg';
  dlg.innerHTML = `<div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:.5rem"><b style="margin-right:auto">${title} ${e(d.note?.return_no || '')}</b>
    <select id="rfm" aria-label="Paper"><option value="thermal">Thermal 80mm</option><option value="a4"${defFmt() === 'a4' ? ' selected' : ''}>A4</option></select>
    <button id="rpr">Print</button><button id="rcl" class="sec">Close</button></div><div id="rpv" style="overflow:auto;max-height:72vh;background:#fff"></div>`;
  document.body.appendChild(dlg);
  const q = s => dlg.querySelector(s), fmt = () => q('#rfm').value, draw = () => { q('#rpv').innerHTML = returnBillHTML(d, fmt()); };
  q('#rfm').onchange = draw; q('#rpr').onclick = () => printDoc(returnBillHTML(d, fmt()), d.note?.return_no || title, fmt());
  q('#rcl').onclick = () => { dlg.close(); dlg.remove(); }; draw(); dlg.showModal();
  if (auto) q('#rpr').focus();
  return dlg;
}
// Older names kept for pages that still use them.
export const creditNoteHTML = d => returnBillHTML({ ...d, kind: 'sales' }, 'thermal');
export const showCreditNote = d => showReturnBill({ ...d, kind: 'sales' });

// ---------------------------------------------------------------- all bills of a day (80 mm roll)
// layout 'full': every bill in full, one after another, with a cut line between bills.
// layout 'list': one line per bill. summary (admins): bill count and totals by payment method.
export function dayBillsHTML(bills, { date, layout = 'full', summary = false, fmt = 'thermal', S = cachedSettings() } = {}) {
  const th = fmt === 'thermal', shop = bills[0]?.shop || {};
  const day = fmtDateWith(date, S.general.date_format);
  const live = bills.filter(b => !b.invoice.status || b.invoice.status === 'final');
  const pay = {}; let total = 0, items = 0;
  for (const b of live) { total += +b.invoice.total || 0; items += (b.items || []).length; for (const p of b.payments || []) pay[p.method] = (pay[p.method] || 0) + (+p.amount || 0); }
  const row = (a, b, cls = '') => `<div class="r ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const sum = summary ? `<div class="ttl c">DAY SUMMARY</div>${row('Bills', live.length)}${row('Items sold', items)}${Object.entries(pay).map(([m, v]) => row(PM[m] || e(m), R(v))).join('')}${row('TOTAL SALES', '₹' + R(total), 'tot')}<hr>` : '';
  const head = `${shopHeader(shop, S, th, 'ALL BILLS')}<div class="c"><b>${e(day)}</b> · ${live.length} bill${live.length === 1 ? '' : 's'}</div><div class="c sm">Printed ${e(when(new Date().toISOString()))}</div><hr>`;
  if (!bills.length) return wrap(th, head + '<div class="c">No bills on this day.</div>');
  if (layout === 'list') {
    const body = `<table><tr><th>#</th><th>Bill No · Time</th><th>Customer</th><th class="n">Amount</th></tr>${bills.map((b, k) => {
      const i = b.invoice, cust = b.customer?.name || i.patient_name || 'Walk-in', m = (b.payments || []).map(p => PM[p.method] || p.method).join('+');
      return `<tr><td>${k + 1}</td><td><b>No. ${e(String(i.invoice_no).slice(-4))}</b><br><span class="sm">${e(fmtTimeWith(i.created_at, S.general.time_format))}</span>${i.status && i.status !== 'final' ? '<br>CANCELLED' : ''}</td><td>${e(cust)}<br><span class="sm">${(b.items || []).length} item(s) · ${e(m)}</span></td><td class="n">${R(i.total)}</td></tr>`;
    }).join('')}</table><hr>`;
    return wrap(th, head + body + sum);
  }
  const body = bills.map((b, k) => `<div class="c sm" style="margin:${k ? 8 : 2}px 0 4px">====== BILL ${k + 1} OF ${bills.length} ======</div>${billBody(b, th, S, true)}`).join('');
  return wrap(th, head + body + sum + `<div class="c sm">End of bills · ${e(day)}</div>`);
}

// ---------------------------------------------------------------- v98: all bills of a day as one A4 PDF (text, small file)
// layout 'full' = every bill with its items, one after another; 'list' = one line per bill. jsPDF fonts have no ₹ → "Rs.".
// profit (v99.8, admin only, PDF only): day_bills_profit() result { bills: { <invoice id>: { cost, profit, margin, unknown_lines } } }
export function dayBillsPdf(JsPDF, bills, { date, layout = 'full', summary = false, profit = null, logo = null, S = cachedSettings() } = {}) {
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 12, X2 = W - M, BOT = H - 14;
  const shop = bills[0]?.shop || {}, day = fmtDateWith(date, S.general.date_format);
  const live = bills.filter(b => !b.invoice.status || b.invoice.status === 'final');
  let y = M;
  const font = (b, sz) => { doc.setFont('helvetica', b ? 'bold' : 'normal'); doc.setFontSize(sz); };
  const T = (txt, x, o = {}) => { font(o.b, o.s || 9); doc.setTextColor(...(o.c || [0, 0, 0])); doc.text(String(txt ?? ''), x, y, { align: o.a || 'left' }); doc.setTextColor(0, 0, 0); };
  const line = (w = 0.2, c = [0, 0, 0]) => { doc.setDrawColor(...c); doc.setLineWidth(w); doc.line(M, y, X2, y); doc.setDrawColor(0, 0, 0); };
  const pageHead = () => {
    font(1, 8); doc.setTextColor(90, 90, 90);
    doc.text(`${shop.name || 'PALLIKKAL PHARMACY'} · All bills · ${day}`, M, 8); doc.setTextColor(0, 0, 0);
    y = 14;
  };
  const need = h => { if (y + h > BOT) { doc.addPage(); pageHead(); return true; } return false; };
  // header on page 1
  if (logo) { const lw = 60, lh = lw * logo.ratio; doc.addImage(logo.data, 'PNG', (W - lw) / 2, y, lw, lh); y += lh + 5; }
  else { y += 5; T(shop.name || 'PALLIKKAL PHARMACY', W / 2, { a: 'center', b: 1, s: 16 }); y += 6; }
  const addr = [shop.address, shop.city, shop.pincode].filter(Boolean).join(', ');
  if (addr) { T(addr, W / 2, { a: 'center', s: 9 }); y += 4.5; }
  const contact = [shop.phone ? 'Ph: ' + shop.phone : '', shop.gstin && S.invoice.show_gstin !== false ? 'GSTIN: ' + shop.gstin : ''].filter(Boolean).join('   ');
  if (contact) { T(contact, W / 2, { a: 'center', s: 9 }); y += 4.5; }
  y += 2; T(layout === 'list' ? 'ALL BILLS — LIST' : 'ALL BILLS', W / 2, { a: 'center', b: 1, s: 13 }); y += 5.5;
  T(`${day}  ·  ${live.length} bill${live.length === 1 ? '' : 's'}${bills.length !== live.length ? ` (+${bills.length - live.length} cancelled)` : ''}  ·  Printed ${when(new Date().toISOString())}`, W / 2, { a: 'center', s: 9 }); y += 3.5;
  line(0.4); y += 5;
  if (!bills.length) { T('No bills on this day.', W / 2, { a: 'center', s: 11 }); }
  const payText = b => (b.payments || []).map(p => `${PM[p.method] || p.method} ${R(p.amount)}`).join(' + ') || ((+b.invoice.total || 0) > 0 ? 'Credit (due)' : '—');
  const pf = b => profit?.bills?.[b.invoice.id] || null;
  const pfText = b => { const x = pf(b); if (!x) return '—'; return `${R(x.profit)}${x.unknown_lines ? '*' : ''}`; };
  const pfColor = b => { const x = pf(b); return !x ? [110, 110, 110] : +x.profit < 0 ? [176, 35, 24] : [18, 110, 50]; };
  let pfStar = false;
  const custText = b => b.customer?.name ? `${b.customer.name}${b.customer.phone ? ' (' + b.customer.phone + ')' : ''}` : (b.invoice.patient_name || 'Walk-in');
  if (bills.length && layout === 'list') {
    const cx = profit ? [M, M + 9, M + 40, M + 60, M + 114, X2 - 24, X2] : [M, M + 9, M + 40, M + 60, M + 128, X2];
    const al = profit ? ['left', 'left', 'left', 'left', 'left', 'right', 'right'] : ['left', 'left', 'left', 'left', 'left', 'right'];
    const hd = ['#', 'Bill No', 'Time', 'Customer · Items', 'Payment', 'Amount (Rs.)'].concat(profit ? ['Profit (Rs.)'] : []);
    const head = () => { doc.setFillColor(238, 242, 240); doc.rect(M, y - 4, X2 - M, 6, 'F'); hd.forEach((h, k) => T(h, cx[k], { b: 1, a: al[k], s: 8.5 })); y += 5; };
    head();
    bills.forEach((b, k) => {
      const i = b.invoice, cancelled = i.status && i.status !== 'final';
      font(0, 8.5);
      const cust = doc.splitTextToSize(`${custText(b)} · ${(b.items || []).length} item(s)`, profit ? 52 : 66), pay = doc.splitTextToSize(payText(b), profit ? 32 : 38);
      const h = Math.max(cust.length, pay.length) * 4 + 1.5;
      if (need(h)) head();
      const c = cancelled ? [160, 160, 160] : [0, 0, 0];
      T(k + 1, cx[0], { s: 8.5, c }); T(i.invoice_no, cx[1], { s: 8.5, b: 1, c }); T(fmtTimeWith(i.created_at, S.general.time_format), cx[2], { s: 8.5, c });
      const y0 = y; cust.forEach((l, n) => { y = y0 + n * 4; T(l, cx[3], { s: 8.5, c }); }); pay.forEach((l, n) => { y = y0 + n * 4; T(l, cx[4], { s: 8.5, c }); });
      y = y0; T(cancelled ? 'CANCELLED' : R(i.total), cx[5], { a: 'right', b: 1, s: 8.5, c });
      if (profit && !cancelled) { T(pfText(b), cx[6], { a: 'right', b: 1, s: 8.5, c: pfColor(b) }); if (pf(b)?.unknown_lines) pfStar = true; }
      y = y0 + h - 2.5; line(0.1, [200, 200, 200]); y += 4;
    });
  } else if (bills.length) {
    bills.forEach((b, k) => {
      const i = b.invoice, items = b.items || [], cancelled = i.status && i.status !== 'final';
      need(26);
      doc.setFillColor(...(cancelled ? [245, 235, 235] : [236, 244, 239])); doc.rect(M, y - 4.2, X2 - M, 7, 'F');
      T(`${k + 1}.  Bill ${i.invoice_no}`, M + 1.5, { b: 1, s: 10 });
      T(`${fmtTimeWith(i.created_at, S.general.time_format)}${cancelled ? '  ·  CANCELLED' : ''}`, M + 62, { s: 9, b: cancelled, c: cancelled ? [170, 30, 30] : [0, 0, 0] });
      font(0, 9); T(doc.splitTextToSize(custText(b), 70)[0], X2 - 1.5, { a: 'right', s: 9 });
      y += 6;
      const pl = patientLines(i, S).join('   ·   ');
      if (pl) { font(0, 8); for (const l of doc.splitTextToSize(pl, X2 - M)) { T(l, M + 1.5, { s: 8, c: [60, 60, 60] }); y += 3.8; } }
      const cx = [M + 1.5, M + 88, M + 112, M + 128, M + 143, M + 158, M + 170, X2 - 1.5], al = ['left', 'left', 'left', 'right', 'right', 'right', 'right', 'right'];
      const th = () => { ['Item', 'Batch', 'Exp', 'Qty', 'Rate', 'Disc%', 'GST%', 'Amount'].forEach((h, n) => T(h, cx[n], { b: 1, a: al[n], s: 8 })); y += 1.3; line(0.15); y += 3.6; };
      th();
      for (const x of items) {
        font(0, 8.5);
        const nm = doc.splitTextToSize(`${x.name} ${x.strength || ''}`.trim(), 84);
        if (need(nm.length * 3.8 + 1)) th();
        const y0 = y;
        [x.batch_no, String(x.expiry || '').slice(0, 7), +x.qty, R(x.unit_price), +x.discount_pct > 0 ? +x.discount_pct : '—', +x.tax_rate, R(x.line_total)].forEach((v, n) => T(v, cx[n + 1], { a: al[n + 1], s: 8.5 }));
        nm.forEach((l, n) => { y = y0 + n * 3.8; T(l, cx[0], { s: 8.5 }); });
        y = y0 + nm.length * 3.8 + 0.4;
      }
      need(12);
      y -= 1; line(0.15, [150, 150, 150]); y += 4;
      const parts = [`Subtotal ${R(i.subtotal)}`, +i.line_discount > 0 ? `Item discount ${R(i.line_discount)}` : '', +i.discount > 0 ? `Bill discount ${R(i.discount)}` : '', `${gstLabel(b)} ${R(i.tax)}`].filter(Boolean).join('   ·   ');
      T(parts, M + 1.5, { s: 8.5, c: [50, 50, 50] }); T(`NET Rs. ${R(i.total)}`, X2 - 1.5, { a: 'right', b: 1, s: 10.5 }); y += 4.6;
      T(`Paid: ${payText(b)}`, M + 1.5, { s: 8.5, c: [50, 50, 50] });
      if (profit && !cancelled) {
        const x = pf(b);
        T(x ? `Profit Rs. ${pfText(b)}${x.margin != null ? `  (${(+x.margin).toFixed(1)}%)` : ''}` : 'Profit —', X2 - 1.5, { a: 'right', b: 1, s: 9, c: pfColor(b) });
        if (x?.unknown_lines) pfStar = true;
      }
      y += 3; line(0.3); y += 6;
    });
  }
  if (bills.length && (summary || profit)) {
    const pay = {}; let total = 0, items = 0, disc = 0, tax = 0;
    for (const b of live) { total += +b.invoice.total || 0; disc += (+b.invoice.discount || 0) + (+b.invoice.line_discount || 0); tax += +b.invoice.tax || 0; items += (b.items || []).length; for (const p of b.payments || []) pay[p.method] = (pay[p.method] || 0) + (+p.amount || 0); }
    const paid = Object.values(pay).reduce((a, v) => a + v, 0);
    const rows = summary ? [['Bills', String(live.length)], ['Items sold', String(items)], ['Discounts given', 'Rs. ' + R(disc)], ['GST collected', 'Rs. ' + R(tax)], ...Object.entries(pay).map(([m, v]) => [PM[m] || m, 'Rs. ' + R(v)]), ...(total - paid > 0.005 ? [['Credit (due)', 'Rs. ' + R(total - paid)]] : [])] : [['Bills', String(live.length)]];
    let tCost = 0, tProfit = 0, tSalesEx = 0, unknownBills = 0;
    if (profit) for (const b of live) { const x = pf(b); if (!x) { unknownBills++; continue; } tCost += +x.cost || 0; tProfit += +x.profit || 0; tSalesEx += +x.sales_ex || 0; if (x.unknown_lines) unknownBills++; }
    const tMargin = tSalesEx > 0 ? tProfit / tSalesEx * 100 : NaN;
    if (profit) rows.push(['Sales without GST', 'Rs. ' + R(tSalesEx)], ['Cost of medicines sold (FIFO)', 'Rs. ' + R(tCost)]);
    const extra = profit ? 2 : 0;
    need(14 + (rows.length + extra) * 5.2 + (pfStar || unknownBills ? 5 : 0));
    y += 2; doc.setFillColor(236, 244, 239); doc.rect(M + 60, y - 4.5, X2 - M - 60, (rows.length + extra) * 5.2 + 14 + (extra ? 1 : 0), 'F');
    T('DAY SUMMARY', M + 64, { b: 1, s: 11 }); y += 6;
    for (const [a, v] of rows) { T(a, M + 64, { s: 9.5 }); T(v, X2 - 4, { a: 'right', s: 9.5 }); y += 5.2; }
    T('TOTAL SALES', M + 64, { b: 1, s: 11 }); T('Rs. ' + R(total), X2 - 4, { a: 'right', b: 1, s: 11 }); y += 6;
    if (profit) {
      const pc = tProfit < 0 ? [176, 35, 24] : [18, 110, 50];
      T(`TOTAL PROFIT${unknownBills ? '*' : ''}`, M + 64, { b: 1, s: 11, c: pc }); T('Rs. ' + R(tProfit), X2 - 4, { a: 'right', b: 1, s: 11, c: pc }); y += 5.6;
      T('MARGIN', M + 64, { b: 1, s: 11, c: pc }); T(Number.isFinite(tMargin) ? `${tMargin.toFixed(1)}%` : '—', X2 - 4, { a: 'right', b: 1, s: 11, c: pc }); y += 5;
    }
    if (profit && (pfStar || unknownBills)) { y += 1; T('* Some items have no recorded cost; their cost is not counted, so that profit is shown higher.', M + 12, { s: 7.5, c: [110, 110, 110] }); y += 4; }
    if (profit) { T('Profit = sales without GST (after discounts) - FIFO cost of the medicines sold, as in Reports. Margin = profit / sales without GST.', M + 12, { s: 7.5, c: [110, 110, 110] }); y += 3.6;
      T('Returns made later are not deducted here.', M + 12, { s: 7.5, c: [110, 110, 110] }); y += 4; }
  }
  const n = doc.getNumberOfPages();
  for (let k = 1; k <= n; k++) { doc.setPage(k); font(0, 8); doc.setTextColor(110, 110, 110); doc.text(`Page ${k} of ${n}`, X2, H - 7, { align: 'right' }); doc.text(`All bills · ${day}`, M, H - 7); }
  doc.setTextColor(0, 0, 0);
  return doc;
}
export async function downloadDayBillsPdf(bills, opts = {}) {
  const { jsPDF } = await import('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/+esm');
  const lg = logoSrc(cachedSettings(), false);
  const doc = dayBillsPdf(jsPDF, bills, { ...opts, logo: lg ? await imgData(lg) : null });
  doc.save(`All-bills-${opts.date || 'day'}${opts.layout === 'list' ? '-list' : ''}-A4.pdf`);
  return doc;
}

// ---------------------------------------------------------------- debit / credit notes (v85, migration 0042)
// d = dc_note_get(): note fields + shop, party, party_phone, party_address, party_gstin, bill_no, bill_date, type_label, reason_label
const DCN_TITLE = {
  dn_distributor: ['DEBIT NOTE', 'Issued to distributor'],
  cn_from_distributor: ['CREDIT NOTE (RECEIVED)', 'Received from distributor'],
  dn_from_distributor: ['DEBIT NOTE (RECEIVED)', 'Received from distributor'],
  cn_customer: ['CREDIT NOTE', 'Issued to customer'],
  dn_customer: ['DEBIT NOTE', 'Issued to customer']
};
export const dcnEffect = d => ({
  dn_distributor: 'Amount reduced from what we owe this distributor.',
  cn_from_distributor: 'Amount reduced from what we owe this distributor.',
  dn_from_distributor: 'Amount added to what we owe this distributor.',
  cn_customer: d.settlement === 'cash' ? 'Amount refunded in cash.' : d.settlement === 'upi' ? 'Amount refunded by UPI.' : 'Amount reduced from the customer\'s dues.',
  dn_customer: d.settlement === 'cash' ? 'Amount received in cash.' : d.settlement === 'upi' ? 'Amount received by UPI.' : 'Amount added to the customer\'s dues.'
}[d.note_type] || '');
export function dcNoteHTML(d, fmt = 'thermal', S = cachedSettings()) {
  const th = fmt === 'thermal', s = d.shop || {}, dist = d.party_type === 'distributor';
  const [title, sub] = DCN_TITLE[d.note_type] || ['NOTE', ''];
  const row = (a, b, cls = '') => `<div class="r ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const recv = d.note_type === 'cn_from_distributor' || d.note_type === 'dn_from_distributor';
  const party = `<div>${recv ? 'From' : 'To'}: <b>${e(d.party || 'Walk-in')}</b></div>${d.party_address ? `<div class="sm">${e(d.party_address)}</div>` : ''}${d.party_phone ? `<div class="sm">Ph: ${e(d.party_phone)}</div>` : ''}${d.party_gstin ? `<div class="sm">GSTIN: ${e(d.party_gstin)}</div>` : ''}`;
  const info = `<div>Note No: <b>${e(d.note_no || '')}</b> <span class="sm">(${e(sub)})</span></div>
    <div>Date: ${e(fmtDateWith(d.note_date, S.general.date_format))}</div>
    ${d.party_note_no ? `<div>${dist ? 'Distributor' : 'Party'} note no: <b>${e(d.party_note_no)}</b>${d.party_note_date ? ` <span class="sm">dated ${e(fmtDateWith(d.party_note_date, S.general.date_format))}</span>` : ''}</div>` : ''}
    ${d.bill_no ? `<div>${dist ? 'Against purchase bill' : 'Against bill'}: <b>${e(d.bill_no)}</b>${d.bill_date ? ` <span class="sm">dated ${e(fmtDateWith(d.bill_date, S.general.date_format))}</span>` : ''}</div>` : ''}
    ${party}<hr>`;
  const reason = `<div><b>Reason:</b> ${e(d.reason_label || '')}${d.reason ? ` — ${e(d.reason)}` : ''}</div><hr>`;
  const amt = `${+d.gst_rate ? row(`Taxable value`, R(d.taxable_amount)) + row(`GST ${+d.gst_rate}%`, R(d.gst_amount)) : ''}
    ${row('NOTE AMOUNT', '₹' + R(d.amount), 'tot')}
    <div class="sm" style="margin-top:3px">${e(dcnEffect(d))}</div>
    ${d.status === 'cancelled' ? `<div class="c" style="margin-top:6px;font-weight:900;font-size:${th ? 15 : 18}px">*** CANCELLED ***</div>${d.cancel_reason ? `<div class="c sm">${e(d.cancel_reason)}</div>` : ''}` : ''}<hr>
    <div class="r sm" style="margin-top:${th ? 18 : 30}px"><span>${dist ? 'Distributor' : 'Customer'}<br>__________________</span><span>For ${e(s.name || 'Pallikkal Pharmacy')}<br>__________________</span></div>`;
  return wrap(th, shopHeader(s, S, th, title) + info + reason + amt + (dist ? '' : shopFooter(s, S, null)));
}
export function showDcNote(d, { auto = false, onWhatsApp = null } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pp-print-dlg';
  dlg.innerHTML = `<div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:.5rem"><b style="margin-right:auto">${e(DCN_TITLE[d.note_type]?.[0] || 'Note')} ${e(d.note_no || '')}</b>
    <select id="dfm" aria-label="Paper"><option value="thermal">Thermal 80mm</option><option value="a4"${defFmt() === 'a4' ? ' selected' : ''}>A4</option></select>
    <button id="dpr">Print</button>${onWhatsApp ? '<button id="dwa" class="sec">WhatsApp</button>' : ''}<button id="dcl" class="sec">Close</button></div><div id="dpv" style="overflow:auto;max-height:72vh;background:#fff"></div>`;
  document.body.appendChild(dlg);
  const q = s => dlg.querySelector(s), fmt = () => q('#dfm').value, draw = () => { q('#dpv').innerHTML = dcNoteHTML(d, fmt()); };
  q('#dfm').onchange = draw; q('#dpr').onclick = () => printDoc(dcNoteHTML(d, fmt()), d.note_no || 'Note', fmt());
  if (onWhatsApp) q('#dwa').onclick = () => onWhatsApp(d);
  q('#dcl').onclick = () => { dlg.close(); dlg.remove(); }; draw(); dlg.showModal();
  if (auto) q('#dpr').focus();
  return dlg;
}

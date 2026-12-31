// v100.8 · DAILY SALES & EXPENSE REPORT (Reports → Daily Report; migration 0058, daily_report)
//
//  1 Daily sales      — by payment: Cash, UPI (incl. wallet), Card, Credit           (Billing)
//  2 Daily expenses   — Staff / Other Payments, Tea / Food, Transport, Shop, Other   (Expenses; category → report line)
//  3 Cash details     — Opening (first login) · Cash received · Cash expenses ·
//                       Cash deposited / withdrawn (entered here or at Close Day) · Closing cash in hand (Close Day)
//  4 Additional       — Medicine purchase today · Customer credit given / received · Returns / refunds
//  5 Daily summary    — Total sales · Total expenses · Net cash balance (closing cash in hand)
//  Remarks and "Report prepared by" are saved per day. Download as an A4 PDF or print.

import { logoSrc } from './invoice.js?v=100.8.0';
import { cachedSettings, fmtDateWith } from './app-settings.js?v=100.8.0';
import { mountCashMoves } from './cash-movements.js?v=100.8.0';
import { aggregateDailyProfit } from './daily-profit.js?v=100.8.0';

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const R = n => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num(n));
const INR = n => `${num(n) < 0 ? '−' : ''}₹${R(Math.abs(num(n)))}`;
const RS = n => `${num(n) < 0 ? '-' : ''}Rs. ${R(Math.abs(num(n)))}`;
const RSPDF = RS;
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const weekday = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });
const dayText = (iso, S = cachedSettings()) => fmtDateWith(iso, S.general.date_format);
const when = v => v ? new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) : '';
export const HEADS = [['staff', 'Staff / Other Payments'], ['food', 'Tea / Food'], ['transport', 'Transport'], ['shop', 'Shop Expenses'], ['other', 'Other Expenses']];
const nice = err => {
  const m = String(err?.message || err || '');
  if (/daily_report|expense_head|cash_movement|schema cache|does not exist|Could not find/i.test(m)) return 'The daily report needs database migration 0058_daily_sales_expense_report.sql. Ask the admin to run it in Supabase.';
  return m.replace(/^.*?ERROR:\s*/, '');
};

// ---------------------------------------------------------------------------
// The figures, as rows (shared by the screen, the PDF and the print)
// ---------------------------------------------------------------------------
export function reportRows(d, RS = RSPDF) {
  const s = d.sales || {}, x = d.expenses || {}, c = d.cash || {}, a = d.additional || {};
  const rp = c.received_parts || {}, ep = c.expenses_parts || {};
  const moved = num(c.moved_out) - num(c.moved_in);
  const closing = c.counted?.amount != null ? num(c.counted.amount) : c.expected;
  const parts = list => list.filter(([, v]) => num(v)).map(([l, v]) => `${l} ${RS(v)}`).join(' · ');
  const mvParts = (c.movements || []).filter(m => m.status === 'posted').map(m => `${m.label} ${RS(m.amount)}`).join(' · ');
  return [
    { n: 1, title: 'DAILY SALES', link: ['sales.html', 'Sales'], rows: [
      ['Cash Sales', s.cash], ['UPI Sales', s.upi, num(s.upi) ? 'incl. wallet' : ''], ['Card Sales', s.card], ['Credit Sales', s.credit],
      ...(num(s.other) ? [['Other', s.other]] : [])], total: ['Total Sales', s.total, `${num(s.bills)} bill${num(s.bills) === 1 ? '' : 's'}`] },
    { n: 2, title: 'DAILY EXPENSES', link: ['expenses.html', 'Expenses'],
      rows: (() => {
        const byCategory = new Map();
        for (const item of (x.items || [])) {
          const name = String(item.category || 'Uncategorised');
          byCategory.set(name, (byCategory.get(name) || 0) + num(item.amount));
        }
        return [...byCategory.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en'))
          .map(([name, amount], i) => [`${i + 1}. ${name}`, amount]);
      })(),
      total: ['Total Expenses', x.total, `${num(x.count)} expense${num(x.count) === 1 ? '' : 's'} posted`] },
    { n: 3, title: 'CASH DETAILS', link: ['finance.html', 'Finance'], rows: [
      ['Opening Cash', c.opening, c.opening == null ? 'not entered' : ''],
      ['Cash Received', c.received, parts([['Sales', rp.sales], ['Credit received', rp.receipts], ['Debit notes', rp.debit_notes], ['Cash added', rp.added]])],
      ['Cash Expenses', c.expenses, parts([['Expenses', ep.expenses], ['Paid to distributors', ep.suppliers], ['Refunds', ep.refunds], ['Credit notes', ep.credit_notes]])],
      ['Cash Deposited / Withdrawn', num(c.moved_out), mvParts || (num(c.moved_in) ? '' : 'none')]],
      total: ['Closing Cash in Hand', closing, c.counted?.amount != null
        ? `counted at Close Day${c.counted.by ? ' by ' + c.counted.by : ''}${c.expected != null && Math.abs(num(c.counted.amount) - num(c.expected)) >= 0.005 ? ` · expected ${RS(c.expected)}, ${num(c.counted.amount) > num(c.expected) ? 'excess' : 'short'} ${RS(Math.abs(num(c.counted.amount) - num(c.expected)))}` : ''}`
        : c.expected != null ? 'expected — Close Day not done yet' : 'needs opening cash'], movedNet: moved },
    { n: 4, title: 'ADDITIONAL DETAILS', link: ['purchases.html', 'Purchases'], rows: [
      ['Medicine Purchase Today', a.purchases, num(a.purchase_bills) ? `${a.purchase_bills} bill${num(a.purchase_bills) === 1 ? '' : 's'} paid` : ''],
      ['Customer Credit Given', a.credit_given], ['Customer Credit Received', a.credit_received],
      ['Returns / Refunds', a.returns, num(a.return_count) ? `${a.return_count} return${num(a.return_count) === 1 ? '' : 's'}` : '']] },
    { n: 5, title: 'DAILY GROSS PROFIT', rows: [
      ['Gross Profit (before expenses)', d.dailyProfit?.profit ?? null, d.dailyProfit ? `Ex-GST sales less FIFO cost; expenses are not deducted.${d.dailyProfit.unknownLines ? ` WARNING: ${d.dailyProfit.unknownLines} sold line${d.dailyProfit.unknownLines === 1 ? ' has' : 's have'} unknown FIFO cost; profit may be overstated.` : ''}` : (d.dailyProfitError || 'Available to administrators only.')],
      ['Gross Profit Margin', d.dailyProfit?.marginPct ?? null, 'Gross profit ÷ ex-GST sales.', 'percent']
    ] },
    { n: 6, title: 'DAILY SUMMARY', rows: [['Total Sales', d.summary?.sales], ['Total Expenses', d.summary?.expenses]],
      total: ['Net Cash Balance', d.summary?.net_cash, `closing cash in hand · sales − expenses = ${RS(num(d.summary?.sales) - num(d.summary?.expenses))}`] }
  ];
}

// ---------------------------------------------------------------------------
// A4 PDF
// ---------------------------------------------------------------------------
async function imgData(url) {
  try {
    const b = await (await fetch(url)).blob();
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
    const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = data; });
    return { data, ratio: im.naturalHeight / im.naturalWidth };
  } catch { return null; }
}

// the built-in PDF fonts know only Western characters: − – → -, ₹ → Rs., others → ?
const pdfSafe = t => String(t ?? '').replace(/[\u2212\u2013\u2010\u2011]/g, '-').replace(/₹\s?/g, 'Rs. ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\x00-\xff\u2014\u2022\u20ac]/g, '?');
export function dailyReportPdf(JsPDF, d, { shop = {}, logo = null, remarks = '', preparedBy = '', S = cachedSettings() } = {}) {
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 14, X2 = W - M, G = [18, 128, 34], GL = [232, 245, 234], INK = [16, 33, 61], MUTE = [105, 115, 130];
  let y = 12;
  const font = (b, s) => { doc.setFont('helvetica', b ? 'bold' : 'normal'); doc.setFontSize(s); };
  const T = (t, x, o = {}) => { font(o.b, o.s || 10); doc.setTextColor(...(o.c || INK)); doc.text(pdfSafe(t), x, y, { align: o.a || 'left', maxWidth: o.w }); doc.setTextColor(0, 0, 0); };
  const name = shop.name || S.branding.pharmacy_name || 'PALLIKKAL PHARMACY';
  // header
  if (logo) { const lw = 52, lh = Math.min(lw * logo.ratio, 22); doc.addImage(logo.data, 'PNG', (W - lh / logo.ratio) / 2, y, lh / logo.ratio, lh); y += lh + 4; }
  else { y += 6; T(name.toUpperCase(), W / 2, { a: 'center', b: 1, s: 18, c: G }); y += 6; }
  const addr = [shop.address, shop.city, shop.pincode].filter(Boolean).join(', ');
  if (addr) { T(addr, W / 2, { a: 'center', s: 8.5, c: MUTE }); y += 3.8; }
  if (shop.phone || shop.gstin) { T([shop.phone ? 'Ph: ' + shop.phone : '', shop.gstin ? 'GSTIN: ' + shop.gstin : ''].filter(Boolean).join('  ·  '), W / 2, { a: 'center', s: 8.5, c: MUTE }); y += 3.8; }
  y += 2;
  doc.setFillColor(...G); doc.roundedRect(M, y, X2 - M, 10, 2, 2, 'F');
  y += 6.8; T('DAILY SALES & EXPENSE REPORT', W / 2, { a: 'center', b: 1, s: 13, c: [255, 255, 255] }); y += 9;
  T(`Date: ${dayText(d.date, S)}  (${weekday(d.date)})`, M, { b: 1, s: 11 });
  T(`${name}`, X2, { a: 'right', s: 9, c: MUTE }); y += 6;

  const secs = reportRows(d);
  const leader = (x1, x2) => { if (x2 - x1 < 2) return; doc.setDrawColor(200, 205, 212); doc.setLineDashPattern([0.4, 1.1], 0); doc.setLineWidth(0.25); doc.line(x1, y - 0.8, x2, y - 0.8); doc.setLineDashPattern([], 0); };
  const subLines = (t, w) => { font(0, 7.2); return doc.splitTextToSize(t, w); };
  // one section between x0 and x1, starting at y; returns the y where it ends
  const section = (sec, x0, x1) => {
    doc.setFillColor(...GL); doc.roundedRect(x0, y, x1 - x0, 7.2, 1.5, 1.5, 'F');
    doc.setFillColor(...G); doc.circle(x0 + 4.6, y + 3.6, 2.7, 'F');
    y += 5; T(String(sec.n), x0 + 4.6, { a: 'center', b: 1, s: 8.5, c: [255, 255, 255] });
    T(sec.title, x0 + 9.6, { b: 1, s: 10, c: G }); y += 6.4;
    for (const [label, val, sub, kind] of sec.rows) {
      font(0, 9.5); const lw = doc.getTextWidth(label);
      T(label, x0 + 2.5, { s: 9.5 });
      const v = val == null ? '-' : kind === 'percent' ? `${R(val)}%` : RS(val); font(1, 9.5); const vw = doc.getTextWidth(v);
      leader(x0 + 3.5 + lw, x1 - 2.5 - vw - 1.5);
      T(v, x1 - 2, { a: 'right', b: 1, s: 9.5 });
      if (sub) for (const l of subLines(sub, x1 - x0 - 8)) { y += 3.3; T(l, x0 + 5, { s: 7.2, c: MUTE }); }
      y += 5.4;
    }
    if (sec.total) {
      const [label, val, sub] = sec.total;
      doc.setDrawColor(...G); doc.setLineWidth(0.35); doc.line(x0 + 1.5, y - 3.5, x1 - 1, y - 3.5);
      T(label, x0 + 2.5, { b: 1, s: 10.5 }); T(val == null ? '-' : RS(val), x1 - 2, { a: 'right', b: 1, s: 10.5, c: sec.n === 6 ? G : INK });
      if (sub) for (const l of subLines(sub, x1 - x0 - 8)) { y += 3.4; T(l, x0 + 5, { s: 7.2, c: MUTE }); }
      y += 6;
    }
    return y;
  };
  const MID = W / 2, GAP = 4, top = y;
  y = top; section(secs[0], M, MID - GAP); y += 2; const yl = section(secs[1], M, MID - GAP);
  y = top; section(secs[2], MID + GAP, X2); y += 2; const yr = section(secs[3], MID + GAP, X2);
  y = Math.max(yl, yr) + 2;
  const finalTop = y;
  section(secs[4], M, MID - GAP); const profitBottom = y;
  y = finalTop; section(secs[5], MID + GAP, X2);
  y = Math.max(profitBottom, y) + 2;
  // remarks + prepared by
  y += 1;
  T('Remarks:', M, { b: 1, s: 10.5 }); y += 1.8;
  font(0, 9.5); const lines = remarks ? doc.splitTextToSize(pdfSafe(remarks), X2 - M - 6).slice(0, 5) : [];
  const boxH = Math.max(14, lines.length * 4.6 + 5);
  doc.setDrawColor(190, 198, 208); doc.setLineWidth(0.3); doc.roundedRect(M, y, X2 - M, boxH, 1.5, 1.5);
  if (lines.length) { y += 5; for (const l of lines) { T(l, M + 3, { s: 9.5 }); y += 4.6; } y += boxH - lines.length * 4.6 - 5; }
  else { doc.setDrawColor(225, 229, 235); for (let k = 1; k <= 2; k++) doc.line(M + 3, y + k * 5.5, X2 - 3, y + k * 5.5); y += boxH; }
  y += 8;
  T('Report prepared by:', M, { b: 1, s: 10.5 }); font(1, 10.5);
  const px = M + doc.getTextWidth('Report prepared by:') + 3;
  if (preparedBy) T(preparedBy, px, { s: 10.5 }); else { doc.setDrawColor(150, 155, 165); doc.line(px, y + 0.8, px + 60, y + 0.8); }
  T('Signature:', X2 - 62, { b: 1, s: 10.5 }); doc.setDrawColor(150, 155, 165); doc.line(X2 - 40, y + 0.8, X2, y + 0.8);

  // page 2: details, when there is something to list
  const items = d.expenses?.items || [], mv = (d.cash?.movements || []);
  if (items.length || mv.length) {
    doc.addPage(); y = 16;
    T(`${name} · Daily report details · ${dayText(d.date, S)}`, M, { b: 1, s: 11 }); y += 8;
    const table = (title, head, rows, widths, aligns) => {
      T(title, M, { b: 1, s: 10.5, c: G }); y += 2;
      doc.setFillColor(...GL); doc.rect(M, y, X2 - M, 6.5, 'F'); y += 4.6;
      let x = M + 2; head.forEach((h, k) => { T(h, aligns[k] === 'right' ? x + widths[k] - 4 : x, { b: 1, s: 8.5, a: aligns[k] }); x += widths[k]; }); y += 5;
      for (const r of rows) {
        font(0, 8.5);
        const cells = r.map((c, k) => doc.splitTextToSize(pdfSafe(c), widths[k] - 3));
        const hh = Math.max(...cells.map(c => c.length)) * 3.8;
        if (y + hh > H - 18) { doc.addPage(); y = 16; }
        x = M + 2; cells.forEach((c, k) => { c.forEach((l, j) => { const yy = y; y += j * 3.8; T(l, aligns[k] === 'right' ? x + widths[k] - 4 : x, { s: 8.5, a: aligns[k] }); y = yy; }); x += widths[k]; });
        y += hh + 1.4;
        doc.setDrawColor(235, 238, 242); doc.setLineWidth(0.2); doc.line(M, y - 3.6, X2, y - 3.6);
      }
      y += 6;
    };
    if (items.length) table('Expenses of the day', ['No.', 'Report line', 'Category', 'Description', 'Paid by', 'Amount'],
      items.map(i => [i.no || '', (HEADS.find(h => h[0] === i.head) || HEADS[4])[1], i.category || '', i.description || '', String(i.method || '').toUpperCase(), RS(i.amount)]),
      [28, 34, 32, 48, 16, 24], ['left', 'left', 'left', 'left', 'left', 'right']);
    if (mv.length) table('Cash deposited / withdrawn / added', ['Time', 'What', 'Note', 'By', 'Status', 'Amount'],
      mv.map(m => [new Date(m.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }), m.label, m.note || '', m.by || '', m.status === 'posted' ? 'Posted' : 'Cancelled', `${m.out ? '-' : '+'}${RS(m.amount)}`]),
      [20, 40, 52, 30, 18, 22], ['left', 'left', 'left', 'left', 'left', 'right']);
  }
  // footers
  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p); font(0, 7.5); doc.setTextColor(...MUTE);
    doc.text(`Generated ${when(d.generated_at || new Date().toISOString())} · ${name}`, M, H - 8);
    doc.text(`Page ${p} of ${n}`, X2, H - 8, { align: 'right' });
  }
  doc.setTextColor(0, 0, 0);
  return doc;
}

export async function downloadDailyReportPdf(sb, d, opts = {}) {
  const [{ jsPDF }, prof] = await Promise.all([import('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/+esm'), sb.rpc('get_branch_profile').then(r => r.data || {}).catch(() => ({}))]);
  const lg = logoSrc(cachedSettings(), false);
  const doc = dailyReportPdf(jsPDF, d, { ...opts, shop: { name: prof.name || prof.pharmacy_name, address: prof.address, city: prof.city, pincode: prof.pincode, phone: prof.phone, gstin: prof.gstin }, logo: lg ? await imgData(lg) : null });
  doc.save(`Daily-Report-${d.date}.pdf`);
  return doc;
}

// ---------------------------------------------------------------------------
// Print (A4 HTML, same rows)
// ---------------------------------------------------------------------------
function printHTML(d, { remarks, preparedBy }) {
  const secs = reportRows(d, INR);
  const row = ([l, v, sub, kind], b = false) => `<tr class="${b ? 'tot' : ''}"><td>${e(l)}${sub ? `<small>${e(sub)}</small>` : ''}</td><td>${v == null ? '—' : e(kind === 'percent' ? `${R(v)}%` : INR(v))}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Daily Report ${e(d.date)}</title><style>
    @page{size:A4;margin:14mm}body{font:12px/1.35 Arial,Helvetica,sans-serif;color:#10213d}
    h1{margin:0;text-align:center;font-size:18px;color:#12801f}h2{margin:4px 0 10px;text-align:center;background:#12801f;color:#fff;padding:6px;border-radius:6px;font-size:14px}
    .dt{display:flex;justify-content:space-between;font-weight:700;margin-bottom:6px}
    table{width:100%;border-collapse:collapse;margin-bottom:8px}th{background:#e8f5ea;color:#12801f;text-align:left;padding:5px 8px;font-size:12px}
    td{padding:4px 8px;border-bottom:1px dotted #ccd2da}td:last-child{text-align:right;font-weight:700;white-space:nowrap}
    td small{display:block;color:#69737f;font-size:9.5px;font-weight:400}tr.tot td{border-top:1.5px solid #12801f;border-bottom:0;font-weight:800;font-size:13px}
    .rm{border:1px solid #c5ccd5;border-radius:5px;min-height:44px;padding:6px 8px;white-space:pre-wrap}.sig{display:flex;justify-content:space-between;margin-top:18px;font-weight:700}
  </style></head><body><h1>${e((cachedSettings().branding.pharmacy_name || 'PALLIKKAL PHARMACY').toUpperCase())}</h1><h2>DAILY SALES &amp; EXPENSE REPORT</h2>
  <div class="dt"><span>Date: ${e(dayText(d.date))} (${e(weekday(d.date))})</span></div>
  ${secs.map(s => `<table><tr><th colspan="2">${s.n}. ${e(s.title)}</th></tr>${s.rows.map(r => row(r)).join('')}${s.total ? row(s.total, true) : ''}</table>`).join('')}
  <b>Remarks:</b><div class="rm">${e(remarks || '')}</div>
  <div class="sig"><span>Report prepared by: ${e(preparedBy || '____________________')}</span><span>Signature: ____________________</span></div>
  <script>onload=()=>{print();setTimeout(()=>close(),400)}<\/script></body></html>`;
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------
let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const st = document.createElement('style');
  st.textContent = `.drp-dlg{border:0;border-radius:18px;padding:0;width:min(1120px,97vw);max-height:94vh;box-shadow:0 24px 70px rgba(13,27,75,.28);color:#10213d}
  .drp-dlg::backdrop{background:rgba(13,27,75,.45)}
  .drp{display:flex;flex-direction:column;max-height:94vh;font:500 14px/1.45 Inter,system-ui,sans-serif}
  .drp-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 18px;border-bottom:1px solid #e8edf3;background:#fff;position:sticky;top:0;z-index:2}
  .drp-top h3{margin:0;font-size:1.12rem;display:flex;align-items:center;gap:8px;margin-right:auto}
  .drp-top h3 i{font-style:normal;background:#12a01b;color:#fff;border-radius:8px;padding:2px 8px;font-size:.78rem}
  .drp-date{display:flex;align-items:center;gap:4px}
  .drp-date input{min-height:38px;border:1px solid #d0d7e2;border-radius:9px;padding:0 9px;font:inherit}
  .drp-b{min-height:38px;border-radius:9px;border:1px solid #d0d7e2;background:#fff;padding:0 12px;font:700 .86rem Inter,system-ui,sans-serif;color:#0d1b4b;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
  .drp-b.solid{background:#12a01b;border-color:#12a01b;color:#fff}.drp-b.ic{padding:0 10px}.drp-b:disabled{opacity:.55;cursor:default}
  .drp-x{border:0;background:none;font-size:1.4rem;line-height:1;cursor:pointer;color:#66748a;padding:4px 6px}
  .drp-body{overflow:auto;padding:16px 18px;display:grid;gap:14px;background:#f6f8fb}
  .drp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  .drp-sec{background:#fff;border:1px solid #e5eaf1;border-radius:14px;padding:12px 14px;min-width:0}
  .drp-sec h4{margin:0 0 8px;display:flex;align-items:center;gap:8px;font-size:.92rem;letter-spacing:.02em;color:#12801f}
  .drp-sec h4 b{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:#12a01b;color:#fff;font-size:.78rem}
  .drp-sec h4 a,.drp-sec h4 button{margin-left:auto;font:600 .76rem Inter,system-ui,sans-serif;color:#0b63ce;text-decoration:none;border:0;background:none;cursor:pointer;padding:0}
  .drp-r{display:flex;gap:10px;align-items:baseline;padding:5px 0;border-bottom:1px dashed #e3e8ef}
  .drp-r span{min-width:0}.drp-r span small{display:block;color:#66748a;font-size:.74rem;font-weight:500}
  .drp-r b{margin-left:auto;white-space:nowrap;font-size:.98rem}
    .drp-r.tot{border-bottom:0;border-top:2px solid #12a01b;margin-top:4px;padding-top:7px}.drp-r.tot b,.drp-r.tot span{font-weight:800;font-size:1.04rem}
    .drp-sec.profit{border-color:#bfe5c4;background:#fbfffb}.drp-sec.profit h4{color:#0b7a14}.drp-sec.profit .drp-r:first-of-type small{color:#8a5a00;font-weight:700}
    .drp-sec.profit .drp-r:last-of-type b{color:#0b7a14}
  .drp-r.na b{color:#98a2b3}.drp-sec.sum{background:#f0faf1;border-color:#bfe5c4}.drp-sec.sum .drp-r.tot b{color:#12801f;font-size:1.2rem}
  .drp-notes{display:grid;grid-template-columns:2fr 1fr;gap:12px;align-items:start}
  .drp-notes label{display:flex;flex-direction:column;gap:4px;font-size:.8rem;font-weight:700;color:#344054}
  .drp-notes textarea,.drp-notes input{border:1px solid #d0d7e2;border-radius:10px;padding:8px 10px;font:inherit;min-height:40px}
  .drp-notes textarea{min-height:74px;resize:vertical}
  .drp-msg{font-size:.86rem;min-height:1.2em}.drp-msg.bad{color:#d92d20}.drp-msg.ok{color:#0b7a14}
  .drp-warn{background:#fff7e6;border:1px solid #f5d38a;color:#7a5200;border-radius:10px;padding:8px 12px;font-size:.84rem}
  .drp-heads{display:grid;gap:6px}.drp-heads div{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#fff;border:1px solid #eef2f7;border-radius:9px;padding:6px 9px}
  .drp-heads div span{flex:1;min-width:120px}.drp-heads small{color:#8a5a00;font-size:.72rem}
  .drp-heads select{min-height:34px;border:1px solid #d0d7e2;border-radius:8px;padding:0 8px;font:inherit;font-size:.86rem}
  .drp-load{padding:30px;text-align:center;color:#66748a}
  @media (max-width:860px){.drp-grid{grid-template-columns:1fr}.drp-notes{grid-template-columns:1fr}}
  @media (max-width:560px){.drp-top{padding:10px 12px;position:relative}.drp-top h3{width:100%;font-size:1rem;padding-right:34px}.drp-x{position:absolute;top:6px;right:6px}.drp-body{padding:10px}.drp-b span.t{display:none}.drp-date input{width:140px}}`;
  document.head.appendChild(st);
}

export async function openDailyReport({ sb, prof, date = todayIST() } = {}) {
  css();
  const admin = ['super_admin', 'admin'].includes(String(prof?.role || '').toLowerCase());
  const dlg = document.createElement('dialog'); dlg.className = 'drp-dlg'; dlg.id = 'dailyReportDlg';
  dlg.innerHTML = `<div class="drp">
    <div class="drp-top">
      <h3>🏥 Daily Sales &amp; Expense Report <i>A4 PDF</i></h3>
      <div class="drp-date"><button type="button" class="drp-b ic" data-prev title="Previous day" aria-label="Previous day">‹</button>
        <input type="date" data-date value="${e(date)}" max="${todayIST()}" aria-label="Report date">
        <button type="button" class="drp-b ic" data-next title="Next day" aria-label="Next day">›</button>
        <button type="button" class="drp-b" data-today>Today</button></div>
      <button type="button" class="drp-b solid" data-pdf disabled>⬇ <span class="t">Download PDF</span></button>
      <button type="button" class="drp-b" data-print disabled>🖨 <span class="t">Print</span></button>
      <button type="button" class="drp-x" data-close aria-label="Close">×</button>
    </div>
    <div class="drp-body" data-body><p class="drp-load">Loading…</p></div></div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  const q = s => dlg.querySelector(s);
  let data = null, heads = null, showHeads = false;

  const save = async (quiet = false) => {
    if (!data) return true;
    const { error } = await sb.rpc('daily_report_save', { p_date: data.date, p_remarks: q('[data-remarks]').value, p_prepared_by: q('[data-by]').value });
    const m = q('[data-msg]');
    if (error) { m.className = 'drp-msg bad'; m.textContent = nice(error); return false; }
    if (!quiet) { m.className = 'drp-msg ok'; m.textContent = 'Remarks saved.'; }
    return true;
  };
  const sec = (s, cls = '') => `<section class="drp-sec ${cls}" data-sec="${s.n}"><h4><b>${s.n}</b>${e(s.title)}${s.link ? `<a href="${s.link[0]}" target="_blank" rel="noopener">${e(s.link[1])} ↗</a>` : ''}${s.n === 2 && admin ? '<button type="button" data-heads>Report lines</button>' : ''}</h4>
    ${s.rows.map(([l, v, sub, kind]) => `<div class="drp-r${v == null ? ' na' : ''}"><span>${e(l)}${sub ? `<small>${e(sub)}</small>` : ''}</span><b>${v == null ? '—' : kind === 'percent' ? `${R(v)}%` : INR(v)}</b></div>`).join('')}
    ${s.total ? `<div class="drp-r tot"><span>${e(s.total[0])}${s.total[2] ? `<small>${e(s.total[2])}</small>` : ''}</span><b data-total="${s.n}">${s.total[1] == null ? '—' : INR(s.total[1])}</b></div>` : ''}
    ${s.n === 3 ? '<div data-cash-moves></div>' : ''}${s.n === 2 ? '<div data-heads-panel></div>' : ''}</section>`;

  const headsPanel = async () => {
    const box = q('[data-heads-panel]'); if (!box) return;
    if (!showHeads) { box.innerHTML = ''; return; }
    if (!heads) { const r = await sb.rpc('expense_heads_list'); if (r.error) { box.innerHTML = `<p class="drp-msg bad">${e(nice(r.error))}</p>`; return; } heads = r.data || []; }
    box.innerHTML = `<div class="drp-heads" style="margin-top:10px"><p style="margin:0;font-size:.8rem;color:#66748a">Choose the report line for each expense category. <button type="button" class="drp-b" data-std style="min-height:30px;margin-left:6px">Add the 5 report categories</button></p>
      ${heads.filter(h => h.active).map(h => `<div><span>${e(h.name)}${h.set ? '' : ' <small>(guessed)</small>'}</span><select data-head="${e(h.category_id)}" aria-label="Report line for ${e(h.name)}">${HEADS.map(([k, l]) => `<option value="${k}"${k === h.head ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`).join('') || '<p class="drp-msg">No categories yet.</p>'}</div>`;
  };

  const render = () => {
    const secs = reportRows(data, INR);
    const rep = data.report || {};
    const warn = [data.cash?.opening == null ? 'Opening cash is not entered for this day (it is asked at the first login of the day).' : '',
                  data.cash?.counted ? '' : (data.date < todayIST() ? 'Close Day was not done for this day — closing cash shown is the expected amount.' : '')].filter(Boolean);
    q('[data-body]').innerHTML = `
      ${warn.length ? `<div class="drp-warn">${warn.map(e).join('<br>')}</div>` : ''}
      <div class="drp-grid">${sec(secs[0])}${sec(secs[1])}${sec(secs[2])}${sec(secs[3])}</div>
      <div class="drp-grid drp-final-grid">${sec(secs[4], 'profit')}${sec(secs[5], 'sum')}</div>
      <section class="drp-sec"><h4><b>📝</b>REMARKS &amp; SIGN-OFF</h4>
        <div class="drp-notes"><label>Remarks<textarea data-remarks maxlength="1000" placeholder="Anything to note for this day — e.g. power cut 2–3 pm, ₹500 kept in the safe">${e(rep.remarks || '')}</textarea></label>
        <div style="display:grid;gap:8px"><label>Report prepared by<input data-by maxlength="80" value="${e(rep.prepared_by || data.me || prof?.full_name || '')}"></label>
        <button type="button" class="drp-b" data-save>Save remarks</button></div></div>
        <p class="drp-msg" data-msg role="status">${rep.updated_at ? `Saved ${e(when(rep.updated_at))}${rep.updated_by ? ' by ' + e(rep.updated_by) : ''}` : ''}</p></section>`;
    q('[data-pdf]').disabled = false; q('[data-print]').disabled = false;
    mountCashMoves(q('[data-cash-moves]'), { sb, day: data.date, admin, canAdd: true, compact: true, onChange: () => load(true) });
    headsPanel();
  };
  const load = async (keepScroll = false) => {
    const day = q('[data-date]').value || todayIST();
    const top = q('[data-body]').scrollTop;
    if (!keepScroll) q('[data-body]').innerHTML = '<p class="drp-load">Loading…</p>';
    q('[data-pdf]').disabled = true; q('[data-print]').disabled = true;
    q('[data-next]').disabled = day >= todayIST();
    const [{ data: d, error }, profitResult] = await Promise.all([
      sb.rpc('daily_report', { p_date: day }),
      admin ? sb.rpc('day_bills_profit', { p_date: day }) : Promise.resolve({ data: null, error: null })
    ]);
    if (error) { q('[data-body]').innerHTML = `<p class="drp-msg bad" style="padding:20px">${e(nice(error))}</p>`; return; }
    if (admin && !profitResult.error) d.dailyProfit = aggregateDailyProfit(profitResult.data);
    else if (admin) d.dailyProfitError = /day_bills_profit|does not exist|schema cache|Could not find/i.test(String(profitResult.error?.message || ''))
      ? 'Profit RPC unavailable — ask the admin to apply migration 0057_day_bills_profit.sql.'
      : 'Profit could not be loaded for this report.';
    data = d; render();
    if (keepScroll) q('[data-body]').scrollTop = top;
  };

  dlg.addEventListener('click', async ev => {
    const t = ev.target;
    if (t.closest('[data-close]') || t === dlg) { dlg.close(); return; }
    if (t.closest('[data-prev]')) { q('[data-date]').value = addDays(q('[data-date]').value, -1); return load(); }
    if (t.closest('[data-next]')) { const n = addDays(q('[data-date]').value, 1); if (n <= todayIST()) { q('[data-date]').value = n; load(); } return; }
    if (t.closest('[data-today]')) { q('[data-date]').value = todayIST(); return load(); }
    if (t.closest('[data-save]')) return save();
    if (t.closest('[data-heads]')) { showHeads = !showHeads; return headsPanel(); }
    if (t.closest('[data-std]')) {
      const { data: n, error } = await sb.rpc('expense_standard_categories_add');
      if (error) { alert(nice(error)); return; }
      heads = null; await load(true); showHeads = true; await headsPanel();
      q('[data-msg]').className = 'drp-msg ok'; q('[data-msg]').textContent = n ? `${n} report categor${n === 1 ? 'y' : 'ies'} added to Expenses.` : 'Every report line already has a category.';
      return;
    }
    const b = t.closest('[data-pdf],[data-print]');
    if (b && data) {
      b.disabled = true;
      await save(true);
      const opts = { remarks: q('[data-remarks]').value.trim(), preparedBy: q('[data-by]').value.trim() };
      try {
        if (b.hasAttribute('data-pdf')) { await downloadDailyReportPdf(sb, data, opts); q('[data-msg]').className = 'drp-msg ok'; q('[data-msg]').textContent = `PDF downloaded: Daily-Report-${data.date}.pdf`; }
        else { const w = window.open('', '_blank'); if (w) { w.document.write(printHTML(data, opts)); w.document.close(); } }
      } catch (err) { q('[data-msg]').className = 'drp-msg bad'; q('[data-msg]').textContent = String(err?.message || err); }
      b.disabled = false;
    }
  });
  dlg.addEventListener('change', async ev => {
    if (ev.target.matches('[data-date]')) { if (ev.target.value > todayIST()) ev.target.value = todayIST(); return load(); }
    const h = ev.target.closest('[data-head]');
    if (h) {
      const { error } = await sb.rpc('expense_head_set', { p_category: h.dataset.head, p_head: h.value });
      if (error) { alert(nice(error)); return; }
      heads = null; await load(true); showHeads = true; await headsPanel();
    }
  });
  await load();
  return dlg;
}

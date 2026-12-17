/**
 * PALLIKKAL PHARMACY · Purchase bills → Google Sheet  (v99.15)
 *
 * Every purchase bill becomes its own tab named "PO No 102" with the same layout as the bill view
 * in the software (header cards · medicines table · totals box · payments).
 * Posting the same bill again (edit, payment, return) rewrites that tab, it never makes a second one.
 *
 * SET UP: see README.md. Change SECRET below and use the same word in assets/js/sheet-config.js.
 */
const SPREADSHEET_ID = '15ONKMkahzB2lN_DBA4ucE_HD7lvw6yq423owT6Dgx_s';
const SECRET = 'change-this-secret-word';

const GREEN = '#12a01b', GREEN_LIGHT = '#e8f5ea', CARD = '#f5f7fa', HEAD = '#eef2f5', INK = '#10213d', MUTE = '#66748a';
const MONEY = '"₹"#,##0.00';

function doGet(e) {
  try {
    check_(e.parameter.token);
    if (e.parameter.action === 'list') {
      const names = SpreadsheetApp.openById(SPREADSHEET_ID).getSheets().map(function (s) { return s.getName(); });
      return json_({ ok: true, sheets: names });
    }
    return json_({ ok: true, hello: 'Pallikkal Pharmacy purchase sheet is connected.' });
  } catch (err) { return json_({ ok: false, error: String(err.message || err) }); }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const d = JSON.parse(e.postData.contents);
    check_(d.token);
    if (d.action !== 'upsert') throw new Error('Unknown action');
    const name = writeBill_(d);
    return json_({ ok: true, sheet: name });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) { /* not locked */ }
  }
}

function check_(token) {
  if (!SECRET || SECRET === 'change-this-secret-word') throw new Error('Change SECRET in Code.gs first');
  if (token !== SECRET) throw new Error('Wrong secret word');
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function writeBill_(d) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const name = 'PO No ' + d.po;
  let sh = ss.getSheetByName(name);
  if (sh) { sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart(); sh.clear(); }
  else { sh = ss.insertSheet(name, ss.getNumSheets()); }    // the next tab, after the last one
  sh.setHiddenGridlines(true);
  if (sh.getMaxColumns() < 12) sh.insertColumnsAfter(sh.getMaxColumns(), 12 - sh.getMaxColumns());

  // column widths: A..L
  [250, 110, 100, 60, 60, 60, 90, 100, 70, 130, 100, 110].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  sh.getRange('A1:L200').setFontFamily('Arial').setFontColor(INK).setVerticalAlignment('middle');

  let r = 1;
  // ---- title + status
  sh.getRange(r, 1, 1, 9).merge().setValue(d.title).setFontSize(16).setFontWeight('bold');
  sh.getRange(r, 10, 1, 2).merge().setValue('✓ ' + d.status).setHorizontalAlignment('center').setFontWeight('bold')
    .setBackground(d.status === 'Cancelled' ? '#fde8e8' : GREEN_LIGHT).setFontColor(d.status === 'Cancelled' ? '#b42318' : '#0b7a14');
  sh.setRowHeight(r, 34); r += 2;

  // ---- header cards, three per row (4 columns each): small grey label, bold value
  const cards = d.cards || [];
  for (let k = 0; k < cards.length; k += 3) {
    for (let c = 0; c < 3; c++) {
      const card = cards[k + c]; if (!card) continue;
      const col = 1 + c * 4, label = sh.getRange(r, col, 1, 4), value = sh.getRange(r + 1, col, 1, 4);
      label.merge().setValue(card[0]).setFontSize(9).setFontColor(MUTE).setBackground(CARD).setHorizontalAlignment('left');
      value.merge().setValue(card[1]).setFontSize(12).setFontWeight('bold').setBackground(CARD).setHorizontalAlignment('left');
      if (typeof card[1] === 'number') value.setNumberFormat(MONEY);
      else value.setNumberFormat('@');
      if (card[0] === 'Balance payable') value.setFontColor(Number(card[1]) > 0.005 ? '#b42318' : '#0b7a14');
      sh.getRange(r, col, 2, 4).setBorder(true, true, true, true, false, false, '#ffffff', SpreadsheetApp.BorderStyle.SOLID_THICK);
    }
    sh.setRowHeight(r, 20); sh.setRowHeight(r + 1, 26); r += 3;       // one blank row between card rows
  }

  // ---- medicines table
  const items = d.items || [];
  sh.getRange(r, 1, 1, 6).merge().setValue('Medicines (' + items.length + ')').setFontSize(13).setFontWeight('bold'); sh.setRowHeight(r, 28); r++;
  const heads = ['Medicine', 'Batch', 'Expiry', 'Qty', 'Free', 'Pack', 'Stock units', 'MRP/pack', 'GST', 'Rate/pack (ex GST)', 'Discount', 'Net'];
  sh.getRange(r, 1, 1, 12).setValues([heads]).setBackground(HEAD).setFontWeight('bold');
  sh.getRange(r, 4, 1, 9).setHorizontalAlignment('right'); sh.setRowHeight(r, 30); r++;
  const first = r;
  if (items.length) {
    const rows = items.map(function (x) { return [x.medicine, x.batch, x.expiry, x.qty, x.free, x.pack, x.stockUnits, x.mrp, x.gst, x.rate, x.discount, x.net]; });
    const rg = sh.getRange(r, 1, rows.length, 12);
    rg.setNumberFormat('@'); sh.getRange(r, 4, rows.length, 4).setNumberFormat('#,##0.##');
    sh.getRange(r, 8, rows.length, 1).setNumberFormat(MONEY); sh.getRange(r, 9, rows.length, 1).setNumberFormat('0%');
    sh.getRange(r, 10, rows.length, 3).setNumberFormat(MONEY);
    rg.setValues(rows);
    sh.getRange(r, 4, rows.length, 9).setHorizontalAlignment('right');
    rg.setBorder(null, null, true, null, null, true, '#e3e8ef', SpreadsheetApp.BorderStyle.SOLID);
    r += rows.length;
  }
  r++;

  // ---- totals box (right side, columns I:L)
  const totals = d.totals || [];
  totals.forEach(function (t, k) {
    const last = k === totals.length - 1;
    const lab = sh.getRange(r, 9, 1, 3).merge().setValue(t[0]).setBackground(GREEN_LIGHT);
    const val = sh.getRange(r, 12).setValue(t[1]).setNumberFormat(MONEY).setHorizontalAlignment('right').setBackground(GREEN_LIGHT).setFontWeight('bold');
    if (last) { lab.setFontWeight('bold').setFontSize(13); val.setFontSize(13).setFontColor(GREEN); sh.getRange(r, 9, 1, 4).setBorder(true, null, null, null, null, null, '#bfe5c4', SpreadsheetApp.BorderStyle.SOLID); }
    sh.setRowHeight(r, last ? 30 : 22); r++;
  });
  r++;

  // ---- payments
  const pays = d.payments || [];
  sh.getRange(r, 1, 1, 6).merge().setValue('Payments').setFontSize(13).setFontWeight('bold'); sh.setRowHeight(r, 28); r++;
  if (pays.length) {
    sh.getRange(r, 1, 1, 6).setValues([['Payment no.', 'Method', 'Paid on', 'Amount', 'Reference', 'Status']]).setBackground(HEAD).setFontWeight('bold'); r++;
    const prow = pays.map(function (p) { return [p.no, p.method, p.paidOn, p.amount, p.reference, p.status]; });
    const pg = sh.getRange(r, 1, prow.length, 6); pg.setNumberFormat('@'); sh.getRange(r, 4, prow.length, 1).setNumberFormat(MONEY); pg.setValues(prow);
    sh.getRange(r, 4, prow.length, 1).setHorizontalAlignment('right'); r += prow.length;
  } else {
    sh.getRange(r, 1, 1, 6).merge().setValue('No payments recorded yet.').setFontColor(MUTE); r++;
  }
  if (d.notes) { r++; sh.getRange(r, 1, 1, 12).merge().setValue('Note: ' + d.notes).setFontColor(MUTE).setWrap(true); r++; }
  r++;
  sh.getRange(r, 1, 1, 12).merge().setValue('Sent from the software on ' + d.sentAt + ' · this tab is rewritten whenever the bill changes').setFontSize(8).setFontColor(MUTE);

  sh.setFrozenRows(0);
  return name;
}

/** Optional: run once from the editor to check the connection (Run ▸ testLayout). */
function testLayout() {
  writeBill_({ po: 0, title: 'PO No. 0 · Purchase TEST', status: 'Received', cards: [['Purchase order no.', '0'], ['Supplier', 'TEST SUPPLIER'], ['Invoice total', 715]],
    items: [{ medicine: 'TEST 10 mg', batch: 'B1', expiry: '30 Apr 2028', qty: 1, free: 0, pack: 1, stockUnits: 1, mrp: 580, gst: 0.05, rate: 502.67, discount: 15.08, net: 487.59 }],
    totals: [['Taxable subtotal', 659.98], ['GST', 55.41], ['Total', 715]], payments: [], notes: '', sentAt: 'test' });
}

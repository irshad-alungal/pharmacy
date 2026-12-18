/**
 * PALLIKKAL PHARMACY — Purchase-to-Google-Sheets bridge
 *
 * One worksheet per purchase bill: "PO No 1", "PO No 2", ...
 * Repeated submissions overwrite the matching worksheet (idempotent).
 *
 * Deploy as Web App:
 *   Execute as: Me
 *   Who has access: Anyone
 *
 * Spreadsheet: the user's configured PALLIKKAL PHARMACY purchase workbook.
 */
const SPREADSHEET_ID = '15ONKMkahzB2lN_DBA4ucE_HD7lvw6yq423owT6Dgx_s';
const SECRET = ''; // Optional. If set, use the same value in google-sheets-config.js.

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const requestId = String(payload.requestId || '').trim();
    if (SECRET && payload.secret !== SECRET) throw new Error('Unauthorized request');

    const po = String(payload.purchaseNo || '').trim();
    if (!/^\d+$/.test(po)) throw new Error('Invalid purchase order number');

    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const tabName = 'PO No ' + po;
    let sh = ss.getSheetByName(tabName);
    if (!sh) sh = ss.insertSheet(tabName);
    sh.clear();

    const h = payload.header || {};
    const items = Array.isArray(payload.items) ? payload.items : [];
    const totals = payload.totals || {};
    const payments = Array.isArray(payload.payments) ? payload.payments : [];

    const rows = [
      ['PALLIKKAL PHARMACY — PURCHASE BILL'],
      ['Purchase Order No.', po, 'Supplier Invoice No.', safeText_(h.supplier_invoice_no || h.invoice_no)],
      ['Invoice Date', safeText_(h.invoice_date), 'Supplier / Distributor', safeText_(h.distributor_name)],
      ['Supplier GSTIN', safeText_(h.supplier_gstin), 'Payment Terms', safeText_(h.payment_terms)],
      ['Due Date', safeText_(h.due_date), 'Order Reference', safeText_(h.order_no)],
      ['Order Date', safeText_(h.order_date), 'Notes', safeText_(h.notes)],
      [],
      ['Medicine', 'Batch No.', 'Expiry', 'Qty', 'Free Qty', 'Pack', 'Stock Units', 'MRP / Pack', 'Rate / Pack (ex GST)', 'Discount', 'GST %', 'Net Amount']
    ];

    items.forEach(it => {
      const qty = number_(it.qty);
      const freeQty = number_(it.free_qty);
      const pack = number_(it.pack) || 1;
      const rate = number_(it.price);
      const discount = number_(it.discount);
      const gst = number_(it.tax_rate);
      const calculatedNet = Math.max(0, qty * rate - discount) * (1 + gst / 100);
      const net = it.line_net !== null && it.line_net !== undefined && it.line_net !== ''
        ? number_(it.line_net)
        : calculatedNet;

      rows.push([
        safeText_(it.medicine_name || it.name || it.medicine_id),
        safeText_(it.batch_no),
        safeText_(it.expiry),
        qty,
        freeQty,
        pack,
        (qty + freeQty) * pack,
        number_(it.mrp),
        rate,
        discount,
        gst,
        net
      ]);
    });

    rows.push([]);
    rows.push(['Subtotal', '', '', '', '', '', '', '', '', '', '', number_(totals.subtotal)]);
    rows.push(['GST', '', '', '', '', '', '', '', '', '', '', number_(totals.gst)]);
    rows.push(['Invoice Discount', '', '', '', '', '', '', '', '', '', '', number_(totals.discount)]);
    rows.push(['Freight', '', '', '', '', '', '', '', '', '', '', number_(totals.freight)]);
    rows.push(['Round Off', '', '', '', '', '', '', '', '', '', '', number_(totals.roundOff)]);
    rows.push(['Invoice Total', '', '', '', '', '', '', '', '', '', '', number_(totals.total)]);

    if (payments.length) {
      rows.push([]);
      rows.push(['PAYMENTS']);
      rows.push(['Payment No.', 'Date', 'Method', 'Reference', 'Amount']);
      payments.forEach(p => rows.push([
        safeText_(p.payment_no),
        safeText_(p.created_at),
        safeText_(p.method),
        safeText_(p.reference),
        number_(p.amount)
      ]));
    }

    const width = Math.max(12, ...rows.map(r => r.length));
    const values = rows.map(r => {
      const row = r.slice();
      while (row.length < width) row.push('');
      return row;
    });
    sh.getRange(1, 1, values.length, width).setValues(values);
    sh.setFrozenRows(8);
    sh.getRange(1, 1, 1, width).merge()
      .setFontWeight('bold').setFontSize(14).setBackground('#17365d').setFontColor('#ffffff');
    sh.getRange(8, 1, 1, 12).setFontWeight('bold').setBackground('#dce6f1');
    sh.getRange(1, 1, values.length, width).setVerticalAlignment('middle');
    sh.getRange(9, 4, Math.max(items.length, 1), 9).setNumberFormat('#,##0.00');
    sh.autoResizeColumns(1, width);
    sh.setColumnWidth(1, Math.max(180, sh.getColumnWidth(1)));
    sh.getRange(1, 1, values.length, width).setWrap(true);

    const result = { ok: true, sheet: tabName, rows: items.length };
    saveRequestResult_(requestId, result);
    return json_(result);
  } catch (err) {
    const result = { ok: false, error: String(err && err.message ? err.message : err) };
    try {
      const failedPayload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
      saveRequestResult_(String(failedPayload.requestId || '').trim(), result);
    } catch (_) {}
    return json_(result);
  }
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.action === 'status') {
    const requestId = String(params.requestId || '').trim();
    const callback = String(params.callback || '');
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(callback)) {
      return json_({ ok: false, error: 'Invalid JSONP callback name' });
    }
    const cached = requestId ? CacheService.getScriptCache().get('ppsync_' + requestId) : null;
    const result = cached ? JSON.parse(cached) : { ok: false, pending: true };
    return ContentService.createTextOutput(callback + '(' + JSON.stringify(result) + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return json_({ ok: true, service: 'PALLIKKAL PHARMACY purchase sync', spreadsheet: SPREADSHEET_ID });
}

function saveRequestResult_(requestId, result) {
  if (!requestId) return;
  CacheService.getScriptCache().put('ppsync_' + requestId, JSON.stringify(result), 600);
}

function number_(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function safeText_(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  // Prevent values originating from invoice text fields from being interpreted as formulas.
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

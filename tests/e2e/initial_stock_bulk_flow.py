# v96 · Initial stock: export to Excel (qty entered, sold / used, stock now), bulk update from the edited sheet, edit screen saves only changes.
import json, re, os, datetime, zoneinfo, urllib.request, openpyxl
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
A = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
HERE = os.path.dirname(os.path.abspath(__file__))
XLSX_JS = open(os.path.join(HERE, 'vendor', 'xlsx.full.min.js'), encoding='utf-8').read()
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:500]))
def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'user': A, 'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read()).get('data')
def bq(bn): return float(SQL("select coalesce(sum(qty),0)::numeric q from medicine_batches where batch_no=$1", [bn])[0]['q'])
def open_tab(pg):
    pg.goto(BASE + '/inventory.html?view=opening'); pg.wait_for_selector('#os-template'); pg.wait_for_timeout(800)
def fill_row(pg, i, v):
    r = f'#os-rows tr[data-index="{i}"] '
    for f, x in zip(['item', 'batch', 'pack', 'qty', 'exp', 'srate', 'prate', 'gst'], v): pg.fill(r + f'[data-field="{f}"]', x)
    pg.keyboard.press('Escape')
def export(pg, path):
    with pg.expect_download() as d: pg.click('#os-export')
    d.value.save_as(path); return openpyxl.load_workbook(path)
def upload(pg, path):
    pg.set_input_files('#os-bulk-file', path); pg.wait_for_selector('dialog.os-bulk-dlg[open]', timeout=10000); pg.wait_for_timeout(300)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/xlsx.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=XLSX_JS))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/(?!npm/xlsx).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{A}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{A}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    open_tab(pg)
    rows = [('Bulk Tab', 'BT-1', '10', '200', '2028-12-31', '50', '35', '12'), ('Bulk Syrup', 'BS-1', '1', '25', '2028-10-31', '85', '60', '12'), ('Bulk Caps', 'BC-1', '15', '60', '2028-09-30', '120', '90', '5')]
    for i, v in enumerate(rows):
        pg.click('#os-add'); pg.wait_for_timeout(150); fill_row(pg, i, v)
    pg.click('#os-submit'); pg.wait_for_timeout(3500)
    ok('Initial stock submitted', 'submitted' in pg.inner_text('#os-msg').lower(), pg.inner_text('#os-msg'))
    # 20 units of BT-1 sold
    SQL("update medicine_batches set qty = qty - 20 where batch_no='BT-1'")
    SQL("update inventory_cost_layers set remaining_qty = remaining_qty - 20 where batch_id=(select id from medicine_batches where batch_no='BT-1')")
    SQL(f"insert into stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,created_by,reason) select branch_id, medicine_id, id, 'sale_out', -20, 'sales_invoice', '{A}', 'test' from medicine_batches where batch_no='BT-1'")
    open_tab(pg)
    ok('Export and Bulk update buttons shown', pg.is_visible('#os-export') and pg.is_visible('label[for="os-bulk-file"]'))
    ok('Grid shows “20 sold” under the qty', '20 sold' in pg.inner_text('#os-rows'))
    wb = export(pg, '/tmp/os_export.xlsx'); ws = wb['Initial Stock']
    head = [c.value for c in ws[1]]
    ok('Export has Row ID, the template columns, Sold / used, Stock now, Lowest Qty allowed, Remove', all(h in head for h in ['Row ID', 'Item Name', 'Batch', 'Pack', 'Qty', 'Exp', 'Srate', 'Prate', 'Urate', 'GST %', 'Sold / used (units)', 'Stock now (units)', 'Lowest Qty allowed', 'Remove']), head)
    col = {h: i for i, h in enumerate(head)}
    data = {r[col['Batch']].value: r for r in ws.iter_rows(min_row=2) if r[col['Batch']].value in ('BT-1', 'BS-1', 'BC-1')}
    ok('Export: BT-1 qty 200, sold 20, stock now 180', (data['BT-1'][col['Qty']].value, data['BT-1'][col['Sold / used (units)']].value, data['BT-1'][col['Stock now (units)']].value) == (200, 20, 180), [x.value for x in data['BT-1']])
    ok('Export: expiry as DD-MM-YYYY, “How to update” sheet', data['BT-1'][col['Exp']].value == '31-12-2028' and 'How to update' in wb.sheetnames)
    # 1) qty below sold → problem, nothing saved
    data['BT-1'][col['Qty']].value = 10
    wb.save('/tmp/os_bad.xlsx'); upload(pg, '/tmp/os_bad.xlsx')
    t = pg.inner_text('dialog.os-bulk-dlg')
    ok('Qty below sold is shown as a problem with the Excel row', 'Problem' in t and '20 unit(s) already sold' in t, t[:400])
    ok('Apply is disabled while there are problems', pg.is_disabled('#os-bulk-apply'))
    pg.click('dialog.os-bulk-dlg [data-x]'); pg.wait_for_timeout(300)
    ok('Cancel: nothing changed', bq('BT-1') == 180 and 'cancelled' in pg.inner_text('#os-msg').lower())
    # 2) real changes: BT-1 qty 150, BS-1 prate 70, BC-1 removed, new row
    data['BT-1'][col['Qty']].value = 150
    data['BS-1'][col['Prate']].value = 70
    data['BC-1'][col['Remove']].value = 'Yes'
    ws.append([None, 99, 'Bulk New Drops', 'Excel Agency', 'BN-1', 1, 12, '30-06-2029', 40, 28, None, 12])
    wb.save('/tmp/os_good.xlsx'); upload(pg, '/tmp/os_good.xlsx')
    t = pg.inner_text('dialog.os-bulk-dlg')
    ok('Preview: 2 to change · 1 new · 1 to remove', '2 row(s) to change · 1 new · 1 to remove' in t, t[:300])
    ok('Preview shows old → new values', 'Qty 200 → 150' in t.replace('\n', ' ') and 'Prate 60 → 70' in t.replace('\n', ' '), t)
    w = pg.evaluate("() => { const l = document.querySelector('.os-bulk-wrap'); return [l.scrollWidth, l.clientWidth] }")
    ok('Preview has no sideways scrolling', w[0] <= w[1] + 1, w)
    pg.click('#os-bulk-apply'); pg.wait_for_timeout(300)
    ok('Reason required', pg.is_visible('dialog.os-bulk-dlg') and 'bad' in (pg.get_attribute('#os-bulk-reason', 'class') or ''))
    pg.fill('#os-bulk-reason', 'Stock count corrected'); pg.click('#os-bulk-apply'); pg.wait_for_timeout(3500)
    ok('Saved message', '2 row(s) changed, 1 added, 1 removed' in pg.inner_text('#os-msg'), pg.inner_text('#os-msg'))
    ok('Stock: BT-1 150 − 20 sold = 130, BC-1 gone, BN-1 12', (bq('BT-1'), bq('BC-1'), bq('BN-1')) == (130, 0, 12), (bq('BT-1'), bq('BC-1'), bq('BN-1')))
    ok('BS-1 unit cost now 70', float(SQL("select unit_cost::numeric c from medicine_batches where batch_no='BS-1'")[0]['c']) == 70)
    ok('New medicine and distributor created', bool(SQL("select 1 from medicines where name='Bulk New Drops'")) and bool(SQL("select 1 from distributors where name='Excel Agency'")))
    au = SQL("select after_data from audit_logs where action='opening_stock_edited' and reason='Stock count corrected'")
    ok('Audited as an Excel update', au and au[0]['after_data']['source'] == 'excel', au)
    # 3) same sheet again → no changes
    wb2 = export(pg, '/tmp/os_again.xlsx'); upload(pg, '/tmp/os_again.xlsx')
    ok('Uploading the export unchanged → “No changes found”', 'No changes found' in pg.inner_text('dialog.os-bulk-dlg') and pg.is_disabled('#os-bulk-apply'))
    pg.click('dialog.os-bulk-dlg [data-x]'); pg.wait_for_timeout(300)
    # 4) edit screen: one change → saved with the bulk function (only that row)
    pg.click('#os-edit-start'); pg.wait_for_timeout(300)
    names = [pg.input_value(f'#os-rows tr[data-index="{i}"] [data-field="batch"]') for i in range(pg.locator('#os-rows tr[data-index]').count())]
    i = names.index('BN-1')
    pg.fill(f'#os-rows tr[data-index="{i}"] [data-field="qty"]', '15')
    pg.fill('#os-reason', 'Edit screen'); pg.click('#os-edit-save-all'); pg.wait_for_timeout(2500)
    ok('Edit screen saves only the changed row', '1 row(s) changed, 0 added, 0 removed' in pg.inner_text('#os-msg') and bq('BN-1') == 15, pg.inner_text('#os-msg'))
    pg.click('#os-edit-start'); pg.wait_for_timeout(300)
    j = names.index('BT-1')
    pg.fill(f'#os-rows tr[data-index="{j}"] [data-field="qty"]', '5'); pg.fill('#os-reason', 'x'); pg.click('#os-edit-save-all'); pg.wait_for_timeout(1200)
    ok('Edit screen: qty below sold refused before saving', 'cannot be less than 20' in pg.inner_text('#os-msg'), pg.inner_text('#os-msg'))
    ok('No page errors', not errs, errs)
    b.close()
print(f'\n{P} passed, {F} failed')

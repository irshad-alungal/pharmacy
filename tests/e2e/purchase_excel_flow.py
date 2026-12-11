# v97 · Purchase bill: export the lines to Excel, change the sheet, upload — changes go into the edit form, Save changes applies them.
import json, re, os, datetime, zoneinfo, urllib.request, openpyxl
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'; A = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
HERE = os.path.dirname(os.path.abspath(__file__))
XLSX_JS = open(os.path.join(HERE, 'vendor', 'xlsx.full.min.js'), encoding='utf-8').read()
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:500]))
def api(kind, body):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': A, **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
SQL = lambda s, p=None: api('ownersql', {'sql': s, 'params': p or []}).get('data')
mid = lambda n: SQL("select id from medicines where name like $1 limit 1", [n + '%'])[0]['id']
dist = SQL("select id from distributors order by name limit 1")[0]['id']
r = api('rpc', {'name': 'confirm_purchase_v2', 'args': {'p_header': {'distributor_id': dist, 'invoice_no': 'XL-501', 'invoice_date': TODAY}, 'p_items': [
    {'medicine_id': mid('Cetirizine'), 'batch_no': 'XC1', 'expiry': '2028-06-30', 'pack': 10, 'qty': 5, 'free_qty': 0, 'price': 100, 'tax_rate': 12, 'mrp': 180},
    {'medicine_id': mid('Dolo'), 'batch_no': 'XD1', 'expiry': '2028-08-31', 'pack': 15, 'qty': 4, 'free_qty': 0, 'price': 300, 'tax_rate': 12, 'mrp': 450},
    {'medicine_id': mid('Azithral'), 'batch_no': 'XA1', 'expiry': '2028-09-30', 'pack': 3, 'qty': 2, 'free_qty': 0, 'price': 200, 'tax_rate': 12, 'mrp': 360}], 'p_payment': None, 'p_draft': None}})
pid = r['data']
ok('Purchase bill XL-501 with 3 lines', bool(pid), r)
# 10 units of XD1 sold
SQL("update medicine_batches set qty = qty - 10 where batch_no='XD1'")
SQL("update inventory_cost_layers set remaining_qty = remaining_qty - 10 where batch_id=(select id from medicine_batches where batch_no='XD1')")
SQL(f"insert into stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,created_by,reason) select branch_id, medicine_id, id, 'sale_out', -10, 'sales_invoice', '{A}', 'test' from medicine_batches where batch_no='XD1'")
def lines(): return {x['batch_no']: x for x in api('rpc', {'name': 'purchase_edit_load', 'args': {'p_invoice': pid}})['data']['items']}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/xlsx.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=XLSX_JS))
    c.add_init_script(f"localStorage.setItem('e2e_user','{A}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{A}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    def open_edit():
        pg.goto(BASE + f'/purchases.html?id={pid}'); pg.wait_for_selector('#viewDialog[open] [data-vact="editbill"]'); pg.click('#viewDialog[open] [data-vact="editbill"]')
        pg.wait_for_selector('#beLines .be-line'); pg.wait_for_timeout(400)
    open_edit()
    ok('Edit purchase has Export / Bulk update from Excel', pg.is_visible('#beXlExport') and pg.is_visible('label[for="beXlFile"]'))
    with pg.expect_download() as d: pg.click('#beXlExport')
    d.value.save_as('/tmp/pl.xlsx'); wb = openpyxl.load_workbook('/tmp/pl.xlsx'); ws = wb['Bill lines']
    head = [c.value for c in ws[1]]; col = {h: i for i, h in enumerate(head)}
    ok('Sheet columns', head[:4] == ['Line ID', 'Row', 'Medicine', 'Batch'] and 'Sold units' in head and 'Remove' in head and 'How to update' in wb.sheetnames, head)
    R = {r[col['Batch']].value: r for r in ws.iter_rows(min_row=2)}
    ok('Sheet: 3 lines, expiry MM/YY, sold units shown', len(R) == 3 and R['XC1'][col['Expiry (MM/YY)']].value == '06/28' and R['XD1'][col['Sold units']].value == 10 and R['XD1'][col['Lowest Qty (packs)']].value == 1, [[c.value for c in r] for r in R.values()])
    # problems first
    R['XD1'][col['Pack']].value = 10
    R['XC1'][col['Expiry (MM/YY)']].value = '13/28'
    ws.append(['', 4, 'No Such Medicine', 'NB1', '06/29', 1, 1, 0, 10, '', 12, 20])
    wb.save('/tmp/pl_bad.xlsx'); pg.set_input_files('#beXlFile', '/tmp/pl_bad.xlsx'); pg.wait_for_selector('dialog.be-xl-dlg[open]')
    t = pg.inner_text('dialog.be-xl-dlg')
    ok('Problems listed: pack of a sold line, bad expiry, unknown medicine', 'pack cannot change' in t and 'not valid' in t and 'not in Medicines' in t, t[:600])
    ok('Nothing can be applied while there are problems', pg.is_disabled('dialog.be-xl-dlg button[type="submit"]'))
    pg.click('dialog.be-xl-dlg [data-x]'); pg.wait_for_timeout(200)
    # good sheet
    wb = openpyxl.load_workbook('/tmp/pl.xlsx'); ws = wb['Bill lines']; R = {r[col['Batch']].value: r for r in ws.iter_rows(min_row=2)}
    R['XC1'][col['Qty (packs)']].value = 6; R['XC1'][col['Rate / pack']].value = 95; R['XC1'][col['Discount (₹ or %)']].value = '5%'
    R['XD1'][col['Expiry (MM/YY)']].value = '09/28'; R['XD1'][col['Batch']].value = 'XD1'
    R['XA1'][col['Remove']].value = 'Yes'
    ws.append(['', 4, 'Pan', 'XP1', '12/29', 15, 2, 1, 1500, '', 12, 2250, '3004'])
    wb.save('/tmp/pl_good.xlsx'); pg.set_input_files('#beXlFile', '/tmp/pl_good.xlsx'); pg.wait_for_selector('dialog.be-xl-dlg[open]')
    t = pg.inner_text('dialog.be-xl-dlg').replace('\n', ' ')
    ok('Preview: 2 changed · 1 new · 1 to remove', '2 line(s) to change · 1 new · 1 to remove' in t, t[:300])
    ok('Preview shows old → new', 'Qty 5 → 6' in t and 'Rate 100 → 95' in t and 'Expiry 08/28 → 09/28' in t, t)
    w = pg.evaluate("() => { const l = document.querySelector('.be-xl-wrap'); return [l.scrollWidth, l.clientWidth] }")
    ok('Preview has no sideways scrolling', w[0] <= w[1] + 1, w)
    pg.click('dialog.be-xl-dlg button[type="submit"]'); pg.wait_for_timeout(400)
    ok('Changes put into the form and highlighted', pg.locator('#beLines .be-line').count() == 3 and pg.locator('#beLines .be-xl-chg').count() == 3 and 'From Excel' in pg.inner_text('.be-msg'), pg.inner_text('.be-msg'))
    ok('Nothing saved yet', float(lines()['XC1']['qty']) == 5)
    pg.click('#beSave'); pg.wait_for_timeout(3000)
    L = lines()
    ok('Saved: XC1 6 packs at 95 with 5% discount', float(L['XC1']['qty']) == 6 and float(L['XC1']['price']) == 95 and abs(float(L['XC1']['discount']) - 28.5) < 0.01, L.get('XC1'))
    ok('Saved: XD1 expiry 30-09-2028', str(L['XD1']['expiry'])[:10] == '2028-09-30', L.get('XD1'))
    ok('Saved: XA1 removed, Pan line added (2 packs + 1 free of 15)', 'XA1' not in L and 'XP1' in L and float(L['XP1']['qty']) == 2 and float(L['XP1']['free_qty']) == 1, list(L))
    ok('Stock follows: XC1 60, XA1 0, XP1 45, XD1 60 − 10 sold = 50', [float(SQL("select coalesce(sum(qty),0)::numeric q from medicine_batches where batch_no=$1", [x])[0]['q']) for x in ('XC1', 'XA1', 'XP1', 'XD1')] == [60, 0, 45, 50])
    ok('No page errors', not errs, errs)
    b.close()
print(f'\n{P} passed, {F} failed')

# v99.1 · Medicine sales & fast movers: from–to dates, every medicine sold, qty / amount / stock, sort by quantity
# (default) or amount, returns deducted, bill discount shared, days left, reorder, ABC, compare, filters, downloads.
import json, re, os, datetime, zoneinfo, urllib.request, openpyxl
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'; A = '0c000000-0000-0000-0000-000000000001'; STAFF = '0c000000-0000-0000-0000-000000000002'
IST = zoneinfo.ZoneInfo('Asia/Kolkata'); TODAY = datetime.datetime.now(IST).strftime('%Y-%m-%d')
HERE = os.path.dirname(os.path.abspath(__file__)); V = os.path.join(HERE, 'vendor')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:600]))
def api(kind, body, user=A):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': user, **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
SQL = lambda s, p=None: api('ownersql', {'sql': s, 'params': p or []}).get('data')
R = lambda n, a, user=A: api('rpc', {'name': n, 'args': a}, user)
mid = lambda n: SQL("select id from medicines where name=$1", [n])[0]['id']
def sell(med, qty, cart, disc=0):
    a = R('billing_allocate', {'p_cart': cart, 'p_medicine': mid(med), 'p_qty': qty})['data']
    tot = round(sum(R('billing_calc_line', {'p_mrp': r['mrp'], 'p_qty': r['qty'], 'p_discount_pct': r['default_discount_pct'], 'p_gst_pct': r['tax_rate'], 'p_price_includes_tax': r['price_includes_tax']})['data'][0]['total_amount'] for r in a['rows']), 2)
    r = R('finalize_sale_v3', {'p_customer': None, 'p_items': [{'batch_id': r['batch_id'], 'qty': r['qty']} for r in a['rows']], 'p_payments': [{'method': 'cash', 'amount': round(tot - disc, 2)}], 'p_discount': disc, 'p_cart': cart, 'p_expected_total': None, 'p_patient': {}})
    if r.get('error'): print('sell error', r['error'])
    return r.get('data'), tot
# Dolo: 3 bills (2+3+4 = 9), Pan: 1 bill of 1, Cetirizine: 2 bills of 5 (one with ₹10 bill discount), then 2 Cetirizine returned
inv = [sell('Dolo', 2, '55555555-0000-0000-0000-000000000001'), sell('Dolo', 3, '55555555-0000-0000-0000-000000000002'), sell('Dolo', 4, '55555555-0000-0000-0000-000000000003'),
       sell('Pan', 1, '55555555-0000-0000-0000-000000000004'), sell('Cetirizine', 5, '55555555-0000-0000-0000-000000000005'), sell('Cetirizine', 5, '55555555-0000-0000-0000-000000000006', disc=10)]
ri = R('returnable_items', {'p_invoice': inv[4][0]})['data']
R('process_sales_return', {'p_invoice': inv[4][0], 'p_items': [{'sales_item_id': ri[0]['sales_item_id'], 'qty': 2, 'disposition': 'restock'}], 'p_method': 'cash', 'p_reason': 'test'})
# an old sale (40 days ago) for the "period before" and "last sold" checks
old = (datetime.datetime.now(IST).date() - datetime.timedelta(days=40)).isoformat()
SQL("update sales_invoices set created_at = (($1::date + time '11:00') at time zone 'Asia/Kolkata') where id = $2", [old, inv[3][0]])
rpc = R('sales_medicine_movement', {'p_from': TODAY, 'p_to': TODAY, 'p_include_unsold': False})['data']
by = {r['name']: r for r in rpc}
ok('Function: Dolo 9 units in 3 bills; Cetirizine 10 − 2 returned = 8; Pan (sold 40 days ago) not in today', by['Dolo']['net_qty'] == 9 and by['Dolo']['bills'] == 3 and by['Cetirizine']['qty_sold'] == 10 and by['Cetirizine']['qty_returned'] == 2 and by['Cetirizine']['net_qty'] == 8 and 'Pan' not in by, {k: (v['qty_sold'], v['qty_returned'], v['bills']) for k, v in by.items()})
cet_lines = float(SQL("select sum(si.line_total) s from sales_items si join medicines m on m.id=si.medicine_id where m.name='Cetirizine'")[0]['s'])
cet_ret = float(SQL("select sum(line_total) s from sales_return_items")[0]['s'])
ok('Function: amount = lines − bill discount share − returns', abs(by['Cetirizine']['net_amount'] - (cet_lines - 10 - cet_ret)) < 0.02 and abs(by['Cetirizine']['bill_discount'] - 10) < 0.01, (by['Cetirizine'], cet_lines, cet_ret))
stock = float(SQL("select sum(qty) s from medicine_batches b join medicines m on m.id=b.medicine_id where m.name='Dolo' and b.expiry > now()::date and not coalesce(b.quarantined,false)")[0]['s'])
ok('Function: stock now = sellable batches', by['Dolo']['stock_sellable'] == stock, (by['Dolo']['stock_sellable'], stock))
ok('Function: profit uses real batch cost', by['Dolo']['est_cost'] > 0 and abs(by['Dolo']['est_profit'] - (by['Dolo']['net_amount'] - by['Dolo']['est_cost'])) < 0.02, by['Dolo'])
r_all = R('sales_medicine_movement', {'p_from': TODAY, 'p_to': TODAY, 'p_include_unsold': True})['data']
ok('Function: include unsold → medicines with stock but no sales (Azithral, Pan) as well', {'Azithral', 'Pan'} <= {r['name'] for r in r_all} and next(r for r in r_all if r['name'] == 'Pan')['last_sold_ever'] == old)
e = R('sales_medicine_movement', {'p_from': TODAY, 'p_to': TODAY, 'p_include_unsold': False}, STAFF)
ok('Function: billing staff cannot see sales totals', e.get('error') and 'administrators' in e['error']['message'], e)
e = R('sales_medicine_movement', {'p_from': TODAY, 'p_to': '2020-01-01', 'p_include_unsold': False})
ok('Function: from after to is refused', e.get('error') is not None)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open(os.path.join(V, 'jspdf.esm.js'), encoding='utf-8').read()))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/exceljs.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open(os.path.join(V, 'exceljs.min.js'), encoding='utf-8').read()))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/(?!jspdf|exceljs|xlsx).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{A}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{A}',date:'{TODAY}'}}));localStorage.removeItem('pp_mm_v1');")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector('#moveBtn'); pg.wait_for_timeout(1500)
    pg.click('#topAll'); pg.wait_for_selector('#medMoveDialog[open] [data-rows] tr[data-id]', timeout=15000); pg.wait_for_timeout(500)
    ok('View All opens "Medicine sales & fast movers" with from / to dates', pg.is_visible('#mmFrom') and pg.is_visible('#mmTo') and pg.input_value('#mmTo') == TODAY)
    pg.fill('#mmFrom', TODAY); pg.fill('#mmTo', TODAY); pg.click('#medMoveDialog [data-apply]'); pg.wait_for_timeout(1200)
    names = lambda: [x.split('\n')[0] for x in pg.locator('#medMoveDialog [data-rows] tr[data-id] .mm-name button').all_inner_texts()]
    ok('Today: medicines sold, highest quantity first (Dolo 9, Cetirizine 8)', names()[:2] == ['Dolo 650 mg', 'Cetirizine 10 mg'], names())
    row = pg.locator('#medMoveDialog tr[data-id]', has_text='Cetirizine')
    t = row.inner_text()
    ok('Each row: qty sold (returns shown), bills, sales amount, profit, stock now, days left, last sold', '8' in t and '10 − 2 ret.' in t and '₹' in t and 'margin' in t and 'day' in t, t)
    stock_txt = pg.locator('#medMoveDialog tr[data-id]', has_text='Dolo').locator('td').nth(5).inner_text()
    ok('Current stock shown', stock_txt.startswith(str(int(stock))), stock_txt)
    pg.select_option('#mmSort', 'amount'); pg.wait_for_timeout(300)
    amts = [float(re.sub(r'[^\d.]', '', x.split('\n')[0])) for x in pg.locator('#medMoveDialog tr[data-id] td:nth-child(4)').all_inner_texts()]
    ok('Sort by sales amount (highest revenue first)', amts == sorted(amts, reverse=True) and len(amts) >= 2, amts)
    pg.click('#medMoveDialog th[data-s="amount"]'); pg.wait_for_timeout(200)
    amts2 = [float(re.sub(r'[^\d.]', '', x.split('\n')[0])) for x in pg.locator('#medMoveDialog tr[data-id] td:nth-child(4)').all_inner_texts()]
    ok('Clicking the column again reverses it', amts2 == sorted(amts))
    pg.click('#medMoveDialog th[data-s="qty"]'); pg.wait_for_timeout(200)
    k = pg.inner_text('#medMoveDialog [data-kpis]')
    ok('Summary: medicines sold, units, sales amount, profit, 80% of sales from, fast movers', all(x in k.upper() for x in ['MEDICINES SOLD', 'UNITS SOLD', 'SALES AMOUNT', 'EST. PROFIT', '80% OF SALES FROM', 'FAST MOVERS']) and '\n2\n' in k and '\n17\n' in k, k)
    ok('ABC class and rank badges', pg.locator('#medMoveDialog .mm-abc.A').count() >= 1 and pg.locator('#medMoveDialog .mm-rank.t1').count() == 1)
    pg.fill('#mmQ', 'ceti'); pg.wait_for_timeout(300)
    ok('Search', names() == ['Cetirizine 10 mg'], names()); pg.fill('#mmQ', ''); pg.wait_for_timeout(300)
    SQL("update medicines set dosage_form='Tablet' where name='Dolo'"); SQL("update medicines set dosage_form='Syrup' where name='Cetirizine'")
    pg.click('[data-chips] [data-p="30"]'); pg.wait_for_timeout(1200)
    ok('Quick period: last 30 days (Pan sold 40 days ago not included)', 'Pan 40 mg' not in names() and pg.input_value('#mmFrom') == (datetime.datetime.now(IST).date() - datetime.timedelta(days=29)).isoformat(), names())
    pg.click('[data-chips] [data-p="90"]'); pg.wait_for_timeout(1200)
    ok('Quick period: last 90 days includes Pan', 'Pan 40 mg' in names(), names())
    pg.select_option('#mmForm', 'Tablet'); pg.wait_for_timeout(300)
    ok('Dosage form filter', names() == ['Dolo 650 mg'], names()); pg.select_option('#mmForm', '')
    pg.click('[data-chips] [data-p="today"]'); pg.wait_for_timeout(1200)
    pg.select_option('#mmShow', 'unsold'); pg.wait_for_timeout(1200)
    ok('Not sold but in stock (slow / dead stock)', set(names()) >= {'Azithral 500 mg', 'Pan 40 mg'} and 'Dolo 650 mg' not in names(), names())
    pg.select_option('#mmShow', 'sold'); pg.wait_for_timeout(800)
    ok('Compare with the period before (on by default) shows New / ▲ ▼', pg.is_checked('#mmCmp') and pg.locator('#medMoveDialog .mm-new, #medMoveDialog .mm-up, #medMoveDialog .mm-down').count() >= 1)
    pg.click('#mmCmp'); pg.wait_for_timeout(1200)
    ok('… and can be switched off', pg.locator('#medMoveDialog .mm-new, #medMoveDialog .mm-up, #medMoveDialog .mm-down').count() == 0)
    pg.click('#mmCmp'); pg.wait_for_timeout(1000)
    pg.screenshot(path='/tmp/t98/mm1.png')
    with pg.expect_download() as dl: pg.click('#medMoveDialog [data-xls]')
    dl.value.save_as('/tmp/mm.xlsx'); ws = openpyxl.load_workbook('/tmp/mm.xlsx').active
    vals = [[cc.value for cc in r] for r in ws.iter_rows()]
    flat = json.dumps(vals, default=str)
    ok('Excel download with every listed medicine and totals', 'Dolo 650 mg' in flat and 'Cetirizine 10 mg' in flat and 'Sales amount (Rs.)' in flat and 'Days left' in flat, flat[:400])
    with pg.expect_download() as dl: pg.click('#medMoveDialog [data-pdf]')
    dl.value.save_as('/tmp/mm.pdf'); ok('PDF download', open('/tmp/mm.pdf', 'rb').read()[:4] == b'%PDF')
    pg.locator('#medMoveDialog .mm-name button', has_text='Dolo').click(); pg.wait_for_timeout(1500)
    ok('Clicking a medicine shows its bills in the sales list', not pg.locator('#medMoveDialog').count() and pg.input_value('#sq') == 'Dolo' and pg.locator('#rows tr').count() >= 3)
    pg.click('#moveBtn'); pg.wait_for_selector('#medMoveDialog[open] [data-rows] tr'); pg.wait_for_timeout(800)
    ok('The choices are remembered (sort / compare)', pg.input_value('#mmSort') == 'qty')
    for w in (1024, 390):
        pg.set_viewport_size({'width': w, 'height': 800}); pg.wait_for_timeout(500)
        sw = pg.evaluate("() => { const e = document.querySelector('#medMoveDialog .mm-wrap'); return e.scrollWidth - e.clientWidth }")
        ok(f'{w}px: no sideways scrolling', sw <= 1, sw)
    ok('No page errors', not errs, errs)
    b.close()
print(f'\n{P} passed, {F} failed')

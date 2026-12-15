# v99.9 · Daily Sales & Expense Report (0058): every line checked against the database; PDF; cash entries; report lines.
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'admin': '0c000000-0000-0000-0000-000000000006', 'pharmacist': '0c000000-0000-0000-0000-000000000004', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
IST = zoneinfo.ZoneInfo('Asia/Kolkata')
TODAY = datetime.datetime.now(IST).strftime('%Y-%m-%d')
MS = TODAY[:8] + '01'
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def R(name, args=None, user='super_admin'):
    r = api('rpc', {'name': name, 'args': args or {}}, user)
    if r.get('error'): print('rpc', name, r['error'])
    return r.get('data')
def Q(t, cols, user='super_admin', **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)}, user)['data']
def SQL(sql, params=None):
    r = api('ownersql', {'sql': sql, 'params': params or []})
    if r.get('error'): print('sql', r['error'])
    return r.get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
num = lambda s: float(re.sub(r'[^0-9.\-]', '', s.replace('−', '-')) or 0)
def inr0(v):
    neg = float(v) < 0 and round(abs(float(v))) > 0
    v = round(abs(float(v))); s = str(v)
    if len(s) > 3: h, t = s[:-3], s[-3:]; h = re.sub(r'(\d)(?=(\d\d)+$)', r'\1,', h); s = h + ',' + t
    return ('−' if neg else '') + '₹' + s

import subprocess
ravi = SQL("select id from customers where name='Ravi Kumar'")[0]
SQL("update medicine_batches set qty = 300 where batch_no in ('C-1','P-1')")
def sell(med, qty, pays, customer=None, cart=None):
    import uuid; cart = cart or str(uuid.uuid4())
    mid = Q('medicines', 'id,name', filters=[['eq', 'name', med]])[0]['id']
    a = R('billing_allocate', {'p_cart': cart, 'p_medicine': mid, 'p_qty': qty})
    tot = round(sum(R('billing_calc_line', {'p_mrp': r['mrp'], 'p_qty': r['qty'], 'p_discount_pct': r['default_discount_pct'], 'p_gst_pct': r['tax_rate'], 'p_price_includes_tax': r['price_includes_tax']})[0]['total_amount'] for r in a['rows']), 2)
    return R('finalize_sale_v3', {'p_customer': customer, 'p_items': [{'batch_id': r['batch_id'], 'qty': r['qty']} for r in a['rows']], 'p_payments': pays(tot), 'p_discount': 0, 'p_cart': cart, 'p_expected_total': None, 'p_patient': {}}), tot
before = R('daily_report', {'p_date': TODAY})
s1, t1 = sell('Cetirizine', 2, lambda t: [{'method': 'cash', 'amount': t}])
s2, t2 = sell('Cetirizine', 1, lambda t: [{'method': 'upi', 'amount': t}])
s3, t3 = sell('Cetirizine', 3, lambda t: [{'method': 'card', 'amount': t}])
s4, t4 = sell('Cetirizine', 2, lambda t: [{'method': 'cash', 'amount': 10}], ravi['id'])
ri = R('returnable_items', {'p_invoice': s1})[0]
R('process_sales_return', {'p_invoice': s1, 'p_items': [{'sales_item_id': ri['sales_item_id'], 'qty': 1, 'disposition': 'restock'}], 'p_method': 'cash', 'p_reason': 'Daily report test'})
R('record_customer_receipt', {'p_customer': ravi['id'], 'p_amount': 5, 'p_method': 'cash', 'p_note': 'part'})
R('expense_standard_categories_add')
H = {}
for h in R('expense_heads_list'):
    if h['active']: H.setdefault(h['head'], h['category_id'])
for head, amt, how in [('staff', 300, 'cash'), ('food', 45, 'cash'), ('transport', 60, 'upi'), ('shop', 120, 'cash'), ('other', 25, 'cash')]:
    e = R('expense_save_draft', {'p_expense_id': None, 'p_expense_date': TODAY, 'p_category_id': H[head], 'p_description': f'Daily test {head}', 'p_amount': amt, 'p_payment_method': how, 'p_reference': None, 'p_notes': None}); R('expense_post', {'p_expense_id': e})
R('cash_movement_add', {'p_kind': 'bank_deposit', 'p_amount': 50, 'p_note': 'SBI slip 1', 'p_date': None})
D = R('daily_report', {'p_date': TODAY})
B = lambda k, *p: float(p[0][k]) if p else 0
d = lambda sec, k: round(float(D[sec][k]) - float(before[sec][k]), 2)
ok('Cash sales = cash bill + part-paid credit bill', abs(d('sales', 'cash') - (t1 + 10)) < 0.01, (d('sales', 'cash'), t1 + 10))
ok('UPI sales', abs(d('sales', 'upi') - t2) < 0.01, D['sales'])
ok('Card sales', abs(d('sales', 'card') - t3) < 0.01)
ok('Credit sales = unpaid part', abs(d('sales', 'credit') - (t4 - 10)) < 0.01)
ok('Total sales = all four', abs(d('sales', 'total') - (t1 + t2 + t3 + t4)) < 0.01)
ok('Expenses on their report lines', [d('expenses', k) for k in ('staff', 'food', 'transport', 'shop', 'other')] == [300, 45, 60, 120, 25], D['expenses'])
ok('Total expenses 550', d('expenses', 'total') == 550)
c0, c1 = before['cash'], D['cash']
ok('Cash received = cash sales + cash credit received', abs((c1['received'] - c0['received']) - (t1 + 10 + 5)) < 0.01, (c1['received'], c0['received']))
ok('Cash expenses = cash expenses + cash refund', abs((c1['expenses'] - c0['expenses']) - (490 + float(ri['unit_price'] if 'unit_price' in ri else 0) * 0 + (float(D['additional']['returns']) - float(before['additional']['returns'])))) < 0.01, (c1['expenses'], c0['expenses'], D['additional']['returns']))
ok('Cash deposited 50', float(c1['moved_out']) - float(c0['moved_out']) == 50)
exp = SQL("select public._cash_day_expected((select branch_id from medicines limit 1), $1::date) x", [TODAY])[0]['x']
ok('Closing cash = Day Close expected cash', c1['expected'] == exp['expected'], (c1['expected'], exp))
ok('Closing = opening + received − expenses − deposited', c1['expected'] is None or abs(float(c1['expected']) - (float(c1['opening']) + float(c1['received']) - float(c1['expenses']) - float(c1['moved_out']))) < 0.01)
ok('Credit given = credit sales; credit received 5', abs(float(D['additional']['credit_given']) - float(D['sales']['credit'])) < 0.01 and float(D['additional']['credit_received']) - float(before['additional']['credit_received']) == 5)
ok('Returns counted', float(D['additional']['return_count']) == float(before['additional']['return_count']) + 1)
ok('Summary = totals; net cash = closing cash', D['summary']['sales'] == D['sales']['total'] and D['summary']['expenses'] == D['expenses']['total'] and D['summary']['net_cash'] == c1['expected'])
ok('Staff cannot open the report', 'Admin only' in (api('rpc', {'name': 'daily_report', 'args': {'p_date': TODAY}}, 'billing_staff').get('error') or {}).get('message', ''))
cb = R('cash_book', {'p_from': TODAY, 'p_to': TODAY})[0]
ok('Finance cash book counts the deposit (expected close = report)', cb['expected_close'] == c1['expected'], (cb['expected_close'], c1['expected']))

def ctx(b, who, w=1440, h=900):
    c = b.new_context(viewport={'width': w, 'height': h}, accept_downloads=True)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open('tests/e2e/vendor/jspdf.esm.js').read()))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/(?!npm/jspdf).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    return c, pg, errs
pdftext = lambda p: re.sub(r'\s+', ' ', subprocess.run(['pdftotext', '-layout', p, '-'], capture_output=True, text=True).stdout)
money = lambda v: f"{float(v):,.2f}"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b, 'super_admin')
    pg.goto(BASE + '/reports.html'); pg.wait_for_selector('#dailyBtn', timeout=15000)
    ok('Reports: "Daily Report" button and Quick Reports entry', pg.is_visible('#dailyBtn') and pg.locator('[data-quick="dailyrep"]').count() == 1)
    pg.click('#dailyBtn'); pg.wait_for_selector('#dailyReportDlg [data-sec="5"]', timeout=10000)
    t = pg.inner_text('#dailyReportDlg')
    ok('All five sections, like the paper form', all(x in t for x in ('DAILY SALES', 'DAILY EXPENSES', 'CASH DETAILS', 'ADDITIONAL DETAILS', 'DAILY SUMMARY')))
    ok('Every line of the form is there', all(x in t for x in ('Cash Sales', 'UPI Sales', 'Card Sales', 'Credit Sales', 'Staff / Other Payments', 'Tea / Food', 'Transport', 'Shop Expenses', 'Other Expenses', 'Opening Cash', 'Cash Received', 'Cash Expenses', 'Cash Deposited / Withdrawn', 'Closing Cash in Hand', 'Medicine Purchase Today', 'Customer Credit Given', 'Customer Credit Received', 'Returns / Refunds', 'Net Cash Balance', 'Report prepared by')), t[:500])
    ok('Total sales on screen = database', f"₹{money(D['sales']['total'])}" in pg.inner_text('#dailyReportDlg [data-total="1"]'), pg.inner_text('#dailyReportDlg [data-total="1"]'))
    ok('Prepared by defaults to the signed-in user', pg.input_value('#dailyReportDlg [data-by]') == D['me'])
    pg.screenshot(path='/tmp/dr_1440.png')
    # add a cash entry from the report
    pg.select_option('#dailyReportDlg [data-cm-kind]', 'owner_withdrawal'); pg.fill('#dailyReportDlg [data-cm-amt]', '30'); pg.fill('#dailyReportDlg [data-cm-note]', 'Owner took')
    pg.once('dialog', lambda dd: dd.accept()); pg.click('#dailyReportDlg [data-cm-add]'); pg.wait_for_timeout(2500)
    ok('Cash entry added from the report updates "Cash Deposited / Withdrawn"', 'Taken by owner' in pg.inner_text('#dailyReportDlg [data-sec="3"]') and f"₹{money(float(c1['moved_out']) + 30)}" in pg.inner_text('#dailyReportDlg [data-sec="3"]'), pg.inner_text('#dailyReportDlg [data-sec="3"]')[:600])
    # report lines
    pg.click('#dailyReportDlg [data-heads]'); pg.wait_for_selector('#dailyReportDlg [data-head]')
    ok('Report lines editor lists categories', pg.locator('#dailyReportDlg [data-head]').count() >= 5)
    # remarks + PDF
    pg.fill('#dailyReportDlg [data-remarks]', 'Power cut 2–3 pm. ₹500 kept in the safe.'); pg.fill('#dailyReportDlg [data-by]', 'Irshad')
    with pg.expect_download() as dl: pg.click('#dailyReportDlg [data-pdf]')
    dl.value.save_as('/tmp/daily.pdf'); txt = pdftext('/tmp/daily.pdf')
    ok('PDF file name', dl.value.suggested_filename == f'Daily-Report-{TODAY}.pdf')
    ok('PDF: title and all sections', 'DAILY SALES & EXPENSE REPORT' in txt and all(x in txt for x in ('DAILY SALES', 'DAILY EXPENSES', 'CASH DETAILS', 'ADDITIONAL DETAILS', 'DAILY SUMMARY')), txt[:600])
    ok('PDF: total sales and total expenses', f"Total Sales Rs. {money(D['sales']['total'])}" in txt and f"Total Expenses Rs. {money(D['expenses']['total'])}" in txt, txt[:1500])
    ok('PDF: remarks and prepared by', 'Power cut 2-3 pm. Rs. 500 kept' in txt and 'Report prepared by: Irshad' in txt)
    ok('PDF: page 2 lists expenses and cash entries', 'Expenses of the day' in txt and 'Daily test staff' in txt and 'Deposited to bank' in txt)
    sv = SQL("select remarks, prepared_by from daily_reports where report_date = $1::date", [TODAY])
    ok('Remarks saved with the PDF', sv and sv[0]['prepared_by'] == 'Irshad' and 'Power cut' in sv[0]['remarks'], sv)
    pg.click('#dailyReportDlg [data-prev]'); pg.wait_for_timeout(1500)
    ok('Previous day loads', 'Opening cash is not entered' in pg.inner_text('#dailyReportDlg') or pg.locator('#dailyReportDlg [data-sec="1"]').count() == 1)
    pg.click('#dailyReportDlg [data-close]'); pg.wait_for_timeout(300)
    pg.goto(BASE + f'/reports.html?daily={TODAY}'); pg.wait_for_selector('#dailyReportDlg [data-sec="5"]', timeout=15000)
    ok('reports.html?daily=DATE opens it (link from Close Day)', pg.input_value('#dailyReportDlg [data-date]') == TODAY and pg.input_value('#dailyReportDlg [data-remarks]').startswith('Power cut'))
    for w, h in ((390, 800), (768, 1000)):
        pg.set_viewport_size({'width': w, 'height': h}); pg.wait_for_timeout(500)
        ok(f'Report fits a {w} px screen (no sideways scroll)', pg.evaluate("(() => { const d = document.querySelector('#dailyReportDlg .drp-body'); return d.scrollWidth <= d.clientWidth + 1; })()"))
        pg.screenshot(path=f'/tmp/dr_{w}.png')
    ok('Admin: no page errors', not errs, errs); c.close()

    # Close Day (billing staff): cash entries, no report button
    c, pg, errs = ctx(b, 'billing_staff', 1366, 800)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
    btn = pg.locator('#dayCloseBtn')
    if btn.count():
        btn.click(); pg.wait_for_selector('#cbMoves .cm', timeout=8000)
        ok('Close Day shows "Cash deposited / withdrawn" with today\'s entries', 'Deposited to bank' in pg.inner_text('#cbMoves'))
        ok('Staff: no Cancel, no Daily Report button', pg.locator('#cbMoves [data-cm-cancel]').count() == 0 and pg.locator('#cbReport').count() == 0)
        pg.select_option('#cbMoves [data-cm-kind]', 'bank_deposit'); pg.fill('#cbMoves [data-cm-amt]', '20')
        pg.once('dialog', lambda dd: dd.accept()); pg.click('#cbMoves [data-cm-add]'); pg.wait_for_timeout(1500)
        ok('Staff can record a deposit at Close Day', int(SQL("select count(*) n from cash_movements where amount = 20")[0]['n']) == 1)
    else:
        ok('Close Day button found on Billing', False, pg.inner_text('body')[:300])
    ok('Billing: no page errors', not errs, errs); c.close()

    # Expenses: categories grouped by report line + report line chooser
    c, pg, errs = ctx(b, 'super_admin')
    pg.goto(BASE + '/expenses.html'); pg.wait_for_timeout(2500)
    groups = pg.evaluate("[...document.querySelectorAll('#expense-category optgroup')].map(g => g.label)")
    ok('Expense form: categories grouped by report line', 'Tea / Food' in groups and 'Shop Expenses' in groups, groups)
    ok('Expenses: no page errors', not errs, errs); c.close()
    b.close()
print(f'{P} passed, {F} failed')

# v99.8 · All Bills for the Day → Download PDF (A4): profit of each bill + total profit and margin
# (admin only, PDF only — never on printed bills). Migration 0057 day_bills_profit.
import json, os, re, subprocess, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
IST = zoneinfo.ZoneInfo('Asia/Kolkata'); TODAY = datetime.datetime.now(IST).strftime('%Y-%m-%d')
def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    r = json.loads(urllib.request.urlopen(r).read())
    if r.get('error'): print('sql', r['error'])
    return r.get('data')
def RPC(n, a, u='super_admin'):
    r = urllib.request.Request(BASE + '/api/rpc', data=json.dumps({'user': U[u], 'name': n, 'args': a}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:500]))
SQL("update medicine_batches set qty = 200 where batch_no in ('C-1','P-1')")
BR = SQL("select branch_id from medicines limit 1")[0]['branch_id']
SQL("insert into medicines (branch_id, name, strength, mrp, selling_price, tax_rate, active) values ($1::uuid,'Nocostpdf','1 mg',40,40,12,true)", [BR])
SQL("insert into medicine_batches (branch_id, medicine_id, batch_no, expiry, qty, mrp) select branch_id, id, 'NCP-1', current_date + 300, 30, 40 from medicines where name = 'Nocostpdf'")
def pdftext(path, layout=True): return subprocess.run(['pdftotext'] + (['-layout'] if layout else []) + [path, '-'], capture_output=True, text=True).stdout

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    def ctx(role):
        c = b.new_context(viewport={'width': 1920, 'height': 1012}, accept_downloads=True)
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open('tests/e2e/vendor/jspdf.esm.js').read()))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/(?!npm/jspdf).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
        c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
        pg = c.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.dismiss())
        return c, pg, errs
    def bill(pg, med, qty):
        pg.click('#q'); pg.keyboard.type(med); pg.wait_for_selector('#res.open .medicine-result', timeout=6000); pg.wait_for_timeout(200)
        pg.keyboard.press('Enter'); pg.wait_for_timeout(300); pg.keyboard.type(qty); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
        pg.click('.pos-method[data-method="cash"]'); pg.keyboard.press('F9'); pg.wait_for_timeout(2500)
        for _ in range(3):
            if pg.locator('dialog[open]').count(): pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        return SQL("select id, invoice_no, total from sales_invoices order by created_at desc limit 1")[0]

    c, pg, errs = ctx('super_admin')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
    b1 = bill(pg, 'cet', '2'); b2 = bill(pg, 'pan', '1')

    r = RPC('day_bills_profit', {'p_date': TODAY})['data']['bills']
    ok('Cetirizine bill: sales ex-GST 32.14, FIFO cost 20.00, profit 12.14, 37.77%', [float(r[b1['id']][k]) for k in ('sales_ex', 'cost', 'profit')] == [32.14, 20.0, 12.14] and abs(float(r[b1['id']]['margin']) - 37.77) < 0.02, r[b1['id']])
    ok('Pan bill: profit 53.93', float(r[b2['id']]['profit']) == 53.93, r[b2['id']])
    ok('Same as Reports: medicine-wise profit of the day matches', abs(sum(float(x['est_gross_profit']) for x in (RPC('report_medicines', {'p_from': TODAY, 'p_to': TODAY})['data'] or [])) - sum(float(x['profit']) for x in r.values())) < 0.05, RPC('report_medicines', {'p_from': TODAY, 'p_to': TODAY}))
    ok('Staff cannot get profit', 'Admin only' in (RPC('day_bills_profit', {'p_date': TODAY}, 'billing_staff')['error'] or {}).get('message', ''))
    tot = sum(float(x['profit']) for x in r.values()); sales = sum(float(x['sales_ex']) for x in r.values())

    pg.click('#allBillsBtn'); pg.wait_for_selector('#abPdf:not([disabled])', timeout=8000)
    ok('Admin: "Profit in PDF" option, ticked', pg.is_checked('#abProfit'))
    ok('Printed bills / preview never show profit', 'Profit' not in pg.inner_text('#abPv') and 'PROFIT' not in pg.inner_text('#abPv'))
    with pg.expect_download() as d: pg.click('#abPdf')
    d.value.save_as('/tmp/dp_full.pdf'); t = pdftext('/tmp/dp_full.pdf'); flat = re.sub(r'\s+', ' ', t)
    ok('Message says "with profit"', 'with profit' in pg.inner_text('#abMsg'), pg.inner_text('#abMsg'))
    ok('Full PDF: profit of each bill (Rs. 12.14 (37.8%))', 'Profit Rs. 12.14 (37.8%)' in flat, flat[:1500])
    ok('Full PDF: Pan bill profit Rs. 53.93 (40.3%)', 'Profit Rs. 53.93 (40.3%)' in flat)
    ok('Summary: sales without GST and FIFO cost of medicines sold', 'Sales without GST' in flat and 'Cost of medicines sold (FIFO)' in flat)
    m = re.search(r'TOTAL PROFIT\*? Rs\. ([\d,.\-]+)', flat)
    ok('Summary: TOTAL PROFIT = sum of bills', m and abs(float(m.group(1).replace(',', '')) - tot) < 0.011, (m and m.group(1), tot))
    mg = re.search(r'MARGIN ([\d.\-]+)%', flat)
    ok('Summary: MARGIN = total profit ÷ sales without GST', mg and abs(float(mg.group(1)) - round(tot / sales * 100, 1)) < 0.051, (mg and mg.group(1), tot / sales * 100))
    ok('Footnote explains the formula (as in Reports)', 'FIFO cost' in flat and 'as in Reports' in flat and 'Returns made later are not deducted' in flat, flat[-700:])

    pg.select_option('#abLayout', 'list')
    with pg.expect_download() as d: pg.click('#abPdf')
    d.value.save_as('/tmp/dp_list.pdf'); t2 = pdftext('/tmp/dp_list.pdf'); f2 = re.sub(r'\s+', ' ', t2)
    ok('List PDF: Profit (Rs.) column', 'Profit (Rs.)' in f2, f2[:600])
    row = [l for l in t2.splitlines() if b1['invoice_no'] in l]
    ok('List PDF: bill row has amount and profit', row and '36.00' in row[0] and '12.14' in row[0], row)
    ok('List PDF: total profit in summary', 'TOTAL PROFIT' in f2 and 'MARGIN' in f2)

    pg.uncheck('#abProfit'); pg.select_option('#abLayout', 'full')
    with pg.expect_download() as d: pg.click('#abPdf')
    d.value.save_as('/tmp/dp_off.pdf'); f3 = re.sub(r'\s+', ' ', pdftext('/tmp/dp_off.pdf'))
    ok('Profit unticked → PDF without profit', 'Profit' not in f3 and 'TOTAL PROFIT' not in f3 and 'TOTAL SALES' in f3)
    pg.uncheck('#abSum'); pg.check('#abProfit')
    with pg.expect_download() as d: pg.click('#abPdf')
    d.value.save_as('/tmp/dp_nosum.pdf'); f4 = re.sub(r'\s+', ' ', pdftext('/tmp/dp_nosum.pdf'))
    ok('Day summary off, profit on → short profit summary only', 'TOTAL PROFIT' in f4 and 'GST collected' not in f4)
    ok('Admin: no page errors', not errs, errs); c.close()

    c, pg, errs = ctx('billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    pg.click('#allBillsBtn'); pg.wait_for_selector('#abPdf:not([disabled])', timeout=8000)
    ok('Staff: no profit option', pg.locator('#abProfit').count() == 0)
    with pg.expect_download() as d: pg.click('#abPdf')
    d.value.save_as('/tmp/dp_staff.pdf'); f5 = re.sub(r'\s+', ' ', pdftext('/tmp/dp_staff.pdf'))
    ok('Staff PDF has no profit', 'Profit' not in f5 and 'PROFIT' not in f5)
    ok('Staff: no page errors', not errs, errs); c.close()
    b.close()
print(f'{P} passed, {F} failed')

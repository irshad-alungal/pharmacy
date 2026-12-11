# v99.7 · Billing: rate, MRP, profit and margin of the current medicine + bill totals (admin only, 0056)
import json, os, re, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    r = json.loads(urllib.request.urlopen(r).read())
    if r.get('error'): print('sql', r['error'])
    return r.get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
BR = SQL("select branch_id from medicines limit 1")[0]['branch_id']
SQL("update medicine_batches set qty = 200 where batch_no in ('C-1','P-1')")
SQL("insert into medicines (branch_id, name, strength, mrp, selling_price, tax_rate, active) values ($1::uuid,'Nocostmed','1 mg',40,40,12,true)", [BR])
SQL("insert into medicine_batches (branch_id, medicine_id, batch_no, expiry, qty, mrp) select branch_id, id, 'NC-1', current_date + 300, 30, 40 from medicines where name = 'Nocostmed'")
money = lambda t: float(re.sub(r'[^\d.\-]', '', t.replace('−', '-')))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    def ctx(role):
        c = b.new_context(viewport={'width': 1920, 'height': 1012})
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
        c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
        pg = c.new_page(); errs = []; calls = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.dismiss())
        pg.on('request', lambda r: calls.append(json.loads(r.post_data or '{}').get('name')) if r.url.endswith('/api/rpc') else None)
        return c, pg, errs, calls
    def add(pg, t, q):
        pg.click('#q'); pg.keyboard.type(t); pg.wait_for_selector('#res.open .medicine-result', timeout=6000); pg.wait_for_timeout(200)
        pg.keyboard.press('Enter'); pg.wait_for_timeout(300); pg.keyboard.type(q); pg.keyboard.press('Enter'); pg.wait_for_timeout(1600)
    v = lambda pg, k: pg.inner_text(f'#profitCard [data-pf="{k}"]')

    c, pg, errs, calls = ctx('super_admin')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#profitCard'); pg.wait_for_timeout(800)
    ok('Admin: panel under Generate Bill', pg.is_visible('#profitCard') and pg.evaluate("document.querySelector('#pay').getBoundingClientRect().bottom <= document.querySelector('#profitCard').getBoundingClientRect().top"))
    ok('Empty bill: tells what it will show', 'Add a medicine to see its rate, MRP, profit and margin' in pg.inner_text('#profitCard'))

    add(pg, 'cet', '2')
    ok('Shows the medicine just added', 'Cetirizine 10 mg' in pg.inner_text('#profitCard [data-pf-cur]') and '2 units · C-1' in pg.inner_text('#profitCard [data-pf-cur]'))
    ok('Rate = FIFO purchase cost per unit excl. GST (₹10.00)', v(pg, 'rate') == '₹10.00', v(pg, 'rate'))
    ok('MRP per unit ₹18.00', v(pg, 'mrp') == '₹18.00', v(pg, 'mrp'))
    ok('Profit = ₹32.14 (excl. GST) − 2 × ₹10 = ₹12.14 (as Reports)', v(pg, 'profit') == '₹12.14', v(pg, 'profit'))
    ok('Margin = 12.14 ÷ 32.14 = 37.8%', v(pg, 'margin') == '37.8%', v(pg, 'margin'))
    ok('Profit per unit shown for 2+ units', '₹6.07/unit' in pg.inner_text('#profitCard [data-pf-cur]'))
    ok('Bill totals with one medicine', v(pg, 'tcost') == '₹20.00' and v(pg, 'tprofit') == '₹12.14' and v(pg, 'tmargin') == '37.8%', [v(pg, k) for k in ('tcost', 'tprofit', 'tmargin')])
    ok('Shows how profit is worked out (excl. GST)', 'Sale excl. GST ₹32.14 − cost ₹20.00' in pg.inner_text('#profitCard'))

    add(pg, 'pan', '1')
    ok('Next medicine → panel switches to it (Pan)', 'Pan 40 mg' in pg.inner_text('#profitCard [data-pf-cur]'))
    ok('Pan: rate ₹80.00, MRP ₹150, profit ₹53.93, margin 40.3%', [v(pg, k) for k in ('rate', 'mrp', 'profit', 'margin')] == ['₹80.00', '₹150.00', '₹53.93', '40.3%'], [v(pg, k) for k in ('rate', 'mrp', 'profit', 'margin')])
    ok('Total profit = 12.14 + 53.93 = ₹66.07', v(pg, 'tprofit') == '₹66.07', v(pg, 'tprofit'))
    ok('Total margin = 66.07 ÷ 166.07 = 39.8%', v(pg, 'tmargin') == '39.8%', v(pg, 'tmargin'))
    ok('Bill cost ₹100.00', v(pg, 'tcost') == '₹100.00')

    pg.click('[data-gqty="' + pg.evaluate("[...document.querySelectorAll('#cart tr[data-group]')][0].dataset.group") + '"]'); pg.wait_for_timeout(300)
    ok('Click into a row → panel shows that medicine', 'Cetirizine' in pg.inner_text('#profitCard [data-pf-cur]'))

    # qty change updates
    inp = pg.locator('#cart [data-gqty]').first; inp.fill('4'); inp.press('Enter'); pg.wait_for_timeout(1800)
    ok('Quantity change updates profit (₹64.29 − 4 × ₹10 = ₹24.29)', v(pg, 'profit') == '₹24.29', v(pg, 'profit'))

    # bill discount lowers total profit, not the line
    before = money(v(pg, 'tprofit'))
    pg.fill('#disc', '10'); pg.dispatch_event('#disc', 'input'); pg.wait_for_timeout(600)
    ok('Bill discount ₹10 (incl. GST) → total profit ≈ ₹8.93 less (excl. GST)', abs(money(v(pg, 'tprofit')) - (before - 10 * 198.22 / 222)) < 0.02, (before, v(pg, 'tprofit')))
    pg.fill('#disc', '0'); pg.dispatch_event('#disc', 'input'); pg.wait_for_timeout(500)

    # medicine without a purchase rate
    add(pg, 'nocostmed', '1')
    t = pg.inner_text('#profitCard')
    ok('No purchase rate: says so, profit not guessed', 'Purchase rate not found' in t and v(pg, 'rate') == '—' and v(pg, 'profit') == '—', t)
    ok('…and totals say 1 medicine not counted', '1 without purchase rate not counted' in t and v(pg, 'tprofit') != '—', t)

    # hide figures (customer can see the screen)
    pg.click('#profitEye'); pg.wait_for_timeout(200)
    ok('Hide blurs the figures', 'pf-hidden' in pg.get_attribute('#profitCard', 'class') and pg.inner_text('#profitEye') == 'Show')
    pg.reload(); pg.wait_for_selector('#profitCard'); pg.wait_for_timeout(600)
    ok('Hidden stays hidden after reload', 'pf-hidden' in pg.get_attribute('#profitCard', 'class'))
    pg.click('#profitEye'); pg.wait_for_timeout(200)
    ok('Show again', 'pf-hidden' not in pg.get_attribute('#profitCard', 'class'))
    ok('Admin: no page errors', not errs, errs); c.close()

    # staff: no panel, no cost request
    c, pg, errs, calls = ctx('billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
    add(pg, 'cet', '1')
    ok('Staff: no profit panel', pg.locator('#profitCard').count() == 0)
    ok('Staff: costs never requested', 'billing_batch_costs' not in calls, calls)
    ok('Staff: no page errors', not errs, errs); c.close()
    b.close()
SQL("delete from medicine_batches where batch_no = 'NC-1'"); SQL("delete from medicines where name = 'Nocostmed'")
print(f'{P} passed, {F} failed')

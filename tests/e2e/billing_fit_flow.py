# v93 · Billing fits the screen; row discount % / amount; bill discount % / ₹ / round off; shortcuts; quick cash.
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def Q(t, cols, **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)})['data']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
num = lambda s: float(re.sub(r'[^0-9.\-]', '', s) or 0)
def ctx(b, role, w, h, mobile=False):
    c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mobile, has_touch=mobile)
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept('Counter 1') if d.type == 'prompt' else d.accept())
    return c, pg, errs
def add(pg, term):
    pg.fill('#q', term); pg.wait_for_selector('.medicine-result'); pg.click('.medicine-result'); pg.wait_for_timeout(1100)
def close_invoice(pg):
    if pg.query_selector('dialog[open] #cl'): pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
def latest(): return sorted(Q('sales_invoices', 'id,invoice_no,total,discount,created_at'), key=lambda r: r['created_at'])[-1]
def items(inv): return Q('sales_items', 'invoice_id,discount_pct,line_total,qty', filters=[['eq', 'invoice_id', inv]])
SIZES = [(1280, 720), (1366, 768), (1440, 900), (1536, 864), (1920, 1080)]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    # ---- layout at common laptop / desktop sizes
    for w, h in SIZES:
        c, pg, errs = ctx(b, 'super_admin', w, h)
        pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
        add(pg, 'Cet'); add(pg, 'Pan')
        m = pg.evaluate("""() => { const pay = document.getElementById('pay').getBoundingClientRect(); const wrap = document.querySelector('.pos-table-wrap');
          const cols = [...document.querySelectorAll('.pos-table thead th')].map(t => t.getBoundingClientRect());
          return { sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, payVisible: pay.bottom <= innerHeight && pay.top >= 0,
                   tsw: wrap.scrollWidth, tcw: wrap.clientWidth, lastCol: cols[cols.length - 1].right <= wrap.getBoundingClientRect().right + 1,
                   heads: [...document.querySelectorAll('.pos-table thead th')].map(t => t.textContent.trim()) } }""")
        ok(f'{w}×{h}: no page scrolling', m['sh'] <= h and m['sw'] <= w, m)
        ok(f'{w}×{h}: table has no sideways scroll; every column visible', m['tsw'] <= m['tcw'] and m['lastCol'] and all(x in m['heads'] for x in ['Medicine', 'Batch', 'Expiry', 'MRP (₹)', 'Qty', 'GST', 'Disc. %', 'Amount (₹)']), m)
        ok(f'{w}×{h}: Generate Bill visible without scrolling', m['payVisible'], m)
        ok(f'{w}×{h}: no page errors', not errs, errs)
        c.close()

    # ---- features (admin)
    c, pg, errs = ctx(b, 'super_admin', 1366, 768)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    pg.keyboard.press('F2'); ok('F2 focuses medicine search', pg.evaluate('document.activeElement.id') == 'q')
    pg.keyboard.press('F4'); ok('F4 focuses customer', pg.evaluate('document.activeElement.id') == 'custInput')
    pg.click('body', position={'x': 600, 'y': 500}); pg.keyboard.press('?'); pg.wait_for_timeout(200)
    ok('? opens the shortcuts list', pg.is_visible('#keysDlg') and 'F9' in pg.inner_text('#keysDlg')); pg.keyboard.press('Escape')
    add(pg, 'Pan'); add(pg, 'Cet')
    # row discount %
    pg.fill('[data-gdisc] >> nth=0', '10'); pg.wait_for_timeout(300)
    calc = api('rpc', {'name': 'billing_calc_line', 'args': {'p_mrp': 150, 'p_qty': 1, 'p_discount_pct': 10, 'p_gst_pct': 12, 'p_price_includes_tax': True}})['data'][0]
    ok('Row Disc. % 10 → amount from the database rule', abs(float(pg.input_value('[data-gamt] >> nth=0')) - float(calc['total_amount'])) < 0.005, pg.input_value('[data-gamt] >> nth=0'))
    ok('Row shows the discount in ₹', '15.00' in pg.inner_text('[data-gdiscamt] >> nth=0'), pg.inner_text('[data-gdiscamt] >> nth=0'))
    # row amount → discount %
    pg.fill('[data-gamt] >> nth=1', '17'); pg.press('[data-gamt] >> nth=1', 'Enter'); pg.wait_for_timeout(600)
    ok('Row Amount 17 → Disc. % worked out (5.56%)', pg.input_value('[data-gdisc] >> nth=1') == '5.56' and float(pg.input_value('[data-gamt] >> nth=1')) == 17.0, (pg.input_value('[data-gdisc] >> nth=1'), pg.input_value('[data-gamt] >> nth=1')))
    pg.fill('[data-gamt] >> nth=1', '25'); pg.press('[data-gamt] >> nth=1', 'Enter'); pg.wait_for_timeout(500)
    ok('Row Amount above MRP is refused', float(pg.input_value('[data-gamt] >> nth=1')) == 17.0 and 'cannot be more than' in pg.inner_text('#msg'), pg.inner_text('#msg'))
    pg.fill('[data-gamt] >> nth=1', '5'); pg.press('[data-gamt] >> nth=1', 'Enter'); pg.wait_for_timeout(500)
    ok('Row Amount needing more than the max discount is refused', float(pg.input_value('[data-gamt] >> nth=1')) == 17.0 and 'more than the allowed' in pg.inner_text('#msg'), pg.inner_text('#msg'))
    # all items %
    pg.fill('#allDisc', '5'); pg.click('#allDiscApply'); pg.wait_for_timeout(500)
    ok('All items 5% sets every row', [pg.input_value(f'[data-gdisc] >> nth={i}') for i in (0, 1)] == ['5', '5'], [pg.input_value(f'[data-gdisc] >> nth={i}') for i in (0, 1)])
    sub = num(pg.inner_text('#sumBase')) - abs(num(pg.inner_text('#sumLineDisc')))
    # bill discount %
    pg.keyboard.press('F7'); pg.keyboard.type('10'); pg.wait_for_timeout(300)
    exp = int(round(sub * 100) * 10 / 100) / 100
    ok('Bill discount 10% → ₹ worked out', abs(float(pg.input_value('#disc')) - exp) < 0.005, (pg.input_value('#disc'), exp))
    ok('Grand total = subtotal − bill discount; savings shown', abs(num(pg.inner_text('#tot')) - (sub - exp)) < 0.01 and 'saves' in pg.inner_text('#sumSave'), (pg.inner_text('#tot'), pg.inner_text('#sumSave')))
    # % kept when items change
    pg.click('[data-qplus] >> nth=0'); pg.wait_for_timeout(1500)
    sub2 = num(pg.inner_text('#sumBase')) - abs(num(pg.inner_text('#sumLineDisc')))
    ok('Bill discount stays 10% when the bill changes', abs(float(pg.input_value('#disc')) - int(round(sub2 * 100) * 10 / 100) / 100) < 0.005, (pg.input_value('#disc'), sub2))
    # ₹ typed
    pg.fill('#disc', '20.37'); pg.wait_for_timeout(200)
    pg.click('[data-round]'); pg.wait_for_timeout(300)
    t = num(pg.inner_text('#tot'))
    ok('Round off makes the total a whole rupee', abs(t - round(t)) < 0.001, t)
    disc_final = float(pg.input_value('#disc')); total_final = t
    # quick cash chip + F9
    chips = pg.locator('#cashQuick [data-cash]').count()
    ok('Quick cash buttons offered', chips >= 2)
    pg.click('#cashQuick [data-cash] >> nth=1'); pg.wait_for_timeout(200)
    ok('Quick cash fills Cash received and shows change', 'change' in pg.inner_text('#changeOut').lower(), pg.inner_text('#changeOut'))
    pg.keyboard.press('F9'); pg.wait_for_timeout(2800)
    inv = latest(); its = items(inv['id'])
    ok('F9 saves the bill: total and bill discount match the screen', abs(float(inv['total']) - total_final) < 0.005 and abs(float(inv['discount']) - disc_final) < 0.005, (inv, total_final, disc_final))
    ok('Saved row discounts are 5%', sorted(float(x['discount_pct']) for x in its) == [5.0, 5.0], its)
    close_invoice(pg)
    ok('Cart and bill discount cleared after saving', pg.locator('tr.group-row').count() == 0 and pg.input_value('#discPct') == '' and float(pg.input_value('#disc') or 0) == 0)
    # amount on the saved bill
    add(pg, 'Cet')
    pg.fill('[data-gamt]', '17'); pg.press('[data-gamt]', 'Enter'); pg.wait_for_timeout(500)
    pg.click('#pay'); pg.wait_for_timeout(2800)
    inv = latest(); its = items(inv['id'])
    ok('Typed amount ₹17 is billed as ₹17.00 at 5.56%', abs(float(inv['total']) - 17) < 0.005 and float(its[0]['discount_pct']) == 5.56, (inv, its))
    close_invoice(pg)
    # tools
    pg.click('#permBtn'); ok('Info button shows the FEFO / permission note', pg.is_visible('#permNote'))
    pg.click('[data-qa="assistant"]'); pg.wait_for_timeout(300); ok('Assistant opens in a dialog', pg.is_visible('#aiDlg') and pg.is_visible('#aiInput')); pg.keyboard.press('Escape')
    pg.hover('#ppSidebar'); pg.wait_for_timeout(400)
    ok('Menu rail opens on hover', pg.evaluate("document.getElementById('ppSidebar').getBoundingClientRect().width") > 200)
    ok('No page errors (features)', not errs, errs)
    c.close()

    # ---- tablet and phone: never sideways
    for w, h, mob in [(1024, 768, False), (820, 1180, True), (390, 844, True)]:
        c, pg, errs = ctx(b, 'billing_staff', w, h, mob)
        pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
        add(pg, 'Dolo')
        ok(f'{w}×{h}: no sideways scrolling', pg.evaluate('document.documentElement.scrollWidth') <= w, pg.evaluate('document.documentElement.scrollWidth'))
        ok(f'{w}×{h}: no page errors', not errs, errs)
        c.close()
    b.close()
print(f'\n{P} passed, {F} failed')

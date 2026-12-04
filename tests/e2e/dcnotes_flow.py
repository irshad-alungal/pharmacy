# Version 85: Debit / Credit Notes page (migration 0042).
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002',
     'inventory_staff': '0c000000-0000-0000-0000-000000000003', 'pharmacist': '0c000000-0000-0000-0000-000000000004'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
JSPDF = '/tmp/jspdf.esm.js'
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def RR(name, args=None, user='super_admin'): return api('rpc', {'name': name, 'args': args or {}}, user)
def R(name, args=None, user='super_admin'): return RR(name, args, user).get('data')
def Q(t, cols, user='super_admin', **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)}, user)['data']
def SQL(sql, params=None): return api('ownersql', {'sql': sql, 'params': params or []}).get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))

def ctx(b, who, w=1440, h=1000):
    c = b.new_context(viewport={'width': w, 'height': h}, accept_downloads=True)
    if os.path.exists(JSPDF): c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open(JSPDF).read()))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/(?!jspdf).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    init = "window.__printed=0;const _ap=Node.prototype.appendChild;Node.prototype.appendChild=function(n){const r=_ap.call(this,n);if(n&&n.tagName==='IFRAME'){try{n.contentWindow.print=()=>{window.__printed++;window.__printHTML=n.contentDocument.body.innerHTML;};}catch(e){}}return r;};"
    init += f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));"
    c.add_init_script(init)
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept())
    return c, pg, errs
def printed(pg, n, t=4000):
    try: pg.wait_for_function(f'window.__printed >= {n}', timeout=t)
    except Exception: pass
    return pg.evaluate('window.__printHTML') or ''


def snap_no_scroll(pg): return pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    # ---------------------------------------------------------------- admin: distributor note against a bill
    c, pg, errs = ctx(b, 'super_admin')
    pg.goto(BASE + '/dc-notes.html'); pg.wait_for_selector('#rows'); pg.wait_for_timeout(1500)
    ok('Menu: "Debit / Credit Notes" after Returns', pg.locator('.pp-nav a[href="dc-notes.html"]').count() == 1 and pg.locator('.pp-nav a[href="dc-notes.html"].active').count() == 1)
    ok('Empty list message', 'No notes' in pg.inner_text('#rows'), pg.inner_text('#rows')[:200])
    pg.click('#newDist'); pg.wait_for_selector('.dn-dlg[open]')
    ok('Form: three distributor note types', pg.locator('.dn-type').count() == 3)
    pg.fill('#dnDist', 'Kerala'); pg.wait_for_selector('.sg-box button'); pg.click('.sg-box button >> nth=0'); pg.wait_for_timeout(800)
    ok('Purchase bills of the distributor listed', 'KPD-1001' in pg.inner_text('#dnPBill'), pg.inner_text('#dnPBill'))
    pg.select_option('#dnPBill', index=1)
    pg.select_option('#dnReason', 'rate_difference'); pg.fill('#dnDetails', 'Dolo 650 billed at 32 instead of 30')
    pg.fill('#dnAmt', '224'); pg.select_option('#dnGst', '12'); pg.wait_for_timeout(200)
    ok('GST split shown (200 + 24)', '₹200.00' in pg.inner_text('#dnSplit') and '₹24.00' in pg.inner_text('#dnSplit'), pg.inner_text('#dnSplit'))
    ok('Effect explained', 'owe this distributor' in pg.inner_text('#dnEffect'))
    bal0 = R('distributor_balance', {'p_distributor': SQL("select id from distributors where name='Kerala Pharma Distributors'")[0]['id']})
    pg.click('#dnSave'); pg.wait_for_selector('.pp-print-dlg[open]', timeout=8000); pg.wait_for_timeout(600)
    pv = pg.inner_text('.pp-print-dlg #dpv')
    ok('Saved → print opens: DEBIT NOTE DN-1, bill, reason, GST split', 'DEBIT NOTE' in pv and 'DN-1' in pv and 'KPD-1001' in pv and 'Rate difference' in pv and 'GST 12%' in pv and '224.00' in pv, pv[:500])
    pg.click('#dpr'); html = printed(pg, 1)
    ok('Prints (80 mm)', 'DN-1' in html and 'ppb' in html)
    pg.click('#dcl'); pg.wait_for_timeout(400)
    did = SQL("select id from distributors where name='Kerala Pharma Distributors'")[0]['id']
    bal1 = R('distributor_balance', {'p_distributor': did})
    ok('Distributor balance down by 224', abs(float(bal0) - float(bal1) - 224) < 0.01, (bal0, bal1))
    ok('Row in list with − amount', 'DN-1' in pg.inner_text('#rows') and '− ₹224.00' in pg.inner_text('#rows'), pg.inner_text('#rows')[:300])
    # received credit note needs their number
    pg.click('#newDist'); pg.wait_for_selector('.dn-dlg[open]')
    pg.check('input[name="dnType"][value="cn_from_distributor"]', force=True); pg.wait_for_timeout(200)
    ok('Received note: their note no. field shown', pg.is_visible('#dnPNo'))
    pg.fill('#dnDist', 'Malabar'); pg.wait_for_selector('.sg-box button'); pg.click('.sg-box button >> nth=0'); pg.wait_for_timeout(500)
    pg.select_option('#dnReason', 'scheme'); pg.fill('#dnAmt', '100'); pg.click('#dnSave'); pg.wait_for_timeout(500)
    ok('Their note number required', 'note number' in pg.inner_text('#dnMsg'), pg.inner_text('#dnMsg'))
    pg.fill('#dnPNo', 'MM/CN/7'); pg.click('#dnSave'); pg.wait_for_selector('.pp-print-dlg[open]', timeout=8000)
    ok('RN-1 saved: CREDIT NOTE (RECEIVED)', 'CREDIT NOTE (RECEIVED)' in pg.inner_text('#dpv') and 'MM/CN/7' in pg.inner_text('#dpv'))
    pg.click('#dcl')
    # customer credit note by cash for a walk-in bill
    pg.click('#newCust'); pg.wait_for_selector('.dn-dlg[open]')
    ok('Walk-in: dues option disabled, name box shown', pg.is_disabled('input[name="dnSettle"][value="ledger"]') and pg.is_visible('#dnWalk'))
    pg.fill('#dnSBill', '0001'); pg.wait_for_selector('.sg-box button'); pg.click('.sg-box button >> nth=0'); pg.wait_for_timeout(300)
    pg.fill('#dnWalk', 'Ali'); pg.select_option('#dnReason', 'overcharged'); pg.fill('#dnAmt', '23.33')
    pg.click('#dnSave'); pg.wait_for_selector('.pp-print-dlg[open]', timeout=8000)
    pv = pg.inner_text('#dpv')
    ok('CN-1 for walk-in: refunded in cash, thank-you footer', 'CREDIT NOTE' in pv and 'CN-1' in pv and 'Ali' in pv and 'refunded in cash' in pv and 'Thank you' in pv, pv[:500])
    pg.click('#dcl')
    # saved customer: debit note added to dues
    cid = SQL("select id from customers where name='Ravi Kumar'")[0]['id']
    due0 = R('customer_outstanding', {'p_customer': cid})
    pg.goto(BASE + f'/dc-notes.html?new=customer&customer={cid}'); pg.wait_for_selector('.dn-dlg[open]'); pg.wait_for_timeout(800)
    ok('Opened from Customers with the customer filled', pg.input_value('#dnCust') == 'Ravi Kumar' and not pg.is_disabled('input[name="dnSettle"][value="ledger"]'))
    pg.check('input[name="dnType"][value="dn_customer"]', force=True); pg.select_option('#dnReason', 'undercharged'); pg.fill('#dnAmt', '40')
    pg.click('#dnSave'); pg.wait_for_selector('.pp-print-dlg[open]', timeout=8000); pg.click('#dcl'); pg.wait_for_timeout(400)
    ok('Customer dues +40', abs(float(R('customer_outstanding', {'p_customer': cid})) - float(due0) - 40) < 0.01)
    ok('Admin KPIs show amounts', '₹224.00' in pg.inner_text('#kLess') or '₹324.00' in pg.inner_text('#kLess'), pg.inner_text('.nt-kpis'))
    # filters + search
    pg.click('.nt-tabs [data-party="customer"]'); pg.wait_for_timeout(800)
    ok('Customers tab', 'DN-1' not in pg.inner_text('#rows') and 'CN-1' in pg.inner_text('#rows'))
    pg.click('.nt-tabs [data-party=""]'); pg.fill('#q', 'MM/CN'); pg.wait_for_timeout(1000)
    ok('Search by their note no.', 'RN-1' in pg.inner_text('#rows') and 'DN-1' not in pg.inner_text('#rows'), pg.inner_text('#rows')[:200])
    pg.fill('#q', ''); pg.wait_for_timeout(900)
    # cancel
    pg.locator('#rows tr', has_text='DN-1').locator('[data-act="cancel"]').click(); pg.wait_for_selector('.dn-dlg[open]')
    pg.click('.dn-dlg .dn-btn.bad'); pg.wait_for_timeout(500)
    ok('Cancel needs a reason', 'Write why' in pg.inner_text('#cxMsg'))
    pg.fill('#cxR', 'Distributor corrected the bill'); pg.click('.dn-dlg .dn-btn.bad'); pg.wait_for_timeout(1200)
    ok('Cancelled: shown, balance restored', 'Cancelled' in pg.locator('#rows tr', has_text='DN-1').inner_text() and abs(float(R('distributor_balance', {'p_distributor': did})) - float(bal0)) < 0.01)
    with pg.expect_download() as dl: pg.click('#csvBtn')
    ok('Export CSV', dl.value.suggested_filename.startswith('Pallikkal_Debit_Credit_Notes_'))
    # links from other pages
    pg.goto(BASE + '/returns.html'); pg.wait_for_timeout(1500)
    ok('Returns page links to Debit / Credit Notes', pg.locator('.rt-tabs a[href="dc-notes.html"]').count() == 1)
    pg.goto(BASE + f'/dc-notes.html?party={did}'); pg.wait_for_timeout(1500)
    ok('Party view (from Distributors)', 'Kerala Pharma Distributors' in pg.inner_text('#partyBar') and 'RN-1' not in pg.inner_text('#rows'))
    ok('No page errors (admin)', not errs, errs)
    c.close()

    # ---------------------------------------------------------------- staff: customer notes only
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/dc-notes.html'); pg.wait_for_selector('#rows'); pg.wait_for_timeout(1500)
    ok('Staff: menu item present', pg.locator('.pp-nav a[href="dc-notes.html"]').count() == 1)
    ok('Staff: no distributor button / tabs / amounts', pg.locator('#newDist').count() == 0 and pg.locator('.nt-tabs').count() == 0 and pg.locator('#kLess').count() == 0)
    ok('Staff: only customer notes listed', 'CN-1' in pg.inner_text('#rows') and 'RN-1' not in pg.inner_text('#rows') and 'DN-1' not in pg.inner_text('#rows'), pg.inner_text('#rows')[:300])
    ok('Staff: no cancel button', pg.locator('[data-act="cancel"]').count() == 0)
    pg.click('#newCust'); pg.wait_for_selector('.dn-dlg[open]')
    ok('Staff form: customer only', not pg.is_visible('.dn-seg') and pg.locator('.dn-type').count() == 2)
    pg.fill('#dnCust', 'Anu'); pg.wait_for_selector('.sg-box button'); pg.click('.sg-box button >> nth=0'); pg.wait_for_timeout(300)
    pg.select_option('#dnReason', 'discount'); pg.fill('#dnAmt', '15'); pg.click('#dnSave'); pg.wait_for_selector('.pp-print-dlg[open]', timeout=8000)
    ok('Staff saves CN-2 (adjust dues)', 'CN-2' in pg.inner_text('#dpv') and "customer's dues" in pg.inner_text('#dpv'), pg.inner_text('#dpv')[:300])
    pg.click('#dcl')
    for w in (390, 768):
        pg.set_viewport_size({'width': w, 'height': 900}); pg.wait_for_timeout(500)
        ok(f'Staff {w}px: no sideways scrolling, rows as cards', snap_no_scroll(pg) and pg.evaluate("getComputedStyle(document.querySelector('.dc-table thead')).display") == 'none')
        pg.click('#newCust'); pg.wait_for_selector('.dn-dlg[open]'); pg.wait_for_timeout(300)
        ok(f'Staff {w}px: form fits the screen', pg.evaluate("document.querySelector('.dn-dlg').getBoundingClientRect().right <= innerWidth + 1"))
        pg.click('.dn-dlg [data-close] >> nth=0'); pg.wait_for_timeout(300)
    ok('No page errors (staff)', not errs, errs)
    c.close(); b.close()
print(f'{P} passed, {F} failed')

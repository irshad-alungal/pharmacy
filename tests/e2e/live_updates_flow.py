# Live updates (v100.7): a page reloads its own figures when the database changes — by the live message, and by itself every 20 s
# when the live connection is not there (this test server has none, so the page shows "Auto 20s").
import re, os, json, urllib.request, datetime, zoneinfo
from playwright.sync_api import sync_playwright
BASE = os.environ.get('BASE', 'http://localhost:8790')
U = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:300]))
def sql(q, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'sql': q, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read()).get('data')
def num(t): return int(re.sub(r'[^0-9]', '', t) or 0)
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport={'width': 1536, 'height': 1000})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.route(re.compile(r'https://fonts\.(googleapis|gstatic)\.com/.*'), lambda r: r.fulfill(status=200, content_type='text/css', body=''))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    # ---- Customers: event path
    pg.goto(BASE + '/customers.html'); pg.wait_for_selector('.pp-live', timeout=15000); pg.wait_for_timeout(1500)
    ok('A live badge is shown', pg.is_visible('.pp-live'), pg.inner_text('.pp-live'))
    ok('Without the live connection it says Auto 20s', 'Auto' in pg.inner_text('.pp-live'), pg.inner_text('.pp-live'))
    kpi = lambda: sum(1 for n in ('Live Test One', 'Live Test Two', 'Live Test Three') if n in pg.inner_text('body'))
    shown0 = kpi()
    sql("update customers set name = 'Live Test One' where name = 'Joseph'")
    pg.evaluate("window.ppLive.notify()"); pg.wait_for_timeout(4500)
    shown1 = kpi()
    ok('A change + live message: the changed name appears by itself', shown1 == shown0 + 1 and 'Live Test One' in pg.inner_text('body'), (shown0, shown1))
    # ---- Customers: no live message at all -> the 20 s check finds it
    sql("update customers set name = 'Live Test Two' where name = 'Anu Thomas'")
    pg.wait_for_timeout(27000)
    shown2 = kpi()
    ok('No message at all: the page still catches up by itself within ~25 s', shown2 == shown0 + 2, (shown0, shown2))
    # ---- Not while a pop-up is open
    pg.click('#addCustomer') if pg.locator('#addCustomer').count() else pg.click('button:has-text("Add customer")')
    pg.wait_for_selector('dialog[open]', timeout=8000)
    sql("update customers set name = 'Live Test Three' where name = 'Ravi Kumar'")
    pg.evaluate("window.ppLive.notify()"); pg.wait_for_timeout(5000)
    mid = kpi()
    ok('A pop-up is open: the page is NOT redrawn under you', mid == shown2, (shown2, mid))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(6000)
    after = kpi()
    ok('Pop-up closed: it catches up straight away', after == shown0 + 3, (shown0, after))
    # ---- Dashboard: cards and the 'vs yesterday' panel reload together
    pg.goto(BASE + '/dashboard.html'); pg.wait_for_selector('.pp-live', timeout=15000); pg.wait_for_timeout(2500)
    low0 = pg.evaluate("document.body.innerText.match(/(\\d[\\d,]*)\\s+out of stock/i)?.[1] || ''")
    bid = sql("select (array_agg(id))[1] id from medicine_batches group by medicine_id having count(*) = 1 and max(qty) > 0 limit 1")[0]['id']
    qty0 = sql("select qty from medicine_batches where id = $1", [bid])[0]['qty']
    sql("update medicine_batches set qty = 0 where id = $1", [bid])
    pg.evaluate("window.ppLive.notify()"); pg.wait_for_timeout(6000)
    low1 = pg.evaluate("document.body.innerText.match(/(\\d[\\d,]*)\\s+out of stock/i)?.[1] || ''")
    ok('Dashboard: a stock change shows without refreshing', low0 != '' and low1 != '' and int(low1.replace(',', '')) == int(low0.replace(',', '')) + 1, (low0, low1))
    sql("update medicine_batches set qty = $2 where id = $1", [bid, qty0])
    # ---- Sales page keeps its summary in step
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector('.pp-live', timeout=15000); pg.wait_for_timeout(2500)
    ok('Sales page has live updates', pg.is_visible('.pp-live'))
    ok('No page errors', not errs, errs)
    # ---- With the live connection: badge says Live, the right tables are listened to, a change message reloads the page at once
    c2 = b.new_context(viewport={'width': 1536, 'height': 1000})
    c2.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c2.route(re.compile(r'https://fonts\.(googleapis|gstatic)\.com/.*'), lambda r: r.fulfill(status=200, content_type='text/css', body=''))
    c2.add_init_script(f"localStorage.setItem('e2e_realtime','1');localStorage.setItem('e2e_user','{U}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U}',date:'{TODAY}'}}));")
    pg2 = c2.new_page(); errs2 = []; pg2.on('pageerror', lambda e: errs2.append(str(e)))
    pg2.goto(BASE + '/customers.html'); pg2.wait_for_selector('.pp-live', timeout=15000); pg2.wait_for_timeout(1500)
    ok('Live connection: badge says Live', 'Live' in pg2.inner_text('.pp-live'), pg2.inner_text('.pp-live'))
    tabs = pg2.evaluate("window.__rtTables || []")
    ok('Customers page listens to customers, sales_invoices, payments', all(t in tabs for t in ('customers', 'sales_invoices', 'payments')), tabs)
    sql("update customers set name = 'Live Test One' where name = 'Joseph'")
    pg2.evaluate("window.__fireRealtime('customers')"); pg2.wait_for_timeout(3000)
    ok('A change message reloads the page at once (no 20 s wait)', 'Live Test One' in pg2.inner_text('body'))
    for _ in range(5): pg2.evaluate("window.__fireRealtime('payments')")   # a burst of messages (one bill = many rows) is one reload
    pg2.wait_for_timeout(3000)
    sql("update customers set name = 'Joseph' where name = 'Live Test One'")
    pg2.evaluate("window.__fireRealtime('customers')"); pg2.wait_for_timeout(3000)
    ok('And back again', 'Live Test One' not in pg2.inner_text('body'))
    pg2.goto(BASE + '/dashboard.html'); pg2.wait_for_selector('.pp-live', timeout=15000); pg2.wait_for_timeout(1500)
    tabs = pg2.evaluate("window.__rtTables || []")
    ok('Dashboard listens to sales, payments, purchases, stock, expenses', all(t in tabs for t in ('sales_invoices', 'payments', 'purchase_invoices', 'medicine_batches', 'financial_ledger')), tabs)
    pg2.goto(BASE + '/billing.html'); pg2.wait_for_selector('.pp-live', timeout=20000); pg2.wait_for_timeout(1500)
    ok('Billing page has live updates', 'Live' in pg2.inner_text('.pp-live'), pg2.inner_text('.pp-live'))
    ok('No page errors (live connection)', not errs2, errs2)
    c2.close()
    # clean up
    sql("update customers set name = 'Joseph' where name = 'Live Test One'"); sql("update customers set name = 'Anu Thomas' where name = 'Live Test Two'"); sql("update customers set name = 'Ravi Kumar' where name = 'Live Test Three'")
    b.close()
print(f'passed={P} failed={F}')

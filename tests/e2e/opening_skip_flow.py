# v99.3: Admin / Super Admin may skip today's opening balance; staff may not.
# The staff-login / delivery-login Edge Functions are stood in by request routes that check the
# Staff ID against the database (wrong password = "bad-pass").
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'admin': '0c000000-0000-0000-0000-000000000006', 'pharmacist': '0c000000-0000-0000-0000-000000000004',
     'billing_staff': '0c000000-0000-0000-0000-000000000002', 'inventory_staff': '0c000000-0000-0000-0000-000000000003', 'delivery': '0c000000-0000-0000-0000-000000000005'}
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
calls = []
def fn_route(route):
    body = json.loads(route.request.post_data or '{}')
    sid = body.get('staff_id') or body.get('delivery_id'); calls.append((route.request.url.rsplit('/', 1)[-1], sid))
    row = SQL("select id, is_active from profiles where lower(staff_id::text) = lower($1)", [sid or ''])
    if not row or not row[0]['is_active'] or body.get('password') == 'bad-pass':
        return route.fulfill(status=401, content_type='application/json', body=json.dumps({'error': 'Invalid Staff ID or password.'}))
    uid = row[0]['id']
    route.fulfill(status=200, content_type='application/json', body=json.dumps({'session': {'access_token': uid, 'refresh_token': 'r', 'user': {'id': uid}}}))
def ctx(b, who=None, w=1440, h=950, mobile=False, extra=''):
    c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mobile, has_touch=mobile)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.route(re.compile(r'.*/functions/v1/(staff|delivery)-login$'), fn_route)
    init = f"localStorage.setItem('e2e_user','{U[who]}');" if who else "localStorage.removeItem('e2e_user');"
    c.add_init_script("if (!sessionStorage.getItem('init')) { sessionStorage.setItem('init','1');" + init + extra + "}")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept())
    return c, pg, errs
def opening(pg):
    # today's branch opening balance (asked once per day)
    try:
        pg.wait_for_selector('#alza-opening-amount', timeout=2500); pg.fill('#alza-opening-amount', '500'); pg.click('#alza-opening-overlay button[type=submit]')
    except Exception: pass
cur_user = lambda pg: pg.evaluate("localStorage.getItem('e2e_user')")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    SQL("delete from daily_cash_openings where opening_date = $1::date", [TODAY])

    # admin (email login) — sees Skip, skipping saves nothing
    c, pg, errs = ctx(b)
    pg.goto(BASE + '/admin-login.html?next=reports.html'); pg.wait_for_selector('#f')
    pg.evaluate("localStorage.setItem('e2e_email_map', JSON.stringify({'admin@pallikkal.test':'%s'}))" % U['admin'])
    pg.fill('#e', 'admin@pallikkal.test'); pg.fill('#p', 'Correct#Pass123'); pg.click('#loginBtn')
    pg.wait_for_selector('#alza-opening-amount', timeout=8000)
    ok('Admin: opening prompt has "Skip for now (Admin)"', pg.is_visible('#alza-opening-overlay [data-skip]') and 'Skip for now' in pg.inner_text('#alza-opening-overlay [data-skip]'))
    ok('Admin: note explains staff will still be asked', 'first staff login' in pg.inner_text('.op-skip-note'))
    pg.screenshot(path='/tmp/opening_admin.png')
    pg.click('#alza-opening-overlay [data-skip]')
    pg.wait_for_url(re.compile(r'reports\.html'), timeout=15000); pg.wait_for_timeout(1200)
    ok('Admin: skip → opens Reports (?next kept)', 'reports.html' in pg.url and cur_user(pg) == U['admin'], pg.url)
    ok('Admin: daily login marked (no bounce back)', pg.evaluate("!!localStorage.getItem('alza_daily_login_v1')"))
    ok('Admin: no opening saved', not SQL("select id from daily_cash_openings where opening_date = $1::date", [TODAY]))
    ok('Admin: no page errors', not errs, errs); c.close()

    # super admin via Staff ID — also may skip
    c, pg, errs = ctx(b)
    pg.goto(BASE + '/admin-login.html'); pg.wait_for_selector('#f')
    pg.fill('#e', 'SA001'); pg.fill('#p', 'Correct#Pass123'); pg.click('#loginBtn')
    pg.wait_for_selector('#alza-opening-amount', timeout=8000)
    ok('Super Admin: Skip shown', pg.is_visible('#alza-opening-overlay [data-skip]'))
    pg.click('#alza-opening-overlay [data-skip]'); pg.wait_for_timeout(2500)
    ok('Super Admin: in, nothing saved', 'admin-login' not in pg.url and not SQL("select id from daily_cash_openings where opening_date = $1::date", [TODAY]), pg.url)
    c.close()

    # staff — no Skip, must enter
    c, pg, errs = ctx(b)
    pg.goto(BASE + '/staff-login.html'); pg.wait_for_selector('#f')
    pg.fill('#staffId', 'PHA001'); pg.fill('#password', 'Correct#Pass123'); pg.click('#loginBtn')
    pg.wait_for_selector('#alza-opening-amount', timeout=8000); pg.wait_for_timeout(300)
    ok('Staff: still asked after admin skipped', pg.is_visible('#alza-opening-amount'))
    ok('Staff: no Skip button', pg.locator('#alza-opening-overlay [data-skip]').count() == 0)
    pg.fill('#alza-opening-amount', '750'); pg.click('#alza-opening-overlay button[type=submit]')
    pg.wait_for_url(re.compile(r'billing\.html'), timeout=15000)
    r = SQL("select amount from daily_cash_openings where opening_date = $1::date", [TODAY])
    ok('Staff: opening saved 750', r and float(r[0]['amount']) == 750, r); c.close()

    # admin again later — already entered, no prompt at all
    c, pg, errs = ctx(b)
    pg.goto(BASE + '/admin-login.html'); pg.wait_for_selector('#f')
    pg.evaluate("localStorage.setItem('e2e_email_map', JSON.stringify({'admin@pallikkal.test':'%s'}))" % U['admin'])
    pg.fill('#e', 'admin@pallikkal.test'); pg.fill('#p', 'Correct#Pass123'); pg.click('#loginBtn'); pg.wait_for_timeout(3000)
    ok('Admin after staff entered: no prompt', pg.locator('#alza-opening-amount').count() == 0 and 'admin-login' not in pg.url, pg.url)
    c.close()
    b.close()
print(f'{P} passed, {F} failed')

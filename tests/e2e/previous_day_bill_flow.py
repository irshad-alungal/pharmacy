# v92 · Previous-day sales bill (Admin): bill date + reason, numbered on that day; staff does not see the option.
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
NOW = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata'))
TODAY = NOW.strftime('%Y-%m-%d'); YDAY = (NOW - datetime.timedelta(days=1)).strftime('%Y-%m-%d')
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def Q(t, cols, **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)})['data']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
def ctx(b, role):
    c = b.new_context(viewport={'width': 1536, 'height': 1000})
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept('Counter 1') if d.type == 'prompt' else d.accept())
    return c, pg, errs
def add(pg, term):
    pg.fill('#q', term); pg.wait_for_selector('.medicine-result'); pg.click('.medicine-result'); pg.wait_for_timeout(1200)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    ok('Staff: no previous-day option', pg.query_selector('#prevOn') is None)
    c.close()

    c, pg, errs = ctx(b, 'super_admin')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    ok('Admin: previous-day option shown, fields hidden', pg.is_visible('#prevOn') and not pg.is_visible('#prevDate'))
    pg.check('#prevOn'); pg.wait_for_timeout(200)
    ok('Date defaults to yesterday, max today', pg.input_value('#prevDate') == YDAY and pg.get_attribute('#prevDate', 'max') == TODAY, pg.input_value('#prevDate'))
    ok('Header chip shows previous-day date', YDAY.split('-')[2] in pg.inner_text('#billDate') and 'Previous-day' in pg.inner_text('#billDate'), pg.inner_text('#billDate'))
    add(pg, 'Cet')
    ok('Generate button names the date', '-'.join(reversed(YDAY.split('-')))[:5] in pg.inner_text('#payLabel'), pg.inner_text('#payLabel'))
    pg.click('.pos-method[data-method="cash"]')
    pg.click('#pay'); pg.wait_for_timeout(1200)
    ok('Reason required before saving', 'reason' in pg.inner_text('#msg').lower(), pg.inner_text('#msg'))
    pg.fill('#prevReason', 'Printer not working'); pg.fill('#prevTime', '19:30')
    pg.click('#pay'); pg.wait_for_timeout(2500)
    inv = sorted(Q('sales_invoices', 'id,invoice_no,created_at,backdated,backdate_reason'), key=lambda r: r['invoice_no'])
    y = [r for r in inv if r['invoice_no'].startswith(YDAY) and r['backdated']]
    ok("Saved with yesterday's bill number", len(y) == 1 and y[0]['backdated'] and y[0]['backdate_reason'] == 'Printer not working', inv[-3:])
    ok('Saved message', 'Previous-day bill saved' in pg.inner_text('#msg'), pg.inner_text('#msg'))
    if pg.query_selector('dialog[open] #cl'): pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
    ok('Mode stays on for the next paper bill', pg.is_checked('#prevOn') and pg.input_value('#prevReason') == 'Printer not working')
    pg.uncheck('#prevOn'); pg.wait_for_timeout(200)
    add(pg, 'Cet'); pg.click('.pos-method[data-method="cash"]'); pg.click('#pay'); pg.wait_for_timeout(2500)
    inv2 = sorted(Q('sales_invoices', 'id,invoice_no,backdated'), key=lambda r: r['invoice_no'])
    ok('Normal bill after switching off: today, not backdated', inv2[-1]['invoice_no'].startswith(TODAY) and not inv2[-1]['backdated'], inv2[-1])
    if pg.query_selector('dialog[open] #cl'): pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
    pg.goto(BASE + '/sales.html?from=' + YDAY); pg.wait_for_timeout(2000)
    ok('No page errors', not errs, errs)
    print(f'\n{P} passed, {F} failed')

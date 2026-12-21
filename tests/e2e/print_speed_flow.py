# Printing (v100.6): the bill's print page is prepared while the bill is on screen, so Print asks the printer at once.
import re, os, datetime, zoneinfo
from playwright.sync_api import sync_playwright
BASE = os.environ.get('BASE', 'http://localhost:8790')
U = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:300]))
HOOK = """
window.__prints = [];
new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
  if (n.tagName === 'IFRAME') { const w = n.contentWindow; if (w) w.print = () => window.__prints.push(performance.now()); }
}))).observe(document, { childList: true, subtree: true });
"""
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport={'width': 1536, 'height': 1000})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.route(re.compile(r'https://fonts\.(googleapis|gstatic)\.com/.*'), lambda r: r.fulfill(status=200, content_type='text/css', body=''))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U}',date:'{TODAY}'}}));" + HOOK)
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    import json, urllib.request
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'sql': "select id from sales_invoices where status='final' order by created_at desc limit 1", 'params': []}).encode(), headers={'content-type': 'application/json'})
    inv = json.loads(urllib.request.urlopen(r).read())['data'][0]['id']
    pg.goto(BASE + '/sales.html?invoice=' + inv); pg.wait_for_selector('[data-bact="print"]', timeout=15000)
    ok('A bill with a Print action exists', True)
    pg.click('[data-bact="print"]'); pg.wait_for_selector('dialog[open] #pr', timeout=10000); pg.wait_for_timeout(700)
    ok('A print page is already prepared while the bill is shown', pg.evaluate("document.querySelectorAll('iframe').length") >= 1)
    t0 = pg.evaluate("performance.now()"); pg.click('dialog[open] #pr'); pg.wait_for_timeout(600)
    pr = pg.evaluate("window.__prints")
    ok('Print asked the printer once', len(pr) == 1, pr)
    ok('...within 120 ms of the click (was 150 ms + image wait)', pr and pr[0] - t0 < 120, (pr[0] - t0) if pr else None)
    # second print of the same bill is just as quick (a new page is prepared again)
    pg.wait_for_timeout(500); t1 = pg.evaluate("performance.now()"); pg.click('dialog[open] #pr'); pg.wait_for_timeout(500)
    pr = pg.evaluate("window.__prints")
    ok('Printing again is instant too', len(pr) == 2 and pr[1] - t1 < 120, pr)
    pg.select_option('dialog[open] #fm', 'a4'); pg.wait_for_timeout(500); t2 = pg.evaluate("performance.now()"); pg.click('dialog[open] #pr'); pg.wait_for_timeout(500)
    pr = pg.evaluate("window.__prints")
    ok('After changing to A4, Print uses the new layout at once', len(pr) == 3 and pr[2] - t2 < 120, pr)
    ok('No page errors', not errs, errs)
    b.close()
print(f'passed={P} failed={F}')

# Version 86: no login links on the home page; signing out returns to the matching sign-in page.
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



with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    for who, page, login in (('super_admin', 'dashboard', 'admin-login.html'), ('billing_staff', 'billing', 'staff-login.html')):
        c, pg, errs = ctx(b, who)
        pg.goto(f'{BASE}/{page}.html'); pg.wait_for_selector('#so', state='attached'); pg.wait_for_timeout(1200)
        pg.evaluate("document.getElementById('so').click()"); pg.wait_for_url('**/' + login, timeout=8000)
        ok(f'{who}: Sign out opens {login}', pg.url.endswith(login), pg.url)
        c.close()
    c = b.new_context(); pg = c.new_page()
    for u in ('admin-login.html', 'staff-login.html', 'delivery-boy-login.html'):
        pg.goto(f'{BASE}/{u}'); pg.wait_for_timeout(600)
        ok(f'{u} still opens by its address (not indexed by Google)', pg.locator('form').count() >= 1 and pg.get_attribute('meta[name="robots"]', 'content').startswith('noindex'))
    pg.goto(f'{BASE}/index.html'); pg.wait_for_timeout(1500)
    ok('Home page has no login link', 'login.html' not in pg.content())
    c.close(); b.close()
print(f'{P} passed, {F} failed')

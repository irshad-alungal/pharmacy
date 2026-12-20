# v96.1 · After a new upload, a device that still runs older cached files refreshes them once by itself.
import os, re, datetime, zoneinfo
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'; A = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:300]))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    def ctx():
        c = b.new_context(viewport={'width': 1366, 'height': 768})
        c.add_init_script(f"localStorage.setItem('e2e_user','{A}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{A}',date:'{TODAY}'}}));")
        return c
    # 1) up to date: no reload
    c = ctx(); pg = c.new_page(); navs = []; errs = []
    pg.on('framenavigated', lambda f: navs.append(f.url) if f == pg.main_frame else None); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(3000)
    ok('Up-to-date device: page is not reloaded', len(navs) == 1, navs)
    ok('Every page carries the update check', 'pp.update.' in pg.content())
    ok('No page errors', not errs, errs); c.close()
    # 2) stale cached app files (old APP_VERSION): refreshed once, then no loop
    c = ctx(); pg = c.new_page(); navs = []; reloads = []
    def stale(route):
        r = route.fetch(); body = re.sub(r"APP_VERSION = '[^']*'", "APP_VERSION = '95.0'", r.text())   # any current version looks stale
        route.fulfill(response=r, body=body)
    pg.route(re.compile(r'.*/assets/js/app-settings\.js(\?.*)?$'), stale)
    pg.on('framenavigated', lambda f: navs.append(f.url) if f == pg.main_frame else None)
    pg.on('request', lambda r: reloads.append(r.url) if r.headers.get('cache-control') == 'no-cache' or 'app-settings' in r.url else None)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(5000)
    ok('Stale device: reloads once by itself', len(navs) == 2, navs)
    ok('…and only once (no reload loop)', len(navs) == 2 and pg.is_visible('#q'), navs)
    c.close()
    # 3) public home page: never reloads
    c = ctx(); pg = c.new_page(); navs = []
    pg.on('framenavigated', lambda f: navs.append(f.url) if f == pg.main_frame else None)
    pg.goto(BASE + '/index.html'); pg.wait_for_timeout(2500)
    ok('Home page is not affected', len(navs) == 1, navs); c.close()
    b.close()
print(f'\n{P} passed, {F} failed')

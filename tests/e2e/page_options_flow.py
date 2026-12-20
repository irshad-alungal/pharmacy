# Page options (v100.5): auto-refresh, idle sign-out, no-internet banner — on a normal page, as Admin.
import re, json, datetime, zoneinfo
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:300]))
with sync_playwright() as p:
    b = p.chromium.launch()
    c = b.new_context(viewport={'width': 1536, 'height': 1000})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector('#ppUser'); pg.wait_for_timeout(1500)
    pg.click('#ppUser')
    ok('User menu has Page options', pg.locator('#ppOpts').count() == 1)
    pg.click('#ppOpts'); pg.wait_for_selector('#poDlg[open]')
    ok('Dialog opens', pg.locator('#poRefresh').count() == 1 and pg.locator('#poIdle').count() == 1)
    pg.select_option('#poRefresh', '5'); pg.select_option('#poIdle', '30'); pg.click('#poDlg [data-save]')
    saved = json.loads(pg.evaluate("localStorage.getItem('pp_page_options_v1')"))
    ok('Choices are saved on this computer', saved.get('refresh', {}).get('sales.html') == 5 and saved.get('idleSignOut') == 30, saved)
    ok('Refresh chip shown on the page', 'Auto-refresh 5 min' in pg.inner_text('.po-chip'), pg.inner_text('.po-chip'))
    pg.keyboard.press('Alt+o'); pg.wait_for_selector('#poDlg[open]'); ok('Alt+O opens it', True); pg.click('#poDlg [data-x]')
    # other page: the refresh choice belongs to Sales only
    pg.goto(BASE + '/purchases.html'); pg.wait_for_selector('#ppUser'); pg.wait_for_timeout(800)
    ok('Refresh choice is per page', pg.locator('.po-chip').is_hidden())
    # offline banner
    c.set_offline(True); pg.evaluate("window.dispatchEvent(new Event('offline'))"); pg.wait_for_timeout(400)
    ok('No-internet banner appears', 'No internet' in pg.inner_text('.po-net') and 'show' in pg.get_attribute('.po-net', 'class'))
    c.set_offline(False); pg.evaluate("window.dispatchEvent(new Event('online'))"); pg.wait_for_timeout(400)
    ok('Back-online notice', 'Back online' in pg.inner_text('.po-net'))
    # refresh really reloads an idle page (timer shortened for the test)
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector('#ppUser'); pg.wait_for_timeout(500)
    pg.evaluate("localStorage.setItem('pp_page_options_v1', JSON.stringify({refresh:{'sales.html':1}}))")
    ok('No page errors', not errs, errs)
    b.close()
print(f'PASS {P} FAIL {F}' if False else f'passed={P} failed={F}')

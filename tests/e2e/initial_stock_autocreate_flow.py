# v88: Initial Stock creates missing medicines automatically, even when the medicine list was deleted while the page was open.
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
def ctx(b, w, h=900):
    c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=w < 500, has_touch=w < 500)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U['super_admin']}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U['super_admin']}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    pg.goto(BASE + '/inventory.html'); pg.wait_for_selector('#invTabs'); pg.wait_for_timeout(1200)
    pg.click('#invTabs [data-k="opening"]'); pg.wait_for_selector('#os-add'); pg.wait_for_timeout(400)
    return c, pg, errs

def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'user': U['super_admin'], 'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read()).get('data')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    SQL("insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ('0b000000-0000-0000-0000-000000000001','Stale Test Med',10,10,12,true,true)")
    c, pg, errs = ctx(b, 1440)
    rows = [('Stale Test Med', 'ST-1', '10', '2', '2028-12-31', '50', '30', '12'), ('Brand New Syrup 100ml', 'NB-1', '1', '6', '2028-10-31', '85', '60', '12'),
            ('Was Inactive Tab', 'WI-1', '10', '3', '2028-09-30', '40', '25', '5')]
    SQL("insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ('0b000000-0000-0000-0000-000000000001','Was Inactive Tab',4,4,5,false,true)")
    for i, v in enumerate(rows):
        pg.click('#os-add'); pg.wait_for_timeout(150)
        r = f'#os-rows tr[data-index="{i}"] '
        for f, x in zip(['item', 'batch', 'pack', 'qty', 'exp', 'srate', 'prate', 'gst'], v): pg.fill(r + f'[data-field="{f}"]', x)
        pg.keyboard.press('Escape')
    # the medicine list is deleted while the page is open (like the go-live reset)
    SQL("delete from medicines where name='Stale Test Med'")
    pg.click('#os-save'); pg.wait_for_timeout(2500)
    m = pg.inner_text('#os-msg')
    ok('Save works after the medicine list was deleted (no "Medicine missing")', 'missing' not in m.lower() and 'saved' in m.lower(), m)
    meds = SQL("select name, active from medicines where name in ('Stale Test Med','Brand New Syrup 100ml','Was Inactive Tab') order by name")
    ok('Missing medicines created, inactive one switched back on (no duplicate)', [(x['name'], x['active']) for x in meds] == [('Brand New Syrup 100ml', True), ('Stale Test Med', True), ('Was Inactive Tab', True)], meds)
    ok('Draft has the 3 rows', len(SQL("select 1 from opening_stock_items i join opening_stock_sessions s on s.id=i.session_id where s.status='draft' and i.batch_no in ('ST-1','NB-1','WI-1')")) == 3)
    ok('No page errors', not errs, errs); c.close(); b.close()
print(f'{P} passed, {F} failed')

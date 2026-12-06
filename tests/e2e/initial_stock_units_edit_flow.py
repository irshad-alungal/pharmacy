# v91: Initial Stock Qty = total units (never Pack × Qty); Admin edits the submitted initial stock (change, add, remove rows).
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
    pg.click('#invTabs [data-k="opening"]'); pg.wait_for_selector('#os-template'); pg.wait_for_timeout(400)
    return c, pg, errs

def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'user': U['super_admin'], 'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read()).get('data')

def fill_row(pg, i, v):
    r = f'#os-rows tr[data-index="{i}"] '
    for f, x in zip(['item', 'batch', 'pack', 'qty', 'exp', 'srate', 'prate', 'gst'], v): pg.fill(r + f'[data-field="{f}"]', x)
    pg.keyboard.press('Escape')
def bq(bn):
    d = SQL("select coalesce(sum(qty),0)::numeric q from medicine_batches where batch_no=$1", [bn]); return float(d[0]['q'])
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b, 1440)
    ok('Help says Qty is total units', 'total stock in units' in pg.inner_text('.os-help'))
    rows = [('Units Test Tab', 'UT-1', '10', '200', '2028-12-31', '50', '35', '12'), ('Units Test Syrup', 'US-1', '1', '25', '2028-10-31', '85', '60', '12'),
            ('Units Test Caps', 'UC-1', '15', '60', '2028-09-30', '120', '90', '5')]
    for i, v in enumerate(rows):
        pg.click('#os-add'); pg.wait_for_timeout(150); fill_row(pg, i, v)
    pg.wait_for_timeout(300)
    ok('Units total = 200 + 25 + 60 = 285 (not pack × qty)', pg.inner_text('#os-total').replace(',', '') == '285', pg.inner_text('#os-total'))
    ok('Net Amount = Prate ÷ Pack × Qty (35 ÷ 10 × 200 = ₹700)', '700.00' in pg.inner_text('#os-rows tr[data-index="0"] [data-net]'))
    pg.click('#os-submit'); pg.wait_for_timeout(3500)
    ok('Submitted', 'submitted' in pg.inner_text('#os-msg').lower(), pg.inner_text('#os-msg'))
    ok('Live stock = Qty: 200, 25, 60', (bq('UT-1'), bq('US-1'), bq('UC-1')) == (200, 25, 60), (bq('UT-1'), bq('US-1'), bq('UC-1')))
    ok('Submitted grid locked with "Edit initial stock" button', pg.is_visible('#os-edit-start') and pg.is_disabled('#os-rows tr[data-index="0"] [data-field="qty"]'))
    # sell 20 units of UT-1 (stock and layers)
    SQL("update medicine_batches set qty = qty - 20 where batch_no='UT-1'")
    SQL("update inventory_cost_layers set remaining_qty = remaining_qty - 20 where batch_id=(select id from medicine_batches where batch_no='UT-1')")
    SQL("insert into stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,created_by,reason) select branch_id, medicine_id, id, 'sale_out', -20, 'sales_invoice', '0c000000-0000-0000-0000-000000000001', 'test' from medicine_batches where batch_no='UT-1'")
    pg.click('#os-edit-start'); pg.wait_for_timeout(300)
    ok('Edit mode: rows editable, Add row, reason, Save / Cancel', not pg.is_disabled('#os-rows tr[data-index="0"] [data-field="qty"]') and all(pg.is_visible(x) for x in ('#os-add', '#os-reason', '#os-edit-save-all', '#os-edit-cancel')))
    i0 = '#os-rows tr[data-index="0"] '
    names = [pg.input_value(f'#os-rows tr[data-index="{i}"] [data-field="item"]') for i in range(3)]
    t = names.index('Units Test Tab'); sy = names.index('Units Test Syrup')
    pg.fill(f'#os-rows tr[data-index="{t}"] [data-field="qty"]', '10')
    pg.click('#os-edit-save-all'); pg.wait_for_timeout(800)
    ok('Reason required', 'reason' in pg.inner_text('#os-msg').lower(), pg.inner_text('#os-msg'))
    pg.fill('#os-reason', 'Recount'); pg.click('#os-edit-save-all'); pg.wait_for_timeout(2000)
    ok('Qty below what is sold is refused (20 sold)', 'cannot be less than 20' in pg.inner_text('#os-msg'), pg.inner_text('#os-msg'))
    pg.fill(f'#os-rows tr[data-index="{t}"] [data-field="qty"]', '150')
    pg.fill(f'#os-rows tr[data-index="{t}"] [data-field="prate"]', '40')
    pg.locator(f'#os-rows tr[data-index="{sy}"] .os-remove').click(); pg.wait_for_timeout(200)
    pg.click('#os-add'); pg.wait_for_timeout(150); fill_row(pg, 2, ('Units Test Drops', 'UD-1', '1', '12', '2028-11-30', '45', '30', '12'))
    pg.fill('#os-reason', 'Recount after takeover'); pg.click('#os-edit-save-all'); pg.wait_for_timeout(3000)
    m = pg.inner_text('#os-msg')
    ok('Saved: 1 changed, 1 added, 1 removed', 'updated' in m and '1 added' in m and '1 removed' in m, m)
    ok('Stock: UT-1 = 150 − 20 sold = 130, syrup removed, drops 12', (bq('UT-1'), bq('US-1'), bq('UD-1')) == (130, 0, 12), (bq('UT-1'), bq('US-1'), bq('UD-1')))
    lay = SQL("select bool_and(abs(b.qty - coalesce(l.r,0)) < 0.001) ok from medicine_batches b left join (select batch_id, sum(remaining_qty) r from inventory_cost_layers group by 1) l on l.batch_id=b.id where b.batch_no like 'U%-1'")
    ok('Cost layers follow the stock', lay[0]['ok'], lay)
    ok('Grid locked again after saving', pg.is_visible('#os-edit-start'))
    ok('No page errors', not errs, errs); c.close()
    c, pg, errs = ctx(b, 390, 844)
    pg.click('#os-edit-start'); pg.wait_for_timeout(300)
    ok('Mobile edit mode: no sideways scrolling', pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
    c.close(); b.close()
print(f'{P} passed, {F} failed')

# v94.1 · Purchase bill edit: add a newly created medicine, expiry typed MM/YY like the purchase form.
import json, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'; A = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def api(kind, body):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': A, **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def q(**k): return api('query', {'q': dict({'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None, 'cols': '*'}, **k)})['data']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
br = q(table='branches', op='select', cols='id')[0]['id']
dist = q(table='distributors', op='select', cols='id')[0]['id']
m1 = q(table='medicines', op='insert', values={'branch_id': br, 'name': 'SENSODYNE ECO TOOTHBRUSH MRP 65', 'tax_rate': 18, 'mrp': 0, 'selling_price': 0, 'active': True}, returning='id', single=True)['id']
pid = api('rpc', {'name': 'confirm_purchase_v2', 'args': {'p_header': {'distributor_id': dist, 'invoice_no': 'OTH/2026/27', 'invoice_date': TODAY}, 'p_items': [{'medicine_id': m1, 'batch_no': 'T1', 'expiry': '2028-06-30', 'pack': 1, 'qty': 3, 'free_qty': 0, 'price': 45, 'tax_rate': 18, 'mrp': 65}], 'p_payment': None, 'p_draft': None}})['data']
m2 = q(table='medicines', op='insert', values={'branch_id': br, 'name': 'COLGATE NEW BRUSH', 'tax_rate': 18, 'mrp': 0, 'selling_price': 0, 'active': True}, returning='id', single=True)['id']

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1600, 'height': 1000})
    c.add_init_script(f"localStorage.setItem('e2e_user','{A}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{A}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/purchases.html'); pg.wait_for_timeout(2500)
    pg.click(f'[data-id="{pid}"]'); pg.wait_for_selector('[data-vact="editbill"]'); pg.click('[data-vact="editbill"]')
    pg.wait_for_selector('#beLines .be-line'); pg.wait_for_timeout(400)
    ok('Loaded expiry shown as MM/YY', pg.input_value('.be-line[data-i="0"] [data-k="expiry"]') == '06/28', pg.input_value('.be-line[data-i="0"] [data-k="expiry"]'))
    pg.fill('#beAddMed', 'COLGATE NEW'); pg.wait_for_timeout(1000); pg.keyboard.press('ArrowDown'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
    L = '#beLines .be-line[data-i="1"] '
    ok('New medicine line added', 'COLGATE' in pg.inner_text(L + '.be-med'))
    pg.fill(L + '[data-k="batch_no"]', 'CB1'); pg.fill(L + '[data-k="qty"]', '2'); pg.fill(L + '[data-k="price"]', '40'); pg.fill(L + '[data-k="tax_rate"]', '18'); pg.fill(L + '[data-k="mrp"]', '60')
    pg.fill('#beReason', 'RATE UPDATE'); pg.click('#beSave'); pg.wait_for_timeout(600)
    ok('Missing expiry: message names the field and highlights it', 'check expiry' in pg.inner_text('.be-msg') and 'be-bad' in pg.get_attribute(L + '[data-k="expiry"]', 'class'), pg.inner_text('.be-msg'))
    pg.fill(L + '[data-k="expiry"]', '13/28'); pg.click('#beSave'); pg.wait_for_timeout(500)
    ok('Wrong expiry explained (MM/YY)', 'MM/YY' in pg.inner_text('.be-msg'), pg.inner_text('.be-msg'))
    pg.fill(L + '[data-k="expiry"]', '09/28'); pg.press(L + '[data-k="expiry"]', 'Tab')
    ok('Expiry tidied to MM/YY', pg.input_value(L + '[data-k="expiry"]') == '09/28')
    pg.click('#beSave'); pg.wait_for_timeout(2500)
    items = api('rpc', {'name': 'purchase_edit_load', 'args': {'p_invoice': pid}})['data']['items']
    new = [x for x in items if x['name'] == 'COLGATE NEW BRUSH']
    ok('Saved: new medicine line with expiry 2028-09-30', new and new[0]['expiry'][:10] == '2028-09-30' and new[0]['batch_no'] == 'CB1' and float(new[0]['qty']) == 2, items)
    # change the medicine of a line to a newly created one, keep the details
    pg.wait_for_selector('#viewDialog[open] [data-vact="editbill"]'); pg.click('#viewDialog[open] [data-vact="editbill"]'); pg.wait_for_selector('#beLines .be-line'); pg.wait_for_timeout(400)
    m3 = q(table='medicines', op='insert', values={'branch_id': br, 'name': 'SENSODYNE ECO TOOTHBRUSH MRP 70', 'tax_rate': 18, 'mrp': 0, 'selling_price': 0, 'active': True}, returning='id', single=True)['id']
    i0 = pg.evaluate("()=>[...document.querySelectorAll('#beLines .be-line')].findIndex(l=>l.textContent.includes('MRP 65'))")
    pg.click(f'[data-chg="{i0}"]'); pg.fill(f'[data-chgin="{i0}"]', 'MRP 70'); pg.wait_for_timeout(1000); pg.keyboard.press('ArrowDown'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
    pg.fill('#beReason', 'Wrong medicine'); pg.click('#beSave'); pg.wait_for_timeout(2500)
    items = api('rpc', {'name': 'purchase_edit_load', 'args': {'p_invoice': pid}})['data']['items']
    ok('Change medicine to a newly created one saves', any(x['name'] == 'SENSODYNE ECO TOOTHBRUSH MRP 70' and x['expiry'][:10] == '2028-06-30' for x in items), [(x['name'], x['expiry']) for x in items])
    ok('No page errors', not errs, errs)
    b.close()
print(f'\n{P} passed, {F} failed')

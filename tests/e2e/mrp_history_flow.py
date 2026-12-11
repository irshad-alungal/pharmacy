# v96 · Billing: MRP Search pop-up and purchase details (👁) on each row; Medicines ⋯ menu not hidden; lists newest first.
import json, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def SQL(sql, params=None): return api('ownersql', {'sql': sql, 'params': params or []}).get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
def ctx(b, role, w=1366, h=768):
    c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=w < 600, has_touch=w < 600)
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.dismiss())
    return c, pg, errs
names = lambda pg: [x.strip() for x in pg.locator('#cart tr.group-row .pos-med-text strong').all_inner_texts()]
def add(pg, t):
    pg.click('#q'); pg.keyboard.type(t); pg.wait_for_selector('#res.open .medicine-result'); pg.wait_for_timeout(200); pg.keyboard.press('Enter'); pg.wait_for_timeout(300); pg.keyboard.press('Enter'); pg.wait_for_timeout(1300)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    # a second purchase of Pan 40 so the history has two entries (newer bill, other batch)
    pan = SQL("select id from medicines where name like 'Pan%' limit 1")[0]['id']
    dist = SQL("select id from distributors order by name limit 1")[0]['id']
    r = api('rpc', {'name': 'confirm_purchase_v2', 'args': {'p_header': {'distributor_id': dist, 'invoice_no': 'HIST-2', 'invoice_date': TODAY}, 'p_items': [{'medicine_id': pan, 'batch_no': 'P-NEW', 'expiry': '2029-06-30', 'pack': 15, 'qty': 2, 'free_qty': 0, 'price': 1000, 'discount': 100, 'tax_rate': 12, 'mrp': 2250}], 'p_payment': None, 'p_draft': None}})
    ok('second purchase of Pan created', not r.get('error'), r)

    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
    ok('MRP Search button next to Clear Cart and Save as Hold', pg.is_visible('#mrpSearch') and pg.evaluate("() => { const t = [...document.querySelectorAll('.pos-tools-end > button')].map(b => b.id); return t.indexOf('mrpSearch') >= 0 && t.indexOf('mrpSearch') < t.indexOf('clear') && t.indexOf('clear') < t.indexOf('hold') }"))
    # open, search, close without adding
    pg.click('#mrpSearch'); pg.wait_for_selector('#mrpDlg[open]')
    ok('Pop-up opens with the MRP box focused', pg.evaluate('document.activeElement.id') == 'mrpVal')
    pg.keyboard.type('30'); pg.keyboard.press('Enter'); pg.wait_for_selector('#mrpList [data-mrpadd]')
    ok('MRP 30 lists Dolo 650 (₹30 per unit)', 'Dolo 650' in pg.inner_text('#mrpList') and 'per unit' in pg.inner_text('#mrpList'), pg.inner_text('#mrpList'))
    pg.click('#mrpClose2'); pg.wait_for_timeout(300)
    ok('Close button closes without adding', not pg.is_visible('#mrpDlg') and pg.locator('#cart tr.group-row').count() == 0)
    # pack MRP: Pan 40 is ₹150 per unit, ₹2,250 per pack of 15
    pg.keyboard.press('F6'); pg.wait_for_selector('#mrpDlg[open]'); pg.fill('#mrpVal', '2250'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1200)
    ok('Pack MRP 2250 finds Pan 40 (pack of 15)', 'Pan 40' in pg.inner_text('#mrpList') and 'pack of 15' in pg.inner_text('#mrpList'), pg.inner_text('#mrpList'))
    pg.fill('#mrpVal', '150'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1200)
    n0 = pg.locator('#mrpList [data-mrpadd]').count()
    pg.fill('#mrpQ', 'zzz'); pg.wait_for_timeout(200)
    ok('Search in the list filters (no match)', pg.locator('#mrpList [data-mrpadd]').count() == 0 and 'No medicine in this list' in pg.inner_text('#mrpList'))
    pg.fill('#mrpQ', 'pan'); pg.wait_for_timeout(200)
    ok('Search “pan” keeps Pan 40', pg.locator('#mrpList [data-mrpadd]').count() >= 1 and 'Pan 40' in pg.inner_text('#mrpList'), n0)
    m = pg.evaluate("() => { const l = document.getElementById('mrpList'); return [l.scrollWidth, l.clientWidth] }")
    ok('No sideways scrolling in the MRP list', m[0] <= m[1] + 1, m)
    pg.click('#mrpList [data-mrpadd] >> nth=0'); pg.wait_for_timeout(1500)
    ok('Add to Billing adds it and closes the pop-up', not pg.is_visible('#mrpDlg') and names(pg) == ['Pan 40 mg'], names(pg))
    ok('Cursor on its Qty', pg.evaluate("() => !!document.activeElement?.dataset?.gqty"))
    pg.keyboard.press('Enter'); pg.wait_for_timeout(800)
    add(pg, 'cet')
    # ---- purchase details (staff)
    acts = pg.evaluate("() => [...document.querySelectorAll('#cart tr.group-row')[0].querySelectorAll('.c-x button')].map(b => b.className.includes('pos-view') ? 'view' : 'remove')")
    ok('View icon sits between the amount and the remove icon', acts == ['view', 'remove'], acts)
    pg.click('#cart tr.group-row >> nth=0 >> [data-ghist]'); pg.wait_for_selector('#histDlg[open] .pos-hist-table')
    rows = pg.locator('.pos-hist-table tbody tr')
    ok('Staff: both purchase entries listed', rows.count() >= 2, rows.count())
    ok('The billed batch is first and marked', 'In this bill' in rows.nth(0).inner_text() and 'is-current' in rows.nth(0).get_attribute('class'))
    ok('Distributor, bill no., date and row shown', 'Bill ' in rows.nth(0).inner_text() and 'Row ' in rows.nth(0).inner_text())
    ok('Staff: no rates / costs / Open button', pg.locator('.pos-hist-table .c-cost').count() == 0 and pg.locator('.pos-hist-table .c-open').count() == 0 and 'admin only' in pg.inner_text('#histBody'))
    w = pg.evaluate("() => { const l = document.querySelector('.pos-hist-wrap'); return [l.scrollWidth, l.clientWidth] }")
    ok('No sideways scrolling (staff)', w[0] <= w[1] + 1, w)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    ok('No page errors (staff)', not errs, errs)
    c.close()

    for wd in (1366, 1920):
        c, pg, errs = ctx(b, 'super_admin', wd, 768 if wd == 1366 else 1020)
        pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
        add(pg, 'pan40')
        pg.click('[data-ghist]'); pg.wait_for_selector('#histDlg[open] .pos-hist-table')
        txt = pg.inner_text('#histBody')
        ok(f'{wd}: admin sees rate, discount, GST, cost, MRP, margin', all(k in txt for k in ['Rate · Discount', 'GST', 'Cost / unit', 'MRP / unit', 'Margin', 'per pack', 'highest discount']), txt[:300])
        ok(f'{wd}: discount of the newer bill shown (₹100 = 5%)', 'Disc ₹100.00 (5.0%)' in txt, txt)
        w = pg.evaluate("() => { const l = document.querySelector('.pos-hist-wrap'); return [l.scrollWidth, l.clientWidth] }")
        ok(f'{wd}: no sideways scrolling (admin)', w[0] <= w[1] + 1, w)
        first = pg.locator('.pos-hist-table tbody tr').nth(0)
        href = first.locator('.c-open a').get_attribute('href')
        ok(f'{wd}: Open button links to that purchase bill', href.startswith('purchases.html?id='), href)
        ok(f'{wd}: no page errors', not errs, errs)
        if wd == 1920:
            pg.goto(BASE + '/' + href); pg.wait_for_selector('#viewDialog[open]', timeout=8000); pg.wait_for_timeout(800)
            ok('Purchases page opens that bill directly', 'KPD' in pg.inner_text('#viewDialog') or 'HIST-2' in pg.inner_text('#viewDialog'), pg.inner_text('#viewDialog')[:200])
            # v98: the list is by PO No. — first PO at the top, the newest bill at the bottom
            pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
            last_no = pg.locator('#purchaseRows tr[data-id]').last.inner_text()
            ok('Purchases: latest PO at the bottom (v98 order)', 'HIST-2' in last_no, last_no[:120])
        c.close()

    # ---- Medicines: ⋯ menu is never hidden by the table frame
    c, pg, errs = ctx(b, 'super_admin', 1366, 620)
    pg.goto(BASE + '/medicines.html'); pg.wait_for_timeout(2500)
    btn = pg.locator('[data-menu]').last; btn.scroll_into_view_if_needed(); btn.click(); pg.wait_for_timeout(300)
    vis = pg.evaluate("""() => { const m = document.querySelector('.md-row-menu'); const items = [...m.querySelectorAll('button')]; return items.every(b => { const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.left + 12, r.top + r.height / 2); return r.bottom <= innerHeight && m.contains(el); }) }""")
    ok('Medicines ⋯ menu: every item visible and on top', vis)
    pg.click('.md-row-menu [data-act="view"]'); pg.wait_for_timeout(300)
    ok('Menu action still works (details open)', pg.locator('.md-row-menu').count() == 0 and pg.is_visible('#viewMedicine'))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    btn.click(); pg.wait_for_timeout(200); pg.mouse.click(5, 300); pg.wait_for_timeout(200)
    ok('Click outside closes the menu', pg.locator('.md-row-menu').count() == 0)
    ok('No page errors (medicines)', not errs, errs)
    c.close(); b.close()
print(f'\n{P} passed, {F} failed')

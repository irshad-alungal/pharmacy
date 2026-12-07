# v95 · Row-by-row typing (medicine → Enter → qty → Enter → next row), flexible search, Save as Hold.
import json, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def Q(t, cols, **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)})['data']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
native = []
def ctx(b, role, w=1366, h=768):
    c = b.new_context(viewport={'width': w, 'height': h})
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    def dlg(d):
        native.append(d.type + ': ' + d.message)
        d.dismiss()   # like a browser that blocks dialogs
    pg.on('dialog', dlg)
    return c, pg, errs
active = lambda pg: pg.evaluate("() => { const a = document.activeElement; return a ? (a.id || a.dataset.gqty || a.tagName) : '' }")
names = lambda pg: [x.strip() for x in pg.locator('#cart tr.group-row .pos-med-text strong').all_inner_texts()]
def type_med(pg, text):
    pg.keyboard.type(text); pg.wait_for_selector('#res.open .medicine-result', timeout=6000); pg.wait_for_timeout(150)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
    ok('Typing row is inside the bill table (row 1)', pg.locator('#entryBody #q').count() == 1 and pg.inner_text('#entryNo') == '1')
    ok('No search box above the bill any more', pg.locator('.pos-top #q').count() == 0)
    ok('Cursor starts in the typing row', active(pg) == 'q', active(pg))
    # row 1
    type_med(pg, 'cet')
    box = pg.evaluate("() => { const r = document.getElementById('res').getBoundingClientRect(), s = document.getElementById('searchWrap').getBoundingClientRect(); return { top: r.top, sb: s.bottom, vis: r.height > 0 } }")
    ok('Results open right under the typing row', box['vis'] and abs(box['top'] - box['sb']) < 12, box)
    pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
    ok('Enter adds the medicine and moves to its Qty', active(pg).startswith('') and pg.evaluate("() => !!document.activeElement?.dataset?.gqty"), active(pg))
    pg.keyboard.type('3'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    ok('Enter in Qty → back to the typing row (now row 2)', active(pg) == 'q' and pg.inner_text('#entryNo') == '2', (active(pg), pg.inner_text('#entryNo')))
    ok('Row 1 quantity 3 applied', pg.input_value('#cart [data-gqty]') == '3' and 'Short' not in pg.inner_text('#msg'), pg.input_value('#cart [data-gqty]'))
    # row 2 — flexible search: letters and numbers together
    type_med(pg, 'pan40'); pg.keyboard.press('Enter'); pg.wait_for_timeout(400)
    pg.keyboard.type('2'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    # row 3 — hyphen / spaces ignored
    type_med(pg, 'D-O-L O'); pg.keyboard.press('Enter'); pg.wait_for_timeout(400)
    pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    ok('Three rows added in order by keyboard only', names(pg) == ['Cetirizine 10 mg', 'Pan 40 mg', 'Dolo 650 mg'], names(pg))
    qtys = [pg.input_value(f'#cart [data-gqty] >> nth={i}') for i in range(3)]
    ok('Quantities 3 · 2 · 1', qtys == ['3', '2', '1'], qtys)
    ok('Typing row is row 4', pg.inner_text('#entryNo') == '4' and active(pg) == 'q')
    for t, want in [('ceti rizine', 'Cetirizine'), ('a zith', 'Azithral'), ('10 cet', 'Cetirizine')]:
        pg.fill('#q', ''); pg.keyboard.press('Escape'); pg.keyboard.type(t); pg.wait_for_timeout(1200)
        got = pg.locator('#res .medicine-result strong').all_inner_texts()
        ok(f'Flexible search “{t}” finds {want}', any(want in g for g in got), got)
    pg.keyboard.press('Escape'); pg.fill('#q', '')
    # Esc in Qty goes back too
    pg.wait_for_timeout(800); pg.click('#cart [data-gqty] >> nth=1'); pg.wait_for_timeout(300); pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    ok('Esc in Qty → typing row', active(pg) == 'q')
    # ---- Save as Hold (works even when the browser blocks pop-ups)
    total = pg.inner_text('#tot')
    pg.click('#hold'); pg.wait_for_selector('#askDlg[open] #askIn')
    ok('Hold opens an in-page box with a label field', pg.is_visible('#askIn') and '3 item' in pg.inner_text('#askDlg'), pg.inner_text('#askDlg'))
    pg.fill('#askIn', 'Token 7'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    held = Q('held_bills', 'id,label,cart', filters=[['eq', 'label', 'Token 7']])
    ok('Held bill saved', len(held) == 1 and len([l for l in held[0]['cart'] if l.get('medicine_id')]) == 3, held)
    ok('Bill cleared after holding; count badge 1+', pg.locator('#cart tr.group-row').count() == 0 and pg.is_visible('#heldCount'), pg.inner_text('#msg'))
    ok('Message confirms the hold', 'held' in pg.inner_text('#msg').lower(), pg.inner_text('#msg'))
    # cancel keeps the bill
    type_med(pg, 'cet'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1200)
    pg.click('#hold'); pg.wait_for_selector('#askDlg[open]'); pg.click('#askNo'); pg.wait_for_timeout(300)
    ok('Cancel on hold keeps the bill', pg.locator('#cart tr.group-row').count() == 1)
    # resume (replace current bill → in-page confirm)
    pg.click('#held'); pg.wait_for_selector('#hd[open] [data-res]')
    pg.locator('#hd .pos-held', has_text='Token 7').locator('[data-res]').click()
    pg.wait_for_selector('#askDlg[open]'); ok('Replace bill asks in-page', 'Replace' in pg.inner_text('#askDlg'))
    pg.click('#askYes'); pg.wait_for_timeout(4000)
    ok('Held bill resumed with its 3 items and quantities', names(pg) == ['Cetirizine 10 mg', 'Pan 40 mg', 'Dolo 650 mg'] and [pg.input_value(f'#cart [data-gqty] >> nth={i}') for i in range(3)] == ['3', '2', '1'], names(pg))
    ok('Same total after resume', pg.inner_text('#tot') == total, (pg.inner_text('#tot'), total))
    ok('Held bill removed after resume', not Q('held_bills', 'id', filters=[['eq', 'label', 'Token 7']]))
    # F8 hold + delete
    pg.keyboard.press('F8'); pg.wait_for_selector('#askDlg[open] #askIn'); pg.fill('#askIn', 'Delete me'); pg.click('#askYes'); pg.wait_for_timeout(1500)
    ok('F8 holds the bill', len(Q('held_bills', 'id', filters=[['eq', 'label', 'Delete me']])) == 1)
    pg.click('#held'); pg.wait_for_selector('#hd[open] [data-del]')
    pg.locator('#hd .pos-held', has_text='Delete me').locator('[data-del]').click()
    pg.wait_for_selector('#askDlg[open]'); pg.click('#askYes'); pg.wait_for_timeout(1500)
    ok('Held bill deleted (in-page confirm)', not Q('held_bills', 'id', filters=[['eq', 'label', 'Delete me']]))
    if pg.query_selector('#hd[open]'): pg.keyboard.press('Escape')
    # finish a bill by keyboard
    pg.click('#q'); type_med(pg, 'cet'); pg.keyboard.press('Enter'); pg.wait_for_timeout(300); pg.keyboard.type('2'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    pg.click('.pos-method[data-method="cash"]'); pg.keyboard.press('F9'); pg.wait_for_timeout(3000)
    inv = sorted(Q('sales_invoices', 'id,created_at'), key=lambda r: r['created_at'])[-1]
    its = Q('sales_items', 'invoice_id,qty', filters=[['eq', 'invoice_id', inv['id']]])
    ok('Keyboard bill saved (qty 2)', sum(float(x['qty']) for x in its) == 2, its)
    ok('No browser pop-ups used', not native, native)
    ok('No page errors', not errs, errs)
    c.close(); b.close()
print(f'\n{P} passed, {F} failed')

# Inventory → Initial Stock (v82): Net Amount = (Prate ÷ Pack) × Qty per row and in total,
# live while typing, kept after saving the draft, shown after submitting; no sideways scrolling at any width.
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
ROWS = [('Dolo 650 mg', 'Kerala Pharma Distributors', 'IS-D1', '10', '5', '2027-12-31', '32', '20', '12'),
        ('Pan 40 mg', '', 'IS-P2', '15', '2', '2028-06-30', '150', '110.5', '5'),
        ('Cetirizine 10 mg', '', 'IS-C3', '10', '12', '2028-01-31', '25', '13.33', '12')]
NETS = [round(float(r[7]) / float(r[3]) * float(r[4]), 2) for r in ROWS]   # (Prate ÷ Pack) × Qty
rs = lambda v: '₹' + f'{v:,.2f}'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b, 1440)
    ok('Net Amount column in the header, after GST %', pg.eval_on_selector_all('.os-grid thead th', 'e => e.map(x => x.textContent.trim())')[10:12] == ['GST %', 'Net Amount'])
    for i, v in enumerate(ROWS):
        pg.click('#os-add'); pg.wait_for_timeout(150)
        r = f'#os-rows tr[data-index="{i}"] '
        for f, x in zip(['item', 'distributor', 'batch', 'pack', 'qty', 'exp', 'srate', 'prate', 'gst'], v): pg.fill(r + f'[data-field="{f}"]', x)
        pg.keyboard.press('Escape')
    pg.wait_for_timeout(200)
    shown = pg.eval_on_selector_all('#os-rows [data-net]', 'e => e.map(x => x.textContent)')
    ok(f'Each row: (Prate ÷ Pack) × Qty = {[rs(n) for n in NETS]}', shown == [rs(n) for n in NETS], shown)
    ok(f'Total Net Amount = {rs(sum(NETS))}', pg.inner_text('#os-net') == rs(round(sum(NETS), 2)), pg.inner_text('#os-net'))
    pg.fill('#os-rows tr[data-index="0"] [data-field="qty"]', '8'); pg.wait_for_timeout(150)
    ok('Changing Qty updates the row and the total at once', pg.inner_text('#os-rows tr[data-index="0"] [data-net]') == rs(16) and pg.inner_text('#os-net') == rs(round(16 + NETS[1] + NETS[2], 2)))
    pg.fill('#os-rows tr[data-index="0"] [data-field="qty"]', '5'); pg.fill('#os-rows tr[data-index="0"] [data-field="pack"]', '10'); pg.wait_for_timeout(150)
    w = pg.evaluate("[document.documentElement.scrollWidth, document.documentElement.clientWidth, document.querySelector('.os-table-wrap').scrollWidth, document.querySelector('.os-table-wrap').clientWidth]")
    ok('1440 px: no sideways scrolling', w[0] <= w[1] and w[2] <= w[3] + 1, w)
    pg.click('#os-save'); pg.wait_for_timeout(2000)
    pg.reload(); pg.wait_for_selector('#invTabs'); pg.wait_for_timeout(1000); pg.click('#invTabs [data-k="opening"]'); pg.wait_for_selector('#os-rows [data-net]'); pg.wait_for_timeout(400)
    ok('After saving the draft and reopening: same Net Amounts and total', pg.eval_on_selector_all('#os-rows [data-net]', 'e => e.map(x => x.textContent)') == [rs(n) for n in NETS] and pg.inner_text('#os-net') == rs(round(sum(NETS), 2)))
    ok('No page errors', not errs, errs); c.close()
    for wpx in (1280, 1024, 768, 390, 360):
        c, pg, errs = ctx(b, wpx)
        pg.wait_for_selector('#os-rows [data-net]')
        w = pg.evaluate("[document.documentElement.scrollWidth, document.documentElement.clientWidth, document.querySelector('.os-table-wrap').scrollWidth, document.querySelector('.os-table-wrap').clientWidth]")
        cards = pg.evaluate("getComputedStyle(document.querySelector('.os-grid thead')).display === 'none'")
        ok(f'{wpx} px: no sideways scrolling ({"cards" if cards else "table"}), Net Amount visible', w[0] <= w[1] and w[2] <= w[3] + 1 and pg.is_visible('#os-rows tr[data-index="0"] [data-net]'), (w, cards))
        if wpx == 1280:
            clip = pg.evaluate("[...document.querySelectorAll('#os-rows input')].filter(i => i.type === 'number' && i.scrollWidth > i.clientWidth + 1).map(i => i.dataset.field)")
            ok('1280 px: table layout, no number cut off in the boxes', not cards and not clip, clip)
        c.close()
    b.close()
print(f'\n{P} passed, {F} failed')

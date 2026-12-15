# v99.9 · Medicine labels (A4): every medicine, better filters — quick choices, search, dosage form, category,
# brand, shelf, stock, doctor sheet, status, date added, review list (leave out), pick by hand.
import json, os, re, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
A = '0c000000-0000-0000-0000-000000000001'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    r = json.loads(urllib.request.urlopen(r).read())
    if r.get('error'): print('sql', r['error'])
    return r.get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
BR = SQL("select branch_id from medicines limit 1")[0]['branch_id']
SQL("insert into medicines (branch_id, name, strength, dosage_form, shelf_location, mrp, selling_price, tax_rate, active, created_at) select $1::uuid, 'Lbltest ' || g, '5 mg', 'Tablet', 'R' || (g % 3 + 1), 10, 10, 12, true, now() - (g * interval '20 days') from generate_series(1, 12) g", [BR])
SQL("update medicines set shelf_location = 'R9', category_id = (select id from categories order by name limit 1) where name = 'Pan'")
SQL("update medicines set created_at = now() - interval '400 days' where name not like 'Lbltest%'")
ACT = int(SQL("select count(*) n from medicines where active")[0]['n'])
ALL = int(SQL("select count(*) n from medicines")[0]['n'])
cnt = lambda pg: int(re.match(r'(\d+) label', pg.inner_text('#labelSheetDialog [data-count]')).group(1))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open('tests/e2e/vendor/jspdf.esm.js').read()))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/(?!npm/jspdf).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{A}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{A}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    pg.goto(BASE + '/medicines.html'); pg.wait_for_selector('#labelsBtn'); pg.wait_for_timeout(1200)
    pg.evaluate("() => localStorage.removeItem('pp_label_sheet_v1')")
    pg.click('#labelsBtn'); pg.wait_for_selector('#labelSheetDialog[open]'); pg.wait_for_timeout(700)
    D = '#labelSheetDialog '
    ok('Opens on "All medicines": one label for every active medicine', pg.get_attribute(D + '[data-mode="all"]', 'aria-pressed') == 'true' and cnt(pg) == ACT, (cnt(pg), ACT))
    ok('Count says "N of all medicines"', f'{ACT} of {ALL} medicines' in pg.inner_text(D + '[data-count]'), pg.inner_text(D + '[data-count]'))
    ok('Review list shows every medicine on the sheet', pg.locator(D + '[data-pick]').count() == ACT)
    # search
    pg.fill(D + '[data-o="q"]', 'lbltest 1'); pg.wait_for_timeout(500)
    ok('Search by name', cnt(pg) == 4, cnt(pg))   # 1, 10, 11, 12
    pg.fill(D + '[data-o="q"]', 'R9'); pg.wait_for_timeout(500)
    ok('Search finds the shelf too', cnt(pg) == 1 and 'PAN' in pg.inner_text(D + '[data-sheet]'))
    ok('Active filter chip for the search', 'Search: “R9”' in pg.inner_text(D + '[data-active]'))
    pg.click(D + '[data-unset="q"]'); pg.wait_for_timeout(400)
    ok('× on the chip clears the search', cnt(pg) == ACT and pg.input_value(D + '[data-o="q"]') == '')
    # shelf + sort by shelf
    pg.select_option(D + '[data-o="shelf"]', 'R2'); pg.wait_for_timeout(400)
    ok('Shelf / rack filter', cnt(pg) == 4, cnt(pg))
    pg.select_option(D + '[data-o="shelf"]', '')
    # added
    pg.select_option(D + '[data-o="added"]', '30'); pg.wait_for_timeout(400)
    ok('Added in the last 30 days', cnt(pg) == 1, cnt(pg))   # Lbltest 1 (20 days)
    pg.select_option(D + '[data-o="added"]', '90'); pg.wait_for_timeout(400)
    ok('Added in the last 90 days', cnt(pg) == 4, cnt(pg))
    # quick choices
    pg.click(D + '[data-mode="new"]'); pg.wait_for_timeout(400)
    ok('Quick: "Added recently" = last 30 days', cnt(pg) == 1 and pg.input_value(D + '[data-o="added"]') == '30')
    SQL("update medicines set need_doctor_sheet = (name in ('Pan','Lbltest 3'))")
    pg.click(D + '[data-close]'); pg.click('#labelsBtn'); pg.wait_for_selector('#labelSheetDialog[open]'); pg.wait_for_timeout(600)
    pg.click(D + '[data-mode="all"]'); pg.wait_for_timeout(300)
    # stock
    pg.select_option(D + '[data-o="stock"]', 'out'); pg.wait_for_timeout(400)
    out = cnt(pg)
    ok('Stock: out of stock includes the new medicines without batches', out >= 12, out)
    pg.select_option(D + '[data-o="stock"]', 'in'); pg.wait_for_timeout(400)
    ok('Stock: in stock excludes them', cnt(pg) == ACT - out, (cnt(pg), ACT, out))
    pg.click(D + '[data-reset]'); pg.wait_for_timeout(400)
    ok('Reset all filters', cnt(pg) == ACT and pg.inner_text(D + '[data-active]').strip() == '')
    # leave one out from the review list
    pg.locator(D + '[data-pick]').first.uncheck(); pg.wait_for_timeout(400)
    ok('Untick in the list → left out of the sheet', cnt(pg) == ACT - 1 and '1 left out' in pg.inner_text(D + '[data-pickhead]'), pg.inner_text(D + '[data-pickhead]'))
    pg.fill(D + '[data-pickq]', 'lbltest'); pg.wait_for_timeout(400); pg.click(D + '[data-picknone]'); pg.wait_for_timeout(400)
    ok('Untick all shown (found in the list) at once', cnt(pg) == ACT - 1 - 12, cnt(pg))
    pg.click(D + '[data-pickall]'); pg.wait_for_timeout(300); pg.fill(D + '[data-pickq]', ''); pg.wait_for_timeout(300)
    # pick by hand
    pg.click(D + '[data-mode="pick"]'); pg.wait_for_timeout(400)
    ok('Pick by hand starts empty with a hint', cnt(pg) == 0 and 'Tick the medicines' in pg.inner_text(D + '[data-sheet]'))
    pg.fill(D + '[data-pickq]', 'lbltest 2'); pg.wait_for_timeout(300); pg.locator(D + '[data-pick]').first.check(); pg.wait_for_timeout(300)
    pg.fill(D + '[data-pickq]', 'pan'); pg.wait_for_timeout(300); pg.locator(D + '[data-pick]').first.check(); pg.wait_for_timeout(400)
    ok('Pick by hand: exactly the 2 ticked', cnt(pg) == 2 and 'PAN' in pg.inner_text(D + '[data-sheet]') and 'LBLTEST 2' in pg.inner_text(D + '[data-sheet]'), pg.inner_text(D + '[data-sheet]')[:200])
    ok('Doctor-sheet one is coloured', pg.locator(D + '.lp-l.rx').count() == 1)
    with pg.expect_download() as dl: pg.click(D + '[data-pdf]')
    ok('PDF of the picked labels', dl.value.suggested_filename.startswith('Medicine-labels-picked-'), dl.value.suggested_filename)
    # doctor sheet quick + category
    pg.click(D + '[data-mode="rx"]'); pg.wait_for_timeout(400)
    ok('Quick: doctor-sheet only', cnt(pg) == 2)
    pg.click(D + '[data-mode="all"]'); pg.wait_for_timeout(300)
    cats = pg.evaluate(f"[...document.querySelectorAll('{D}[data-o=\"cat\"] option')].map(o => o.value).filter(Boolean)")
    if cats:
        pg.select_option(D + '[data-o="cat"]', cats[0]); pg.wait_for_timeout(400)
        ok('Category filter', cnt(pg) == 1 and 'PAN' in pg.inner_text(D + '[data-sheet]'), (cats[0], cnt(pg)))
        pg.click(D + '[data-close]'); pg.click('#labelsBtn'); pg.wait_for_selector('#labelSheetDialog[open]'); pg.wait_for_timeout(600)
        ok('Filters remembered next time', pg.input_value(D + '[data-o="cat"]') == cats[0])
        pg.click(D + '[data-mode="all"]'); pg.wait_for_timeout(300)
    # tabs
    pg.click(D + '[data-tab="look"]'); pg.wait_for_timeout(200)
    ok('Tab 2: size & look', pg.is_visible(D + '[data-o="w"]') and not pg.is_visible(D + '[data-o="q"]'))
    pg.click(D + '[data-tab="meds"]')
    ok('Tab shows how many medicines', f'({ACT})' in pg.inner_text(D + '[data-tab="meds"]'))
    for w, h in ((390, 800), (768, 1000), (1024, 768)):
        pg.set_viewport_size({'width': w, 'height': h}); pg.wait_for_timeout(500)
        ok(f'Labels dialog fits {w} px (no sideways scroll)', pg.evaluate("(() => { const d = document.querySelector('#labelSheetDialog'); return d.scrollWidth <= d.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1; })()"))
        pg.screenshot(path=f'/tmp/lb_{w}.png')
    ok('No page errors', not errs, errs)
    c.close(); b.close()
SQL("delete from medicines where name like 'Lbltest%'")
print(f'{P} passed, {F} failed')

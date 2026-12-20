# Purchase form (v100.5): batch suggestions, auto-fill, difference notes (information only), no overwrite, Tab never picks.
# (Staff roles cannot open Purchases; if a non-admin ever can, the code leaves rate/discount alone.)
import re, datetime, zoneinfo
from playwright.sync_api import sync_playwright
import os
BASE = os.environ.get('BASE', 'http://localhost:8790')
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'pharmacist': '0c000000-0000-0000-0000-000000000004'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:300]))
def session(b, who):
    c = b.new_context(viewport={'width': 1536, 'height': 1000})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    pg.goto(BASE + '/purchases.html'); pg.wait_for_selector('#newMenuBtn'); pg.wait_for_timeout(1200)
    pg.click('#newMenuBtn'); pg.click('[data-new="bill-here"]'); pg.wait_for_selector('#purchaseDialog[open]')
    return c, pg, errs
def pick_dolo(pg):
    pg.fill('#itemRows tr:nth-child(1) .med-name', 'Dolo'); pg.wait_for_timeout(700)
    pg.locator('.sg-box:not([hidden]) button', has_text='Dolo 650').first.click(); pg.wait_for_timeout(600)
tr = '#itemRows tr:nth-child(1)'
alert = lambda pg, f: pg.inner_text(f'{tr} [data-batch-field="{f}"]').strip()
with sync_playwright() as p:
    b = p.chromium.launch()
    # ---- Admin
    c, pg, errs = session(b, 'super_admin')
    pick_dolo(pg)
    pg.click(f'{tr} .batch'); pg.wait_for_timeout(500)
    box = pg.locator('.sg-box:not([hidden])')
    ok('Clicking Batch lists the existing batches', box.count() == 1 and all(x in box.inner_text() for x in ['D-A', 'D-B', 'D-C']), box.inner_text() if box.count() else 'no box')
    ok('Each suggestion shows expiry, MRP, rate and GST', 'Exp' in box.inner_text() and 'MRP' in box.inner_text() and 'Rate' in box.inner_text() and 'GST' in box.inner_text())
    pg.locator('.sg-box:not([hidden]) button', has_text='D-A').click(); pg.wait_for_timeout(500)
    v = lambda s: pg.input_value(f'{tr} {s}')
    ok('Picking D-A fills batch, expiry, pack, MRP, rate, GST', v('.batch') == 'D-A' and v('.expiry').startswith('01/27') and float(v('.pack')) == 10 and float(v('.mrp')) == 300 and float(v('.rate')) == 200 and float(v('.gst')) == 12,
       [v('.batch'), v('.expiry'), v('.pack'), v('.mrp'), v('.rate'), v('.gst')])
    ok('No difference notes when nothing was changed', all(alert(pg, f) == '' for f in ['expiry', 'mrp', 'rate', 'gst', 'disc']), [alert(pg, f) for f in ['expiry', 'mrp', 'rate', 'gst', 'disc']])
    pg.fill(f'{tr} .mrp', '310'); pg.fill(f'{tr} .expiry', '03/28'); pg.fill(f'{tr} .rate', '190'); pg.fill(f'{tr} .gst', '5'); pg.wait_for_timeout(400)
    ok('Edited MRP shows a small note under MRP', '300' in alert(pg, 'mrp'), alert(pg, 'mrp'))
    ok('Edited expiry / rate / GST show notes under their boxes', all(alert(pg, f) for f in ['expiry', 'rate', 'gst']), [alert(pg, f) for f in ['expiry', 'rate', 'gst']])
    fs = pg.evaluate(f"getComputedStyle(document.querySelector('{tr} [data-batch-field=mrp]')).fontSize")
    ok('Notes are in a small font', float(fs.replace('px', '')) <= 12.5, fs)
    ok('Values stay editable (typed 310 is kept)', float(v('.mrp')) == 310)
    pg.fill(f'{tr} .qty', '2'); pg.fill(f'{tr} .batch', 'D-A'); pg.press(f'{tr} .batch', 'Tab'); pg.wait_for_timeout(500)
    ok('Typing an existing batch number on a filled line does NOT overwrite the values', float(v('.mrp')) == 310 and float(v('.rate')) == 190, [v('.mrp'), v('.rate')])
    btn = pg.locator('#reviewPost, button:has-text("Review & confirm")').first
    ok('The bill can still be submitted (button enabled)', btn.count() == 1 and btn.is_enabled())
    # blank line + typed batch => auto-fill
    pg.click('#addRow') if pg.locator('#addRow').count() else pg.click('button:has-text("Add another medicine")'); pg.wait_for_timeout(300)
    tr2 = '#itemRows tr:nth-child(2)'
    pg.fill(f'{tr2} .med-name', 'Dolo'); pg.wait_for_timeout(700); pg.locator('.sg-box:not([hidden]) button', has_text='Dolo 650').first.click(); pg.wait_for_timeout(500)
    pg.fill(f'{tr2} .batch', 'D-B'); pg.press(f'{tr2} .batch', 'Tab'); pg.wait_for_timeout(500)
    ok('Typing a known batch on a blank line fills it', float(pg.input_value(f'{tr2} .mrp')) == 256 and float(pg.input_value(f'{tr2} .pack')) == 8, [pg.input_value(f'{tr2} .mrp'), pg.input_value(f'{tr2} .pack')])
    ok('No page errors (admin)', not errs, errs); c.close()
    b.close()
print(f'passed={P} failed={F}')

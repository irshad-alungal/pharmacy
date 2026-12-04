# Every app page at phone (390 px) and tablet (768 px) width, for Admin and staff:
# no sideways scrolling, no page errors, the same bottom bar and the same menu on every page.
import json, re, os, datetime, zoneinfo
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002', 'inventory_staff': '0c000000-0000-0000-0000-000000000003'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
ADMIN = ['dashboard', 'billing', 'delivery', 'medicines', 'inventory', 'customers', 'sales', 'returns', 'dc-notes', 'distributors', 'whatsapp', 'notes', 'purchases', 'expenses', 'finance', 'reports', 'staff', 'documents', 'settings', 'audit-logs']
STAFF = ['billing', 'delivery', 'medicines', 'inventory', 'customers', 'sales', 'returns', 'dc-notes', 'distributors', 'whatsapp', 'notes']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
WIDE = """() => { const W = document.documentElement.clientWidth; const out = [];
  for (const el of document.querySelectorAll('.pp-main *')) { const r = el.getBoundingClientRect(); if (r.width && r.right > W + 1) {
    let p = el.parentElement, clip = false; while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX)) { clip = true; break; } p = p.parentElement; }
    if (!clip && getComputedStyle(el).position !== 'fixed') out.push((el.id ? '#' + el.id : el.className || el.tagName).toString().slice(0, 60) + ' ' + Math.round(r.right)); } }
  return out.slice(0, 5); }"""
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    for who, pages in (('super_admin', ADMIN), ('billing_staff', STAFF), ('inventory_staff', STAFF)):
        for (w, h, mob) in ((360, 780, True), (390, 844, True), (768, 1024, True)):
            c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mob, has_touch=mob)
            c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
            c.add_init_script(f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));")
            pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.dismiss())
            bars, menus, bad, wide, errp = set(), set(), [], [], []
            for page in pages:
                errs.clear()
                pg.goto(f'{BASE}/{page}.html'); pg.wait_for_selector('.pp-bottom-nav', timeout=20000); pg.wait_for_timeout(2200)
                bar = tuple(pg.eval_on_selector_all('.pp-bottom-nav > *', 'e => e.map(x => x.textContent.trim())'))
                menu = tuple(pg.eval_on_selector_all('#ppSidebar .pp-nav a, #ppSidebar .pp-nav-sep', 'e => e.map(x => x.textContent.trim())'))
                bars.add(bar); menus.add(menu)
                act = pg.eval_on_selector_all('.pp-bottom-nav .active', 'e => e.map(x => x.textContent.trim())')
                label = {'audit-logs': 'Audit logs'}.get(page, page.capitalize())
                if act != ([label] if label in bar else ['More']): bad.append((page, act))
                sw = pg.evaluate('document.documentElement.scrollWidth')
                if sw > w + 1: wide.append((page, sw, pg.evaluate(WIDE)))
                if errs: errp.append((page, errs[:2]))
                if w == 390:
                    pg.click('#ppMore'); pg.wait_for_timeout(300)
                    if not pg.evaluate("document.getElementById('ppSidebar').classList.contains('open')"): bad.append((page, 'More does not open the menu'))
                    pg.click('#ppScrim', force=True); pg.wait_for_timeout(200)
            tag = f'{who} @ {w}px'
            ok(f'{tag}: same bottom bar on all {len(pages)} pages {sorted(bars)[0] if bars else ""}', len(bars) == 1, bars)
            ok(f'{tag}: same menu on all pages', len(menus) == 1, menus)
            ok(f'{tag}: correct item highlighted, More opens the menu', not bad, bad)
            ok(f'{tag}: no sideways scrolling on any page', not wide, wide)
            ok(f'{tag}: no page errors', not errp, errp)
            c.close()
    b.close()
print(f'\n{P} passed, {F} failed')

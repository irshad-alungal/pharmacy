# v99.6 · Automatic copy of the database into a folder on this computer (0055, folder-copy.js).
# The real folder picker cannot be clicked by a test, so the test uses the browser's private
# folder (OPFS) through the same file API ("pp_fc_test_opfs").
import json, os, re, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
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
SQL("select 1")
READ = """async ([t, part]) => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('PALLIKKAL_PHARMACY_DATA');
  if (t === 'manifest' || t === 'README.txt') { const f = await d.getFileHandle(t === 'manifest' ? 'manifest.json' : t); const x = await (await f.getFile()).text(); return t === 'manifest' ? JSON.parse(x) : x; }
  const td = await (await d.getDirectoryHandle('tables')).getDirectoryHandle(t); const out = [];
  for await (const [n, h] of td.entries()) if (!part || n === part) out.push(...JSON.parse(await (await h.getFile()).text()));
  return out; }"""
LIST = """async t => { const r = await navigator.storage.getDirectory(); try { const d = await r.getDirectoryHandle('PALLIKKAL_PHARMACY_DATA'); const td = await d.getDirectoryHandle('tables'); const out = []; for await (const [n] of td.entries()) out.push(n); return out.sort(); } catch { return []; } }"""
CLEAN = """async () => { const r = await navigator.storage.getDirectory(); try { await r.removeEntry('PALLIKKAL_PHARMACY_DATA', { recursive: true }); } catch {} }"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1366, 'height': 900})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('pp_fc_test_opfs','1'); if (!localStorage.getItem('e2e_user')) localStorage.setItem('e2e_user','{U['super_admin']}'); localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:localStorage.getItem('e2e_user'),date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    msg = lambda: pg.inner_text('#syncPanel [data-msg]')
    pg.goto(BASE + '/settings.html#sync'); pg.wait_for_selector('#syncPanel [data-fc]', timeout=15000)
    pg.evaluate(CLEAN); pg.evaluate("localStorage.removeItem('pp_folder_copy_status_v1')"); pg.reload(); pg.wait_for_selector('#syncPanel [data-fc]'); pg.wait_for_timeout(800)
    box = lambda: pg.inner_text('#syncPanel [data-fc]')
    ok('Folder box shown in Settings → This Computer · Sync', 'Full copy of the database in a folder' in box(), box()[:300])
    ok('Admin copies every table', 'every table' in box(), box()[:400])
    ok('Admin switch for staff logins shown', pg.locator('#syncPanel [data-fcstaff]').count() == 1)

    # ---- the test data was just created: wait until it is older than the 2-minute overlap
    age = float(SQL("select extract(epoch from now() - max(updated_at)) s from medicine_batches")[0]['s'] or 999)
    if age < 140: pg.wait_for_timeout(int((140 - age) * 1000))
    # ---- choose folder → first full copy
    pg.click('#syncPanel [data-fc="choose"]')
    pg.wait_for_function("document.querySelector('#syncPanel [data-msg]').textContent.startsWith('Copied')", timeout=60000)
    ok('Choose folder → first full copy', re.search(r'Copied [\d,]+ rows from \d+ tables', msg()), msg())
    man = pg.evaluate(READ, ['manifest', None])
    man_rows = sum(v['rows'] for v in man['tables'].values())
    ok('manifest.json written (branch, scope, tables)', man['branch_id'] == BR and man['scope'] == 'all' and len(man['tables']) > 40, {k: man[k] for k in ('branch', 'scope')})
    ok('README.txt written', 'PALLIKKAL PHARMACY' in pg.evaluate(READ, ['README.txt', None]))
    meds = pg.evaluate(READ, ['medicines', None]); n_db = SQL("select count(*) n from medicines where branch_id = $1::uuid", [BR])[0]['n']
    ok('Medicines copied: same count as the database', len(meds) == n_db and man['tables']['medicines']['rows'] == n_db, (len(meds), n_db))
    ok('Rows are complete database rows', meds and all(k in meds[0] for k in ('id', 'name', 'mrp', 'branch_id')))
    tabs = pg.evaluate(LIST)
    ok('One folder per table (sales, purchases, expenses, ledger…)', all(t in tabs for t in ('sales_invoices', 'purchase_invoices', 'expenses', 'financial_ledger', 'customers', 'audit_logs')), tabs)
    ok('Status shows rows and last copy', 'just now' in box() or 's ago' in box(), box()[:500])

    # ---- changes only
    SQL("insert into medicines (branch_id, name, strength, mrp, selling_price, tax_rate, active) values ($1::uuid, 'Foldertest', '5 mg', 9, 9, 12, true)", [BR])
    SQL("update customers set name = name || ' X' where id = (select id from customers order by id limit 1)")
    pg.click('#syncPanel [data-fc="now"]')
    pg.wait_for_function("document.querySelector('#syncPanel [data-msg]').textContent.includes('changed row')", timeout=30000)
    m = re.search(r'Copied ([\d,]+) changed', msg()); chg = int(m.group(1).replace(',', '')) if m else -1
    ok('Copy changes now → only changed rows (far fewer than the whole copy)', 2 <= chg < man_rows * 0.6, (msg(), man_rows))
    meds = pg.evaluate(READ, ['medicines', None])
    ok('New medicine in the folder', any(x['name'] == 'Foldertest' for x in meds) and len(meds) == n_db + 1)
    cu = pg.evaluate(READ, ['customers', None]); first = SQL("select id, name from customers order by id limit 1")[0]
    ok('Updated customer updated in the folder (no duplicate)', [x['name'] for x in cu if x['id'] == first['id']] == [first['name']], [x['name'] for x in cu if x['id'] == first['id']])
    ok('Manifest row count updated', pg.evaluate(READ, ['manifest', None])['tables']['medicines']['rows'] == n_db + 1)

    # ---- deleted rows go with the full copy
    SQL("delete from medicines where name = 'Foldertest'")
    pg.click('#syncPanel [data-fc="full"]')
    pg.wait_for_function("document.querySelector('#syncPanel [data-msg]').textContent.startsWith('Full copy done')", timeout=60000)
    ok('Full copy now → deleted medicine removed', not any(x['name'] == 'Foldertest' for x in pg.evaluate(READ, ['medicines', None])), msg())

    # ---- settings for this computer
    pg.select_option('#syncPanel [data-fcset="everyMin"]', '15'); pg.select_option('#syncPanel [data-fcset="fullEveryDays"]', '1'); pg.wait_for_timeout(200)
    s = pg.evaluate("JSON.parse(localStorage.getItem('pp_folder_copy_v1'))")
    ok('How often saved on this computer (15 min, full daily)', s['everyMin'] == 15 and s['fullEveryDays'] == 1, s)

    # ---- automatic: an old "last copy" → the next page copies by itself
    SQL("insert into medicines (branch_id, name, mrp, selling_price, tax_rate, active) values ($1::uuid, 'Autofolder', 9, 9, 12, true)", [BR])
    pg.evaluate("() => { const s = JSON.parse(localStorage.getItem('pp_folder_copy_status_v1')); s.lastRun = Date.now() - 20 * 60000; localStorage.setItem('pp_folder_copy_status_v1', JSON.stringify(s)); }")
    pg.goto(BASE + '/dashboard.html'); pg.wait_for_timeout(15000)
    st = pg.evaluate("JSON.parse(localStorage.getItem('pp_folder_copy_status_v1'))")
    ok('Runs by itself on any page when due (Dashboard)', st['lastRun'] > __import__('time').time() * 1000 - 20000 and not st['last']['full'], st.get('last'))
    ok('…and the new medicine is in the folder', any(x['name'] == 'Autofolder' for x in pg.evaluate(READ, ['medicines', None])))
    pg.wait_for_timeout(1000)
    ok('Not run again before it is due', pg.evaluate("JSON.parse(localStorage.getItem('pp_folder_copy_status_v1')).lastRun") == st['lastRun'])
    ok('Admin pages: no page errors', not errs, errs)

    # ---- staff: not allowed until an admin allows it
    pg.evaluate(f"localStorage.setItem('e2e_user','{U['billing_staff']}')")
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#catBadge'); pg.wait_for_timeout(1500)
    pg.click('#catBadge'); pg.wait_for_selector('#syncDlg[open] [data-fc]'); pg.wait_for_timeout(800)
    t = pg.inner_text('#syncDlg [data-fc]')
    ok('Staff: told an Admin must allow it', 'Staff logins cannot make the folder copy' in t, t[:300])
    ok('Staff: copy buttons disabled', pg.is_disabled('#syncDlg [data-fc="now"]') and pg.is_disabled('#syncDlg [data-fc="full"]'))
    ok('Staff: no admin switch', pg.locator('#syncDlg [data-fcstaff]').count() == 0)
    pg.keyboard.press('Escape')
    pg.evaluate(f"localStorage.setItem('e2e_user','{U['super_admin']}')")
    pg.goto(BASE + '/settings.html#sync'); pg.wait_for_selector('#syncPanel [data-fcstaff]'); pg.wait_for_timeout(500)
    pg.check('#syncPanel [data-fcstaff]'); pg.wait_for_timeout(1200)
    ok('Admin allows staff logins', 'Staff logins may now' in msg(), msg())
    pg.evaluate(f"localStorage.setItem('e2e_user','{U['billing_staff']}')")
    pg.evaluate(CLEAN); pg.evaluate("localStorage.removeItem('pp_folder_copy_status_v1')")
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#catBadge'); pg.wait_for_timeout(1500)
    pg.click('#catBadge'); pg.wait_for_selector('#syncDlg[open] [data-fc]'); pg.wait_for_timeout(1000)
    ok('Staff: now copies billing data', 'billing data' in pg.inner_text('#syncDlg [data-fc]'))
    pg.click('#syncDlg [data-fc="full"]'); pg.wait_for_function("document.querySelector('#syncDlg [data-msg]').textContent.startsWith('Full copy done')", timeout=60000)
    tabs = pg.evaluate(LIST)
    ok('Staff copy has billing tables only', 'sales_invoices' in tabs and 'medicines' in tabs and 'expenses' not in tabs and 'financial_ledger' not in tabs, tabs)
    ok('Staff: no page errors', not errs, errs)
    c.close(); b.close()
SQL("delete from medicines where name in ('Foldertest','Autofolder')")
SQL("delete from pharmacy_settings where key = 'folder_copy'")
print(f'{P} passed, {F} failed')

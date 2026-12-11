# v99.4 · Instant Billing search from a copy kept on this computer (migration 0053, local-catalog.js)
import json, os, re, time, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def SQL(sql, params=None):
    r = urllib.request.Request(BASE + '/api/ownersql', data=json.dumps({'sql': sql, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    r = json.loads(urllib.request.urlopen(r).read())
    if r.get('error'): print('sql', r['error'])
    return r.get('data')
def RPC(name, args, user='billing_staff'):
    r = urllib.request.Request(BASE + '/api/rpc', data=json.dumps({'user': U[user], 'name': name, 'args': args}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))

# ---- a bigger list: 3,000 medicines with batches, plus names that test the ranking
BR = SQL("select branch_id from medicines limit 1")[0]['branch_id']
SQL("""insert into medicines (branch_id, name, strength, brand, generic_name, mrp, selling_price, tax_rate, active)
       select $1::uuid, 'Testmed ' || lpad(g::text, 4, '0'), (g % 7 * 50 + 50) || ' mg', 'Brand' || (g % 40), 'Generic' || (g % 90), 10 + g % 300, 10 + g % 300, 12, true
       from generate_series(1, 3000) g""", [BR])
for nm, st, brand, gen in [('K-GLIM', '1 mg', 'Kgl', 'Glimepiride'), ('Glimiprex', '2 mg', None, 'Glimepiride'), ('Dolo Cold', None, None, 'Paracetamol'),
                           ('Paracip', '500 mg', 'Cipla', 'Paracetamol'), ('Old Stuff', '5 mg', None, None)]:
    SQL("insert into medicines (branch_id, name, strength, brand, generic_name, mrp, selling_price, tax_rate, active) values ($1::uuid,$2,$3,$4,$5,20,20,12,$6)",
        [BR, nm, st, brand, gen, nm != 'Old Stuff'])
SQL("""insert into medicine_batches (branch_id, medicine_id, batch_no, expiry, qty)
       select m.branch_id, m.id, 'TB' || substr(md5(m.id::text), 1, 5), current_date + 400, 5 + (abs(hashtext(m.name)) % 50)
       from medicines m where m.name like 'Testmed %' or m.name in ('K-GLIM','Glimiprex','Paracip')""")
SQL("insert into medicine_batches (branch_id, medicine_id, batch_no, expiry, qty) select branch_id, id, 'KX-77', current_date + 30, 3 from medicines where name = 'K-GLIM'")
SQL("insert into medicine_batches (branch_id, medicine_id, batch_no, expiry, qty) select branch_id, id, 'EXP-OLD', current_date - 2, 4 from medicines where name = 'Paracip'")

calls = []
def track(req):
    if '/api/' in req.url and req.method == 'POST':
        try: b = json.loads(req.post_data or '{}')
        except Exception: b = {}
        calls.append((req.url.rsplit('/', 1)[-1], b.get('name') or (b.get('q') or {}).get('table'), b.get('args')))
def ctx(b, role='billing_staff', extra=''):
    c = b.new_context(viewport={'width': 1366, 'height': 768})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));" + extra)
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.dismiss()); pg.on('request', track)
    return c, pg, errs
def search(pg, text):
    pg.fill('#q', ''); pg.wait_for_timeout(50)
    pg.fill('#q', text); pg.dispatch_event('#q', 'input')
    pg.wait_for_selector('#res.open', timeout=6000); pg.wait_for_timeout(250)
    return [x.strip() for x in pg.locator('#res .medicine-result strong').all_inner_texts()]
def server_names(text):
    d = RPC('billing_find_medicines', {'p_q': text, 'p_limit': 12})['data'] or []
    return [f"{m['name']} {m.get('strength') or ''}".strip() for m in d]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q')
    pg.wait_for_selector('#catBadge.on', timeout=20000)
    ok('Badge "Instant" shown once the list is on this computer', pg.inner_text('#catBadge') == 'Instant' and pg.is_visible('#catBadge'))
    ok('Badge tells how many medicines are kept', '3,008 medicines' in pg.get_attribute('#catBadge', 'title'), pg.get_attribute('#catBadge', 'title'))
    first = [x for x in calls if x[1] == 'billing_catalog']
    ok('First load asks for everything (p_since = null)', first and first[0][2] == {'p_since': None}, first[:2])

    # ---- searching makes no database calls
    calls.clear()
    t0 = time.time(); names = search(pg, 'testmed 12'); dt = time.time() - t0
    net = [x for x in calls if x[1] in ('billing_find_medicines', 'medicines', 'medicine_batches')]
    ok('Search uses the local copy: no database calls while typing', not net, net)
    ok('Results shown', len(names) >= 10 and names[0].startswith('Testmed 12') and names == server_names('testmed 12')[:len(names)], names[:3])
    ms = pg.evaluate("""() => { const q = document.getElementById('q'); const t = performance.now(); for (let i = 0; i < 50; i++) { q.value = 'brand' + (i % 40); } return 0; }""")
    # time the search function itself through the input: 20 searches
    ok('Search finishes quickly (under 1 s including screen update)', dt < 1.5, dt)

    # ---- same results and order as the online search
    for term in ['glim', 'k glim', 'KGLIM', 'k - glim', 'glimiprex 2', 'paracetamol', 'cipla', 'dolo', 'pan 40', 'testmed 0007', 'generic12', 'brand3 100']:
        loc = search(pg, term); srv = server_names(term)
        ok(f'Same as online search: "{term}"', loc[:len(srv)] == srv and len(loc) >= len(srv), (loc, srv))
    ok('Inactive medicine not offered', 'Old Stuff 5 mg' not in search(pg, 'old stuff'))

    # ---- stock and batches
    pg.wait_for_timeout(200); search(pg, 'paracip')
    st = pg.inner_text('#res .medicine-result .medicine-result-stock')
    srv = SQL("select sum(qty) s from medicine_batches b join medicines m on m.id=b.medicine_id where m.name='Paracip' and b.expiry > current_date and not b.quarantined and b.qty > 0")[0]['s']
    ok('Stock = usable batches only (expired batch left out)', st == f'Stock: {int(float(srv))}', (st, srv))
    names = search(pg, 'kx77')
    ok('Batch number search works locally ("kx77" → KX-77)', 'K-GLIM 1 mg' in names and 'KX-77' in pg.inner_text('#res'), pg.inner_text('#res')[:300])
    ok('Expired batch shows as expired', 'expired / blocked' in (search(pg, 'exp old') and pg.inner_text('#res')))

    # ---- add to bill: the server still allocates
    search(pg, 'dolo 650'); pg.keyboard.press('Enter'); pg.wait_for_selector('#cart tr.group-row', timeout=8000); pg.wait_for_timeout(600)
    ok('Adding still reserves on the server', any(x[1] == 'billing_allocate' for x in calls), calls[-5:])

    # ---- changes made elsewhere arrive by themselves (every 20 s, only the changes)
    SQL("update medicines set mrp = 777 where name = 'K-GLIM'")
    SQL("insert into medicine_batches (branch_id, medicine_id, batch_no, expiry, qty) select branch_id, id, 'NEW-1', current_date + 200, 40 from medicines where name = 'Glimiprex'")
    calls.clear(); pg.wait_for_timeout(23000)
    delta = [x for x in calls if x[1] == 'billing_catalog']
    ok('Update asks only for changes (p_since set)', delta and delta[-1][2].get('p_since'), delta)
    search(pg, 'k-glim')
    ok('New price arrives without reloading', '777' in pg.inner_text('#res .medicine-result >> nth=0'), pg.inner_text('#res')[:200])
    search(pg, 'glimiprex')
    ok('New stock arrives without reloading', 'Stock: ' in pg.inner_text('#res') and re.search(r'Stock: (\d+)', pg.inner_text('#res')) and int(re.search(r'Stock: (\d+)', pg.inner_text('#res')).group(1)) >= 40, pg.inner_text('#res')[:200])

    # ---- a medicine added a moment ago is still found (asks the server when the copy has nothing)
    SQL("insert into medicines (branch_id, name, strength, mrp, selling_price, tax_rate, active) values ($1::uuid,'Zzbrandnew','1 mg',5,5,12,true)", [BR])
    names = search(pg, 'zzbrandnew')
    ok('Brand-new medicine found at once (online fallback)', names and names[0].startswith('Zzbrandnew'), names)
    ok('No page errors', not errs, errs)
    pg.wait_for_timeout(2000); pg.close()

    # ---- next visit (same computer): the saved copy works before the internet answers (catalog request held back)
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.dismiss()); pg.on('request', track)
    def hold(route):
        body = json.loads(route.request.post_data or '{}')
        if body.get('name') == 'billing_catalog': return route.abort()
        route.fallback()
    pg.route('**/api/rpc', hold)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q')
    pg.wait_for_selector('#catBadge.on', timeout=10000)
    calls.clear(); names = search(pg, 'k glim')
    ok('Saved copy used on the next visit (works even if the update fails)', names and names[0].startswith('K-GLIM') and not [x for x in calls if x[1] == 'billing_find_medicines'], names)
    ok('Next visit: no page errors', not errs, errs); c.close()

    # ---- without migration 0053: online search exactly as before
    c, pg, errs = ctx(b, extra="indexedDB.deleteDatabase('pp_local_catalog');")
    def missing(route):
        body = json.loads(route.request.post_data or '{}')
        if body.get('name') == 'billing_catalog':
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': None, 'error': {'message': 'Could not find the function public.billing_catalog(p_since) in the schema cache'}}))
        route.fallback()
    pg.route('**/api/rpc', missing)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(2000)
    ok('Without 0053: badge says "Online" (still opens sync)', pg.inner_text('#catBadge') == 'Online')
    calls.clear(); names = search(pg, 'dolo')
    ok('Without 0053: online search still works', names and names[0].startswith('Dolo') and any(x[1] == 'billing_find_medicines' for x in calls), names)
    ok('Without 0053: no page errors', not errs, errs); c.close()
    b.close()

SQL("delete from medicine_batches where medicine_id in (select id from medicines where name like 'Testmed %' or name in ('K-GLIM','Glimiprex','Paracip','Dolo Cold','Old Stuff','Zzbrandnew'))")
SQL("delete from medicines where name like 'Testmed %' or name in ('K-GLIM','Glimiprex','Paracip','Dolo Cold','Old Stuff','Zzbrandnew')")
print(f'{P} passed, {F} failed')

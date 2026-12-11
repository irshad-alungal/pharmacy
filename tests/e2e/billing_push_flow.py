# v99.5 · Sync on this computer: bills kept when the internet drops, pushed automatically or with
# "Push now", saved exactly once (0054); download settings; Settings → This Computer · Sync.
import json, os, re, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
IST = zoneinfo.ZoneInfo('Asia/Kolkata')
TODAY = datetime.datetime.now(IST).strftime('%Y-%m-%d')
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
inv_count = lambda: int(SQL("select count(*) n from sales_invoices")[0]['n'])
SQL("update medicine_batches set qty = 200 where batch_no in ('C-1','P-1')")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 1366, 'height': 820})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script(f"if (!localStorage.getItem('e2e_user')) localStorage.setItem('e2e_user','{U['billing_staff']}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:localStorage.getItem('e2e_user'),date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.dismiss())
    mode = {'v': 'pass'}
    def net(route):
        body = json.loads(route.request.post_data or '{}')
        if body.get('name') == 'finalize_sale_push':
            if mode['v'] == 'down': return route.abort()            # request never arrives
            if mode['v'] == 'lost':                                  # saved, but the answer is lost
                route.fetch(); return route.abort()
        route.fallback()
    pg.route('**/api/rpc', net)
    note = lambda: pg.inner_text('#msg')
    badge = lambda: pg.inner_text('#catBadge')
    outbox = lambda: pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('pp_outbox_v1:')).flatMap(k => JSON.parse(localStorage.getItem(k)))")
    def bill(med='cet', qty='2'):
        pg.click('#q'); pg.keyboard.type(med); pg.wait_for_selector('#res.open .medicine-result', timeout=6000); pg.wait_for_timeout(200)
        pg.keyboard.press('Enter'); pg.wait_for_timeout(300); pg.keyboard.type(qty); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
        pg.click('.pos-method[data-method="cash"]'); pg.keyboard.press('F9'); pg.wait_for_timeout(2500)
    def close_inv():
        for _ in range(3):
            if pg.locator('dialog[open]').count(): pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_selector('#catBadge.on', timeout=20000)

    # 1 · normal bill with the internet: saved once, bill id stored
    n0 = inv_count(); bill(); close_inv()
    r = SQL("select cart_token from sales_invoices order by created_at desc limit 1")
    ok('Online bill saved through finalize_sale_push (bill id kept)', inv_count() == n0 + 1 and r[0]['cart_token'], r)

    # 2 · internet drops while saving → kept on this computer
    pg.evaluate("localStorage.setItem('pp_sync_settings_v1', JSON.stringify({autoDownload:true, everySec:20, autoPush:true}))")
    mode['v'] = 'down'; n0 = inv_count(); bill('pan', '1')
    ok('No internet: message says the bill is kept on this computer', 'No internet' in note() and 'kept on this computer' in note(), note())
    ok('Nothing in the database yet', inv_count() == n0)
    ob = outbox()
    ok('Bill waiting in this computer’s push list', len(ob) == 1 and ob[0]['status'] == 'waiting' and ob[0]['lines'][0]['qty'] == 1, ob)
    ok('Badge shows "⬆ 1 waiting"', '1 waiting' in badge(), badge())
    ok('Bill screen cleared for the next customer', pg.locator('#cart tr.group-row').count() == 0)

    # 3 · internet back → pushed automatically
    mode['v'] = 'pass'; pg.evaluate("dispatchEvent(new Event('online'))"); pg.wait_for_timeout(4000)
    ob = outbox()
    ok('Pushed automatically when the internet is back', inv_count() == n0 + 1 and ob[0]['status'] == 'done' and ob[0]['invoice']['invoice_no'], ob)
    ok('Billing says it was uploaded', 'uploaded' in note(), note())
    ok('Badge back to "Instant"', badge() == 'Instant', badge())
    tok = ob[0]['ref']
    ok('Saved bill carries the same bill id', SQL("select count(*) n from sales_invoices where cart_token = $1::uuid", [tok])[0]['n'] == 1)

    # 4 · answer lost: the database saved it, the computer did not hear back → pushed again → not doubled
    mode['v'] = 'lost'; n0 = inv_count(); bill('cet', '1')
    ok('Answer lost: bill kept as waiting', any(e['status'] == 'waiting' for e in outbox()), outbox())
    ok('…although the database already has it', inv_count() == n0 + 1)
    mode['v'] = 'pass'; pg.evaluate("dispatchEvent(new Event('online'))"); pg.wait_for_timeout(4000)
    ok('Pushed again → recognised, NOT saved twice', inv_count() == n0 + 1 and all(e['status'] == 'done' for e in outbox()), (inv_count(), n0, outbox()))

    # 5 · sync window from the badge: download, settings, push now
    pg.click('#catBadge'); pg.wait_for_selector('#syncDlg[open] .ds', timeout=5000)
    ok('Badge opens the sync window', pg.is_visible('#syncDlg') and 'Medicine list on this computer' in pg.inner_text('#syncDlg'))
    ok('Shows the medicine count and last download', re.search(r'\d+\s*Medicines', pg.inner_text('#syncDlg')) is not None and 'Last download' in pg.inner_text('#syncDlg'))
    ok('Uploaded bills listed with Print link', pg.locator('#syncDlg .ds-st.done').count() >= 2 and pg.locator('#syncDlg a:has-text("Print")').count() >= 2)
    pg.click('#syncDlg [data-do="download"]'); pg.wait_for_function("document.querySelector('#syncDlg [data-msg]').textContent.includes('Downloaded')", timeout=10000)
    ok('Download now → full fresh copy', 'Downloaded' in pg.inner_text('#syncDlg [data-msg]'), pg.inner_text('#syncDlg [data-msg]'))
    pg.uncheck('#syncDlg [data-set="autoPush"]'); pg.wait_for_timeout(200)
    ok('Auto push switched off (saved on this computer)', pg.evaluate("JSON.parse(localStorage.getItem('pp_sync_settings_v1')).autoPush") is False)
    pg.uncheck('#syncDlg [data-set="autoDownload"]'); pg.wait_for_timeout(200)
    ok('Auto download off → how-often list disabled', pg.is_disabled('#syncDlg [data-set="everySec"]'))
    pg.check('#syncDlg [data-set="autoDownload"]'); pg.select_option('#syncDlg [data-set="everySec"]', '60'); pg.wait_for_timeout(200)
    ok('Download every minute saved', pg.evaluate("JSON.parse(localStorage.getItem('pp_sync_settings_v1')).everySec") == 60)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    # 6 · auto push off: waits for the button
    mode['v'] = 'down'; n0 = inv_count(); bill('cet', '1')
    ok('Auto push off: message points to Push now', 'Push now' in note(), note())
    mode['v'] = 'pass'; pg.evaluate("dispatchEvent(new Event('online'))"); pg.wait_for_timeout(3500)
    ok('Auto push off: still waiting after the internet is back', inv_count() == n0 and any(e['status'] == 'waiting' for e in outbox()))
    pg.click('#catBadge'); pg.wait_for_selector('#syncDlg[open] .ds')
    ok('"Push now (1 waiting)" button', 'Push now (1 waiting)' in pg.inner_text('#syncDlg [data-do="push"]'), pg.inner_text('#syncDlg [data-do="push"]'))
    pg.click('#syncDlg [data-do="push"]'); pg.wait_for_function("document.querySelector('#syncDlg [data-msg]').textContent.includes('Pushed')", timeout=10000)
    ok('Push now uploads it', inv_count() == n0 + 1 and 'Pushed 1 bill' in pg.inner_text('#syncDlg [data-msg]'), pg.inner_text('#syncDlg [data-msg]'))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    # 7 · the database refuses a waiting bill (stock gone) → Needs attention → To Hold Bills
    mode['v'] = 'down'; bill('pan', '2'); mode['v'] = 'pass'
    SQL("update medicine_batches set qty = 0 where medicine_id = (select id from medicines where name = 'Pan')")
    pg.click('#catBadge'); pg.wait_for_selector('#syncDlg[open] .ds')
    pg.click('#syncDlg [data-do="push"]'); pg.wait_for_timeout(2500)
    ok('Refused bill → "Needs attention" with the reason', pg.locator('#syncDlg .ds-st.problem').count() == 1 and pg.inner_text('#syncDlg .ds-err'), pg.inner_text('#syncDlg')[-600:])
    ok('Badge shows it needs attention', 'need attention' in badge(), badge())
    held0 = int(SQL("select count(*) n from held_bills")[0]['n'])
    pg.click('#syncDlg [data-hold]'); pg.wait_for_timeout(1500)
    h = SQL("select label, cart from held_bills order by created_at desc limit 1")
    ok('To Hold Bills: saved as a held bill to resume', int(SQL("select count(*) n from held_bills")[0]['n']) == held0 + 1 and h[0]['label'].startswith('Not uploaded'), h)
    ok('…and removed from the push list', not any(e['status'] == 'problem' for e in outbox()))
    ok('Staff cannot delete waiting bills (admin only)', pg.locator('#syncDlg [data-del]:has-text("Delete")').count() == 0)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    SQL("update medicine_batches set qty = 200 where batch_no = 'P-1'")

    # 8 · made before midnight, pushed after: keeps its own day (stamped, reason "Saved offline")
    made = datetime.datetime.now(IST) - datetime.timedelta(hours=20)
    if made.strftime('%Y-%m-%d') < TODAY:
        mode['v'] = 'down'; bill('cet', '1'); mode['v'] = 'pass'
        pg.evaluate("""m => { for (const k of Object.keys(localStorage).filter(k => k.startsWith('pp_outbox_v1:'))) {
            const l = JSON.parse(localStorage.getItem(k)); l.forEach(e => { if (e.status === 'waiting') e.madeAt = m; }); localStorage.setItem(k, JSON.stringify(l)); } }""", made.astimezone(datetime.timezone.utc).isoformat())
        pg.click('#catBadge'); pg.wait_for_selector('#syncDlg[open] .ds'); pg.click('#syncDlg [data-do="push"]'); pg.wait_for_timeout(2500)
        r = SQL("select backdated, backdate_reason, (created_at at time zone 'Asia/Kolkata')::date::text d from sales_invoices order by id desc limit 0") or SQL("select backdated, backdate_reason, (created_at at time zone 'Asia/Kolkata')::date::text d from sales_invoices where backdate_reason like 'Saved offline%'")
        ok('Yesterday’s offline bill keeps yesterday’s date', r and r[0]['backdated'] and r[0]['d'] == made.strftime('%Y-%m-%d'), r)
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    else:
        ok('(skipped: day-change check needs IST time before 20:00)', True)
    ok('Billing: no page errors', not errs, errs)

    # 9 · Settings → This Computer · Sync (admin)
    pg.evaluate(f"localStorage.setItem('e2e_user','{U['super_admin']}')")
    pg.goto(BASE + '/settings.html#sync'); pg.wait_for_selector('#syncPanel .ds', timeout=10000); pg.wait_for_timeout(800)
    txt = pg.inner_text('#body')
    ok('Settings has "This Computer · Sync"', pg.locator('.sg-nav [data-sec="sync"]').count() == 1 and 'this computer' in txt)
    ok('Settings shows the copy and the push list', 'Medicine list on this computer' in txt and 'Bills to upload (push)' in txt and 'uploaded today' in txt)
    ok('Settings: auto push setting is the one set in Billing (off)', not pg.is_checked('#syncPanel [data-set="autoPush"]'))
    pg.check('#syncPanel [data-set="autoPush"]'); pg.wait_for_timeout(200)
    ok('Settings: switch auto push back on', pg.evaluate("JSON.parse(localStorage.getItem('pp_sync_settings_v1')).autoPush") is True)
    pg.click('#syncPanel [data-do="clear"]'); pg.wait_for_timeout(300)
    ok('Clear copy asks first (dismissed → kept)', 'Copy cleared' not in pg.inner_text('#syncPanel'))
    ok('Settings: no page errors', not errs, errs)
    c.close(); b.close()
print(f'{P} passed, {F} failed')

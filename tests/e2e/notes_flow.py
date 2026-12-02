# Notes (v83, migration 0040): medicine requests, reminders, quick notes for Admin and every staff role.
import json, re, os, datetime, zoneinfo, urllib.request, urllib.parse
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002',
     'inventory_staff': '0c000000-0000-0000-0000-000000000003', 'pharmacist': '0c000000-0000-0000-0000-000000000004',
     'delivery': '0c000000-0000-0000-0000-000000000005'}
T = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).date()
TODAY = str(T); D = lambda k: str(T + datetime.timedelta(days=k))
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def RR(name, args=None, user='super_admin'): return api('rpc', {'name': name, 'args': args or {}}, user)
def R(name, args=None, user='super_admin'): return RR(name, args, user).get('data')
def SQL(sql, params=None): return api('ownersql', {'sql': sql, 'params': params or []}).get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
def ctx(b, who, w=1440, h=1000):
    c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=w < 500, has_touch=w < 500)
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script("window.__printed=0;const _ap=Node.prototype.appendChild;Node.prototype.appendChild=function(n){const r=_ap.call(this,n);if(n&&n.tagName==='IFRAME'){try{n.contentWindow.print=()=>{window.__printed++;window.__printHTML=n.contentDocument.body.innerHTML;};}catch(e){}}return r;};"
                      f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    return c, pg, errs
def card(pg, title): return pg.locator('.nt-card', has=pg.locator('h3', has_text=title))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])

    # ---- every staff role sees Notes in the menu, after WhatsApp
    for who in ('billing_staff', 'inventory_staff', 'pharmacist', 'super_admin'):
        c, pg, errs = ctx(b, who)
        pg.goto(BASE + '/notes.html'); pg.wait_for_selector('.nt-board'); pg.wait_for_timeout(1500)
        menu = pg.eval_on_selector_all('#ppSidebar .pp-nav a', 'e => e.map(x => x.textContent.trim().replace(/\\d+$/, ""))')
        ok(f'{who}: Notes page opens, in the menu right after WhatsApp', 'Notes' in menu and menu.index('Notes') == menu.index('WhatsApp') + 1 and 'not authorised' not in pg.inner_text('body').lower() and not errs, (menu, errs))
        c.close()

    # ---- billing staff: medicine request through the form
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/notes.html'); pg.wait_for_selector('.nt-board'); pg.wait_for_timeout(1200)
    ok('Empty board explains what to do', 'No open notes' in pg.inner_text('#board'))
    pg.click('#newReq'); pg.wait_for_selector('.nf-dlg[open]')
    ok('Request form: due date preset to 2 days ahead', pg.input_value('#nfDue') == D(2))
    pg.click('#nfSave'); pg.wait_for_timeout(300)
    ok('Medicine is required', 'Enter the medicine' in pg.inner_text('#nfMsg'))
    pg.fill('#nfMed', 'Dol'); pg.wait_for_timeout(800)
    ok('Medicine suggestions while typing', pg.locator('.sg-box button', has_text='Dolo').count() >= 1)
    pg.locator('.sg-box button', has_text='Dolo').first.click(); pg.wait_for_timeout(200)
    pg.fill('#nfQty', '3'); pg.fill('#nfCust', 'Walk-in Rasheed'); pg.fill('#nfPhone', '98470 12345')
    pg.click('.nf-chips [data-due="' + D(1) + '"]'); pg.check('input[name="nfPri"][value="high"]', force=True)
    pg.fill('#nfDetails', 'Customer will come in the evening')
    pg.click('#nfSave'); pg.wait_for_selector('.nt-card'); pg.wait_for_timeout(800)
    n1 = SQL("select * from shop_notes where kind='request'")
    ok('Saved: request with medicine link, qty 3, phone digits only, tomorrow, high', len(n1) == 1 and n1[0]['medicine_id'] and float(n1[0]['qty']) == 3 and n1[0]['customer_phone'] == '9847012345' and str(n1[0]['due_date'])[:10] == D(1) and n1[0]['priority'] == 'high', n1)
    cd = card(pg, 'Dolo')
    ok('Card: Tomorrow group, "In stock now" (Dolo has stock), steps Requested', 'TOMORROW' in pg.inner_text('#board') and 'In stock now' in cd.inner_text() and 'Tomorrow' in cd.inner_text(), cd.inner_text())
    # status steps
    cd.locator('[data-st="ordered"]').click(); pg.wait_for_timeout(1000)
    ok('Mark ordered', SQL("select status from shop_notes where kind='request'")[0]['status'] == 'ordered')
    card(pg, 'Dolo').locator('[data-st="arrived"]').click(); pg.wait_for_timeout(1000)
    cd = card(pg, 'Dolo'); href = cd.locator('a.nt-act.wa').get_attribute('href')
    ok('Arrived: "Tell customer" opens WhatsApp with the message to 91 9847012345', href.startswith('https://wa.me/919847012345?text=') and 'arrived' in urllib.parse.unquote(href), href)
    cd.locator('[data-st="done"]').click(); pg.wait_for_timeout(1000)
    r = SQL("select status, done_by from shop_notes where kind='request'")[0]
    ok('Collected → Done, with who did it', r['status'] == 'done' and r['done_by'] == U['billing_staff'], r)
    ok('Done item leaves the open board', pg.locator('.nt-card').count() == 0)
    pg.select_option('#status', 'done'); pg.wait_for_timeout(1000)
    ok('"Done" list shows it with who finished it', 'Done by billing user' in pg.inner_text('#board'), pg.inner_text('#board')[:300])
    card(pg, 'Dolo').locator('.nt-foot [data-st="open"]').click(); pg.wait_for_timeout(1000)
    ok('Reopen', SQL("select status from shop_notes where kind='request'")[0]['status'] == 'open')
    pg.select_option('#status', 'active'); pg.wait_for_timeout(800)

    # quick note, reminder (needs due date)
    pg.fill('#quickText', 'Masks moved to shelf B2'); pg.press('#quickText', 'Enter'); pg.wait_for_timeout(1000)
    pg.fill('#quickText', 'Call Royal Distributor about rates'); pg.fill('#quickDue', TODAY); pg.click('#quickForm button[type=submit]'); pg.wait_for_timeout(1000)
    q = {x['title']: x for x in SQL("select title, kind, due_date from shop_notes where kind<>'request'")}
    ok('Quick note saved as note; with a date it becomes a reminder', q['Masks moved to shelf B2']['kind'] == 'note' and q['Call Royal Distributor about rates']['kind'] == 'reminder', q)
    pg.click('#newRem'); pg.wait_for_selector('.nf-dlg[open]'); pg.fill('#nfTitle', 'Pay shop rent'); pg.fill('#nfDue', ''); pg.click('#nfSave'); pg.wait_for_timeout(300)
    ok('Reminder needs a due date', 'due date' in pg.inner_text('#nfMsg'))
    pg.fill('#nfDue', D(-1)); pg.select_option('#nfAssign', U['pharmacist']); pg.click('#nfSave'); pg.wait_for_timeout(1200)
    ok('Overdue group and Today group', 'OVERDUE' in pg.inner_text('#board') and 'TODAY' in pg.inner_text('#board'))
    ok('Assigned name on the card', 'pharmacist user' in card(pg, 'Pay shop rent').inner_text())
    s = R('notes_summary', {}, 'billing_staff')
    ok('Summary: 1 open request in stock, 1 overdue, 1 due today', s['open_requests'] == 1 and s['in_stock_now'] == 1 and s['overdue'] == 1 and s['due_today'] == 1, s)
    pg.reload(); pg.wait_for_selector('.nt-card'); pg.wait_for_timeout(1200)
    ok('KPI cards and menu badge (overdue + today = 2, red)', pg.inner_text('#kOver') == '1' and pg.inner_text('#kToday') == '1' and pg.inner_text('#ppNotesBadge') == '2' and 'late' in pg.get_attribute('#ppNotesBadge', 'class'))
    # tabs, search, pin, edit
    pg.click('.nt-tabs [data-kind="reminder"]'); pg.wait_for_timeout(200)
    ok('Reminders tab shows only reminders', pg.locator('.nt-card').count() == 2 and pg.locator('.nt-card.k-request').count() == 0)
    pg.click('.nt-tabs [data-kind=""]'); pg.fill('#q', 'shelf'); pg.wait_for_timeout(900)
    ok('Search finds the note', pg.locator('.nt-card').count() == 1 and 'Masks' in pg.inner_text('#board'))
    pg.fill('#q', ''); pg.wait_for_timeout(900)
    cm = card(pg, 'Masks'); cm.locator('.nt-more').click(); cm.locator('[data-do="pin"]').click(); pg.wait_for_timeout(1000)
    ok('Pin: moves to the Pinned group', 'PINNED' in pg.inner_text('#board') and card(pg, 'Masks').get_attribute('class').count('is-pin') == 1)
    cm = card(pg, 'Masks'); cm.locator('.nt-more').click(); cm.locator('[data-do="edit"]').click(); pg.wait_for_selector('.nf-dlg[open]')
    pg.fill('#nfTitle', 'Masks moved to shelf B3'); pg.click('#nfSave'); pg.wait_for_timeout(1000)
    ok('Edit saves', SQL("select count(*)::int n from shop_notes where title='Masks moved to shelf B3'")[0]['n'] == 1)
    # mine filter (pharmacist is assigned the rent reminder)
    pg.check('#mine'); pg.wait_for_timeout(900)
    ok('"Mine" shows what I wrote or what is assigned to me', pg.locator('.nt-card').count() >= 1 and 'Pay shop rent' not in pg.inner_text('#board'))
    pg.uncheck('#mine'); pg.wait_for_timeout(800)
    # shortage list
    pg.click('#shortBtn'); pg.wait_for_selector('.nt-dlg[open] .ppb')
    ok('Shortage list: requested medicine with quantity and customer', 'Dolo' in pg.inner_text('#shPv') and 'Walk-in Rasheed' in pg.inner_text('#shPv'))
    pg.click('#shPrint'); pg.wait_for_function('window.__printed >= 1', timeout=4000)
    ok('Shortage list prints', 'SHORTAGE LIST' in pg.evaluate('window.__printHTML'))
    pg.click('.nt-dlg[open] [data-close]')
    ok('No page errors (billing staff)', not errs, errs); c.close()

    # ---- delete rights
    pid = SQL("select id from shop_notes where title like 'Masks%'")[0]['id']
    ok('Another staff member cannot delete someone else\'s note', 'Only the person' in str(RR('note_delete', {'p_id': pid}, 'pharmacist').get('error')))
    c, pg, errs = ctx(b, 'pharmacist'); pg.goto(BASE + '/notes.html'); pg.wait_for_selector('.nt-card'); pg.wait_for_timeout(1000)
    cm = card(pg, 'Masks'); cm.locator('.nt-more').click()
    ok('…and sees no Delete in the menu', cm.locator('[data-do="del"]').count() == 0)
    c.close()
    ok('Admin can delete any note', RR('note_delete', {'p_id': pid}).get('error') is None and SQL("select count(*)::int n from shop_notes where id=$1", [pid])[0]['n'] == 0)
    ok('Delivery staff cannot use Notes', 'Not authorised' in str(RR('notes_list', {'p_status': 'active'}, 'delivery').get('error')))
    ok('Bad data refused (qty 0, short phone)', RR('note_save', {'p_note': {'kind': 'request', 'medicine_name': 'X', 'qty': 0}}, 'billing_staff').get('error') is not None and 'Phone' in str(RR('note_save', {'p_note': {'kind': 'request', 'medicine_name': 'X', 'customer_phone': '123'}}, 'billing_staff').get('error')))

    # ---- Billing: out-of-stock search → Add to medicine requests (with the customer on the bill)
    SQL("insert into medicines(branch_id,name,strength,mrp,selling_price,active) values ('0b000000-0000-0000-0000-000000000001','Zincovit','Tab',100,100,true)")
    c, pg, errs = ctx(b, 'inventory_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    ok('Billing Quick Actions include Medicine Request', pg.locator('[data-qa="request"]').count() == 1)
    pg.fill('#q', 'Zinco'); pg.wait_for_selector('.pos-res-req'); pg.wait_for_timeout(300)
    ok('Out-of-stock search offers "Add to medicine requests"', 'Zincovit Tab' in pg.inner_text('.pos-res-req'))
    pg.click('.pos-res-req'); pg.wait_for_selector('.nf-dlg[open]')
    ok('Form opens pre-filled with that medicine', pg.input_value('#nfMed') == 'Zincovit Tab' and pg.input_value('#nfMedId') != '')
    pg.fill('#nfCust', 'Joseph'); pg.fill('#nfPhone', '9447001234'); pg.click('#nfSave'); pg.wait_for_timeout(1200)
    ok('Saved from Billing with a confirmation', SQL("select count(*)::int n from shop_notes where medicine_name='Zincovit Tab' and customer_phone='9447001234'")[0]['n'] == 1 and 'saved in Notes' in pg.inner_text('body'))
    pg.fill('#q', 'Qwertyxyz'); pg.wait_for_selector('.pos-res-req'); pg.wait_for_timeout(300)
    ok('Medicine not in the list at all → request with the typed name', 'Qwertyxyz' in pg.inner_text('.pos-res-req'))
    ok('No page errors (billing)', not errs, errs); c.close()

    # ---- phone width: no sideways scrolling
    c, pg, errs = ctx(b, 'billing_staff', 390, 844)
    pg.goto(BASE + '/notes.html'); pg.wait_for_selector('.nt-card'); pg.wait_for_timeout(1500)
    ok('390 px: no sideways scrolling, one card per row', pg.evaluate('document.documentElement.scrollWidth') <= 391 and pg.evaluate("getComputedStyle(document.querySelector('.nt-grid')).gridTemplateColumns.split(' ').length") == 1)
    c.close()
    b.close()
print(f'\n{P} passed, {F} failed')

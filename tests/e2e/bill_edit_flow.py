# Version 87: Admin edits of sales bills, purchase bills, sales returns and purchase returns; developer credit in every footer.
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002',
     'inventory_staff': '0c000000-0000-0000-0000-000000000003', 'pharmacist': '0c000000-0000-0000-0000-000000000004'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
JSPDF = '/tmp/jspdf.esm.js'
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def RR(name, args=None, user='super_admin'): return api('rpc', {'name': name, 'args': args or {}}, user)
def R(name, args=None, user='super_admin'): return RR(name, args, user).get('data')
def Q(t, cols, user='super_admin', **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)}, user)['data']
def SQL(sql, params=None): return api('ownersql', {'sql': sql, 'params': params or []}).get('data')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))

def sell(med, qty, cart, method='cash', user='super_admin'):
    mid = Q('medicines', 'id,name', filters=[['eq', 'name', med]])[0]['id']
    a = R('billing_allocate', {'p_cart': cart, 'p_medicine': mid, 'p_qty': qty}, user)
    tot = round(sum(R('billing_calc_line', {'p_mrp': r['mrp'], 'p_qty': r['qty'], 'p_discount_pct': r['default_discount_pct'], 'p_gst_pct': r['tax_rate'], 'p_price_includes_tax': r['price_includes_tax']}, user)[0]['total_amount'] for r in a['rows']), 2)
    return R('finalize_sale_v3', {'p_customer': None, 'p_items': [{'batch_id': r['batch_id'], 'qty': r['qty']} for r in a['rows']], 'p_payments': [{'method': method, 'amount': tot}], 'p_discount': 0, 'p_cart': cart, 'p_expected_total': None, 'p_patient': {}}, user)

def ctx(b, who, w=1440, h=1000):
    c = b.new_context(viewport={'width': w, 'height': h}, accept_downloads=True)
    if os.path.exists(JSPDF): c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open(JSPDF).read()))
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/(?!jspdf).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    init = "window.__printed=0;const _ap=Node.prototype.appendChild;Node.prototype.appendChild=function(n){const r=_ap.call(this,n);if(n&&n.tagName==='IFRAME'){try{n.contentWindow.print=()=>{window.__printed++;window.__printHTML=n.contentDocument.body.innerHTML;};}catch(e){}}return r;};"
    init += f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));"
    c.add_init_script(init)
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept())
    return c, pg, errs
def printed(pg, n, t=4000):
    try: pg.wait_for_function(f'window.__printed >= {n}', timeout=t)
    except Exception: pass
    return pg.evaluate('window.__printHTML') or ''


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    sid = sell('Dolo', 2, '66666666-0000-0000-0000-0000000000e1', 'cash')
    inv = SQL("select invoice_no, total from sales_invoices where id=$1", [sid])[0]
    ok('Sale for editing', bool(sid), sid)

    # ------------------------------------------------ admin: edit sales bill
    c, pg, errs = ctx(b, 'super_admin')
    pg.goto(BASE + '/sales.html'); pg.wait_for_timeout(2500)
    pg.evaluate(f"import('./assets/js/bill-edit.js').then(m => m.openSaleEdit(window.__sb || null, '{sid}'))") if False else None
    pg.locator('#rows tr', has_text=inv['invoice_no']).first.click(); pg.wait_for_selector('#billDlg[open] [data-bact="edit"]', timeout=8000)
    ok('Bill view: Edit bill button for Admin', pg.is_visible('[data-bact="edit"]'))
    pg.click('[data-bact="edit"]'); pg.wait_for_selector('.be-dlg[open] .be-line', timeout=8000)
    ok('Edit dialog: line, payments, reason box', pg.locator('.be-line').count() == 1 and pg.is_visible('#bePayCash') and pg.is_visible('#beReason'))
    pg.fill('.be-line [data-k="qty"]', '3'); pg.wait_for_timeout(200)
    newtot = pg.inner_text('#beTot')
    ok('Live total follows the quantity', 'New total' in newtot, newtot)
    pg.click('#beSave'); pg.wait_for_timeout(600)
    ok('Reason required', 'reason' in pg.inner_text('.be-msg').lower() or 'why' in pg.inner_text('.be-msg').lower(), pg.inner_text('.be-msg'))
    pg.fill('#beAddMed', 'Pan'); pg.wait_for_selector('.sg-box button', timeout=6000); pg.click('.sg-box button >> nth=0'); pg.wait_for_timeout(1200)
    ok('Medicine added with a batch (FEFO)', pg.locator('.be-line').count() == 2 and pg.locator('.be-line >> nth=1').locator('select').input_value() != '')
    tot = float(pg.evaluate("[...document.querySelectorAll('#beTot .big b')].map(x=>x.textContent)[0].replace(/[₹,]/g,'')"))
    pg.fill('#bePayCash', str(round(tot - 10, 2))); pg.fill('#bePayUpi', '10')
    pg.fill('#beReason', 'Customer took one more strip and Pan 40')
    pg.click('#beSave'); pg.wait_for_selector('.be-dlg', state='detached', timeout=8000); pg.wait_for_timeout(1500)
    row = SQL("select invoice_no, total::numeric t, edit_count from sales_invoices where id=$1", [sid])[0]
    pays = SQL("select method, amount::numeric a from payments where invoice_id=$1 order by method", [sid])
    ok('Saved: same bill number, new total, edit counted', row['invoice_no'] == inv['invoice_no'] and abs(float(row['t']) - tot) < 0.01 and row['edit_count'] == 1, row)
    ok('Payments saved: cash + ₹10 UPI', [p['method'] for p in pays] == ['cash', 'upi'] and abs(float(pays[1]['a']) - 10) < 0.001, pays)
    ok('Toast and the bill reopens', 'updated' in pg.inner_text('#toast') and pg.is_visible('#billDlg[open]'), pg.inner_text('#toast'))
    ok('Ledger balanced', abs(float(SQL("select sum(debit)-sum(credit) d from financial_ledger")[0]['d'])) < 0.001)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)

    # ------------------------------------------------ sales return → edit → delete
    item = SQL("select si.id from sales_items si join medicines m on m.id=si.medicine_id where si.invoice_id=$1 and m.name ilike 'Dolo%'", [sid])[0]['id']
    rid = R('process_sales_return_v2', {'p_invoice': sid, 'p_items': [{'sales_item_id': item, 'qty': 2, 'disposition': 'restock'}], 'p_method': 'cash', 'p_reason': 'wrong', 'p_reason_code': 'wrong_medicine', 'p_refund_type': 'refund'})
    ok('Return created', bool(rid), rid)
    pg.goto(BASE + '/sales.html'); pg.wait_for_timeout(2000)
    pg.locator('#rows tr', has_text=inv['invoice_no']).first.click(); pg.wait_for_selector('#billDlg[open] [data-bact="edit"]', timeout=8000)
    pg.click('[data-bact="edit"]'); pg.wait_for_selector('.be-dlg[open] .be-blocked', timeout=8000)
    ok('Bill with a return: edit blocked with a clear message', 'return' in pg.inner_text('.be-blocked').lower())
    pg.click('.be-dlg [data-close] >> nth=-1')
    rno = SQL("select return_no from sales_returns where id=$1", [rid])[0]['return_no']
    pg.goto(BASE + '/returns.html'); pg.wait_for_timeout(2500)
    pg.locator('#rows tr', has_text=rno).first.click(); pg.wait_for_selector('#viewDlg[open] [data-vact="edit"]', timeout=8000)
    pg.click('[data-vact="edit"]'); pg.wait_for_selector('.be-dlg[open] .be-line', timeout=8000)
    ok('Return edit: one card per medicine of the bill', pg.locator('.be-line').count() == 2)
    pg.locator('.be-line', has_text='Dolo').locator('[data-k="qty"]').fill('1')
    pg.select_option('#beMethod', 'upi'); pg.fill('#beReason', 'Only one strip came back')
    pg.click('#beSave'); pg.wait_for_selector('.be-dlg', state='detached', timeout=8000); pg.wait_for_timeout(1500)
    rr = SQL("select r.refund_method, (select sum(qty) from sales_return_items where return_id=r.id)::numeric q from sales_returns r where r.id=$1", [rid])[0]
    ok('Return saved: 1 unit, UPI', float(rr['q']) == 1 and rr['refund_method'] == 'upi', rr)
    pg.wait_for_selector('#viewDlg[open] [data-vact="edit"]', timeout=8000)
    ok('Return view reopens after saving', '1' in pg.inner_text('#viewBody'))
    pg.click('[data-vact="edit"]'); pg.wait_for_selector('.be-dlg[open] .be-line', timeout=8000)
    pg.fill('#beReason', 'Entered by mistake'); pg.click('#beDel'); pg.wait_for_timeout(2000)
    ok('Return deleted', not SQL("select 1 from sales_returns where id=$1", [rid]), pg.inner_text('.be-msg') if pg.locator('.be-msg').count() else '')
    ok('No page errors (admin sales / returns)', not errs, errs)

    # ------------------------------------------------ admin: edit purchase bill
    pi = SQL("""select pi.id, pi.supplier_invoice_no from purchase_invoices pi where pi.status='confirmed'
               and not exists (select 1 from purchase_returns r where r.purchase_invoice_id=pi.id)
               and not exists (select 1 from supplier_payments s where s.purchase_invoice_id=pi.id and s.status='posted')
               order by pi.created_at desc limit 1""")[0]
    pg.goto(BASE + '/purchases.html'); pg.wait_for_timeout(2500)
    pg.evaluate("id => import('./assets/js/bill-edit.js').then(async m => m.openPurchaseEdit((await import('./assets/js/supabase-client.js')).sb, id, { onSaved: x => { window.__pe = x; } }))", pi['id'])
    pg.wait_for_selector('.be-dlg[open] .be-line', timeout=8000)
    ok('Purchase edit: lines with batch, expiry, qty, rate, GST', pg.locator('.be-line').count() >= 1 and pg.locator('.be-line [data-k="price"]').count() >= 1)
    ok('v90: all bill details editable (terms, order ref/date, net on bill, payments, files)', all(pg.is_visible(x) for x in ('#beTerms', '#beOrd', '#beOrdDate', '#bePrinted', '#beAddPay', 'label[for="beFiles"]')) and not pg.is_disabled('#beDist'))
    first = pg.locator('.be-line').first
    old_price = float(first.locator('[data-k="price"]').input_value())
    first.locator('[data-k="price"]').fill(str(round(old_price + 1, 2)))
    first.locator('[data-k="discount"]').fill('2%')
    pg.select_option('#beTerms', 'other'); pg.fill('#beOrd', 'ORD-E2E'); pg.fill('#bePrinted', '1')
    ok('Net-on-bill cross-check warns when it does not match', 'does not match' in pg.inner_text('#beTot'))
    pg.click('#beAddPay'); pg.fill('#bePays [data-p="0"] [data-pk="amount"]', '10'); pg.select_option('#bePays [data-p="0"] select', 'upi'); pg.fill('#bePays [data-p="0"] [data-pk="reference"]', 'UPI-E2E')
    pg.fill('#beReason', 'Rate on the bill was 1 rupee more, 2% discount, part paid'); pg.click('#beSave'); pg.wait_for_timeout(3000)
    pe = pg.evaluate('window.__pe')
    hdr = SQL("select edit_count, payment_terms, order_no from purchase_invoices where id=$1", [pi['id']])[0]
    sp = SQL("select amount::numeric a, method, reference from supplier_payments where purchase_invoice_id=$1 and status='posted'", [pi['id']])
    ok('Purchase saved: edit counted, terms + order ref saved', pe and hdr['edit_count'] == 1 and hdr['payment_terms'] == 'other' and hdr['order_no'] == 'ORD-E2E', [pe, hdr, pg.inner_text('.be-msg') if pg.locator('.be-msg').count() else ''])
    ok('Payment ₹10 UPI recorded for the bill', len(sp) == 1 and float(sp[0]['a']) == 10 and sp[0]['method'] == 'upi' and sp[0]['reference'] == 'UPI-E2E', sp)
    ok('Ledger balanced after purchase edit', abs(float(SQL("select sum(debit)-sum(credit) d from financial_ledger")[0]['d'])) < 0.001)
    pg.locator('#purchaseRows tr', has_text=pi['supplier_invoice_no']).first.locator('[data-menu]').click(); pg.wait_for_timeout(300)
    ok('Purchase row menu has "Edit bill"', pg.locator('.pur-row-menu [data-act="editbill"]').count() == 1)
    ok('Footer: Developed by Irshad Alungal', pg.get_attribute('.pp-dev a', 'href') == 'https://irshad-alungal.github.io/' and pg.is_visible('.pp-dev'))
    ok('No page errors (purchases)', not errs, errs)
    c.close()

    # ------------------------------------------------ staff: no edit buttons
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/sales.html'); pg.wait_for_timeout(2500)
    pg.locator('#rows tr', has_text=inv['invoice_no']).first.click(); pg.wait_for_selector('#billDlg[open] [data-bact="print"]', timeout=8000)
    ok('Staff: no Edit bill button', pg.locator('[data-bact="edit"]').count() == 0)
    r = RR('sale_edit_load', {'p_invoice': sid}, 'billing_staff')
    ok('Staff: server refuses edits', 'Only Admin' in json.dumps(r), r)
    pg.set_viewport_size({'width': 390, 'height': 844}); pg.goto(BASE + '/billing.html'); pg.wait_for_timeout(2000)
    pg.evaluate('window.scrollTo(0, document.body.scrollHeight)'); pg.wait_for_timeout(300)
    box = pg.evaluate("(() => { const f = document.querySelector('.pp-dev a').getBoundingClientRect(), n = document.querySelector('.pp-bottom-nav').getBoundingClientRect(); return [f.bottom, n.top, f.height]; })()")
    ok('Mobile: footer credit visible above the bottom bar', box[2] > 0 and box[0] <= box[1] + 1, box)
    c.close()

    # ------------------------------------------------ admin mobile: edit dialog fits
    c, pg, errs = ctx(b, 'super_admin', 390, 844)
    pg.goto(BASE + '/sales.html'); pg.wait_for_timeout(2500)
    pg.evaluate("id => import('./assets/js/bill-edit.js').then(async m => m.openSaleEdit((await import('./assets/js/supabase-client.js')).sb, id))", sid)
    pg.wait_for_selector('.be-dlg[open] .be-line', timeout=8000)
    ok('Mobile: edit dialog fits the screen', pg.evaluate("document.querySelector('.be-dlg').getBoundingClientRect().right <= innerWidth + 1 && document.querySelector('.be').scrollWidth <= document.querySelector('.be').clientWidth + 1"))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    pg.evaluate("id => import('./assets/js/bill-edit.js').then(async m => m.openPurchaseEdit((await import('./assets/js/supabase-client.js')).sb, id))", pi['id'])
    pg.wait_for_selector('.be-dlg[open] .be-payrow', timeout=8000)
    ok('Mobile: purchase edit (payments, lines) fits the screen', pg.evaluate("document.querySelector('.be-dlg').getBoundingClientRect().right <= innerWidth + 1 && document.querySelector('.be-body').scrollWidth <= document.querySelector('.be-body').clientWidth + 1"))
    c.close()

    # ------------------------------------------------ login pages + home page
    c = b.new_context(); pg = c.new_page()
    for u in ('admin-login.html', 'staff-login.html', 'delivery-boy-login.html', 'change-password.html'):
        pg.goto(f'{BASE}/{u}'); pg.wait_for_timeout(500)
        ok(f'{u}: Developed by Irshad Alungal', 'Irshad Alungal' in pg.inner_text('body') and pg.get_attribute('.pp-dev a', 'href') == 'https://irshad-alungal.github.io/')
    pg.goto(f'{BASE}/index.html'); pg.wait_for_timeout(2500)
    ok('Home: hours every day 8:30 AM – 10:00 PM', 'Every day' in pg.inner_text('#hoursTbl') and '8:30 AM' in pg.inner_text('#hoursTbl') and '10:00 PM' in pg.inner_text('#hoursTbl'), pg.inner_text('#hoursTbl'))
    ok('Home: Lukmania Aryavaidyasala + Family store', pg.inner_text('#saName') == 'Lukmania Aryavaidyasala' and pg.inner_text('#ayName') == 'Lukmania Aryavaidyasala', pg.inner_text('#saName'))
    ok('Home: store name Pallikkal Pharmacy, Pallikkal Bazar heading', pg.inner_text('#smName') == 'Pallikkal Pharmacy' and pg.inner_text('#storesCity') == 'Pallikkal Bazar')
    ok('Home: Instagram and Email icons in footer', pg.locator('#socials a[aria-label="Instagram"]').count() == 1 and pg.locator('#socials a[aria-label="Email"]').count() == 1 and pg.get_attribute('#fIg', 'href').startswith('https://www.instagram.com/pallikkalpharmacy'))
    ok('Home: Developed by Irshad Alungal', pg.get_attribute('.s-dev a', 'href') == 'https://irshad-alungal.github.io/')
    ok('Home: main map button uses the given link', pg.get_attribute('#mapBox a', 'href') == 'https://maps.app.goo.gl/jQfMXKdtdnm1rWz57' if pg.locator('#mapBox a').count() else True)
    c.close(); b.close()
print(f'{P} passed, {F} failed')

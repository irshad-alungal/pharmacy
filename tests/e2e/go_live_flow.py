# Go-live reset: database/maintenance/reset_test_data_for_go_live.sql on a database full of test data,
# then every feature from a clean start (first bill, first purchase, returns, closing, expenses …).
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002',
     'inventory_staff': '0c000000-0000-0000-0000-000000000003', 'pharmacist': '0c000000-0000-0000-0000-000000000004'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
HERE = os.path.dirname(os.path.abspath(__file__))
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def RR(name, args=None, user='super_admin'): return api('rpc', {'name': name, 'args': args or {}}, user)
def R(name, args=None, user='super_admin'):
    r = RR(name, args, user)
    if r.get('error'): print('   rpc', name, r['error'])
    return r.get('data')
def SQL(sql, params=None): return api('ownersql', {'sql': sql, 'params': params or []}).get('data')
def N(t): return SQL(f'select count(*)::int n from {t}')[0]['n']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
def ctx(b, who, w=1440, h=1000):
    c = b.new_context(viewport={'width': w, 'height': h})
    c.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
    c.add_init_script("window.__printed=0;const _ap=Node.prototype.appendChild;Node.prototype.appendChild=function(n){const r=_ap.call(this,n);if(n&&n.tagName==='IFRAME'){try{n.contentWindow.print=()=>{window.__printed++;};}catch(e){}}return r;};"
                      f"localStorage.setItem('e2e_user','{U[who]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[who]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    return c, pg, errs

BUSINESS = ['sales_invoices', 'sales_items', 'payments', 'sales_returns', 'customers', 'distributors', 'purchase_invoices', 'purchase_items', 'purchase_returns',
            'medicines', 'medicine_batches', 'stock_movements', 'expenses', 'financial_ledger', 'daily_cash_openings', 'audit_logs', 'customer_receipts', 'supplier_payments']
KEEP = {'profiles': 'select count(*)::int n from profiles', 'roles': 'select count(*)::int n from roles', 'role_permissions': 'select count(*)::int n from role_permissions',
        'branches': 'select count(*)::int n from branches', 'pharmacy_settings': 'select count(*)::int n from pharmacy_settings', 'categories': 'select count(*)::int n from categories',
        'manufacturers': 'select count(*)::int n from manufacturers', 'units': 'select count(*)::int n from units', 'expense_categories': 'select count(*)::int n from expense_categories',
        'staff_details': 'select count(*)::int n from staff_details', 'staff_attendance': 'select count(*)::int n from staff_attendance', 'whatsapp_templates': 'select count(*)::int n from whatsapp_templates',
        'gst_rate_slabs': 'select count(*)::int n from gst_rate_slabs', 'billing_settings': 'select count(*)::int n from billing_settings'}

# ---- add more kinds of test data: a sales return, purchase return, expense, customer payment, supplier payment, closing
def sell(med, qty, cart, cust=None):
    mid = SQL("select id from medicines where name=$1", [med])[0]['id']
    a = R('billing_allocate', {'p_cart': cart, 'p_medicine': mid, 'p_qty': qty})
    tot = round(sum(R('billing_calc_line', {'p_mrp': x['mrp'], 'p_qty': x['qty'], 'p_discount_pct': x['default_discount_pct'], 'p_gst_pct': x['tax_rate'], 'p_price_includes_tax': x['price_includes_tax']})[0]['total_amount'] for x in a['rows']), 2)
    pay = [{'method': 'cash', 'amount': tot}]
    return R('finalize_sale_v3', {'p_customer': cust, 'p_items': [{'batch_id': x['batch_id'], 'qty': x['qty']} for x in a['rows']], 'p_payments': pay, 'p_discount': 0, 'p_cart': cart, 'p_expected_total': None, 'p_patient': {}})
cust = SQL("select id from customers limit 1")[0]['id']
s1 = sell('Dolo', 2, '77777777-0000-0000-0000-000000000001', cust)
it = R('returnable_items', {'p_invoice': s1})[0]
R('process_sales_return_v2', {'p_invoice': s1, 'p_items': [{'sales_item_id': it['sales_item_id'], 'qty': 1, 'disposition': 'restock'}], 'p_method': 'cash', 'p_reason': 'test', 'p_reason_code': 'not_needed', 'p_refund_type': 'refund'})
R('record_customer_receipt', {'p_customer': cust, 'p_amount': 1, 'p_method': 'cash', 'p_note': 'test'})
pi = SQL("select id, distributor_id from purchase_invoices limit 1")[0]
pit0 = R('purchase_returnable', {'p_invoice': pi['id']})[0]
R('process_purchase_return_v2', {'p_invoice': pi['id'], 'p_items': [{'purchase_item_id': pit0['purchase_item_id'], 'qty': 1}], 'p_reason': 'test', 'p_reason_code': 'damaged'})
R('record_supplier_payment', {'p_distributor': pi['distributor_id'], 'p_amount': 10, 'p_method': 'cash', 'p_reference': None, 'p_note': None, 'p_purchase': pi['id']})
cat0 = SQL("select id from expense_categories limit 1")[0]['id']
e0 = R('expense_save_draft', {'p_expense_id': None, 'p_expense_date': TODAY, 'p_category_id': cat0, 'p_description': 'Test', 'p_amount': 20, 'p_payment_method': 'cash', 'p_reference': None, 'p_notes': None}); R('expense_post', {'p_expense_id': e0})
R('record_daily_cash_closing', {'p_closing_date': TODAY, 'p_amount': 100, 'p_note': 'test'})

# ---- test data present
before = {t: N(t) for t in BUSINESS}
ok('Before: test data in bills, purchases, returns, stock, customers, distributors, expenses, ledger', all(before[t] > 0 for t in ['sales_invoices', 'sales_items', 'payments', 'purchase_invoices', 'purchase_returns', 'sales_returns', 'medicines', 'medicine_batches', 'customers', 'distributors', 'expenses', 'financial_ledger', 'customer_receipts', 'supplier_payments']) and N('daily_cash_closings') == 1, before)
SQL("insert into pharmacy_documents(branch_id,category,name,path,file_name,mime,size_bytes) select '0b000000-0000-0000-0000-000000000001',c,'Doc '||c,'x/'||c,'d.pdf','application/pdf',10 from unnest(array['staff','licenses']) c")
kept = {k: SQL(v)[0]['n'] for k, v in KEEP.items()}
staff_docs = SQL("select count(*)::int n from pharmacy_documents where category='staff'")[0]['n']
people = SQL("select id, full_name, staff_id, role_id, is_active, branch_id from profiles order by id")
settings = SQL("select key, value from pharmacy_settings order by key")
branch = SQL("select name, phone, email, gstin, drug_licence_nos, invoice_footer, invoice_prefix from branches order by id")

# ---- run the reset script exactly as written
r = api('ownerexec', {'sql': open(os.path.join(HERE, '../../database/maintenance/reset_test_data_for_go_live.sql')).read()})
ok('Reset script runs without errors', r.get('error') is None, r)
after = {t: N(t) for t in BUSINESS}
ok('After: every test table is empty', all(v == 0 for v in after.values()), after)
ok('Other test tables empty too (orders, drafts, held bills, deliveries, WhatsApp messages, openings/closings, counters)',
   all(N(t) == 0 for t in ['purchase_orders', 'purchase_drafts', 'held_bills', 'delivery_jobs', 'whatsapp_messages', 'daily_cash_closings', 'daily_invoice_counters', 'purchase_no_counters', 'opening_stock_sessions', 'inventory_cost_layers', 'party_opening_balances', 'account_opening_balances']))
ok('Admin and staff accounts unchanged (names, staff IDs, roles, active, branch)', SQL("select id, full_name, staff_id, role_id, is_active, branch_id from profiles order by id") == people)
ok('Roles, permissions, branch, settings and setup lists unchanged', {k: SQL(v)[0]['n'] for k, v in KEEP.items()} == kept, kept)
ok('Settings values and pharmacy details unchanged', SQL("select key, value from pharmacy_settings order by key") == settings and SQL("select name, phone, email, gstin, drug_licence_nos, invoice_footer, invoice_prefix from branches order by id") == branch)
ok('Staff documents kept, other documents removed', SQL("select count(*)::int n from pharmacy_documents where category='staff'")[0]['n'] == staff_docs and SQL("select count(*)::int n from pharmacy_documents where category<>'staff'")[0]['n'] == 0)
r2 = api('ownerexec', {'sql': open(os.path.join(HERE, '../../database/maintenance/reset_test_data_for_go_live.sql')).read()})
ok('Running it a second time is harmless', r2.get('error') is None)

# ---- live use from a clean start
ok('Morning opening balance can be entered again', bool(R('record_daily_cash_opening', {'p_opening_date': TODAY, 'p_amount': 1000})))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    c, pg, errs = ctx(b, 'super_admin')
    # first medicine (with a 10% discount and 12% GST)
    pg.goto(BASE + '/medicines.html'); pg.wait_for_selector('#new'); pg.wait_for_timeout(1200)
    ok('Medicines page empty and working', 'No medicines' in pg.inner_text('#rows') or pg.locator('#rows tr[data-id]').count() == 0)
    pg.click('#new'); pg.wait_for_selector('#dlg[open]')
    pg.fill('#f [name=name]', 'Paracetamol'); pg.fill('#f [name=strength]', '650 mg'); pg.fill('#f [name=tax_rate]', '12'); pg.fill('#f [name=discount_text]', '10%')
    pg.click('#f button[type=submit]'); pg.wait_for_timeout(1800)
    med = SQL("select id, discount_percentage::float d from medicines where name='Paracetamol'")
    ok('First medicine added', len(med) == 1 and med[0]['d'] == 10, med)
    # first purchase from a new distributor typed in the bill
    pg.goto(BASE + '/purchases.html'); pg.wait_for_selector('#newPurchase'); pg.wait_for_timeout(1200)
    pg.click('#newMenuBtn'); pg.click('[data-new="bill-here"]'); pg.wait_for_selector('#purchaseDialog[open]'); pg.wait_for_timeout(800)
    ok('First purchase shows purchase order no. 1', pg.input_value('#poAuto') == '1 (automatic)', pg.input_value('#poAuto'))
    pg.fill('#supplierName', 'Royal Distributor'); pg.fill('#invoiceNo', 'RD-0001')
    rr = '#itemRows tr:nth-child(1) '
    pg.fill(rr + '.med-name', 'Paracetamol 650 mg'); pg.dispatch_event(rr + '.med-name', 'change'); pg.wait_for_timeout(1000)
    pg.fill(rr + '.pack', '10'); pg.fill(rr + '.batch', 'PCM001'); pg.fill(rr + '.expiry', '12/28'); pg.fill(rr + '.qty', '10'); pg.fill(rr + '.mrp', '30'); pg.fill(rr + '.rate', '20'); pg.fill(rr + '.gst', '12')
    pg.click('#confirmPurchase'); pg.wait_for_selector('#confirmDialog[open]'); pg.click('#postNow'); pg.wait_for_timeout(2500)
    pur = SQL("select purchase_no from purchase_invoices")
    ok('First purchase posted: purchase order no. 1, distributor created, 100 units in stock', pur == [{'purchase_no': 1}] and N('distributors') == 1 and SQL("select coalesce(sum(qty),0)::float q from medicine_batches")[0]['q'] == 100, (pur, N('distributors')))
    c.close()

    # first bill by staff, with a new customer
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    pg.click('#custAdd'); pg.fill('#ncName', 'First Customer'); pg.fill('#ncPhone', '9847000111'); pg.click('#ncSave'); pg.wait_for_timeout(1200)
    pg.fill('#q', 'Paracetamol'); pg.wait_for_selector('.medicine-result'); pg.click('.medicine-result'); pg.wait_for_timeout(1300)
    pg.fill('[data-gqty] >> nth=-1', '4'); pg.wait_for_timeout(1300)
    ok('Medicine discount 10% applied in billing', pg.input_value('[data-gdisc]') == '10', pg.input_value('[data-gdisc]'))
    pg.click('#pay'); pg.wait_for_selector('dialog[open] #pv'); pg.wait_for_timeout(800)
    inv = SQL("select id, invoice_no, total::float t from sales_invoices")
    ok(f'First bill number is {TODAY}-0001, total 4 × 3 × 90% = ₹10.80', len(inv) == 1 and inv[0]['invoice_no'] == f'{TODAY}-0001' and abs(inv[0]['t'] - 10.8) < 0.01, inv)
    ok('Bill print shows the pharmacy logo and footer', pg.locator('dialog[open] #pv img.lg').count() == 1 and pg.locator('dialog[open] #pv .thx').count() == 1)
    pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
    ok('Customer saved and linked to the bill', SQL("select count(*)::int n from sales_invoices i join customers c on c.id=i.customer_id where c.name='First Customer'")[0]['n'] == 1)
    # all bills + closing balance
    pg.click('#allBillsBtn'); pg.wait_for_selector('#abPv .ppb'); pg.wait_for_timeout(400)
    ok('All Bills for Today: the 1 bill', '1 bill' in pg.inner_text('#abMsg') and f'{TODAY}-0001' in pg.inner_text('#abPv'))
    pg.click('.dc-dlg[open] [data-dc-close]')
    c.close()

    # sales return (UI) → credit note no. starts again; purchase return (API)
    c, pg, errs2 = ctx(b, 'super_admin')
    pg.goto(BASE + '/returns.html'); pg.wait_for_selector('#newReturn'); pg.wait_for_timeout(1200)
    pg.click('#newReturn'); pg.wait_for_selector('#q'); pg.fill('#q', inv[0]['invoice_no']); pg.wait_for_timeout(1200)
    pg.click('#list [data-invoice]'); pg.wait_for_selector('.return-qty'); pg.fill('.return-qty', '1'); pg.select_option('#reasonCode', 'not_needed')
    pg.click('#submit-return'); pg.wait_for_selector('dialog.pp-print-dlg[open]', timeout=15000)
    sr = SQL("select return_no, total::float t from sales_returns")
    ok('First sales return saved and its return bill opened', len(sr) == 1 and sr[0]['return_no'] in pg.inner_text('dialog.pp-print-dlg[open]'), sr)
    ok('Credit note numbering restarted', re.search(r'(^|\D)0*1$', sr[0]['return_no']) is not None, sr[0]['return_no'])
    pg.click('dialog.pp-print-dlg[open] #rcl')
    pinv = SQL("select id from purchase_invoices")[0]['id']
    pit = R('purchase_returnable', {'p_invoice': pinv})
    pr = R('process_purchase_return_v2', {'p_invoice': pinv, 'p_items': [{'purchase_item_id': pit[0]['purchase_item_id'], 'qty': 5}], 'p_reason': 'Damaged strips', 'p_reason_code': 'damaged'})
    ok('First purchase return saved', bool(pr) and N('purchase_returns') == 1)
    # expense, customer payment, closing
    cat = SQL("select id from expense_categories limit 1")[0]['id']
    eid = R('expense_save_draft', {'p_expense_id': None, 'p_expense_date': TODAY, 'p_category_id': cat, 'p_description': 'Tea', 'p_amount': 50, 'p_payment_method': 'cash', 'p_reference': None, 'p_notes': None})
    R('expense_post', {'p_expense_id': eid})
    ok('First expense posted', SQL("select count(*)::int n from expenses where status='posted'")[0]['n'] == 1)
    ok('Closing balance for today can be entered', bool(R('record_daily_cash_closing', {'p_closing_date': TODAY, 'p_amount': 960, 'p_note': 'first day'}, 'billing_staff')))
    cb = R('get_daily_cash_closing', {'p_closing_date': TODAY})
    ok('Finance arithmetic from zero: opening 1000 + cash sale − refund − expense = expected', cb and cb['expected'] is not None and abs(float(cb['expected']) - (1000 + 10.8 - float(sr[0]['t']) - 50)) < 0.02, cb)
    ok('Initial stock can be entered again', bool(R('opening_stock_save_draft', {'p_items': [{'medicine_id': med[0]['id'], 'batch_no': 'OPEN-1', 'expiry': '2028-12-31', 'pack_size': 10, 'pack_qty': 2, 'qty': 20, 'srate': 30, 'prate': 20, 'tax_rate': 12}], 'p_notes': None})))

    # every page opens without errors for admin and staff
    for who, pages in (('super_admin', ['dashboard', 'billing', 'delivery', 'medicines', 'inventory', 'customers', 'sales', 'returns', 'dc-notes', 'distributors', 'whatsapp', 'notes', 'purchases', 'expenses', 'finance', 'reports', 'staff', 'documents', 'settings', 'audit-logs']),
                       ('billing_staff', ['billing', 'delivery', 'medicines', 'inventory', 'customers', 'sales', 'returns', 'dc-notes', 'distributors', 'whatsapp', 'notes'])):
        c2, pg2, e2 = ctx(b, who); badp = []
        for page in pages:
            e2.clear(); pg2.goto(f'{BASE}/{page}.html'); pg2.wait_for_timeout(2300)
            txt = pg2.inner_text('body')
            if e2 or re.search(r'does not exist|permission denied|schema cache|Not authorised', txt): badp.append((page, e2[:1], re.findall(r'[^\n]*(?:does not exist|permission denied|schema cache|Not authorised)[^\n]*', txt)[:1]))
        ok(f'{who}: all {len(pages)} pages open after the reset with no errors', not badp, badp)
        c2.close()
    ok('No page errors', not errs and not errs2, errs + errs2)
    b.close()
print(f'\n{P} passed, {F} failed')

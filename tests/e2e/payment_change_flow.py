# v94 · Change the payment of a saved bill (Billing quick bar + Sales page), Admin and staff rules.
import json, re, os, datetime, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'
U = {'super_admin': '0c000000-0000-0000-0000-000000000001', 'billing_staff': '0c000000-0000-0000-0000-000000000002'}
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
def api(kind, body, user='super_admin'):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': U[user], **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def Q(t, cols, **k): return api('query', {'q': dict({'table': t, 'op': 'select', 'cols': cols, 'filters': [], 'order': [], 'single': None, 'count': None, 'limit': None, 'offset': None, 'values': None, 'returning': None}, **k)})['data']
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:400]))
def ctx(b, role, w=1366, h=768):
    c = b.new_context(viewport={'width': w, 'height': h})
    c.add_init_script(f"localStorage.setItem('e2e_user','{U[role]}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{U[role]}',date:'{TODAY}'}}));")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept('Counter 1') if d.type == 'prompt' else d.accept())
    return c, pg, errs
def pays(inv): return {p['method']: round(float(p['amount']), 2) for p in Q('payments', 'invoice_id,method,amount', filters=[['eq', 'invoice_id', inv]])}
def latest(): return sorted(Q('sales_invoices', 'id,invoice_no,total,created_at,created_by'), key=lambda r: r['created_at'])[-1]
def bill(pg, term='Cet'):
    pg.fill('#q', term); pg.wait_for_selector('.medicine-result'); pg.click('.medicine-result'); pg.wait_for_timeout(1100)
    pg.click('.pos-method[data-method="cash"]'); pg.click('#pay'); pg.wait_for_timeout(2600)
    if pg.query_selector('dialog[open] #cl'): pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
    return latest()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    # ---- staff on Billing: wrong option fixed right after billing
    c, pg, errs = ctx(b, 'billing_staff')
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    inv = bill(pg)
    ok('Staff bill saved as Cash', pays(inv['id']) == {'cash': float(inv['total'])}, pays(inv['id']))
    pg.click('[data-qa="paylast"]'); pg.wait_for_selector('.be-pay-dlg .be-paym')
    ok('Dialog shows the bill and the current payment', inv['invoice_no'] in pg.inner_text('.be-pay-dlg .be-head') and 'Cash' in pg.inner_text('.be-paynow'), pg.inner_text('.be-pay-dlg'))
    ok('Walk-in bill: Credit disabled', pg.is_disabled('.be-paym [data-pm="credit"]'))
    pg.click('.be-paym [data-pm="upi"]'); pg.click('#beSave'); pg.wait_for_timeout(1500)
    ok('Cash → UPI saved', pays(inv['id']) == {'upi': float(inv['total'])}, pays(inv['id']))
    ok('Billing message confirms', 'payment changed to UPI' in pg.inner_text('#msg'), pg.inner_text('#msg'))
    # split from Sales page
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector(f'tr[data-id="{inv["id"]}"]'); pg.wait_for_timeout(800)
    pg.click(f'tr[data-id="{inv["id"]}"] [data-menu]'); pg.wait_for_timeout(200)
    ok('Sales menu: Change payment for today\'s bill (staff)', pg.locator('.pur-row-menu [data-act="pay"]').count() == 1)
    ok('Sales menu: no Edit bill for staff', pg.locator('.pur-row-menu [data-act="edit"]').count() == 0)
    pg.click('.pur-row-menu [data-act="pay"]'); pg.wait_for_selector('.be-pay-dlg .be-paym')
    pg.click('.be-paym [data-pm="split"]'); pg.fill('#bePc_cash', '10'); pg.fill('#bePc_upi', '0'); pg.fill('#bePc_card', '1'); pg.wait_for_timeout(200)
    ok('Split shows what is left to assign', 'still to assign' in pg.inner_text('#bePayLeft'), pg.inner_text('#bePayLeft'))
    pg.click('#beSave'); pg.wait_for_timeout(500)
    ok('Split must add up to the total', 'add up' in pg.inner_text('.be-msg'), pg.inner_text('.be-msg'))
    t = float(inv['total']); pg.fill('#bePc_card', f'{t - 10:.2f}'); pg.wait_for_timeout(200)
    ok('Adds up ✓', 'Adds up' in pg.inner_text('#bePayLeft'))
    pg.fill('#beReason', ''); pg.click('#beSave'); pg.wait_for_timeout(400)
    ok('Reason required', 'Write why' in pg.inner_text('.be-msg'), pg.inner_text('.be-msg'))
    pg.click('.be-reasons [data-rs="Customer paid by card"]'); pg.click('#beSave'); pg.wait_for_timeout(1500)
    ok('Split Cash 10 + Card saved', pays(inv['id']) == {'cash': 10.0, 'card': round(t - 10, 2)}, pays(inv['id']))
    ok('Audit log has the change', any(a['action'] == 'sale_payment_changed' for a in Q('audit_logs', 'action,entity_id', filters=[['eq', 'entity_id', inv['id']]])))
    ist = lambda v: datetime.datetime.fromisoformat(v.replace('Z', '+00:00')).astimezone(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
    old = [r for r in Q('sales_invoices', 'id,created_at,status') if ist(r['created_at']) < TODAY and r['status'] == 'final']
    if old:
        pg.goto(BASE + '/sales.html?from=' + ist(old[0]['created_at'])); pg.wait_for_timeout(1800)
        if pg.query_selector(f'tr[data-id="{old[0]["id"]}"] [data-menu]'):
            pg.click(f'tr[data-id="{old[0]["id"]}"] [data-menu]'); pg.wait_for_timeout(200)
            ok('Staff: older bill has no Change payment', pg.locator('.pur-row-menu [data-act="pay"]').count() == 0)
        r = api('rpc', {'name': 'sale_change_payment', 'args': {'p_invoice': old[0]['id'], 'p_payments': [{'method': 'upi', 'amount': 1}], 'p_reason': 'x test'}}, 'billing_staff')
        ok('Server also refuses an older bill for staff', 'today' in json.dumps(r), r)
    ok('No page errors (staff)', not errs, errs)
    c.close()

    # ---- admin: bill details dialog, credit for a customer
    c, pg, errs = ctx(b, 'super_admin', 1536, 864)
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1200)
    pg.click('#custInput'); pg.keyboard.type('Ravi'); pg.wait_for_selector('#custList:not([hidden]) [data-ci="1"]'); pg.wait_for_timeout(300); pg.keyboard.press('Enter'); pg.wait_for_timeout(800)
    inv = bill(pg, 'Pan')
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector(f'tr[data-id="{inv["id"]}"]'); pg.wait_for_timeout(800)
    pg.click(f'tr[data-id="{inv["id"]}"] [data-view]'); pg.wait_for_selector('[data-bact="pay"]')
    ok('Bill details: Change payment and Edit bill (admin)', pg.is_visible('[data-bact="pay"]') and pg.is_visible('[data-bact="edit"]'))
    pg.click('[data-bact="pay"]'); pg.wait_for_selector('.be-pay-dlg .be-paym')
    ok('Customer bill: Credit enabled, balance shown', not pg.is_disabled('.be-paym [data-pm="credit"]') and 'credit limit' in pg.inner_text('.be-pay-dlg'))
    pg.click('.be-paym [data-pm="credit"]'); pg.click('#beSave'); pg.wait_for_timeout(1600)
    ok('Cash → Credit saved for the customer', pays(inv['id']) == {'credit': float(inv['total'])}, pays(inv['id']))
    ok('No page errors (admin)', not errs, errs)
    c.close()
    b.close()
print(f'\n{P} passed, {F} failed')

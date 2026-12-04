# Version 80: bold 80 mm bills with logo / GSTIN / drug licence / thank-you / QR from Settings,
# "All Bills for Today", daily closing balance (one per day), return bills, automatic purchase order numbers.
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
    c, pg, errs = ctx(b, 'super_admin')
    pg.goto(BASE + '/settings.html#invoice'); pg.wait_for_selector('#iPrev'); pg.wait_for_timeout(1200)
    ok('Settings: Instagram ID and Website fields', pg.is_visible('#iIg') and pg.is_visible('#iWeb'))
    ok('Default website printed in preview', 'Website: pallikkalpharmacy.in' in pg.inner_text('#iPrev'), pg.inner_text('#iPrev')[-300:])
    pg.fill('#iIg', 'bad id!'); pg.click('.sg-panel-acts [data-act="save"]'); pg.wait_for_timeout(1000)
    ok('Wrong Instagram ID refused', 'Instagram ID' in pg.inner_text('#toast'), pg.inner_text('#toast'))
    pg.fill('#iIg', 'https://www.instagram.com/pallikkal.pharmacy/'); pg.fill('#iWeb', 'https://www.pallikkalpharmacy.in/'); pg.wait_for_timeout(300)
    pv = pg.inner_text('#iPrev')
    ok('Preview: Instagram @handle and website without https', 'Instagram: @pallikkal.pharmacy' in pv and 'Website: pallikkalpharmacy.in' in pv, pv[-300:])
    pg.click('.sg-panel-acts [data-act="save"]'); pg.wait_for_timeout(1500)
    st = R('settings_get')['invoice']
    ok('Saved in database (normalised)', st.get('instagram') == 'pallikkal.pharmacy' and st.get('website') == 'pallikkalpharmacy.in', st)
    # thermal bill
    pg.goto(BASE + '/sales.html'); pg.wait_for_timeout(1500)
    html = pg.evaluate("""async () => { const m = await import('./assets/js/invoice.js'); const s = await import('./assets/js/app-settings.js');
      const S = s.cachedSettings(); const d = {shop:{name:'Pallikkal Pharmacy',phone:'9999999999'}, invoice:{invoice_no:'INV-1',created_at:new Date().toISOString(),subtotal:10,tax:0,total:10,discount:0,line_discount:0,status:'final'}, items:[{name:'X',qty:1,unit_price:10,line_total:10,batch_no:'B',expiry:'2027-01-01',tax_rate:0}], payments:[{method:'cash',amount:10}], tax_summary:[]};
      return { th: m.invoiceHTML(d,'thermal',S), a4: m.invoiceHTML(d,'a4',S), site: s.siteBase(), SITE: s.SITE_URL, day: m.dayBillsHTML([d],{date:'2026-12-04'}) }; }""")
    ok('Thermal + A4 bills print Instagram and website', all('Instagram: @pallikkal.pharmacy' in html[k] and 'Website: pallikkalpharmacy.in' in html[k] for k in ('th','a4')))
    ok('All Bills for Today stays compact (no footer per bill)', html['day'].count('Instagram') == 0)
    ok('Site address constant is https://pallikkalpharmacy.in/', html['SITE'] == 'https://pallikkalpharmacy.in/' and html['site'].startswith('http://localhost'), html)
    pg.goto(BASE + '/settings.html#invoice'); pg.wait_for_selector('#iPrev'); pg.wait_for_timeout(1000)
    pg.fill('#iIg', ''); pg.fill('#iWeb', ''); pg.click('.sg-panel-acts [data-act="save"]'); pg.wait_for_timeout(1500)
    pv = pg.inner_text('#iPrev')
    ok('Empty fields hide the lines', 'Instagram' not in pv and 'Website:' not in pv, pv[-200:])
    # old address learned by queue is rewritten
    r = RR('whatsapp_queue_invoice', {'p_invoice': '00000000-0000-0000-0000-000000000000', 'p_base_url': 'https://irshad-alungal.github.io/pharmacy/billing.html'})
    ws = SQL("select base_url from public.whatsapp_settings")
    ok('Old GitHub address is never saved again', all('github' not in (x.get('base_url') or '') for x in (ws or [])), ws)
    ok('No page errors', not errs, errs)
    c.close(); b.close()
print(f'{P} passed, {F} failed')

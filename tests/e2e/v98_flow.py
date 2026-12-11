# v98 · Batch search, medicine card in the 👁 dialog, all-bills A4 PDF, image viewer, Medicines View button + new
# details pop-up, New Purchase in a new window, right-click "Add new window", purchase list by PO No., keyboard
# shortcuts (Ctrl+P save + print, Ctrl+F, F1, Alt+N …), period filters on 6 pages, full report download.
import json, re, os, datetime, zoneinfo, urllib.request, io, openpyxl
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'; A = '0c000000-0000-0000-0000-000000000001'; STAFF = '0c000000-0000-0000-0000-000000000002'
TODAY = datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
HERE = os.path.dirname(os.path.abspath(__file__)); V = os.path.join(HERE, 'vendor')
JSPDF = open(os.path.join(V, 'jspdf.esm.js'), encoding='utf-8').read()
XLSX_JS = open(os.path.join(V, 'xlsx.full.min.js'), encoding='utf-8').read()
EXCELJS = os.path.join(V, 'exceljs.min.js')
P = F = 0
def ok(n, c, x=''):
    global P, F
    P += bool(c); F += not c
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  → ' + str(x)[:600]))
def api(kind, body, user=A):
    r = urllib.request.Request(BASE + '/api/' + kind, data=json.dumps({'user': user, **body}).encode(), headers={'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
SQL = lambda s, p=None: api('ownersql', {'sql': s, 'params': p or []}).get('data')
mid = lambda n: SQL("select id from medicines where name = $1 limit 1", [n])[0]['id']
BR = SQL("select branch_id from medicines limit 1")[0]['branch_id']
# a photo for Dolo (two pictures) and a purchase bill picture
SQL("insert into medicine_images(branch_id,medicine_id,path,file_name,mime,size_bytes,is_primary,sort_order) values ($1,$2,'x/dolo-front.jpg','dolo-front.jpg','image/jpeg',1000,true,0),($1,$2,'x/dolo-back.jpg','dolo-back.jpg','image/jpeg',1000,false,1)", [BR, mid('Dolo')])
pid = SQL("select id from purchase_invoices order by purchase_no limit 1")[0]['id']
SQL("insert into storage.objects(bucket_id,name,metadata) values ('purchase-documents','bill/page1.jpg','{}'),('purchase-documents','bill/page2.jpg','{}') on conflict do nothing")
SQL("insert into purchase_documents(branch_id,path,file_name,mime,size_bytes,purchase_invoice_id,doc_type,status) values ($1,'bill/page1.jpg','page1.jpg','image/jpeg',1000,$2,'purchase_bill','active'),($1,'bill/page2.jpg','page2.jpg','image/jpeg',1000,$2,'purchase_bill','active')", [BR, pid])
# a second and third purchase bill (so the list order by PO No. can be checked)
dist = SQL("select id from distributors order by name limit 1")[0]['id']
for k, inv in enumerate(['V98-A', 'V98-B']):
    api('rpc', {'name': 'confirm_purchase_v2', 'args': {'p_header': {'distributor_id': dist, 'invoice_no': inv, 'invoice_date': TODAY}, 'p_items': [
        {'medicine_id': mid('Pan'), 'batch_no': f'PV{k}', 'expiry': '2029-06-30', 'pack': 10, 'qty': 1, 'free_qty': 0, 'price': 50, 'tax_rate': 12, 'mrp': 90}], 'p_payment': None, 'p_draft': None}})

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    def ctx(user=A, w=1440, h=900):
        c = b.new_context(viewport={'width': w, 'height': h}, accept_downloads=True)
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=JSPDF))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/xlsx.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=XLSX_JS))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/exceljs.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=open(EXCELJS, encoding='utf-8').read()) if os.path.exists(EXCELJS) else r.fulfill(status=404, body=''))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/(?!jspdf|xlsx|exceljs).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
        c.add_init_script(f"localStorage.setItem('e2e_user','{user}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{user}',date:'{TODAY}'}}));")
        # count prints from hidden frames and the page
        # printing goes through a hidden frame (removed after a minute): count those frames
        c.add_init_script("window.__prints=0;new MutationObserver(ms=>{for(const m of ms)for(const n of m.addedNodes){if(n.tagName==='IFRAME'&&/width:\\s*0/.test(n.getAttribute('style')||''))window.__prints++}}).observe(document,{childList:true,subtree:true});")
        return c
    c = ctx(); pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    hscroll = lambda sel: pg.evaluate(f"() => {{ const e = document.querySelector('{sel}'); return e ? e.scrollWidth - e.clientWidth : -1 }}")

    # ---------------------------------------------------------------- 1 · billing: batch search
    pg.goto(BASE + '/billing.html'); pg.wait_for_selector('#q'); pg.wait_for_timeout(1500)
    ok('Search box says batch no. too', 'batch' in pg.get_attribute('#q', 'placeholder').lower())
    pg.fill('#q', 'D-C'); pg.wait_for_selector('#res.open .medicine-result'); pg.wait_for_timeout(300)
    t = pg.inner_text('#res')
    ok('Batch D-C finds Dolo and shows the batch', 'Dolo' in t and 'Batch D-C' in t, t[:300])
    pg.fill('#q', ''); pg.fill('#q', 'dc'); pg.wait_for_timeout(700)
    ok('Typed without the hyphen ("dc") also finds batch D-C', 'Batch D-C' in pg.inner_text('#res'), pg.inner_text('#res')[:200])
    pg.fill('#q', 'D-C'); pg.wait_for_timeout(700); pg.press('#q', 'Enter'); pg.wait_for_timeout(2500)
    cart = pg.inner_text('#cart')
    ok('Enter adds Dolo from the searched batch D-C (not the earliest batch D-A)', 'Dolo' in cart and 'D-C' in cart and 'D-A' not in cart, cart[:400])
    pg.fill('#q', 'Pan'); pg.wait_for_timeout(700)
    ok('Name search still works (Pan)', 'Pan' in pg.inner_text('#res'))
    pg.fill('#q', ''); pg.keyboard.press('Escape')

    # ---------------------------------------------------------------- 2 · 👁 medicine card + purchase details
    pg.click('#cart [data-ghist]'); pg.wait_for_selector('#histDlg[open] .mc'); pg.wait_for_timeout(1200)
    t = pg.inner_text('#histBody'); tl = t.lower()
    ok('👁 shows the medicine card first: name, MRP, stock, batches', 'Dolo' in t and 'mrp' in tl and 'batches in store' in tl and 'D-C' in t, t[:500])
    ok('… with its photo (and the 2nd photo as a thumbnail)', pg.locator('#histBody .mc-photo img').count() == 1 and pg.locator('#histBody .mc-thumbs img').count() == 2)
    ok('… then the purchase details', 'purchase details' in tl and pg.locator('#histBody .pos-hist-table, #histBody .pos-mrp-empty').count() >= 1, t[-300:])
    ok('… and "In this bill" with the batch used', 'in this bill' in tl)
    ok('No sideways scrolling in the 👁 dialog', hscroll('#histBody') <= 1, hscroll('#histBody'))
    # ---------------------------------------------------------------- 4 · image viewer (from the card)
    pg.click('#histBody .mc-photo img'); pg.wait_for_selector('.gv-dlg[open]'); pg.wait_for_timeout(500)
    ok('Clicking the photo opens the viewer with both photos', pg.locator('.gv-dlg .gv-thumbs button').count() == 2 and 'of 2' in pg.inner_text('.gv-dlg .gv-title'))
    s0 = pg.evaluate("() => window.__ppViewer.state.s")
    pg.click('.gv-dlg [data-a="zin"]'); pg.click('.gv-dlg [data-a="zin"]')
    ok('Zoom in', pg.evaluate("() => window.__ppViewer.state.s") > s0 * 1.5)
    pg.keyboard.press('r')
    ok('R rotates 90°', pg.evaluate("() => window.__ppViewer.state.r") == 90 and 'rotate(90deg)' in pg.get_attribute('.gv-img', 'style'))
    pg.keyboard.press('Shift+R'); pg.keyboard.press('Shift+R')
    ok('Shift+R rotates back the other way', pg.evaluate("() => window.__ppViewer.state.r") == 270)
    pg.keyboard.press('f'); pg.keyboard.press('e')
    ok('Flip and "darken faded text"', pg.evaluate("() => window.__ppViewer.state.fx") == -1 and 'enh' in pg.get_attribute('.gv-img', 'class'))
    pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(300)
    ok('→ goes to the next photo', pg.evaluate("() => window.__ppViewer.state.index") == 1)
    pg.mouse.move(720, 450); pg.mouse.wheel(0, -300); pg.wait_for_timeout(200)
    ok('Mouse wheel zooms', pg.evaluate("() => window.__ppViewer.state.s") > pg.evaluate("() => window.__ppViewer.state.fit"))
    pg.keyboard.press('0')
    ok('0 fits to the screen', abs(pg.evaluate("() => window.__ppViewer.state.s - window.__ppViewer.state.fit")) < 0.01)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    ok('Esc closes the viewer, the 👁 dialog stays', pg.locator('.gv-dlg').count() == 0 and pg.is_visible('#histDlg[open]'))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)

    # ---------------------------------------------------------------- 7 · Ctrl+P = save the bill and print it
    pg.click('#q'); pg.wait_for_timeout(200)
    before = SQL("select count(*)::int n from sales_invoices")[0]['n']
    pg.keyboard.press('Control+p'); pg.wait_for_timeout(4500)
    after = SQL("select count(*)::int n from sales_invoices")[0]['n']
    ok('Ctrl+P saved the bill', after == before + 1, (before, after))
    ok('… opened it and printed it', pg.locator('dialog[open] #pr').count() == 1 and pg.evaluate("() => window.__prints") >= 1, pg.evaluate("() => window.__prints"))
    pg.keyboard.press('Control+p'); pg.wait_for_timeout(800)
    ok('Ctrl+P again prints the open bill again', pg.evaluate("() => window.__prints") >= 2)
    pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
    pg.keyboard.press('Control+p'); pg.wait_for_timeout(2500)
    ok('Ctrl+P with an empty bill prints the last bill', pg.locator('dialog[open] #pr').count() == 1 and pg.evaluate("() => window.__prints") >= 3)
    pg.click('dialog[open] #cl'); pg.wait_for_timeout(300)
    pg.keyboard.press('Alt+2'); pg.wait_for_timeout(200)
    ok('Alt+2 chooses UPI', pg.get_attribute('.pos-method[data-method="upi"]', 'aria-checked') == 'true')
    pg.keyboard.press('Alt+1'); pg.wait_for_timeout(200)
    pg.click('body', position={'x': 5, 'y': 5}); pg.keyboard.press('Control+f'); pg.wait_for_timeout(200)
    ok('Ctrl+F goes to the medicine search', pg.evaluate("() => document.activeElement.id") == 'q')
    pg.keyboard.press('F1'); pg.wait_for_timeout(300)
    h = pg.inner_text('#gkHelp') if pg.locator('#gkHelp[open]').count() else ''
    ok('F1 lists all shortcuts (billing + everywhere + viewer)', 'Ctrl+P' in h.replace(' ', '') and 'billing' in h.lower() and 'Alt+N' in h.replace(' ', '') and 'image viewer' in h.lower(), h[:300])
    pg.click('#gkHelp [data-x]'); pg.wait_for_timeout(200)

    # ---------------------------------------------------------------- 3 · all bills of the day: A4 PDF
    pg.click('#allBillsBtn'); pg.wait_for_selector('#abPdf:not([disabled])', timeout=8000)
    with pg.expect_download() as d: pg.click('#abPdf')
    d.value.save_as('/tmp/allbills.pdf'); data = open('/tmp/allbills.pdf', 'rb').read()
    ok('All bills → Download PDF (A4)', d.value.suggested_filename.endswith('-A4.pdf') and data[:4] == b'%PDF' and b'/MediaBox [0 0 595.2' in data, (d.value.suggested_filename, len(data)))
    pg.select_option('#abLayout', 'list')
    with pg.expect_download() as d: pg.click('#abPdf')
    ok('… also as a short list', d.value.suggested_filename.endswith('-list-A4.pdf'))
    pg.click('dialog[open] [data-dc-close]'); pg.wait_for_timeout(200)

    # ---------------------------------------------------------------- 6 · right-click menu → new window
    pg.mouse.click(700, 120, button='right'); pg.wait_for_selector('.gx-menu')
    m = pg.inner_text('.gx-menu')
    ok('Right-click shows "Add new window" and other quick actions', 'Add new window' in m and 'New purchase bill window' in m and 'Keyboard shortcuts' in m, m)
    with c.expect_page() as np_: pg.click('.gx-menu button:has-text("Add new window")')
    nw = np_.value; nw.wait_for_load_state(); nw.wait_for_selector('#q', timeout=15000)
    ok('… it opens the page in a new window', nw.url.endswith('/billing.html'))
    nw.close()
    pg.keyboard.press('Escape')
    with c.expect_page() as np_: pg.keyboard.press('Alt+n')
    nw = np_.value; nw.wait_for_load_state(); ok('Alt+N opens a new window', 'billing.html' in nw.url); nw.close()
    pg.locator('#q').click(button='right'); pg.wait_for_timeout(200)
    ok('Right-click in a typing box keeps the browser menu (copy / paste)', pg.locator('.gx-menu').count() == 0)

    # ---------------------------------------------------------------- 5 · Medicines: View button + details pop-up
    for w, hgt in [(1920, 1000), (1366, 768), (1280, 720)]:
        pg.set_viewport_size({'width': w, 'height': hgt}); pg.goto(BASE + '/medicines.html'); pg.wait_for_selector('#rows [data-view]'); pg.wait_for_timeout(1000)
        ok(f'{w}px: every row has a visible View button and no sideways scrolling', pg.locator('#rows [data-view]').count() == pg.locator('#rows tr[data-id]').count() and pg.locator('#rows [data-view]').first.is_visible() and hscroll('.md-table') <= 1 and hscroll('.dl-table-wrap') <= 1, (hscroll('.md-table'), hscroll('.dl-table-wrap')))
    pg.set_viewport_size({'width': 1440, 'height': 900}); pg.goto(BASE + '/medicines.html'); pg.wait_for_selector('#rows [data-view]'); pg.wait_for_timeout(800)
    row = pg.locator('#rows tr[data-id]', has_text='Dolo')
    row.locator('[data-view]').click(); pg.wait_for_selector('#viewMedicine[open] .mc'); pg.wait_for_timeout(800)
    t = pg.inner_text('#viewMedicine')
    ok('View opens the details at once (no Action menu needed)', 'Dolo' in t and pg.locator('.md-row-menu').count() == 0)
    ok('Details: photo, prices, stock, details grid, batches', pg.locator('#viewMedicine .mc-photo img').count() == 1 and all(x in t.lower() for x in ['mrp', 'selling price', 'gst', 'stock', 'details', 'batches in store', 'd-a', 'd-b']), t[:600])
    ok('Actions in the pop-up (Edit, Update stock, History, Photos, Print label)', all(x in t for x in ['Edit', 'Update stock', 'History', 'Photos', 'Print label']))
    ok('No sideways scrolling in the pop-up', hscroll('#viewMedicine') <= 1, hscroll('#viewMedicine'))
    pg.click('#viewMedicine .mc-photo img'); pg.wait_for_selector('.gv-dlg[open]')
    ok('Medicine photo opens in the zoom / rotate viewer', pg.locator('.gv-dlg .gv-thumbs button').count() == 2)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    name0 = pg.inner_text('#viewMedicine .mc-title h3')
    pg.click('#viewMedicine [data-vnav="1"]'); pg.wait_for_timeout(1200)
    ok('Next medicine button', pg.inner_text('#viewMedicine .mc-title h3') != name0)
    pg.click('#viewMedicine [data-vact="stock"]'); pg.wait_for_timeout(600)
    ok('Update stock from the pop-up', not pg.is_visible('#viewMedicine[open]') and 'Update stock' in pg.inner_text('body'))
    pg.keyboard.press('Escape')
    pg.set_viewport_size({'width': 390, 'height': 844}); pg.goto(BASE + '/medicines.html'); pg.wait_for_selector('#rows [data-view]'); pg.wait_for_timeout(800)
    ok('Phone: View button visible, no sideways scrolling', pg.locator('#rows [data-view]').first.is_visible() and pg.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 1)
    pg.locator('#rows [data-view]').first.click(); pg.wait_for_selector('#viewMedicine[open] .mc'); pg.wait_for_timeout(600)
    ok('Phone: details pop-up fits', hscroll('#viewMedicine') <= 1)
    pg.set_viewport_size({'width': 1440, 'height': 900})

    # ---------------------------------------------------------------- 6 · Purchases: new window, PO order, bill pictures
    pg.goto(BASE + '/purchases.html'); pg.wait_for_selector('#purchaseRows tr[data-id]'); pg.wait_for_timeout(1200)
    pg.click('#periodBar [data-p="all"]'); pg.wait_for_timeout(800)
    nos = pg.locator('#purchaseRows .pur-pno').all_inner_texts()
    nums = [int(re.sub(r'\D', '', x)) for x in nos]
    ok('Purchase list: first PO No. at the top, latest at the bottom', len(nums) >= 3 and nums == sorted(nums), nums)
    pg.select_option('#listSort', 'po_desc'); pg.wait_for_timeout(300)
    nums2 = [int(re.sub(r'\D', '', x)) for x in pg.locator('#purchaseRows .pur-pno').all_inner_texts()]
    ok('… can be turned round (latest first) and the choice is kept', nums2 == sorted(nums, reverse=True) and pg.evaluate("() => localStorage.getItem('pp_purchase_sort')") == 'po_desc')
    pg.select_option('#listSort', 'po_asc'); pg.wait_for_timeout(200)
    with c.expect_page() as np_: pg.click('#newPurchase')
    nw = np_.value; nw.wait_for_load_state(); nw.wait_for_selector('#purchaseDialog[open]', timeout=15000)
    ok('New Purchase opens in a NEW window with the bill form open', 'purchases.html?new=1' in nw.url and nw.is_visible('#purchaseDialog[open]'))
    ok('… and this window stays free (no form open here)', pg.locator('#purchaseDialog[open]').count() == 0)
    nw.close()
    pg.goto(BASE + f'/purchases.html?id={pid}'); pg.wait_for_selector('#viewDialog[open] [data-open]'); pg.wait_for_timeout(500)
    pg.locator('#viewDialog [data-open]').first.click(); pg.wait_for_selector('.gv-dlg[open]', timeout=8000)
    ok('Purchase bill pictures open in the viewer, both pages together', 'of 2' in pg.inner_text('.gv-dlg .gv-title'))
    pg.keyboard.press('r'); ok('… and can be rotated', pg.evaluate("() => window.__ppViewer.state.r") == 90)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200); pg.keyboard.press('Escape')

    # ---------------------------------------------------------------- 8 · period filters (Today · Week · Month · Year · All · Custom)
    def period_page(page, label_sel=None, wait='#periodBar.pbar'):
        pg.goto(BASE + f'/{page}.html'); pg.wait_for_selector(wait); pg.wait_for_timeout(1500)
        out = {}
        for k in ['today', 'week', 'month', 'year', 'all']:
            pg.click(f'#periodBar [data-p="{k}"]'); pg.wait_for_timeout(1300)
            out[k] = (pg.get_attribute(f'#periodBar [data-p="{k}"]', 'aria-pressed'), pg.inner_text(label_sel) if label_sel else '')
        pg.click('#periodBar [data-p="custom"]'); pg.fill('#periodBar [data-from]', TODAY[:8] + '01'); pg.fill('#periodBar [data-to]', TODAY); pg.click('#periodBar [data-go]'); pg.wait_for_timeout(1300)
        out['custom'] = (pg.get_attribute('#periodBar [data-p="custom"]', 'aria-pressed'), pg.inner_text(label_sel) if label_sel else '')
        return out
    e0 = len(errs)
    o = period_page('sales', '#rangeLabel')
    ok('Sales: all 6 periods work and the list title follows', all(v[0] == 'true' for v in o.values()) and o['week'][1] == '(This Week)' and o['all'][1] == '(All Time)' and o['year'][1] == '(This Year)' and '–' in o['custom'][1], o)
    pg.click('#periodBar [data-p="all"]'); pg.wait_for_timeout(1500)
    ok('Sales: All Time lists every bill (incl. the ones made in this test)', pg.locator('#rows tr').count() >= 1 and 'No sales' not in pg.inner_text('#rows'))
    o = period_page('returns'); ok('Returns: all 6 periods work', all(v[0] == 'true' for v in o.values()), o)
    o = period_page('expenses', '#rangeLabel'); ok('Expenses: all 6 periods work and the title follows', all(v[0] == 'true' for v in o.values()) and o['today'][1] == '(Today)' and o['all'][1] == '(All Time)', o)
    o = period_page('finance', '#txnLabel'); ok('Finance: all 6 periods work (KPIs, categories, transactions)', all(v[0] == 'true' for v in o.values()) and o['week'][1] == '(This Week)' and o['all'][1] == '(All Time)', o)
    pg.click('#periodBar [data-p="week"]'); pg.wait_for_timeout(1200)
    ok('Finance: the cards say the chosen period', 'This Week' in pg.locator('#kInc').locator('xpath=ancestor::*[contains(@class,"dz-kpi")][1]').inner_text())
    o = period_page('purchases'); ok('Purchases: all 6 periods work', all(v[0] == 'true' for v in o.values()), o)
    o = period_page('dashboard'); ok('Dashboard: all 6 periods work', all(v[0] == 'true' for v in o.values()), o)
    pg.click('#periodBar [data-p="all"]'); pg.wait_for_timeout(1800)
    ok('Dashboard: cards follow the period (Sales · All Time)', 'All Time' in pg.locator('#kSales').locator('xpath=ancestor::*[contains(@class,"dz-kpi")][1]').inner_text() and pg.inner_text('#kSales').startswith('₹'))
    sales_all = pg.inner_text('#kSales')
    pg.click('#periodBar [data-p="today"]'); pg.wait_for_timeout(1800)
    ok('Dashboard: Today brings back today\'s cards', 'Today' in pg.locator('#kSales').locator('xpath=ancestor::*[contains(@class,"dz-kpi")][1]').inner_text(), sales_all)
    o = period_page('reports'); ok('Reports: all 6 periods work', all(v[0] == 'true' for v in o.values()), o)
    ok('No page errors on the period pages', len(errs) == e0, errs[e0:])
    # Ctrl+F on a list page
    pg.goto(BASE + '/sales.html'); pg.wait_for_selector('#sq'); pg.wait_for_timeout(1000)
    pg.click('body', position={'x': 600, 'y': 20}); pg.keyboard.press('Control+f'); pg.wait_for_timeout(200)
    ok('Ctrl+F on Sales goes to the sales search', pg.evaluate("() => document.activeElement.id") == 'sq')
    pg.keyboard.press('Escape'); pg.click('body', position={'x': 600, 'y': 20})
    pg.keyboard.press('Alt+p'); pg.wait_for_url(re.compile(r'purchases\.html'), timeout=8000)
    ok('Alt+P jumps to Purchases', 'purchases.html' in pg.url)

    # ---------------------------------------------------------------- 9 · reports: new reports + full report
    pg.goto(BASE + '/reports.html'); pg.wait_for_selector('#fullBtn'); pg.wait_for_timeout(1500)
    pg.click('#periodBar [data-p="month"]'); pg.wait_for_timeout(800)
    for rid, word in [('payments', 'Cash'), ('staff', 'Billed by'), ('hourly', 'Hour'), ('dues', 'Owes now'), ('lowstock', 'To order'), ('cashbook', 'Opening')]:
        pg.goto(BASE + f'/reports.html?report={rid}&from={TODAY[:8]}01&to={TODAY}&run=1'); pg.wait_for_selector('#genDlg[open] .rp-res, #genDlg[open] .rp-empty', timeout=15000); pg.wait_for_timeout(600)
        t = pg.inner_text('#out')
        ok(f'New report "{rid}" runs', word in t and 'Unable' not in t, pg.inner_text('#msg') + ' | ' + t[:200])
    pg.goto(BASE + '/reports.html'); pg.wait_for_selector('#fullBtn'); pg.wait_for_timeout(1200)
    pg.click('#fullBtn'); pg.wait_for_selector('#puDlg[open] #fullGo')
    n_secs = pg.locator('#puDlg [data-sec]').count()
    ok('Full report: every report can be chosen (all ticked)', n_secs >= 20 and pg.locator('#puDlg [data-sec]:checked').count() == n_secs, n_secs)
    pg.click('#fullBar [data-p="month"]')
    with pg.expect_download(timeout=90000) as d: pg.click('#fullGo')
    d.value.save_as('/tmp/full.xlsx')
    wb = openpyxl.load_workbook('/tmp/full.xlsx')
    ok('Full report Excel: Summary + Overview + one sheet per report', wb.sheetnames[0] == 'Summary' and 'Overview' in wb.sheetnames and len(wb.sheetnames) >= 15, wb.sheetnames)
    summ = '\n'.join(' '.join(str(c.value or '') for c in r) for r in wb['Summary'].iter_rows())
    ok('… the Summary lists the reports with row counts', 'Sales report' in summ and 'Stock report' in summ and 'Payment methods' in summ, summ[:500])
    pg.click('#puDlg input[value="pdf"]')
    with pg.expect_download(timeout=90000) as d: pg.click('#fullGo')
    d.value.save_as('/tmp/full.pdf'); data = open('/tmp/full.pdf', 'rb').read()
    pages = len(re.findall(rb'/Type /Page\b', data))
    ok('Full report PDF: cover + every report (many pages)', data[:4] == b'%PDF' and pages >= 15, pages)
    ok('Full report: success message', 'Downloaded' in pg.inner_text('#fullMsg'), pg.inner_text('#fullMsg'))
    pg.click('#puDlg [data-cancel]')
    pg.click('#exportBtn'); ok('Export menu has the full report too', 'Full report' in pg.inner_text('#exportMenu'))

    # ---------------------------------------------------------------- billing staff: batch search without the override permission
    c2 = ctx(STAFF); s2 = c2.new_page(); e2 = []; s2.on('pageerror', lambda e: e2.append(str(e)))
    s2.goto(BASE + '/billing.html'); s2.wait_for_selector('#q'); s2.wait_for_timeout(1500)
    s2.fill('#q', 'D-B'); s2.wait_for_selector('#res.open .medicine-result'); s2.wait_for_timeout(300); s2.press('#q', 'Enter'); s2.wait_for_timeout(2500)
    cart = s2.inner_text('#cart')
    ok('Billing staff: batch search adds the medicine (batch used if allowed, else earliest expiry with a clear note)', 'Dolo' in cart and ('D-B' in cart or ('could not be chosen' in s2.inner_text('#msg') and 'earliest expiry' in s2.inner_text('#msg'))), cart[:300] + ' | ' + s2.inner_text('#msg'))
    ok('Billing staff: no page errors', not e2, e2)
    c2.close()
    ok('No page errors', not errs, errs)
    b.close()
print(f'\n{P} passed, {F} failed')

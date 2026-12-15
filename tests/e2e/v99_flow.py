# v99 · Top-bar clock, sales-by-time chart (Dashboard + Sales), Excel import fills empty details of existing medicines,
# bulk medicine photos (template + files / folder / ZIP), A4 medicine labels (PDF / Word / print, by dosage form).
import json, re, os, io, zipfile, datetime, zoneinfo, urllib.request, openpyxl, subprocess, tempfile
from PIL import Image
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8790'; A = '0c000000-0000-0000-0000-000000000001'; STAFF = '0c000000-0000-0000-0000-000000000002'
IST = zoneinfo.ZoneInfo('Asia/Kolkata')
TODAY = datetime.datetime.now(IST).strftime('%Y-%m-%d')
HERE = os.path.dirname(os.path.abspath(__file__)); V = os.path.join(HERE, 'vendor')
JSPDF = open(os.path.join(V, 'jspdf.esm.js'), encoding='utf-8').read()
XLSX_JS = open(os.path.join(V, 'xlsx.full.min.js'), encoding='utf-8').read()
JSZIP = open(os.path.join(V, 'jszip.min.js'), encoding='utf-8').read() + '\nexport default window.JSZip;'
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
# dosage forms + a medicine with empty details (for the Excel fill test)
SQL("update medicines set dosage_form='Tablet' where name in ('Dolo','Pan')")
SQL("update medicines set dosage_form='Capsule' where name='Azithral'")
SQL("update medicines set dosage_form='Syrup' where name='Cetirizine'")
SQL("insert into medicines(branch_id,name,strength,brand,generic_name,mrp,selling_price,tax_rate,active,need_doctor_sheet) values ($1,'Fillme Tab','', null, 'Keep Generic',0,0,0,true,false)", [BR])
SQL("update medicines set barcode='8901000000017' where name='Pan'")
TMP = tempfile.mkdtemp()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--no-sandbox'])
    def ctx(user=A, w=1440, h=900, **kw):
        c = b.new_context(viewport={'width': w, 'height': h}, accept_downloads=True, **kw)
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jspdf.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=JSPDF))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/xlsx.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=XLSX_JS))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/jszip.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=JSZIP))
        c.route(re.compile(r'https://cdn\.jsdelivr\.net/npm/(?!jspdf|xlsx|jszip).*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body='/* offline */'))
        c.add_init_script(f"localStorage.setItem('e2e_user','{user}');localStorage.setItem('alza_daily_login_v1',JSON.stringify({{userId:'{user}',date:'{TODAY}'}}));")
        return c
    c = ctx(); pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))

    # ---------------------------------------------------------------- 1 · clock in the top bar
    for page in ['dashboard', 'billing', 'medicines', 'sales']:
        pg.goto(BASE + f'/{page}.html'); pg.wait_for_selector('#ppClockTime'); pg.wait_for_timeout(600)
        t1 = pg.inner_text('#ppClockTime'); d1 = pg.inner_text('#ppClockDate')
        ok(f'{page}: date and time (with seconds, AM/PM) next to the notifications', re.fullmatch(r'\d{2}:\d{2}:\d{2} (AM|PM)', t1) is not None and re.fullmatch(r'[A-Z][a-z]{2} \d{2} [A-Z][a-z]{2} \d{4}', d1) is not None, (d1, t1))
    pg.wait_for_timeout(1300)
    ok('The clock ticks every second', pg.inner_text('#ppClockTime') != t1)
    now = datetime.datetime.now(IST)
    hh, mm, ss = re.match(r'(\d+):(\d+):(\d+)', pg.inner_text('#ppClockTime')).groups()
    ok('It shows India time', int(hh) % 12 == now.hour % 12 or abs(int(mm) - now.minute) <= 1)
    box_bell = pg.locator('#ppBell').bounding_box(); box_clk = pg.locator('#ppClock').bounding_box()
    ok('… placed just before the bell', box_clk['x'] + box_clk['width'] <= box_bell['x'] + 2 and abs((box_clk['y'] + box_clk['height'] / 2) - (box_bell['y'] + box_bell['height'] / 2)) < 12)
    pg.goto(BASE + '/index.html'); pg.wait_for_timeout(1500)
    ok('Public home page: no clock', pg.locator('#ppClock').count() == 0)

    # ---------------------------------------------------------------- 2 · sales by time of day
    first = (datetime.datetime.now(IST).date() - datetime.timedelta(days=9)).isoformat()
    db_total = float(SQL("select coalesce(sum(total),0) s from sales_invoices where status='final' and (created_at at time zone 'Asia/Kolkata')::date between $1 and $2", [first, TODAY])[0]['s'])
    db_bills = int(SQL("select count(*) n from sales_invoices where status='final' and (created_at at time zone 'Asia/Kolkata')::date between $1 and $2", [first, TODAY])[0]['n'])
    for page, extra in [('dashboard', ''), ('sales', '')]:
        pg.goto(BASE + f'/{page}.html'); pg.wait_for_selector('#salesTime .stc-plot svg, #salesTime .stc-empty'); pg.wait_for_timeout(1500)
        pg.evaluate("() => localStorage.removeItem('pp_stc_dash') || localStorage.removeItem('pp_stc_sales')")
        ok(f'{page}: "Sales by Time of Day" chart, last 10 days to start', pg.input_value('#salesTime [data-f="range"]') == '10' and pg.locator('#salesTime .stc-leg button[data-day], #salesTime .stc-leg button[disabled]').count() == 11, pg.locator('#salesTime .stc-leg button').count())
        ins = pg.inner_text('#salesTime [data-ins]')
        total_txt = re.search(r'TOTAL.*?\n₹([\d,]+)\n(\d+) bills', ins, re.S | re.I)
        ok(f'{page}: total and bills match the database', total_txt and abs(int(total_txt.group(1).replace(',', '')) - round(db_total)) <= 1 and int(total_txt.group(2)) == db_bills, (ins, db_total, db_bills))
        ok(f'{page}: busiest time shown', re.search(r'Busiest time.*?\n\d{1,2}(:\d\d)? (AM|PM) – \d{1,2}(:\d\d)? (AM|PM)', ins, re.S | re.I) is not None, ins)
        ok(f'{page}: time of day on the x-axis, amount on the y-axis, one line per day + average', pg.locator('#salesTime .stc-plot .ln').count() >= 1 and pg.locator('#salesTime .stc-plot .avg').count() == 1 and 'Time of day' in pg.inner_text('#salesTime .stc-plot') and re.search(r'\d (AM|PM)', pg.inner_text('#salesTime .stc-plot')))
    # filters (on the Sales page)
    pg.locator('#salesTime .stc-plot svg').scroll_into_view_if_needed(); pg.wait_for_timeout(200)
    svg = pg.locator('#salesTime .stc-plot svg').bounding_box()
    pg.mouse.move(svg['x'] + svg['width'] * 0.6, svg['y'] + svg['height'] * 0.5); pg.wait_for_timeout(300)
    ok('Hover shows the time slot with every day and the average', pg.is_visible('#salesTime [data-tip]') and 'Average' in pg.inner_text('#salesTime [data-tip]') and re.search(r'(AM|PM) – \d', pg.inner_text('#salesTime [data-tip]')))
    pg.select_option('#salesTime [data-f="range"]', '7'); pg.wait_for_timeout(1500)
    ok('Filter: last 7 days', pg.locator('#salesTime .stc-leg button[data-day], #salesTime .stc-leg button[disabled]').count() == 8)
    n_lines = pg.locator('#salesTime .stc-plot .ln').count()
    pg.locator('#salesTime .stc-leg button[data-day]').first.click(); pg.wait_for_timeout(300)
    ok('Click a day in the legend hides its line', pg.locator('#salesTime .stc-plot .ln').count() == n_lines - 1)
    pg.click('#salesTime [data-all="1"]'); pg.wait_for_timeout(200)
    labels60 = len(re.findall(r'\d (AM|PM)', pg.inner_text('#salesTime .stc-plot')))
    pg.select_option('#salesTime [data-f="step"]', '30'); pg.wait_for_timeout(400)
    ok('Filter: every 30 minutes (more time points)', pg.locator('#salesTime .stc-plot .ln').first.get_attribute('d').count('L') > 4)
    pg.select_option('#salesTime [data-f="metric"]', 'bills'); pg.wait_for_timeout(300)
    ok('Filter: number of bills', 'Bills' in pg.inner_text('#salesTime .stc-plot'))
    pg.select_option('#salesTime [data-f="hours"]', 'full'); pg.wait_for_timeout(300)
    ok('Filter: full day (12 AM …)', '12 AM' in pg.inner_text('#salesTime .stc-plot'))
    pg.select_option('#salesTime [data-f="dayset"]', 'sun'); pg.wait_for_timeout(300)
    leg = pg.inner_text('#salesTime [data-leg]')
    ok('Filter: Sundays only', all(x.startswith('Sun') for x in re.findall(r'(\w{3}) \d+ \w{3}', leg)) and 'Sun' in leg, leg)
    pg.select_option('#salesTime [data-f="dayset"]', 'all'); pg.select_option('#salesTime [data-f="metric"]', 'amount'); pg.select_option('#salesTime [data-f="step"]', '60'); pg.select_option('#salesTime [data-f="hours"]', 'shop')
    pg.click('#salesTime [data-v="heat"]'); pg.wait_for_timeout(300)
    ok('Heat-map view: dates × hours with an average row', pg.locator('#salesTime .stc-heat tbody tr').count() == 7 and 'Average' in pg.inner_text('#salesTime .stc-heat tfoot'))
    pg.click('#salesTime [data-v="lines"]')
    pg.select_option('#salesTime [data-f="range"]', 'custom'); pg.fill('#salesTime [data-f="from"]', first); pg.fill('#salesTime [data-f="to"]', TODAY); pg.click('#salesTime [data-go]'); pg.wait_for_timeout(1500)
    ok('Filter: custom dates', pg.locator('#salesTime .stc-leg button[data-day], #salesTime .stc-leg button[disabled]').count() == 11)
    pg.reload(); pg.wait_for_selector('#salesTime .stc-plot svg'); pg.wait_for_timeout(1000)
    ok('The chosen filters are remembered', pg.input_value('#salesTime [data-f="range"]') == 'custom' or pg.input_value('#salesTime [data-f="range"]') == '7')
    for w in (390, 768):
        pg.set_viewport_size({'width': w, 'height': 900}); pg.goto(BASE + '/sales.html'); pg.wait_for_selector('#salesTime .stc-plot svg'); pg.wait_for_timeout(1200)
        ok(f'{w}px: chart fits (no sideways scrolling)', pg.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 1)
    pg.set_viewport_size({'width': 1440, 'height': 900})

    # ---------------------------------------------------------------- 3 · Excel import fills empty details of existing medicines
    pg.goto(BASE + '/medicines.html'); pg.wait_for_selector('#importBtn'); pg.wait_for_timeout(1200)
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Medicines'
    ws.append(['Medicine name', 'Strength', 'Dosage form', 'Brand', 'Generic name', 'Manufacturer', 'Category', 'Ingredients', 'Composition', 'Barcode', 'Rack / Shelf', 'Discount (10% or ₹)', 'Minimum stock', 'GST (%)', 'Need doctor sheet', 'Active'])
    ws.append(['Fillme Tab', '25 mg', 'Tablet', 'NewBrand', 'SHOULD NOT REPLACE', 'Fill Pharma', 'Fill Cat', 'Fillium', 'Fillium 25 mg', '8901999000011', 'R-9', '', '', '', 'Yes', 'No'])
    ws.append(['Dolo', '', '', 'DoloBrand', '', '', '', '', '', '', '', '', '', '', '', ''])
    ws.append(['Brand New Med', '5 mg', 'Tablet', 'BN', '', '', '', '', '', '', '', '', '', '', '', ''])
    wb.save(f'{TMP}/fill.xlsx')
    before = SQL("select brand, generic_name, need_doctor_sheet, active from medicines where name='Dolo'")[0]
    pg.click('#importBtn'); pg.set_input_files('#bulkFile', f'{TMP}/fill.xlsx'); pg.wait_for_function("() => /Bulk import finished/.test(document.getElementById('bulkReport').textContent)", timeout=20000)
    rep = pg.inner_text('#bulkReport')
    m = SQL("select m.strength, m.dosage_form, m.brand, m.generic_name, m.ingredients, m.composition, m.barcode, m.rack, m.need_doctor_sheet, m.active, mf.name mf, c.name cat from medicines m left join manufacturers mf on mf.id=m.manufacturer_id left join categories c on c.id=m.category_id where m.name='Fillme Tab'")[0]
    ok('Existing medicine: empty brand, strength, form, ingredients, composition, barcode, rack, manufacturer, category filled', m['brand'] == 'NewBrand' and m['strength'] == '25 mg' and m['dosage_form'] == 'Tablet' and m['ingredients'] == 'Fillium' and m['composition'] == 'Fillium 25 mg' and m['barcode'] == '8901999000011' and m['rack'] == 'R-9' and m['mf'] == 'Fill Pharma' and m['cat'] == 'Fill Cat', m)
    ok('… details already saved are NOT changed (generic name kept, doctor sheet / active unchanged)', m['generic_name'] == 'Keep Generic' and m['need_doctor_sheet'] is False and m['active'] is True, m)
    d = SQL("select brand from medicines where name='Dolo'")[0]
    ok('Another existing medicine gets its empty brand', d['brand'] == 'DoloBrand' and not before['brand'], d)
    ok('New names are still added', SQL("select count(*)::int n from medicines where name='Brand New Med'")[0]['n'] == 1)
    ok('Report says what was filled', 'empty details filled: 2' in rep and 'Fillme Tab — ' in rep and 'Brand' in rep and 'Added: 1' in rep, rep)
    pg.click('#importBtn'); pg.set_input_files('#bulkFile', f'{TMP}/fill.xlsx'); pg.wait_for_function("() => /Bulk import finished/.test(document.getElementById('bulkReport').textContent) && !/Reading/.test(document.getElementById('bulkReport').textContent)", timeout=20000); pg.wait_for_timeout(800)
    rep2 = pg.inner_text('#bulkReport')
    ok('Uploading the same file again changes nothing', 'empty details filled: 0' in rep2 and 'already complete' in rep2, rep2)
    pg.click('#importBtn')
    ok('Import menu explains it', 'fill empty details' in pg.inner_text('#importMenu').lower())
    pg.keyboard.press('Escape')

    # ---------------------------------------------------------------- 4 · bulk photos
    def img(name, color):
        path = f'{TMP}/{name}'; Image.new('RGB', (900, 600), color).save(path, quality=85); return path
    f_dolo = img('Dolo 650.jpg', (200, 40, 40)); f_dolo2 = img('Dolo 650-2.jpg', (40, 200, 40)); f_pan = img('8901000000017.png', (40, 40, 200))
    f_x = img('unknown-thing.jpg', (90, 90, 90)); f_az = img('az_front.jpg', (200, 200, 40))
    zpath = f'{TMP}/photos.zip'
    with zipfile.ZipFile(zpath, 'w') as z: z.write(img('Cetirizine 10.jpg', (10, 120, 200)), 'pics/Cetirizine 10.jpg'); z.writestr('__MACOSX/._x.jpg', b'junk')
    cnt = lambda n: SQL("select count(*)::int n from medicine_images where medicine_id=$1", [mid(n)])[0]['n']
    c0 = {n: cnt(n) for n in ('Dolo', 'Pan', 'Azithral', 'Cetirizine')}
    pg.reload(); pg.wait_for_selector('#importBtn'); pg.wait_for_timeout(1000)
    pg.click('#importBtn'); pg.click('#bulkPhotosBtn'); pg.wait_for_selector('#bulkPhotosDialog[open]')
    ok('Upload photos: big drop area with "Choose the folder"', pg.is_visible('#bulkPhotosDialog [data-drop]') and pg.is_visible('#bulkPhotosDialog [data-pick="dir"]'))
    pg.click('#bulkPhotosDialog details summary')
    with pg.expect_download() as dl: pg.click('#bulkPhotosDialog [data-tpl="all"]')
    dl.value.save_as(f'{TMP}/ptpl.xlsx'); t = openpyxl.load_workbook(f'{TMP}/ptpl.xlsx')
    hdr = [x.value for x in t['Photos'][1]]
    ok('Photo template: every medicine with ID, name, barcode, photos now, file name(s), main, replace', hdr[:7] == ['Medicine ID', 'Medicine name', 'Strength', 'Dosage form', 'Barcode', 'Photos now', 'Photo file name(s)'] and t['Photos'].max_row - 1 == SQL("select count(*)::int n from medicines")[0]['n'] and 'How to fill' in t.sheetnames, hdr)
    # template: Azithral gets az_front.jpg (replace)
    ws = t['Photos']
    for r in ws.iter_rows(min_row=2):
        if r[1].value == 'Azithral': r[6].value = 'az_front.jpg'; r[8].value = 'Yes'
    t.save(f'{TMP}/ptpl_filled.xlsx')
    pg.set_input_files('#bulkPhotosDialog [data-in="tpl"]', f'{TMP}/ptpl_filled.xlsx'); pg.wait_for_timeout(500)
    ok('Filled template read', '1 medicine row' in pg.inner_text('#bulkPhotosDialog [data-tplinfo]'), pg.inner_text('#bulkPhotosDialog [data-tplinfo]'))
    pg.set_input_files('#bulkPhotosDialog [data-in="files"]', [f_dolo, f_dolo2, f_pan, f_x, f_az]); pg.wait_for_timeout(600)
    pg.set_input_files('#bulkPhotosDialog [data-in="zip"]', zpath); pg.wait_for_timeout(1500)
    s_ = pg.inner_text('#bulkPhotosDialog [data-sum]')
    rows = pg.inner_text('#bulkPhotosDialog [data-rows]')
    ok('Matched by name ("Dolo 650", "Dolo 650-2"), barcode, template and inside the ZIP', '5 photo(s) → 4 medicine(s)' in s_ and all(x in rows for x in ['Dolo', 'Pan', 'Azithral', 'Cetirizine']), (s_, rows))
    ok('A photo that matches nothing is shown to choose a medicine', '1 photo(s) not matched' in s_ and pg.locator('#bulkPhotosDialog [data-assign]').count() == 1)
    pg.fill('#bulkPhotosDialog [data-assign]', 'Pan 40 mg · 8901000000017'); pg.locator('#bulkPhotosDialog [data-assign]').dispatch_event('change'); pg.wait_for_timeout(300)
    ok('… after choosing, it joins Pan', '6 photo(s) → 4 medicine(s)' in pg.inner_text('#bulkPhotosDialog [data-sum]'), pg.inner_text('#bulkPhotosDialog [data-sum]'))
    pg.click('#bulkPhotosDialog [data-go]'); pg.wait_for_function("() => /Finished/.test(document.querySelector('#bulkPhotosDialog [data-msg]').textContent)", timeout=30000)
    msg = pg.inner_text('#bulkPhotosDialog [data-msg]')
    ok('Upload finished: 6 of 6', '6 of 6 photo(s) uploaded for 4 medicine(s)' in msg, msg)
    ok('Photos saved: Dolo +2, Pan +2, Cetirizine +1, Azithral replaced by 1', cnt('Dolo') == c0['Dolo'] + 2 and cnt('Pan') == c0['Pan'] + 2 and cnt('Cetirizine') == c0['Cetirizine'] + 1 and cnt('Azithral') == 1, ({n: cnt(n) for n in c0}, c0))
    prim = SQL("select file_name from medicine_images where medicine_id=$1 and is_primary", [mid('Dolo')])
    ok('New photo became the main photo', len(prim) == 1 and prim[0]['file_name'] in ('Dolo 650.jpg', 'Dolo 650-2.jpg'), prim)
    sz = SQL("select size_bytes, mime from medicine_images where file_name='8901000000017.png'")
    ok('Saved as square JPG (like single uploads)', sz and sz[0]['mime'] == 'image/jpeg', sz)
    pg.click('#bulkPhotosDialog [data-close]')

    # ---------------------------------------------------------------- 5 · A4 labels (PDF + Word), filter by dosage form
    SQL("update medicines set need_doctor_sheet = (name in ('Azithral','Pan'))")
    pg.reload(); pg.wait_for_selector('#labelsBtn'); pg.wait_for_timeout(1000)
    pg.evaluate("() => localStorage.removeItem('pp_label_sheet_v1')")
    pg.click('#labelsBtn'); pg.wait_for_selector('#labelSheetDialog[open]'); pg.wait_for_timeout(600)
    forms = pg.locator('#labelSheetDialog [data-formlist] label').all_inner_texts()
    ok('Dosage form filter lists the forms with counts', any(x.startswith('Tablet') for x in forms) and any(x.startswith('Capsule') for x in forms) and any(x.startswith('Syrup') for x in forms), forms)
    ok('Default = the sample model (2 × 7, 99 × 40 mm, 28 pt, capitals)', pg.input_value('#labelSheetDialog [data-o="preset"]') == 'sample' and pg.input_value('#labelSheetDialog [data-o="w"]') == '99' and pg.input_value('#labelSheetDialog [data-o="h"]') == '40' and '2 × 7 = 14' in pg.inner_text('#labelSheetDialog [data-fit]') and pg.input_value('#labelSheetDialog [data-o="font"]') == '28' and pg.is_checked('#labelSheetDialog [data-o="caps"]'))
    prev = pg.locator('#labelSheetDialog .lp-l')
    ok('Preview: doctor-sheet medicines are coloured with white text', pg.locator('#labelSheetDialog .lp-l.rx').count() == 2 and 'rgb(238, 0, 0)' in pg.locator('#labelSheetDialog .lp-l.rx').first.evaluate("e => getComputedStyle(e).backgroundColor") and pg.locator('#labelSheetDialog .lp-l.rx').first.evaluate("e => getComputedStyle(e).color") == 'rgb(255, 255, 255)')
    ok('Only the name (in capitals) on the label', 'PAN 40 MG' in pg.inner_text('#labelSheetDialog [data-sheet]') and 'MRP' not in pg.inner_text('#labelSheetDialog [data-sheet]'))
    # only Tablet
    pg.click('#labelSheetDialog [data-forms="none"]'); pg.locator('#labelSheetDialog [data-formlist] input[value="Tablet"]').check(); pg.wait_for_timeout(400)
    tablets = SQL("select count(*)::int n from medicines where dosage_form='Tablet' and active")[0]['n']
    cnt_txt = pg.inner_text('#labelSheetDialog [data-count]')
    ok('Filter by dosage form: only tablets', cnt_txt.startswith(f'{tablets} label(s)') and 'AZITHRAL' not in pg.inner_text('#labelSheetDialog [data-sheet]'), cnt_txt)
    with pg.expect_download() as dl: pg.click('#labelSheetDialog [data-pdf]')
    dl.value.save_as(f'{TMP}/labels.pdf'); pdf = open(f'{TMP}/labels.pdf', 'rb').read()
    ok('PDF download (A4)', pdf[:4] == b'%PDF' and b'/MediaBox [0 0 595.2' in pdf and dl.value.suggested_filename.endswith('.pdf') and 'Tablet' in dl.value.suggested_filename, dl.value.suggested_filename)
    txt = subprocess.run(['pdftotext', f'{TMP}/labels.pdf', '-'], capture_output=True, text=True).stdout
    ok('… with the tablet names', 'DOLO 650 MG' in txt and 'PAN 40 MG' in txt and 'AZITHRAL' not in txt, txt)
    with pg.expect_download() as dl: pg.click('#labelSheetDialog [data-word]')
    dl.value.save_as(f'{TMP}/labels.docx')
    z = zipfile.ZipFile(f'{TMP}/labels.docx'); docxml = z.read('word/document.xml').decode()
    ok('Word file like the sample: A4, 6 mm margins, 2 columns of 100 mm, rows 40 mm, 28 pt bold', 'w:w="11906" w:h="16838"' in docxml and 'w:left="310"' in docxml and docxml.count('<w:gridCol w:w="5613"/>') == 2 and 'w:insideV w:val="single"' in docxml and 'w:insideH w:val="single"' in docxml and 'w:trHeight w:val="2268" w:hRule="exact"' in docxml and '<w:b/>' in docxml and 'w:val="56"' in docxml, docxml[:400])
    ok('Word: doctor-sheet label red (EE0000) with white text', 'w:fill="EE0000"' in docxml and '<w:color w:val="FFFFFF"/>' in docxml and docxml.count('w:fill="EE0000"') == 1)
    subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', TMP, f'{TMP}/labels.docx'], capture_output=True, timeout=120)
    t2 = subprocess.run(['pdftotext', f'{TMP}/labels.pdf', '-'], capture_output=True, text=True).stdout
    pages = subprocess.run(['pdfinfo', f'{TMP}/labels.pdf'], capture_output=True, text=True).stdout
    ok('The Word file opens (LibreOffice) on one A4 page with the names', 'DOLO 650 MG' in t2 and re.search(r'Pages:\s+1\b', pages) is not None, (t2, pages))
    # all forms, 3 × 10, copies — page count
    pg.click('#labelSheetDialog [data-forms="all"]'); pg.click('#labelSheetDialog [data-tab="look"]'); pg.select_option('#labelSheetDialog [data-o="preset"]', 's66x28'); pg.fill('#labelSheetDialog [data-o="copies"]', '8'); pg.locator('#labelSheetDialog [data-o="copies"]').dispatch_event('change'); pg.wait_for_timeout(400)
    n_act = SQL("select count(*)::int n from medicines where active")[0]['n']
    ok('3 × 10 size, 8 copies → pages counted', pg.inner_text('#labelSheetDialog [data-count]').startswith(f'{n_act * 8} label(s) · {-(-n_act * 8 // 30)} A4 page(s)'), pg.inner_text('#labelSheetDialog [data-count]'))
    with pg.expect_download() as dl: pg.click('#labelSheetDialog [data-word]')
    dl.value.save_as(f'{TMP}/labels30.docx')
    subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', TMP, f'{TMP}/labels30.docx'], capture_output=True, timeout=120)
    pages = subprocess.run(['pdfinfo', f'{TMP}/labels30.pdf'], capture_output=True, text=True).stdout
    ok('Word 3 × 10: 30 labels per A4 page', re.search(rf'Pages:\s+{-(-n_act * 8 // 30)}\b', pages) is not None, pages)
    pg.click('#labelSheetDialog [data-tab="meds"]'); pg.select_option('#labelSheetDialog [data-o="rx"]', 'rx'); pg.click('#labelSheetDialog [data-tab="look"]'); pg.fill('#labelSheetDialog [data-o="copies"]', '1'); pg.locator('#labelSheetDialog [data-o="copies"]').dispatch_event('change'); pg.wait_for_timeout(300)
    ok('Filter: only doctor-sheet medicines', pg.inner_text('#labelSheetDialog [data-count]').startswith('2 label(s)'))
    pg.click('#labelSheetDialog [data-print]'); pg.wait_for_timeout(600)
    ok('Print opens the A4 sheet for printing', pg.locator('iframe').count() >= 1 and 'Background graphics' in pg.inner_text('#labelSheetDialog [data-msg]'))
    # custom size: 80 × 30 mm → 2 × 9 per page, every label bordered with ONE shared line
    pg.click('#labelSheetDialog [data-tab="meds"]'); pg.select_option('#labelSheetDialog [data-o="rx"]', 'all')
    pg.click('#labelSheetDialog [data-tab="look"]'); pg.fill('#labelSheetDialog [data-o="w"]', '80'); pg.fill('#labelSheetDialog [data-o="h"]', '30'); pg.wait_for_timeout(900)
    ok('Custom 80 × 30 mm → 2 × 9 = 18 per A4, preview follows', '2 × 9 = 18' in pg.inner_text('#labelSheetDialog [data-fit]') and pg.input_value('#labelSheetDialog [data-o="preset"]') == 's80x30' and abs(pg.locator('#labelSheetDialog .lp-l').first.evaluate("e => e.getBoundingClientRect().width / e.getBoundingClientRect().height") - 80 / 30) < 0.05, pg.inner_text('#labelSheetDialog [data-fit]'))
    pg.fill('#labelSheetDialog [data-o="w"]', '70'); pg.fill('#labelSheetDialog [data-o="h"]', '25'); pg.wait_for_timeout(900)
    ok('Any size: 70 × 25 mm → 2 × 11 = 22 (custom)', '2 × 11 = 22' in pg.inner_text('#labelSheetDialog [data-fit]') and pg.input_value('#labelSheetDialog [data-o="preset"]') == '', pg.inner_text('#labelSheetDialog [data-fit]'))
    lab = pg.locator('#labelSheetDialog .lp-l')
    b1, b2 = lab.nth(0).bounding_box(), lab.nth(1).bounding_box()
    ok('Labels touch: the line between two labels is shared (one line, not two)', abs((b1['x'] + b1['width']) - b2['x']) < 0.6 and lab.first.evaluate("e => getComputedStyle(e).outlineStyle") == 'solid', (b1, b2))
    pg.fill('#labelSheetDialog [data-o="w"]', '250'); pg.wait_for_timeout(900)
    ok('Too wide for A4 → clear message, no download', 'at most 200 mm' in pg.inner_text('#labelSheetDialog') and pg.is_disabled('#labelSheetDialog [data-pdf]'))
    pg.fill('#labelSheetDialog [data-o="w"]', '80'); pg.fill('#labelSheetDialog [data-o="h"]', '30'); pg.wait_for_timeout(900)
    with pg.expect_download() as dl: pg.click('#labelSheetDialog [data-word]')
    dl.value.save_as(f'{TMP}/l8030.docx'); dx = zipfile.ZipFile(f'{TMP}/l8030.docx').read('word/document.xml').decode()
    ok('Word 80 × 30: columns 80 mm, rows 30 mm, shared single lines', dx.count('<w:gridCol w:w="4535"/>') == 2 and 'w:trHeight w:val="1701" w:hRule="exact"' in dx and 'w:insideV w:val="single"' in dx)
    subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', TMP, f'{TMP}/l8030.docx'], capture_output=True, timeout=120)
    ok('… opens on one page', re.search(r'Pages:\s+1\b', subprocess.run(['pdfinfo', f'{TMP}/l8030.pdf'], capture_output=True, text=True).stdout) is not None)
    with pg.expect_download() as dl: pg.click('#labelSheetDialog [data-pdf]')
    dl.value.save_as(f'{TMP}/l8030p.pdf'); pdf2 = open(f'{TMP}/l8030p.pdf', 'rb').read()
    ok('PDF 80 × 30 with a border round every label', pdf2[:4] == b'%PDF' and len(re.findall(rb' re\s+S', pdf2)) >= 5, len(re.findall(rb' re\s+S', pdf2)))
    pg.click('#labelSheetDialog [data-close]')
    # photos with messy names: guessed matches are marked, ✕ sends a photo back, suggestions pick a medicine
    pg.reload(); pg.wait_for_selector('#photosBtn'); pg.wait_for_timeout(1000)
    fd = os.path.join(TMP, 'folder'); os.makedirs(os.path.join(fd, 'sub'), exist_ok=True)
    Image.new('RGB', (500, 500), (1, 2, 3)).save(os.path.join(fd, 'DOLO-650 TAB.jpeg'))
    Image.new('RGB', (500, 500), (3, 2, 1)).save(os.path.join(fd, 'sub', 'pan40mg strip (2).png'))
    Image.new('RGB', (500, 500), (9, 9, 9)).save(os.path.join(fd, 'IMG_2031.jpg'))
    open(os.path.join(fd, 'notes.txt'), 'w').write('x')
    pg.click('#photosBtn'); pg.wait_for_selector('#bulkPhotosDialog[open]')
    pg.set_input_files('#bulkPhotosDialog [data-in="dir"]', fd); pg.wait_for_timeout(1200)
    s3 = pg.inner_text('#bulkPhotosDialog [data-sum]'); r3 = pg.inner_text('#bulkPhotosDialog [data-rows]')
    ok('Folder (with sub-folder): "DOLO-650 TAB", "pan40mg strip (2)" matched; marked to check', '2 photo(s) → 2 medicine(s)' in s3 and '2 matched from a close name' in s3 and 'Dolo 650 mg' in r3 and 'Pan 40 mg' in r3, (s3, r3))
    ok('"IMG_2031" not matched → pick the medicine; the text file is ignored', '1 photo(s) not matched' in s3 and pg.locator('#bulkPhotosDialog [data-assign]').count() == 1)
    pg.locator('#bulkPhotosDialog tr[data-mid] [data-unassign]').first.click(); pg.wait_for_timeout(300)
    ok('✕ "not this medicine" sends the photo back with suggestions', '2 photo(s) not matched' in pg.inner_text('#bulkPhotosDialog [data-sum]') and pg.locator('#bulkPhotosDialog [data-pickmed]').count() >= 1)
    pg.locator('#bulkPhotosDialog [data-pickmed]').first.click(); pg.wait_for_timeout(300)
    pg.locator('#bulkPhotosDialog [data-skip]').first.click(); pg.wait_for_timeout(300)
    s4 = pg.inner_text('#bulkPhotosDialog [data-sum]')
    ok('One click on a suggestion assigns it; Skip leaves a photo out', '2 photo(s) → 2 medicine(s)' in s4 and '1 skipped' in s4 and 'not matched' not in s4, s4)
    c_d, c_p = cnt('Dolo'), cnt('Pan')
    pg.click('#bulkPhotosDialog [data-go]'); pg.wait_for_function("() => /Finished/.test(document.querySelector('#bulkPhotosDialog [data-msg]').textContent)", timeout=30000)
    ok('Uploaded from the folder', '2 of 2 photo(s)' in pg.inner_text('#bulkPhotosDialog [data-msg]') and cnt('Dolo') + cnt('Pan') == c_d + c_p + 2, pg.inner_text('#bulkPhotosDialog [data-msg]'))
    pg.click('#bulkPhotosDialog [data-close]')
    ok('No page errors', not errs, errs)
    # billing staff can use labels and see the clock
    c2 = ctx(STAFF); s2 = c2.new_page(); e2 = []; s2.on('pageerror', lambda e: e2.append(str(e)))
    s2.goto(BASE + '/medicines.html'); s2.wait_for_selector('#labelsBtn'); s2.wait_for_timeout(800)
    ok('Billing staff: clock + labels + bulk photos available', s2.is_visible('#ppClockTime') and s2.is_visible('#labelsBtn') and s2.locator('#bulkPhotosBtn').count() == 1)
    ok('Billing staff: no page errors', not e2, e2)
    b.close()
print(f'\n{P} passed, {F} failed')

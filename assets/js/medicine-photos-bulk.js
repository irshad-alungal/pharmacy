// v99.2 · Upload medicine photos from a folder on the laptop (Medicines → Upload photos).
// 1. Drop the folder (or choose it / the photos / a ZIP). Sub-folders are read too.
// 2. Each photo is matched to a medicine from its file name — no renaming needed in most cases:
//      exact: "Dolo 650.jpg", barcode "8901234567890.png", Medicine ID, SKU
//      close: "DOLO-650 TAB.jpeg", "dolo650mg strip (2).jpg", "Pan 40 back.webp" (marked "guessed" — check them)
//    Photos that match nothing show the closest medicines as one-click buttons, or type the medicine.
// 3. Upload. Photos are saved square (1200 × 1200 JPG) like single uploads, through register_medicine_image.
// An Excel list (template) can still say which photo belongs to which medicine — optional.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
const stem = n => String(n || '').split('/').pop().replace(/\.[a-z0-9]{2,5}$/i, '');
const IMG_RE = /\.(jpe?g|png|webp|bmp|gif|avif)$/i;
const HEIC_RE = /\.(heic|heif)$/i;
const MAX_PHOTOS = 8;
// words that say what the photo is, not which medicine it is
const STOP = new Set(['tab', 'tabs', 'tablet', 'tablets', 'cap', 'caps', 'capsule', 'capsules', 'syp', 'syr', 'syrup', 'susp', 'suspension', 'inj', 'injection', 'drop', 'drops', 'cream', 'gel', 'oint', 'ointment', 'lotion', 'sachet',
  'mg', 'ml', 'mcg', 'gm', 'g', 'iu', 'w', 'v', 'strip', 'strips', 'box', 'pack', 'packet', 'bottle', 'front', 'back', 'side', 'top', 'bottom', 'label', 'photo', 'photos', 'img', 'image', 'pic', 'picture', 'copy', 'final', 'new', 'edited', 'and', 'the', 'of', 'with']);
// "DOLO-650mg TAB (2)" → ["dolo", "650"]
const tokens = s => String(s ?? '').toLowerCase().normalize('NFKD')
  .replace(/\(\d+\)/g, ' ').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
  .split(/[^a-z0-9.]+/).map(t => t.replace(/^\.+|\.+$/g, '')).filter(t => t && !STOP.has(t));

const CSS = `
.bp-dlg{width:min(1080px,96vw);max-height:94vh;overflow:auto;border:0;border-radius:16px;padding:18px 20px;box-shadow:0 24px 60px rgba(0,0,0,.25);font:14px/1.4 system-ui,Arial,sans-serif;color:#13261b}
.bp-dlg::backdrop{background:rgba(8,20,14,.45)}
.bp-dlg h3{margin:0 0 2px;font-size:19px}.bp-sub{margin:0 0 12px;color:#5b6f63;font-size:13px}
.bp-drop{display:grid;place-items:center;gap:10px;border:2px dashed #9fd7b0;border-radius:14px;padding:20px 14px;text-align:center;background:#f6fbf7;transition:background .15s,border-color .15s}
.bp-drop.over{border-color:#12a01b;background:#e6f6ea}
.bp-drop .bp-big{font-size:16px;font-weight:700;color:#13261b}.bp-drop .bp-big span{font-size:28px;display:block;line-height:1.1}
.bp-drop p{margin:0;color:#5b6f63;font-size:12.5px}
.bp-btns{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}
.bp-btn{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px;border:1px solid #cfe0d6;border-radius:9px;background:#fff;color:#13261b;font:600 13px system-ui,Arial,sans-serif;cursor:pointer}
.bp-btn:hover{background:#eef8f1}.bp-btn.solid{background:#12a01b;border-color:#12a01b;color:#fff}.bp-btn.solid:hover{background:#0e8a16}
.bp-btn.sm{height:28px;padding:0 9px;font-size:12px}
.bp-btn:disabled{opacity:.5;cursor:default}
.bp-tip{margin:10px 0 0;padding:8px 12px;border-radius:10px;background:#f4f8f6;font-size:12.5px;color:#40505f}
.bp-tip b{color:#13261b}
.bp-adv{margin:10px 0 0;border:1px solid #e0e9e3;border-radius:10px;padding:0 12px;background:#fff}
.bp-adv summary{cursor:pointer;padding:9px 0;font-weight:600;font-size:13px;color:#1f7a45}
.bp-adv>div{padding:0 0 10px;font-size:12.5px;color:#5b6f63}
.bp-chip{display:inline-block;margin:6px 4px 0 0;padding:2px 9px;border-radius:99px;background:#e8f6ec;color:#13801b;font-size:12px;font-weight:600}
.bp-opts{display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin:12px 0 8px;padding:8px 12px;border-radius:10px;background:#f4f8f6;font-size:13px}
.bp-opts label{display:inline-flex;align-items:center;gap:6px;cursor:pointer}
.bp-opts input{accent-color:#12a01b}
.bp-sum{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;align-items:center}
.bp-sum span{padding:3px 10px;border-radius:99px;font-size:12.5px;font-weight:600;background:#eef2ef}
.bp-sum .ok{background:#e3f6ea;color:#0f7a3a}.bp-sum .warn{background:#fff2d6;color:#8a5a00}.bp-sum .bad{background:#fde8e8;color:#b42318}
.bp-tabs{display:inline-flex;margin-left:auto;border:1px solid #d6e3db;border-radius:9px;overflow:hidden}
.bp-tabs button{height:30px;padding:0 10px;border:0;background:#fff;font:600 12px system-ui,Arial,sans-serif;color:#40505f;cursor:pointer}.bp-tabs button.on{background:#12a01b;color:#fff}
.bp-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:13px}
.bp-table th{position:sticky;top:0;background:#f3f8f5;text-align:left;font-size:12px;color:#5b6f63;padding:6px 8px;z-index:1}
.bp-table td{border-top:1px solid #e5ede8;padding:6px 8px;vertical-align:middle;overflow:hidden;text-overflow:ellipsis}
.bp-table tr.guess td{background:#fffbef}
.bp-wrap{max-height:46vh;overflow:auto;border:1px solid #e0e9e3;border-radius:10px}
.bp-thumbs{display:flex;flex-wrap:wrap;gap:6px}
.bp-thumbs figure{position:relative;margin:0;width:58px;text-align:center}
.bp-thumbs img{width:58px;height:58px;object-fit:cover;border-radius:7px;border:1px solid #dfe8e2;background:#fff}
.bp-thumbs figcaption{font-size:10px;color:#5b6f63;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bp-thumbs .g{position:absolute;left:2px;top:2px;padding:0 4px;border-radius:4px;background:#f5b400;color:#3b2a00;font-size:9px;font-weight:800}
.bp-thumbs .x{position:absolute;right:-5px;top:-5px;width:18px;height:18px;border:0;border-radius:50%;background:#c0352b;color:#fff;font-size:11px;line-height:18px;cursor:pointer;padding:0}
.bp-act{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11.5px;font-weight:700}
.bp-act.add{background:#e3f6ea;color:#0f7a3a}.bp-act.rep{background:#e6eefc;color:#1f4fb4}.bp-act.err{background:#fde8e8;color:#b42318}.bp-act.done{background:#12a01b;color:#fff}.bp-act.skip{background:#eef2ef;color:#6a7a8c}
.bp-sug{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.bp-sug button{height:26px;padding:0 8px;border:1px solid #cfe0d6;border-radius:7px;background:#fff;font:600 11.5px system-ui,Arial,sans-serif;color:#13261b;cursor:pointer}.bp-sug button:hover{background:#eef8f1}
.bp-table input[list]{width:100%;height:32px;padding:0 8px;border:1px solid #cfd8d3;border-radius:8px;font:13px system-ui,Arial,sans-serif}
.bp-prog{height:8px;border-radius:99px;background:#eef2ef;overflow:hidden;margin:10px 0 4px}.bp-prog i{display:block;height:100%;width:0;background:linear-gradient(90deg,#12a01b,#3ddc84);transition:width .2s}
.bp-msg{margin:6px 0 0;font-size:13px;min-height:18px}.bp-msg.bad{color:#b42318}.bp-msg.ok{color:#0f7a3a}
.bp-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:12px;flex-wrap:wrap;position:sticky;bottom:-18px;background:#fff;padding:8px 0}
@media (max-width:760px){.bp-table .h-sm{display:none}.bp-tabs{margin-left:0}}
`;
function addCss() { if (document.getElementById('bp-css')) return; const s = document.createElement('style'); s.id = 'bp-css'; s.textContent = CSS; document.head.appendChild(s); }

async function squareJpeg(file, mode) {
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1200;
  const ctx = canvas.getContext('2d');
  if (mode === 'fit') {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1200, 1200);
    const k = Math.min(1200 / image.width, 1200 / image.height), w = image.width * k, h = image.height * k;
    ctx.drawImage(image, (1200 - w) / 2, (1200 - h) / 2, w, h);
  } else {
    const side = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 1200, 1200);
  }
  image.close?.();
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.88));
  if (!blob) throw new Error('This picture could not be read.');
  return new File([blob], `${stem(file.name) || 'photo'}.jpg`, { type: 'image/jpeg' });
}
// read a dropped folder (and its sub-folders)
async function filesFromDrop(dt) {
  const items = [...(dt?.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!items.length) return [...(dt?.files || [])];
  const out = [];
  const walk = async entry => {
    if (entry.isFile) { await new Promise(res => entry.file(f => { out.push(f); res(); }, () => res())); return; }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) { const batch = await new Promise(res => reader.readEntries(res, () => res([]))); if (!batch.length) break; for (const e of batch) await walk(e); }
    }
  };
  for (const e of items) await walk(e);
  return out;
}

// Matcher: exact keys (ID, barcode, SKU, name, name + strength) then token matching on the file name.
export function makeMatcher(meds) {
  const label = m => `${m.name}${m.strength && !String(m.name).toLowerCase().includes(String(m.strength).toLowerCase()) ? ` ${m.strength}` : ''}`;
  const exact = new Map();
  const put = (k, m) => { k = norm(k); if (!k) return; if (!exact.has(k)) exact.set(k, m); else if (exact.get(k) !== m) exact.set(k, null); };
  for (const m of meds) { put(m.id, m); put(m.barcode, m); put(m.sku, m); put(m.name, m); put(label(m), m); if (m.strength) put(`${m.name} ${String(m.strength).replace(/[^0-9.]/g, '')}`, m); }
  const mt = meds.map(m => ({ m, t: [...new Set(tokens(label(m)))] })).filter(x => x.t.length);
  return {
    label,
    // → { m, how: 'exact' | 'guess' } or { m: null, sug: [medicine…] }
    match(fileName) {
      const s = stem(fileName);
      for (const k of [s, s.replace(/[\s_-]*(\(\d+\)|[-_ ]\d)$/, ''), s.replace(/[\s_-]+(front|back|side|top|box|strip|label|pack|photo)$/i, '')]) {
        const hit = exact.get(norm(k)); if (hit) return { m: hit, how: 'exact' };
      }
      const ft = new Set(tokens(s));
      if (!ft.size) return { m: null, sug: [] };
      // every word of the medicine (name + strength) is in the file name → the longest such medicine
      let best = [], bestLen = 0;
      for (const x of mt) if (x.t.every(t => ft.has(t))) { if (x.t.length > bestLen) { best = [x.m]; bestLen = x.t.length; } else if (x.t.length === bestLen) best.push(x.m); }
      if (best.length === 1) return { m: best[0], how: 'guess' };
      // the file name has only part of one medicine's words (e.g. "dolo.jpg" when only one Dolo exists)
      const words = [...ft].filter(t => !/^\d{1,2}$/.test(t));
      if (!best.length && words.length) {
        const part = mt.filter(x => words.every(t => x.t.includes(t)));
        if (part.length === 1) return { m: part[0].m, how: 'guess' };
      }
      // suggestions: most words in common
      const score = x => { const a = x.t.filter(t => ft.has(t)).length; return a ? a / (x.t.length + ft.size - a) : 0; };
      const sug = (best.length ? best.map(m => ({ m, s: 1 })) : mt.map(x => ({ m: x.m, s: score(x) })).filter(x => x.s > 0)).sort((a, b) => b.s - a.s).slice(0, 4).map(x => x.m);
      return { m: null, sug };
    }
  };
}

// opts: { sb, branchId, medicines: () => [...], canManage, onDone, friendly }
export function openBulkPhotos(opts) {
  addCss();
  const { sb, branchId } = opts;
  const friendly = opts.friendly || (e => e?.message || String(e));
  const meds = (opts.medicines() || []).filter(m => m && m.id);
  const byId = new Map(meds.map(m => [m.id, m]));
  const M = makeMatcher(meds), label = M.label;
  const st = { unassigned: new Set(), files: [], template: null, mode: 'add', primary: true, square: 'crop', manual: new Map(), skip: new Set(), plan: null, counts: new Map(), busy: false, tab: 'all', heic: 0 };

  const d = document.createElement('dialog'); d.className = 'bp-dlg'; d.id = 'bulkPhotosDialog';
  d.innerHTML = `<h3>Upload medicine photos</h3>
    <p class="bp-sub">Upload the photos you already have on this laptop — all at once. Each photo goes to the medicine whose name (or barcode) is in its file name.</p>
    <div class="bp-drop" data-drop>
      <div class="bp-big"><span>📁</span>Drop your photos folder here</div>
      <div class="bp-btns"><button type="button" class="bp-btn solid" data-pick="dir">📁 Choose the folder</button><button type="button" class="bp-btn" data-pick="files">🖼 Choose photos</button><button type="button" class="bp-btn" data-pick="zip">🗜 ZIP file</button></div>
      <p>JPG, PNG or WEBP · sub-folders are read too · nothing is uploaded until you press Upload</p>
      <div data-fileinfo></div>
    </div>
    <div class="bp-tip"><b>Naming tip:</b> the file name just needs the medicine name (and strength if you have more than one), e.g. <i>Dolo 650.jpg</i>, <i>DOLO-650 TAB.jpeg</i>, <i>dolo650 (2).jpg</i> — or the barcode, e.g. <i>8901234567890.png</i>. Several photos of one medicine are fine. Photos whose names don’t match can be given a medicine below with one click.</div>
    <details class="bp-adv"><summary>Use an Excel list instead (optional)</summary><div>
      Download the list of your medicines, type each photo’s file name in <b>Photo file name(s)</b>, choose the filled list here, then choose the photos.
      <div class="bp-btns" style="justify-content:flex-start;margin-top:6px"><button type="button" class="bp-btn sm" data-tpl="all">⬇ List — all medicines</button><button type="button" class="bp-btn sm" data-tpl="missing">⬇ Only medicines without photos</button><button type="button" class="bp-btn sm" data-pick="tpl">📄 Choose the filled list (.xlsx)</button></div>
      <div data-tplinfo></div></div></details>
    <div class="bp-opts">
      <span><b>If a medicine already has photos:</b></span>
      <label><input type="radio" name="bpMode" value="add" checked> Add the new photos</label>
      <label><input type="radio" name="bpMode" value="replace"> Replace the old photos</label>
      <label><input type="checkbox" data-o="primary" checked> New photo becomes the main photo</label>
      <label title="Photos are saved square (1:1)"><select data-o="square" style="height:30px;border:1px solid #cfd8d3;border-radius:7px"><option value="crop">Square: crop the centre</option><option value="fit">Square: keep the whole photo (white border)</option></select></label>
    </div>
    <div data-sum class="bp-sum"></div>
    <div class="bp-wrap" data-wrap hidden><table class="bp-table"><colgroup><col style="width:34%"><col><col class="h-sm" style="width:90px"><col style="width:118px"></colgroup>
      <thead><tr><th>Medicine</th><th>Photo(s)</th><th class="h-sm">Photos now</th><th>Action</th></tr></thead><tbody data-rows></tbody></table></div>
    <datalist id="bpMeds">${meds.slice(0, 6000).map(m => `<option value="${esc(label(m))}${m.barcode ? ` · ${esc(m.barcode)}` : ''}"></option>`).join('')}</datalist>
    <div class="bp-prog" data-prog hidden><i></i></div>
    <p class="bp-msg" data-msg role="status" aria-live="polite"></p>
    <div class="bp-foot"><button type="button" class="bp-btn" data-close>Close</button><button type="button" class="bp-btn solid" data-go disabled>⬆ Upload photos</button></div>
    <input type="file" data-in="files" accept="image/jpeg,image/png,image/webp,image/*" multiple hidden>
    <input type="file" data-in="dir" webkitdirectory directory multiple hidden>
    <input type="file" data-in="zip" accept=".zip,application/zip" hidden>
    <input type="file" data-in="tpl" accept=".xlsx,.xls" hidden>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s);
  const say = (t, cls = '') => { q('[data-msg]').textContent = t; q('[data-msg]').className = `bp-msg ${cls}`; };
  d.addEventListener('close', () => { for (const f of st.files) if (f.url) URL.revokeObjectURL(f.url); d.remove(); });

  (async () => {   // photos each medicine has now
    const out = [];
    for (let k = 0; k < 30; k++) { const { data, error } = await sb.from('medicine_images').select('medicine_id').eq('branch_id', branchId).range(k * 1000, k * 1000 + 999); if (error || !data) break; out.push(...data); if (data.length < 1000) break; }
    for (const r of out) st.counts.set(r.medicine_id, (st.counts.get(r.medicine_id) || 0) + 1);
    if (st.plan) render();
  })();

  async function template(which) {
    if (!window.XLSX) return say('Excel support could not load. Refresh the page and try again.', 'bad');
    const H = ['Medicine ID', 'Medicine name', 'Strength', 'Dosage form', 'Barcode', 'Photos now', 'Photo file name(s)', 'Main photo (Yes/No)', 'Replace old photos (Yes/No)'];
    const rows = meds.filter(m => which === 'all' || !(st.counts.get(m.id) > 0)).sort((a, b) => label(a).localeCompare(label(b)))
      .map(m => ({ 'Medicine ID': m.id, 'Medicine name': m.name, Strength: m.strength || '', 'Dosage form': m.dosage_form || '', Barcode: m.barcode || '', 'Photos now': st.counts.get(m.id) || 0, 'Photo file name(s)': '', 'Main photo (Yes/No)': '', 'Replace old photos (Yes/No)': '' }));
    const ws = XLSX.utils.json_to_sheet(rows, { header: H });
    ws['!cols'] = [{ wch: 38 }, { wch: 30 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 11 }, { wch: 36 }, { wch: 18 }, { wch: 24 }];
    ws['!autofilter'] = { ref: `A1:I${rows.length + 1}` };
    const help = XLSX.utils.aoa_to_sheet([
      ['How to fill the photo list'], [''],
      ['Photo file name(s)', 'The name of the photo file for this medicine, e.g. dolo650.jpg. Several photos: separate with a comma — front.jpg, back.jpg. The extension may be left out.'],
      ['Main photo (Yes/No)', 'Yes (or empty) = the first photo of the row becomes the main photo. No = keep the current main photo.'],
      ['Replace old photos (Yes/No)', 'Yes = the old photos are deleted and only the new ones are kept. No = add (empty = the choice in the upload window).'],
      ['Medicine ID', 'Do not change it. Rows with no photo file name are ignored.'],
      ['Photos', 'JPG, PNG or WEBP. Saved square (1200 × 1200). Up to 8 photos per medicine.'],
      ['Without this list', 'Just name each photo after the medicine (or its barcode) and drop the folder in the upload window.']]);
    help['!cols'] = [{ wch: 28 }, { wch: 110 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Photos'); XLSX.utils.book_append_sheet(wb, help, 'How to fill');
    XLSX.writeFile(wb, which === 'all' ? 'PALLIKKAL_Medicine_Photos_Template.xlsx' : 'PALLIKKAL_Medicine_Photos_Template_missing.xlsx');
    say(`List downloaded: ${rows.length} medicine(s).`, 'ok');
  }
  async function readTemplate(file) {
    if (!window.XLSX) return say('Excel support could not load. Refresh the page and try again.', 'bad');
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets['Photos'] || wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
      const rows = [], bad = [];
      raw.forEach((r0, i) => {
        const r = {}; for (const [k, v] of Object.entries(r0)) r[String(k).trim().toLowerCase()] = String(v ?? '').trim();
        const files = (r['photo file name(s)'] || r['photo file name'] || r['photo'] || r['photos'] || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
        if (!files.length) return;
        const m = byId.get(r['medicine id']) || M.match(r['barcode'] || '').m || M.match(`${r['medicine name']} ${r['strength'] || ''}`).m;
        if (!m) { bad.push(`row ${i + 2} (${r['medicine name'] || r['medicine id'] || '?'})`); return; }
        const yn = v => /^(y|yes|true|1)$/i.test(v) ? true : /^(n|no|false|0)$/i.test(v) ? false : null;
        rows.push({ m, files, primary: yn(r['main photo (yes/no)']), replace: yn(r['replace old photos (yes/no)']), row: i + 2 });
      });
      st.template = { name: file.name, rows, bad };
      q('[data-tplinfo]').innerHTML = `<span class="bp-chip">📄 ${esc(file.name)} · ${rows.length} medicine row(s) with photos</span>${bad.length ? `<span class="bp-chip" style="background:#fde8e8;color:#b42318">${bad.length} row(s) with an unknown medicine</span>` : ''}`;
      plan();
    } catch (e) { say(`The list could not be read: ${friendly(e)}`, 'bad'); }
  }
  async function addFiles(list) {
    const imgs = []; let heic = 0, other = 0;
    for (const f of list) {
      if (/\.zip$/i.test(f.name) || f.type === 'application/zip') {
        say('Opening the ZIP file…');
        try {
          const JSZip = window.JSZip || (await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm')).default;
          const zip = await JSZip.loadAsync(f);
          for (const e of Object.values(zip.files)) {
            if (e.dir || /(^|\/)(__MACOSX|\.)/.test(e.name)) continue;
            if (HEIC_RE.test(e.name)) { heic++; continue; }
            if (!IMG_RE.test(e.name)) continue;
            const blob = await e.async('blob'), name = e.name.split('/').pop();
            imgs.push(new File([blob], name, { type: /png$/i.test(name) ? 'image/png' : /webp$/i.test(name) ? 'image/webp' : 'image/jpeg' }));
          }
        } catch (e) { say(`The ZIP file could not be opened: ${friendly(e)}`, 'bad'); }
      } else if (HEIC_RE.test(f.name)) heic++;
      else if (IMG_RE.test(f.name) || /^image\//.test(f.type)) imgs.push(f);
      else other++;
    }
    const have = new Set(st.files.map(x => `${x.file.name}|${x.file.size}`));
    let added = 0;
    for (const f of imgs) { if (have.has(`${f.name}|${f.size}`)) continue; st.files.push({ file: f, url: URL.createObjectURL(f) }); added++; }
    st.heic += heic;
    q('[data-fileinfo]').innerHTML = st.files.length ? `<span class="bp-chip">🖼 ${st.files.length} photo(s) ready</span> <button type="button" class="bp-btn sm" data-clear>Clear</button>` : '';
    say([added ? '' : 'No JPG / PNG / WEBP photos found in what was chosen.', heic ? `${heic} iPhone HEIC photo(s) skipped — save them as JPG first (on iPhone: Settings → Camera → Formats → Most Compatible).` : '', other ? `${other} other file(s) ignored.` : ''].filter(Boolean).join(' '), added ? '' : 'bad');
    plan();
  }
  function plan() {
    const groups = new Map(), unmatched = [], missing = [];
    const add = (m, f, o = {}) => { const g = groups.get(m.id) || { m, files: [], primary: null, replace: null }; if (!g.files.includes(f)) g.files.push(f); if (o.primary != null) g.primary = o.primary; if (o.replace != null) g.replace = o.replace; groups.set(m.id, g); };
    const byFile = new Map(); for (const f of st.files) { byFile.set(f.file.name.toLowerCase(), f); byFile.set(norm(stem(f.file.name)), f); }
    const used = new Set();
    if (st.template) for (const r of st.template.rows) for (const fn of r.files) {
      const f = byFile.get(fn.toLowerCase()) || byFile.get(norm(stem(fn)));
      if (f) { f.how = 'list'; add(r.m, f, r); used.add(f); } else missing.push(`${fn} (${label(r.m)})`);
    }
    for (const f of st.files) {
      if (used.has(f) || st.skip.has(f.file.name)) continue;
      const man = st.manual.get(f.file.name);
      if (man) { f.how = 'manual'; add(byId.get(man), f); continue; }
      const r = M.match(f.file.name);
      if (r.m && !st.unassigned.has(f.file.name)) { f.how = r.how; add(r.m, f); }
      else { f.how = ''; f.sug = r.m ? [r.m, ...(r.sug || []).filter(x => x !== r.m)].slice(0, 4) : r.sug; unmatched.push(f); }   // ✕ "not this medicine" → pick again
    }
    st.plan = { groups: [...groups.values()].sort((a, b) => label(a.m).localeCompare(label(b.m))), unmatched, missing };
    render();
  }
  function render() {
    const P = st.plan; if (!P) return;
    const n = P.groups.reduce((a, g) => a + g.files.length, 0);
    const guessed = P.groups.filter(g => g.files.some(f => f.how === 'guess'));
    const tooMany = g => { const rep = g.replace ?? st.mode === 'replace'; return (rep ? 0 : (st.counts.get(g.m.id) || 0)) + g.files.length > MAX_PHOTOS; };
    q('[data-sum]').innerHTML = `<span class="ok">${n} photo(s) → ${P.groups.length} medicine(s)</span>${guessed.length ? `<span class="warn">${guessed.length} matched from a close name — please check (yellow)</span>` : ''}${P.unmatched.length ? `<span class="bad">${P.unmatched.length} photo(s) not matched — pick the medicine</span>` : ''}${st.skip.size ? `<span>${st.skip.size} skipped</span>` : ''}${P.missing.length ? `<span class="bad" title="${esc(P.missing.join('\n'))}">${P.missing.length} name(s) in the list not among the photos</span>` : ''}${P.groups.some(tooMany) ? `<span class="bad">Some medicines would pass ${MAX_PHOTOS} photos — choose “Replace”</span>` : ''}
      ${st.files.length ? `<span class="bp-tabs" role="group" aria-label="Show"><button type="button" data-tab="all" class="${st.tab === 'all' ? 'on' : ''}">All</button><button type="button" data-tab="check" class="${st.tab === 'check' ? 'on' : ''}">To check (${P.unmatched.length + guessed.length})</button></span>` : ''}`;
    const fig = (f, x = true) => `<figure><img src="${f.url}" alt="" loading="lazy">${f.how === 'guess' ? '<span class="g" title="Matched from a close name — check">?</span>' : ''}${x ? `<button type="button" class="x" data-unassign="${esc(f.file.name)}" title="Not this medicine">✕</button>` : ''}<figcaption title="${esc(f.file.name)}">${esc(f.file.name)}</figcaption></figure>`;
    const rows = [];
    for (const f of P.unmatched) rows.push(`<tr data-un="${esc(f.file.name)}"><td><input list="bpMeds" placeholder="Type the medicine…" aria-label="Medicine for ${esc(f.file.name)}" data-assign="${esc(f.file.name)}">${f.sug?.length ? `<div class="bp-sug">${f.sug.map(m => `<button type="button" data-pickmed="${m.id}" data-file="${esc(f.file.name)}">${esc(label(m))}</button>`).join('')}</div>` : ''}</td><td><div class="bp-thumbs">${fig(f, false)}</div></td><td class="h-sm">—</td><td><span class="bp-act err">Pick medicine</span> <button type="button" class="bp-btn sm" data-skip="${esc(f.file.name)}" title="Do not upload this photo">Skip</button></td></tr>`);
    for (const g of P.groups) {
      const isGuess = g.files.some(f => f.how === 'guess');
      if (st.tab === 'check' && !isGuess) continue;
      const rep = g.replace ?? st.mode === 'replace', now = st.counts.get(g.m.id) || 0;
      rows.push(`<tr data-mid="${g.m.id}" class="${isGuess ? 'guess' : ''}"><td><b>${esc(label(g.m))}</b><br><small style="color:#5b6f63">${esc([g.m.dosage_form, g.m.barcode].filter(Boolean).join(' · '))}${isGuess ? ' · <b style="color:#8a5a00">matched from a close name</b>' : ''}</small></td><td><div class="bp-thumbs">${g.files.map(f => fig(f)).join('')}</div></td><td class="h-sm">${now}</td><td data-state><span class="bp-act ${tooMany(g) ? 'err' : rep && now ? 'rep' : 'add'}">${tooMany(g) ? `More than ${MAX_PHOTOS}` : rep && now ? `Replace ${now}` : 'Add'}</span></td></tr>`);
    }
    q('[data-rows]').innerHTML = rows.join('') || `<tr><td colspan="4" style="text-align:center;color:#6a7a8c;padding:18px">${st.files.length ? 'Nothing to check — all photos matched exactly.' : 'Drop the folder or choose photos to see which medicine each one goes to.'}</td></tr>`;
    q('[data-wrap]').hidden = !st.files.length && !st.template;
    q('[data-go]').disabled = st.busy || !P.groups.length;
    q('[data-go]').textContent = `⬆ Upload ${n} photo(s)`;
  }
  async function uploadGroup(g, step, fails) {
    const row = () => q(`tr[data-mid="${g.m.id}"] [data-state]`);
    const rep = g.replace ?? st.mode === 'replace', makePrimary = g.primary ?? st.primary;
    let firstId = null, okN = 0;
    try {
      if (rep && (st.counts.get(g.m.id) || 0) > 0) {
        const { data: old } = await sb.from('medicine_images').select('id').eq('branch_id', branchId).eq('medicine_id', g.m.id);
        for (const o of old || []) { const { data: path, error } = await sb.rpc('delete_medicine_image', { p_image: o.id }); if (error) throw error; if (path) await sb.storage.from('medicine-images').remove([path]); }
        st.counts.set(g.m.id, 0);
      }
      for (const f of g.files) {
        try {
          const jpg = await squareJpeg(f.file, st.square);
          const path = `${g.m.id}/${crypto.randomUUID()}.jpg`;
          const { error: upErr } = await sb.storage.from('medicine-images').upload(path, jpg, { contentType: 'image/jpeg', upsert: false });
          if (upErr) throw upErr;
          const { data: id, error: regErr } = await sb.rpc('register_medicine_image', { p_medicine: g.m.id, p_path: path, p_name: f.file.name, p_mime: 'image/jpeg', p_size: jpg.size });
          if (regErr) { await sb.storage.from('medicine-images').remove([path]); throw regErr; }
          if (!firstId) firstId = id;
          okN++; st.counts.set(g.m.id, (st.counts.get(g.m.id) || 0) + 1);
        } catch (e) { fails.push(`${f.file.name} → ${label(g.m)}: ${friendly(e)}`); }
        step();
      }
      if (firstId && makePrimary) { const { error } = await sb.rpc('set_primary_image', { p_image: firstId }); if (error) fails.push(`${label(g.m)}: main photo not set — ${friendly(error)}`); }
    } catch (e) { fails.push(`${label(g.m)}: ${friendly(e)}`); }
    const r = row(); if (r) r.innerHTML = firstId ? '<span class="bp-act done">✓ Uploaded</span>' : '<span class="bp-act err">Failed</span>';
    return okN;
  }
  async function upload() {
    const P = st.plan; if (!P?.groups.length || st.busy) return;
    if (!opts.canManage) return say('Your role cannot change medicine photos.', 'bad');
    st.busy = true; q('[data-go]').disabled = true; q('[data-prog]').hidden = false;
    if (st.tab !== 'all') { st.tab = 'all'; render(); q('[data-go]').disabled = true; }
    const total = P.groups.reduce((a, g) => a + g.files.length, 0); let done = 0, ok = 0; const fails = [];
    const step = () => { done++; q('[data-prog] i').style.width = `${Math.round(done / total * 100)}%`; say(`Uploading… ${done} of ${total} photo(s)`); };
    // three medicines at a time
    const queue = [...P.groups];
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => { while (queue.length) { const n = await uploadGroup(queue.shift(), step, fails); ok += n; } }));
    st.busy = false;
    say(`Finished: ${ok} of ${total} photo(s) uploaded for ${P.groups.length} medicine(s).${fails.length ? ` ${fails.length} problem(s): ${fails.slice(0, 6).join(' · ')}${fails.length > 6 ? ' …' : ''}` : ''}`, fails.length ? 'bad' : 'ok');
    q('[data-go]').disabled = true;
    opts.onDone?.({ ok, total, fails });
  }
  d.addEventListener('click', e => {
    const t = e.target.closest('[data-tpl]'); if (t) return template(t.dataset.tpl);
    const p = e.target.closest('[data-pick]'); if (p) return q(`[data-in="${p.dataset.pick}"]`).click();
    if (e.target.closest('[data-clear]')) { for (const f of st.files) URL.revokeObjectURL(f.url); st.files = []; st.manual.clear(); st.skip.clear(); q('[data-fileinfo]').innerHTML = ''; return plan(); }
    const pm = e.target.closest('[data-pickmed]'); if (pm) { st.manual.set(pm.dataset.file, pm.dataset.pickmed); st.unassigned.delete(pm.dataset.file); return plan(); }
    const sk = e.target.closest('[data-skip]'); if (sk) { st.skip.add(sk.dataset.skip); return plan(); }
    const un = e.target.closest('[data-unassign]'); if (un) { st.manual.delete(un.dataset.unassign); st.unassigned.add(un.dataset.unassign); return plan(); }
    const tb = e.target.closest('[data-tab]'); if (tb) { st.tab = tb.dataset.tab; return render(); }
    if (e.target.closest('[data-go]')) return upload();
    if (e.target.closest('[data-close]')) d.close();
  });
  d.addEventListener('change', e => {
    const inp = e.target.closest('[data-in]');
    if (inp) { const fs = [...(inp.files || [])]; inp.value = ''; if (inp.dataset.in === 'tpl') { if (fs[0]) readTemplate(fs[0]); } else addFiles(fs); return; }
    if (e.target.name === 'bpMode') { st.mode = e.target.value; return render(); }
    if (e.target.dataset.o === 'primary') st.primary = e.target.checked;
    if (e.target.dataset.o === 'square') st.square = e.target.value;
    const a = e.target.closest('[data-assign]');
    if (a) {
      const v = a.value.split(' · ')[0].trim();
      const m = meds.find(x => label(x).toLowerCase() === v.toLowerCase()) || M.match(v).m;
      if (m) { st.manual.set(a.dataset.assign, m.id); st.unassigned.delete(a.dataset.assign); plan(); } else a.setCustomValidity('Choose a medicine from the list');
    }
  });
  const drop = q('[data-drop]');
  ['dragenter', 'dragover'].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  d.addEventListener('dragleave', e => { if (!d.contains(e.relatedTarget)) drop.classList.remove('over'); });
  d.addEventListener('drop', async e => { e.preventDefault(); drop.classList.remove('over'); say('Reading the folder…'); addFiles(await filesFromDrop(e.dataTransfer)); });
  d.showModal();
  plan();
  return d;
}

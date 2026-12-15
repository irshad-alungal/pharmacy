// v99 · Medicine name labels on A4 sheets — PDF, Word (.docx) or print.
// Default = the shop's sample (LEBAL_MODEL.docx): A4, 6 mm margins, 2 × 7 labels of 100 × 40 mm, the medicine name
// in bold capitals, centred, 28 pt (smaller only when a long name would not fit). Medicines that need a doctor's
// sheet get a coloured label (red #EE0000) with white text. Filter by dosage form (and more) before downloading.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const xml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// Label size presets (mm). The sheet layout is worked out from the width and height: as many labels as fit on A4
// (210 × 297 mm, at least 5 mm margin), centred. Any width / height can be typed (e.g. 80 × 30 mm).
export const LABEL_SIZES = {
  sample: { name: 'Sample model — 99 × 40 mm (2 × 7)', w: 99, h: 40 },
  s99x34: { name: '99 × 34 mm (2 × 8)', w: 99, h: 34 },
  s80x30: { name: '80 × 30 mm (2 × 9)', w: 80, h: 30 },
  s66x35: { name: '66 × 35 mm (3 × 8)', w: 66, h: 35 },
  s66x28: { name: '66 × 28 mm (3 × 10)', w: 66, h: 28 },
  s49x23: { name: '49.5 × 23 mm (4 × 12)', w: 49.5, h: 23 },
  s39x21: { name: '39.6 × 21 mm (5 × 13) — small', w: 39.6, h: 21 }
};
export const PAGE = { w: 210, h: 297, margin: 5 };
export function layoutFor(w, h) {
  w = Math.round(Number(w) * 10) / 10; h = Math.round(Number(h) * 10) / 10;
  const maxW = PAGE.w - 2 * PAGE.margin, maxH = PAGE.h - 2 * PAGE.margin;
  if (!(w >= 15) || !(h >= 8)) return { error: 'Labels must be at least 15 mm wide and 8 mm high.' };
  if (w > maxW || h > maxH) return { error: `A label can be at most ${maxW} mm wide and ${maxH} mm high on A4.` };
  const cols = Math.floor(maxW / w + 1e-9), rows = Math.floor(maxH / h + 1e-9);
  // default text size follows the height (sample: 40 mm → 28 pt), not more than the width allows
  const font = Math.max(8, Math.min(36, Math.round(h * 0.7), Math.round(w * 0.42)));
  return { w, h, cols, rows, mx: Math.round((PAGE.w - cols * w) / 2 * 100) / 100, my: Math.round((PAGE.h - rows * h) / 2 * 100) / 100, font, per: cols * rows };
}
const PT_PER_MM = 72 / 25.4;
const TWIP_PER_MM = 1440 / 25.4;

// ---------------------------------------------------------------- text fitting (bold, centred, max 2 lines)
let measureCtx = null;
function measure(text, pt) {
  measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
  measureCtx.font = `bold ${pt}px Calibri, Carlito, Arial, Helvetica, sans-serif`;
  return measureCtx.measureText(text).width;          // in "pt" units because font size is given in the same unit
}
// returns { size, lines } so that the name fits the label (padding 3 mm each side)
export function fitName(text, wMm, hMm, maxPt, measureFn = measure) {
  const avail = (wMm - 6) * PT_PER_MM, availH = (hMm - 3) * PT_PER_MM;
  const step = pt => Math.round((pt - 0.5) * 2) / 2;
  // 1) one line, shrinking up to ~70 % of the chosen size
  for (let pt = maxPt; pt >= maxPt * 0.7; pt = step(pt)) if (measureFn(text, pt) <= avail) return { size: pt, lines: [text] };
  // 2) two lines (break at the space that gives the most even lines)
  const words = text.split(/\s+/);
  if (words.length > 1) {
    for (let pt = maxPt; pt >= Math.max(7, maxPt * 0.5); pt = step(pt)) {
      if (pt * 2.3 > availH) continue;
      let best = null;
      for (let i = 1; i < words.length; i++) { const a = words.slice(0, i).join(' '), b = words.slice(i).join(' '); const w = Math.max(measureFn(a, pt), measureFn(b, pt)); if (!best || w < best.w) best = { w, lines: [a, b] }; }
      if (best && best.w <= avail) return { size: pt, lines: best.lines };
    }
  }
  // 3) one line, as small as needed
  for (let pt = maxPt * 0.7; pt >= 6; pt = step(pt)) if (measureFn(text, pt) <= avail) return { size: pt, lines: [text] };
  return { size: 6, lines: [text] };
}

// ---------------------------------------------------------------- tiny ZIP writer (stored, no compression) for .docx
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
export function zipStore(files) {          // files: [{ name, data: string | Uint8Array }]
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const d = new Date(), dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dosT, true); h.setUint16(12, dosD, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true); c.setUint16(12, dosT, true); c.setUint16(14, dosD, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cSize = central.reduce((a, p) => a + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// ---------------------------------------------------------------- Word (.docx) — like the sample: one table, fixed row height
export function labelsDocx(labels, o) {
  const S = o.size, cellW = Math.round(S.w * TWIP_PER_MM), rowH = Math.round(S.h * TWIP_PER_MM);
  const mx = Math.round(S.mx * TWIP_PER_MM), my = Math.round(S.my * TWIP_PER_MM);
  const fill = String(o.color || '#EE0000').replace('#', '').toUpperCase();
  const cell = l => {
    if (!l) return `<w:tc><w:tcPr><w:tcW w:w="${cellW}" w:type="dxa"/><w:tcBorders><w:top w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p></w:tc>`;
    const f = l.fit, sz = Math.round(f.size * 2), red = l.rx;
    const rpr = `<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:b/><w:bCs/>${red ? '<w:color w:val="FFFFFF"/>' : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
    return `<w:tc><w:tcPr><w:tcW w:w="${cellW}" w:type="dxa"/>${red ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>`
      + `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>${rpr}</w:pPr>`
      + f.lines.map((t, i) => `${i ? `<w:r>${rpr}<w:br/></w:r>` : ''}<w:r>${rpr}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>`).join('') + '</w:p></w:tc>';
  };
  // one table per group of labels; a page break between groups ("new page for each dosage form")
  const per = S.cols * S.rows, pages = [];
  for (let i = 0; i < labels.length; i += per) pages.push(labels.slice(i, i + per));
  const groups = []; let cur = [];
  for (const pg of pages) { const real = pg.filter(Boolean); cur.push(...real); if (real.length < pg.length || !real.length) { if (cur.length) groups.push(cur); cur = []; } }
  if (cur.length) groups.push(cur);
  // every label has a border; neighbours share ONE line (Word draws one line between two cells)
  const b = n => `<w:${n} w:val="single" w:sz="6" w:space="0" w:color="555555"/>`;
  const table = list => {
    const rows = [];
    for (let i = 0; i < list.length; i += S.cols) rows.push(`<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${rowH}" w:hRule="exact"/></w:trPr>${Array.from({ length: S.cols }, (_, k) => cell(list[i + k])).join('')}</w:tr>`);
    return `<w:tbl><w:tblPr><w:tblW w:w="${cellW * S.cols}" w:type="dxa"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/><w:tblBorders>${b('top')}${b('left')}${b('bottom')}${b('right')}${b('insideH')}${b('insideV')}</w:tblBorders><w:tblCellMar><w:left w:w="57" w:type="dxa"/><w:right w:w="57" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0"/></w:tblPr>
<w:tblGrid>${Array.from({ length: S.cols }, () => `<w:gridCol w:w="${cellW}"/>`).join('')}</w:tblGrid>
${rows.join('\n')}
</w:tbl>`;
  };
  const tiny = '<w:pPr><w:spacing w:before="0" w:after="0" w:line="14" w:lineRule="exact"/></w:pPr>';
  const body = groups.map((g, i) => table(g) + (i < groups.length - 1 ? `<w:p>${tiny}<w:r><w:br w:type="page"/></w:r></w:p>` : `<w:p>${tiny}</w:p>`)).join('\n') || `<w:p>${tiny}</w:p>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>
${body}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${my}" w:right="${Math.max(0, mx - 30)}" w:bottom="${Math.max(0, my - 57)}" w:left="${Math.max(0, mx - 30)}" w:header="0" w:footer="0" w:gutter="0"/><w:cols w:space="708"/></w:sectPr>
</w:body></w:document>`;
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'word/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-IN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>' },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Medicine labels</dc:title><dc:creator>PALLIKKAL PHARMACY</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>` },
    { name: 'word/document.xml', data: doc }
  ];
  return zipStore(files);
}

// ---------------------------------------------------------------- PDF (jsPDF)
export function labelsPdf(JsPDF, labels, o) {
  const S = o.size, doc = new JsPDF({ unit: 'mm', format: 'a4' }), per = S.cols * S.rows;
  const rgb = h => { const m = String(h || '#EE0000').replace('#', ''); return [0, 2, 4].map(i => parseInt(m.slice(i, i + 2), 16)); };
  const fill = rgb(o.color), x0 = S.mx, y0 = S.my;
  const width = (t, pt) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(pt); return doc.getTextWidth(t) * PT_PER_MM; };
  for (let p = 0; p * per < Math.max(1, labels.length); p++) {
    if (p) doc.addPage();
    const page = labels.slice(p * per, (p + 1) * per);
    const at = k => ({ x: x0 + (k % S.cols) * S.w, y: y0 + Math.floor(k / S.cols) * S.h });
    page.forEach((l, k) => {
      if (!l) return;
      const { x, y } = at(k);
      if (l.rx) { doc.setFillColor(...fill); doc.rect(x, y, S.w, S.h, 'F'); }
      const f = fitName(l.text, S.w, S.h, o.font, width);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(f.size); doc.setTextColor(...(l.rx ? [255, 255, 255] : [0, 0, 0]));
      const lh = f.size / PT_PER_MM * 1.12, top = y + S.h / 2 - (f.lines.length - 1) * lh / 2;
      f.lines.forEach((t, i) => doc.text(t, x + S.w / 2, top + i * lh, { align: 'center', baseline: 'middle' }));
    });
    // a border round every label: neighbours share the same single line
    doc.setDrawColor(85); doc.setLineWidth(0.25);
    page.forEach((l, k) => { if (l) { const { x, y } = at(k); doc.rect(x, y, S.w, S.h); } });
  }
  doc.setTextColor(0, 0, 0);
  return doc;
}

// ---------------------------------------------------------------- HTML (preview + print), same geometry in mm
export function labelsHtml(labels, o, { pages = Infinity } = {}) {
  const S = o.size, per = S.cols * S.rows, out = [];
  for (let p = 0; p * per < Math.max(1, labels.length) && p < pages; p++) {
    const page = labels.slice(p * per, (p + 1) * per);
    out.push(`<section class="lp-page"><div class="lp-grid" style="grid-template-columns:repeat(${S.cols},${S.w}mm);grid-auto-rows:${S.h}mm;margin:${S.my}mm 0 0 ${S.mx}mm;width:${S.cols * S.w}mm">${page.map(l => {
      if (!l) return '<div class="lp-e"></div>';
      const f = l.fit;
      return `<div class="lp-l${l.rx ? ' rx' : ''}" style="${l.rx ? `background:${esc(o.color)};` : ''}font-size:${f.size}pt">${f.lines.map(esc).join('<br>')}</div>`;
    }).join('')}</div></section>`);
  }
  return out.join('');
}
export const LABEL_PRINT_CSS = `@page{size:A4;margin:0}html,body{margin:0;padding:0}
.lp-page{width:210mm;height:297mm;box-sizing:border-box;page-break-after:always;break-after:page;overflow:hidden;background:#fff}
.lp-page:last-child{page-break-after:auto;break-after:auto}
.lp-grid{display:grid;box-sizing:border-box;position:relative}
.lp-l{outline:.25mm solid #555;outline-offset:-.125mm}
.lp-e{background:#fff}
.lp-l{display:flex;align-items:center;justify-content:center;text-align:center;padding:0 3mm;box-sizing:border-box;font-family:Calibri,Carlito,Arial,Helvetica,sans-serif;font-weight:700;line-height:1.12;color:#000;overflow:hidden;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lp-l.rx{color:#fff}`;

// ---------------------------------------------------------------- the dialog
const CSS = `
.lb-dlg{width:min(1120px,96vw);max-height:94vh;overflow:hidden;border:0;border-radius:16px;padding:0;box-shadow:0 24px 60px rgba(0,0,0,.25);font:14px/1.4 system-ui,Arial,sans-serif;color:#13261b}
.lb-dlg::backdrop{background:rgba(8,20,14,.45)}
.lb-in{display:grid;grid-template-columns:360px minmax(0,1fr);max-height:94vh}
.lb-side{padding:16px 18px;overflow-y:auto;border-right:1px solid #e3ebe6;max-height:94vh}
.lb-side h3{margin:0 0 2px;font-size:19px}.lb-side>p{margin:0 0 12px;color:#5b6f63;font-size:12.5px}
.lb-f{margin:0 0 12px}.lb-f>b{display:block;font-size:11.5px;letter-spacing:.06em;text-transform:uppercase;color:#1f7a45;margin-bottom:5px}
.lb-forms{display:flex;flex-wrap:wrap;gap:5px;max-height:150px;overflow-y:auto;padding:2px}
.lb-forms label{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border:1px solid #d6e3db;border-radius:99px;font-size:12.5px;cursor:pointer;background:#fff;user-select:none}
.lb-forms input{accent-color:#12a01b;margin:0}
.lb-forms label:has(input:checked){background:#e8f6ec;border-color:#9fd7b0}
.lb-forms small{color:#6a7a8c}
.lb-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.lb-f select,.lb-f input[type=search],.lb-f input[type=number]{height:34px;padding:0 8px;border:1px solid #cfd8d3;border-radius:8px;font:13px system-ui,Arial,sans-serif;background:#fff;color:#13261b;min-width:0}
.lb-f select{width:100%}.lb-f input[type=search]{width:100%}
.lb-chk{display:flex;align-items:center;gap:7px;font-size:13px;margin:4px 0;cursor:pointer}.lb-chk input{accent-color:#12a01b}
.lb-size{gap:10px}.lb-size label{display:inline-flex;align-items:center;gap:5px;font-size:13px}.lb-size input{width:74px!important}
.lb-fit{margin-top:6px;padding:6px 9px;border-radius:8px;background:#f1faf2;font-size:12.5px;color:#24382c}.lb-fit .bad{color:#b42318;font-weight:600}
.lb-color{display:flex;align-items:center;gap:8px;font-size:13px}.lb-color input{width:42px;height:30px;padding:0;border:1px solid #cfd8d3;border-radius:6px;background:#fff}
.lb-sw{display:inline-grid;place-items:center;min-width:120px;height:28px;border-radius:6px;font-weight:800;font-size:12px}
.lb-link{border:0;background:none;color:#12801b;font:600 12px system-ui,Arial,sans-serif;cursor:pointer;padding:0}
.lb-main{display:flex;flex-direction:column;min-width:0;max-height:94vh}
.lb-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid #e3ebe6}
.lb-count{font-weight:700}.lb-count small{display:block;font-weight:500;color:#5b6f63;font-size:12px}
.lb-acts{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
.lb-btn{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 13px;border:1px solid #cfe0d6;border-radius:9px;background:#fff;color:#13261b;font:600 13px system-ui,Arial,sans-serif;cursor:pointer}
.lb-btn:hover{background:#eef8f1}.lb-btn.solid{background:#12a01b;border-color:#12a01b;color:#fff}.lb-btn.solid:hover{background:#0e8a16}.lb-btn:disabled{opacity:.5;cursor:default}
.lb-prev{flex:1;overflow:auto;background:#e9eeeb;padding:16px;min-height:300px}
.lb-sheet{width:210mm;transform-origin:top left;margin:0 auto}
.lb-sheet .lp-page{box-shadow:0 4px 18px rgba(0,0,0,.18);margin-bottom:6mm}
.lb-msg{padding:6px 16px;font-size:13px;min-height:20px;border-top:1px solid #e3ebe6}.lb-msg.bad{color:#b42318}.lb-msg.ok{color:#0f7a3a}
@media (max-width:820px){.lb-dlg{overflow:auto}.lb-in{grid-template-columns:1fr;max-height:none}.lb-side{border-right:0;border-bottom:1px solid #e3ebe6;max-height:none}.lb-main{max-height:none}.lb-prev{min-height:260px;max-height:60vh}}
`;
function addCss() {
  if (document.getElementById('lb-css')) return;
  const st = document.createElement('style'); st.id = 'lb-css'; st.textContent = CSS + '\n' + LABEL_PRINT_CSS.replace(/@page\{[^}]*\}|html,body\{[^}]*\}/g, ''); document.head.appendChild(st);
}
const SAVE_KEY = 'pp_label_sheet_v1';

// opts: { medicines: [...] (id, name, strength, dosage_form, need_doctor_sheet, active, category, brandLabel,
//          shelf_location, rack, status ('in'|'low'|'out'|'inactive'), stock, created_at, generic_name, barcode), selectedIds: Set, toast }
// v99.9: two tabs — "Medicines" (quick choices, search, dosage form, category, brand, shelf, stock, doctor sheet,
// status, date added, ticked in list, and a review list to leave out / pick single medicines) and "Size & look".
const LB2_CSS = `
.lb-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:#eef3f0;border-radius:10px;padding:3px;margin:0 0 12px}
.lb-tabs button{border:0;background:none;border-radius:8px;padding:7px 6px;font:700 13px system-ui,Arial,sans-serif;color:#41574a;cursor:pointer}
.lb-tabs button[aria-selected=true]{background:#fff;color:#0f7a3a;box-shadow:0 1px 4px rgba(0,0,0,.08)}
.lb-quick{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.lb-quick button{display:flex;flex-direction:column;align-items:flex-start;gap:1px;border:1.5px solid #d6e3db;background:#fff;border-radius:10px;padding:7px 9px;font:700 12.5px system-ui,Arial,sans-serif;color:#13261b;cursor:pointer;text-align:left}
.lb-quick button small{font-weight:500;color:#5b6f63;font-size:11.5px}
.lb-quick button[aria-pressed=true]{border-color:#12a01b;background:#eef9f0;box-shadow:inset 0 0 0 1px #12a01b}
.lb-grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.lb-grid2 label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;font-weight:600;color:#41574a;min-width:0}
.lb-active{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0 0}
.lb-active span{display:inline-flex;align-items:center;gap:4px;background:#eef9f0;border:1px solid #bfe3c8;color:#0f5f2c;border-radius:99px;padding:2px 4px 2px 9px;font-size:11.5px}
.lb-active span button{border:0;background:none;color:#0f5f2c;cursor:pointer;font-size:14px;line-height:1;padding:0 3px}
.lb-pick{border:1px solid #e3ebe6;border-radius:10px;background:#fff;margin-top:6px}
.lb-pick-h{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid #eef3f0;font-size:12px;flex-wrap:wrap}
.lb-pick-h input{flex:1;min-width:120px;height:30px!important}
.lb-pick ul{list-style:none;margin:0;padding:4px 0;max-height:260px;overflow-y:auto}
.lb-pick li label{display:flex;align-items:center;gap:7px;padding:4px 10px;font-size:12.5px;cursor:pointer}
.lb-pick li label:hover{background:#f5faf6}.lb-pick li small{margin-left:auto;color:#6a7a8c;font-size:11px;white-space:nowrap}
.lb-pick li .rx{width:8px;height:8px;border-radius:50%;flex:none}
.lb-pick p{margin:0;padding:8px 10px;font-size:12px;color:#5b6f63}
.lb-reset{float:right;border:0;background:none;color:#b42318;font:600 12px system-ui,Arial,sans-serif;cursor:pointer;padding:0}
@media (max-width:820px){.lb-grid2{grid-template-columns:1fr 1fr}.lb-pick ul{max-height:200px}}
`;
function openLabelSheetNow(opts) {
  addCss();
  if (!document.getElementById('lb2-css')) { const s2 = document.createElement('style'); s2.id = 'lb2-css'; s2.textContent = LB2_CSS; document.head.appendChild(s2); }
  // v99.10: a medicine whose name is blank still gets a label (brand / generic name / strength instead of dropping it)
  const all = (opts.medicines || []).filter(Boolean).map(m => (String(m.name || '').trim() ? m : { ...m, name: String(m.brand || m.brandLabel || m.generic_name || m.composition || m.ingredients || '').trim() })).filter(m => m.name);
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); } catch { /* ignore */ }
  const st = {
    forms: new Set(saved.forms || []), rx: saved.rx || 'all', status: saved.status || 'active', q: '', selected: false,
    cat: saved.cat || '', brand: saved.brand || '', shelf: saved.shelf || '', stock: saved.stock || 'all', added: saved.added || 'any',
    mode: 'all', excluded: new Set(), picked: new Set(),
    w: +saved.w || 99, h: +saved.h || 40, font: +saved.font || 28,
    caps: saved.caps ?? true, strength: saved.strength ?? true, sort: saved.sort || 'name',
    color: saved.color || '#EE0000', copies: 1, groupPages: saved.groupPages ?? false
  };
  const formOf = m => String(m.dosage_form || '').trim() || 'Not set';
  const shelfOf = m => String(m.shelf_location || m.rack || '').trim();
  const formCounts = new Map(); for (const m of all) if (m.active !== false) formCounts.set(formOf(m), (formCounts.get(formOf(m)) || 0) + 1);
  for (const m of all) if (m.active === false && !formCounts.has(formOf(m))) formCounts.set(formOf(m), 0);
  const forms = [...formCounts.keys()].sort((a, b) => a === 'Not set' ? 1 : b === 'Not set' ? -1 : a.localeCompare(b));
  [...st.forms].forEach(f => { if (!formCounts.has(f)) st.forms.delete(f); });
  const uniq = f => [...new Set(all.map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const cats = uniq(m => m.category), brands = uniq(m => m.brandLabel), shelves = uniq(shelfOf);
  if (st.cat && st.cat !== '__none' && !cats.includes(st.cat)) st.cat = '';
  if (st.brand && !brands.includes(st.brand)) st.brand = '';
  if (st.shelf && st.shelf !== '__none' && !shelves.includes(st.shelf)) st.shelf = '';
  const sel = opts.selectedIds && opts.selectedIds.size ? opts.selectedIds : null;
  const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  const d = document.createElement('dialog'); d.className = 'lb-dlg'; d.id = 'labelSheetDialog';
  d.innerHTML = `<div class="lb-in"><aside class="lb-side">
      <h3>Medicine labels (A4)</h3><p>Name labels for shelves and boxes — for every medicine or just the ones you choose. Doctor-sheet medicines get a coloured label with white text.</p>
      <div class="lb-tabs" role="tablist"><button type="button" role="tab" data-tab="meds" aria-selected="true">1 · Medicines <span data-tabn></span></button><button type="button" role="tab" data-tab="look" aria-selected="false">2 · Size &amp; look</button></div>
      <div data-pane="meds">
      <div class="lb-f"><b>Quick choice</b><div class="lb-quick" data-quick>
        <button type="button" data-mode="all" aria-pressed="true">All medicines<small>${all.filter(m => m.active !== false).length} active</small></button>
        <button type="button" data-mode="new" aria-pressed="false">Added recently<small>last 30 days</small></button>
        <button type="button" data-mode="rx" aria-pressed="false">Doctor-sheet only<small>${all.filter(m => m.need_doctor_sheet && m.active !== false).length} coloured</small></button>
        <button type="button" data-mode="pick" aria-pressed="false">Pick by hand<small>tick each one</small></button></div></div>
      <div class="lb-f"><b>Search <button type="button" class="lb-reset" data-reset>Reset all filters</button></b>
        <input type="search" data-o="q" placeholder="Name, brand, generic, barcode or shelf…" aria-label="Search medicines"></div>
      <div class="lb-f"><b>Dosage form</b><div class="lb-row" style="justify-content:space-between;margin-bottom:4px"><span style="font-size:12px;color:#5b6f63" data-formsinfo></span><span><button type="button" class="lb-link" data-forms="all">All</button> · <button type="button" class="lb-link" data-forms="none">None</button></span></div>
        <div class="lb-forms" data-formlist>${forms.map(f => `<label><input type="checkbox" value="${esc(f)}" ${!st.forms.size || st.forms.has(f) ? 'checked' : ''}>${esc(f)} <small>${formCounts.get(f)}</small></label>`).join('')}</div></div>
      <div class="lb-f"><b>More filters</b><div class="lb-grid2">
        <label>Category<select data-o="cat">${opt('', 'All categories', st.cat)}${cats.map(c => opt(c, c, st.cat)).join('')}${all.some(m => !m.category) ? opt('__none', 'No category', st.cat) : ''}</select></label>
        <label>Brand / company<select data-o="brand">${opt('', 'All brands', st.brand)}${brands.map(c => opt(c, c, st.brand)).join('')}</select></label>
        <label>Shelf / rack<select data-o="shelf">${opt('', 'All shelves', st.shelf)}${shelves.map(c => opt(c, c, st.shelf)).join('')}${all.some(m => !shelfOf(m)) ? opt('__none', 'No shelf set', st.shelf) : ''}</select></label>
        <label>Stock<select data-o="stock">${[['all', 'Any stock'], ['in', 'In stock'], ['low', 'Low stock'], ['out', 'Out of stock']].map(([v, l]) => opt(v, l, st.stock)).join('')}</select></label>
        <label>Doctor sheet<select data-o="rx">${[['all', 'All'], ['rx', 'Only doctor-sheet (coloured)'], ['plain', 'Only without doctor sheet']].map(([v, l]) => opt(v, l, st.rx)).join('')}</select></label>
        <label>Status<select data-o="status">${[['active', 'Active only'], ['inactive', 'Inactive only'], ['all', 'Active and inactive']].map(([v, l]) => opt(v, l, st.status)).join('')}</select></label>
        <label style="grid-column:1/-1">Added<select data-o="added">${[['any', 'Any time'], ['7', 'In the last 7 days'], ['30', 'In the last 30 days'], ['90', 'In the last 90 days'], ['365', 'In the last year']].map(([v, l]) => opt(v, l, st.added)).join('')}</select></label></div>
        ${sel ? `<label class="lb-chk"><input type="checkbox" data-o="selected"> Only the ${sel.size} medicine(s) ticked in the list</label>` : ''}
        <div class="lb-active" data-active></div></div>
      <div class="lb-f"><b data-pickhead>Medicines on the sheet</b>
        <div class="lb-pick"><div class="lb-pick-h"><input type="search" data-pickq placeholder="Find in this list…" aria-label="Find in the list"><button type="button" class="lb-link" data-pickall>Tick all</button>·<button type="button" class="lb-link" data-picknone>Untick all</button></div>
        <ul data-picklist></ul></div></div>
      </div>
      <div data-pane="look" hidden>
      <div class="lb-f"><b>Label size</b>
        <select data-o="preset" aria-label="Ready sizes"><option value="">Custom size (type below)</option>${Object.entries(LABEL_SIZES).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('')}</select>
        <div class="lb-row lb-size" style="margin-top:6px"><label>Width <input type="number" data-o="w" min="15" max="200" step="0.5" aria-label="Label width (mm)"> mm</label><label>Height <input type="number" data-o="h" min="8" max="287" step="0.5" aria-label="Label height (mm)"> mm</label></div>
        <div class="lb-fit" data-fit></div>
        <div class="lb-row" style="margin-top:6px"><label style="font-size:13px">Text size</label><input type="number" data-o="font" min="6" max="48" step="1" style="width:70px" aria-label="Text size (pt)"><span style="font-size:12px;color:#5b6f63">pt · long names get smaller to fit</span></div></div>
      <div class="lb-f"><b>Text</b>
        <label class="lb-chk"><input type="checkbox" data-o="caps"> CAPITAL LETTERS</label>
        <label class="lb-chk"><input type="checkbox" data-o="strength"> Add the strength (e.g. 650) when it is not in the name</label>
        <div class="lb-row"><select data-o="sort" aria-label="Order"><option value="name">Order: A → Z</option><option value="form">Order: by dosage form, then A → Z</option><option value="shelf">Order: by shelf / rack, then A → Z</option><option value="rxfirst">Order: doctor-sheet first, then A → Z</option></select></div>
        <label class="lb-chk"><input type="checkbox" data-o="groupPages"> Start each dosage form on a new page</label>
        <div class="lb-row" style="margin-top:4px"><label style="font-size:13px">Copies of each</label><input type="number" data-o="copies" min="1" max="20" style="width:70px" aria-label="Copies of each label"></div></div>
      <div class="lb-f"><b>Look</b>
        <div class="lb-color"><input type="color" data-o="color" aria-label="Doctor-sheet label colour"><span class="lb-sw" data-sw>DOCTOR SHEET</span><button type="button" class="lb-link" data-redset>Red (sample)</button></div>
        <p style="margin:6px 0 0;font-size:12px;color:#5b6f63">Every label has a thin border; labels side by side share one line.</p></div>
      </div>
    </aside>
    <div class="lb-main">
      <div class="lb-top"><div class="lb-count" data-count></div>
        <div class="lb-acts"><button type="button" class="lb-btn" data-close>Close</button><button type="button" class="lb-btn" data-print>🖨 Print</button><button type="button" class="lb-btn" data-word>⬇ Word (.docx)</button><button type="button" class="lb-btn solid" data-pdf>⬇ PDF</button></div></div>
      <div class="lb-prev" data-prev><div class="lb-sheet" data-sheet></div></div>
      <p class="lb-msg" data-msg role="status" aria-live="polite"></p>
    </div></div>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s);
  const say = (t, cls = '') => { q('[data-msg]').textContent = t; q('[data-msg]').className = `lb-msg ${cls}`; };
  const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify({ forms: [...st.forms], rx: st.rx, status: st.status, cat: st.cat, brand: st.brand, shelf: st.shelf, stock: st.stock, added: st.added, w: st.w, h: st.h, font: st.font, caps: st.caps, strength: st.strength, sort: st.sort, color: st.color, groupPages: st.groupPages })); } catch { /* ignore */ } };
  const paint = () => {
    for (const k of ['rx', 'status', 'cat', 'brand', 'shelf', 'stock', 'added']) q(`[data-o="${k}"]`).value = st[k];
    q('[data-o="font"]').value = st.font; q('[data-o="w"]').value = st.w; q('[data-o="h"]').value = st.h;
    q('[data-o="preset"]').value = Object.entries(LABEL_SIZES).find(([, v]) => v.w === st.w && v.h === st.h)?.[0] || '';
    const L = layoutFor(st.w, st.h);
    q('[data-fit]').innerHTML = L.error ? `<span class="bad">${esc(L.error)}</span>` : `<b>${L.cols} × ${L.rows} = ${L.per} labels</b> per A4 sheet · margins ${+L.mx.toFixed(1)} mm left/right, ${+L.my.toFixed(1)} mm top/bottom`;
    q('[data-o="caps"]').checked = st.caps; q('[data-o="strength"]').checked = st.strength; q('[data-o="sort"]').value = st.sort;
    q('[data-o="color"]').value = st.color; q('[data-o="copies"]').value = st.copies; q('[data-o="groupPages"]').checked = st.groupPages;
    q('[data-sw]').style.background = st.color; q('[data-sw]').style.color = '#fff';
    d.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === st.mode)));
  };
  const chosenForms = () => [...d.querySelectorAll('[data-formlist] input:checked')].map(i => i.value);
  const hay = m => `${m.name} ${m.strength || ''} ${m.brandLabel || ''} ${m.generic_name || ''} ${m.barcode || ''} ${shelfOf(m)}`.toLowerCase();
  // medicines that pass the filters (before leaving out / picking single ones)
  function filtered() {
    const fs = new Set(chosenForms()), qq = st.q.trim().toLowerCase(), since = st.added === 'any' ? null : daysAgo(+st.added);
    return all.filter(m => fs.has(formOf(m))
      && (st.status === 'all' || (st.status === 'inactive' ? m.active === false : m.active !== false))
      && (st.rx === 'all' || (st.rx === 'rx' ? !!m.need_doctor_sheet : !m.need_doctor_sheet))
      && (!st.cat || (st.cat === '__none' ? !m.category : m.category === st.cat))
      && (!st.brand || m.brandLabel === st.brand)
      && (!st.shelf || (st.shelf === '__none' ? !shelfOf(m) : shelfOf(m) === st.shelf))
      && (st.stock === 'all' || (st.stock === 'in' ? (m.status === 'in' || m.status === 'low' || +m.stock > 0) : st.stock === 'low' ? m.status === 'low' : (m.status === 'out' || (m.stock != null && +m.stock <= 0 && m.active !== false))))
      && (!since || (m.created_at && m.created_at >= since))
      && (!qq || hay(m).includes(qq))
      && (!st.selected || !sel || sel.has(m.id)));
  }
  const included = m => st.mode === 'pick' ? st.picked.has(m.id) : !st.excluded.has(m.id);
  const text = m => { let t = String(m.name).trim(); if (st.strength && m.strength && !t.toLowerCase().replace(/\s+/g, '').includes(String(m.strength).toLowerCase().replace(/\s+/g, ''))) t += ` ${String(m.strength).trim()}`; return st.caps ? t.toUpperCase() : t; };
  function build() {
    const pool = filtered();
    let list = pool.filter(included);
    const byName = (a, b) => text(a).localeCompare(text(b));
    list.sort(st.sort === 'form' || st.groupPages ? (a, b) => formOf(a).localeCompare(formOf(b)) || byName(a, b)
      : st.sort === 'shelf' ? (a, b) => (shelfOf(a) || '~').localeCompare(shelfOf(b) || '~', undefined, { numeric: true }) || byName(a, b)
      : st.sort === 'rxfirst' ? (a, b) => (!!b.need_doctor_sheet - !!a.need_doctor_sheet) || byName(a, b) : byName);
    const S = layoutFor(st.w, st.h);
    if (S.error) return { labels: [], meds: 0, rx: 0, S, pages: 0, error: S.error, pool };
    const per = S.cols * S.rows, labels = [];
    let lastForm = null;
    for (const m of list) {
      if (st.groupPages && lastForm !== null && formOf(m) !== lastForm) while (labels.length % per) labels.push(null);   // new page for a new form
      lastForm = formOf(m);
      const t = text(m), fit = fitName(t, S.w, S.h, st.font);
      for (let c = 0; c < st.copies; c++) labels.push({ text: t, rx: !!m.need_doctor_sheet, fit, form: formOf(m) });
    }
    S.name = `${S.w} × ${S.h} mm, ${S.cols} × ${S.rows} per page`;
    return { labels, meds: list.length, rx: list.filter(m => m.need_doctor_sheet).length, S, pages: Math.max(1, Math.ceil(labels.length / per)), pool };
  }
  const FILTER_LABELS = { cat: 'Category', brand: 'Brand', shelf: 'Shelf', stock: 'Stock', rx: 'Doctor sheet', status: 'Status', added: 'Added' };
  const DEF = { cat: '', brand: '', shelf: '', stock: 'all', rx: 'all', status: 'active', added: 'any' };
  function paintActive() {
    const chips = Object.keys(DEF).filter(k => st[k] !== DEF[k]).map(k => {
      const el = q(`[data-o="${k}"]`), txt = el.options[el.selectedIndex]?.text || st[k];
      return `<span>${esc(FILTER_LABELS[k])}: ${esc(txt)}<button type="button" data-unset="${k}" aria-label="Remove ${esc(FILTER_LABELS[k])} filter">×</button></span>`;
    });
    if (st.q.trim()) chips.push(`<span>Search: “${esc(st.q.trim())}”<button type="button" data-unset="q" aria-label="Clear search">×</button></span>`);
    if (chosenForms().length !== forms.length) chips.push(`<span>${chosenForms().length} of ${forms.length} dosage forms<button type="button" data-unset="forms" aria-label="All dosage forms">×</button></span>`);
    q('[data-active]').innerHTML = chips.join('');
  }
  function paintPick(pool) {
    const pq = (q('[data-pickq]').value || '').trim().toLowerCase();
    const shown = pool.filter(m => !pq || hay(m).includes(pq));
    const inc = pool.filter(included).length;
    q('[data-pickhead]').innerHTML = st.mode === 'pick'
      ? `Tick the medicines to print <small style="text-transform:none;letter-spacing:0;color:#5b6f63;font-weight:500">· ${inc} ticked of ${pool.length}</small>`
      : `Medicines on the sheet <small style="text-transform:none;letter-spacing:0;color:#5b6f63;font-weight:500">· ${inc} of ${pool.length}${st.excluded.size ? ` · ${pool.length - inc} left out` : ' · untick to leave one out'}</small>`;
    const MAX = 400, rows = shown.slice(0, MAX);
    q('[data-picklist]').innerHTML = rows.length ? rows.map(m => `<li><label><input type="checkbox" data-pick="${esc(m.id)}" ${included(m) ? 'checked' : ''}><span class="rx" style="background:${m.need_doctor_sheet ? st.color : 'transparent'}"></span>${esc(text(m))}<small>${esc(formOf(m))}${shelfOf(m) ? ' · ' + esc(shelfOf(m)) : ''}</small></label></li>`).join('')
      + (shown.length > MAX ? `<li><p>Showing ${MAX} of ${shown.length}. Type in “Find in this list” to narrow.</p></li>` : '')
      : '<li><p>No medicines match the filters.</p></li>';
    q('[data-tabn]').textContent = `(${inc})`;
  }
  let B = null;
  function draw() {
    B = build();
    const o = { size: B.S, color: st.color };
    q('[data-formsinfo]').textContent = `${chosenForms().length} of ${forms.length} chosen`;
    paintActive(); paintPick(B.pool);
    if (B.error) { q('[data-count]').innerHTML = `<span style="color:#b42318">${esc(B.error)}</span>`; q('[data-sheet]').innerHTML = ''; ['[data-pdf]', '[data-word]', '[data-print]'].forEach(x => { q(x).disabled = true; }); return; }
    q('[data-count]').innerHTML = `${B.labels.filter(Boolean).length} label(s) · ${B.pages} A4 page(s)<small>${B.meds} of ${all.length} medicines${B.rx ? ` · ${B.rx} doctor-sheet (coloured)` : ''} · ${esc(B.S.name)}</small>`;
    const sheet = q('[data-sheet]');
    sheet.innerHTML = B.labels.length ? labelsHtml(B.labels, o, { pages: 3 }) + (B.pages > 3 ? `<p style="text-align:center;color:#5b6f63;font-size:13px">… and ${B.pages - 3} more page(s) in the download</p>` : '')
      : `<p style="text-align:center;color:#5b6f63;padding:40px">${st.mode === 'pick' ? 'Tick the medicines you want in the list on the left.' : 'No medicines match these filters.'}</p>`;
    const fitW = q('[data-prev]').clientWidth - 32, px = 210 * 96 / 25.4, k = Math.min(1, fitW / px);
    sheet.style.transform = `scale(${k})`; sheet.style.height = `${sheet.scrollHeight * k}px`; sheet.style.width = '210mm';
    ['[data-pdf]', '[data-word]', '[data-print]'].forEach(s => { q(s).disabled = !B.labels.length; });
  }
  const fileBase = () => { const fs = chosenForms(); const tag = st.mode === 'pick' ? 'picked' : st.mode === 'new' ? 'new' : st.mode === 'rx' ? 'doctor-sheet' : fs.length === forms.length ? 'all' : fs.slice(0, 3).join('-').replace(/[^A-Za-z0-9-]+/g, '') + (fs.length > 3 ? '-more' : ''); return `Medicine-labels-${tag}-${today()}`; };
  const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const setForms = on => { d.querySelectorAll('[data-formlist] input').forEach(i => { i.checked = on; }); st.forms = new Set(on ? [] : ['__none__']); };
  const resetFilters = () => { Object.assign(st, DEF); st.q = ''; q('[data-o="q"]').value = ''; st.selected = false; if (q('[data-o="selected"]')) q('[data-o="selected"]').checked = false; setForms(true); st.excluded.clear(); };
  function setMode(mode) {
    st.mode = mode; st.excluded.clear();
    if (mode === 'all') resetFilters();
    if (mode === 'new') { resetFilters(); st.mode = 'new'; st.added = '30'; }
    if (mode === 'rx') { resetFilters(); st.mode = 'rx'; st.rx = 'rx'; }
    if (mode === 'pick') { st.picked = new Set(); }
    paint(); persist(); draw();
  }
  d.addEventListener('change', e => {
    if (e.target.matches('[data-pick]')) {
      const id = e.target.dataset.pick;
      if (st.mode === 'pick') { if (e.target.checked) st.picked.add(id); else st.picked.delete(id); }
      else if (e.target.checked) st.excluded.delete(id); else st.excluded.add(id);
      return draw();
    }
    const k = e.target.dataset.o;
    if (k) {
      if (k === 'q') return;
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? Math.max(+e.target.min || 1, Math.min(+e.target.max || 99, +e.target.value || 1)) : e.target.value;
      if (k === 'preset') { if (!v) return paint(); st.w = LABEL_SIZES[v].w; st.h = LABEL_SIZES[v].h; st.font = layoutFor(st.w, st.h).font; }
      else if (k === 'w' || k === 'h') { st[k] = Math.round((+e.target.value || 0) * 10) / 10; const L = layoutFor(st.w, st.h); if (!L.error) st.font = L.font; }
      else st[k] = v;
      if (k in DEF && st.mode !== 'pick') st.mode = (st.rx === 'rx' && st.added === 'any') ? 'rx' : (st.added === '30' && st.rx === 'all') ? 'new' : st.mode === 'all' || st.mode === 'new' || st.mode === 'rx' ? 'custom' : st.mode;
      paint();
    } else if (!e.target.closest('[data-formlist]')) return;
    st.forms = new Set(chosenForms().length === forms.length ? [] : chosenForms());
    persist(); draw();
  });
  d.addEventListener('input', e => {
    const k = e.target.dataset.o;
    if (e.target.matches('[data-pickq]')) { clearTimeout(draw.p); draw.p = setTimeout(() => paintPick(B ? B.pool : filtered()), 150); return; }
    if ((k === 'w' || k === 'h') && +e.target.value > 0) { st[k] = Math.round(+e.target.value * 10) / 10; clearTimeout(draw.s); draw.s = setTimeout(() => { const L = layoutFor(st.w, st.h); if (!L.error) st.font = L.font; paint(); persist(); draw(); }, 350); return; }
    if (k === 'q') { st.q = e.target.value; clearTimeout(draw.t); draw.t = setTimeout(draw, 200); }
    if (k === 'color') { st.color = e.target.value; paint(); clearTimeout(draw.t); draw.t = setTimeout(() => { persist(); draw(); }, 120); }
  });
  d.addEventListener('click', async e => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { d.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b === tab))); d.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== tab.dataset.tab; }); return; }
    const md = e.target.closest('[data-mode]'); if (md) return setMode(md.dataset.mode);
    if (e.target.closest('[data-reset]')) { resetFilters(); st.mode = st.mode === 'pick' ? 'pick' : 'all'; paint(); persist(); return draw(); }
    const un = e.target.closest('[data-unset]');
    if (un) { const k = un.dataset.unset; if (k === 'q') { st.q = ''; q('[data-o="q"]').value = ''; } else if (k === 'forms') setForms(true); else st[k] = DEF[k]; paint(); persist(); return draw(); }
    if (e.target.closest('[data-pickall],[data-picknone]')) {
      const on = !!e.target.closest('[data-pickall]'), pq = (q('[data-pickq]').value || '').trim().toLowerCase();
      for (const m of (B ? B.pool : filtered()).filter(m => !pq || hay(m).includes(pq))) {
        if (st.mode === 'pick') { if (on) st.picked.add(m.id); else st.picked.delete(m.id); }
        else if (on) st.excluded.delete(m.id); else st.excluded.add(m.id);
      }
      return draw();
    }
    const f = e.target.closest('[data-forms]'); if (f) { setForms(f.dataset.forms === 'all'); persist(); return draw(); }
    if (e.target.closest('[data-redset]')) { st.color = '#EE0000'; paint(); persist(); return draw(); }
    if (e.target.closest('[data-close]')) return d.close();
    if (!B?.labels.length) return;
    const o = { size: B.S, color: st.color, font: st.font };
    if (e.target.closest('[data-pdf]')) {
      const b = q('[data-pdf]'); b.disabled = true; say('Making the PDF…');
      try { const { jsPDF } = await import('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/+esm'); const doc = labelsPdf(jsPDF, B.labels, o); save(new Blob([doc.output('arraybuffer')], { type: 'application/pdf' }), `${fileBase()}.pdf`); say(`PDF downloaded: ${B.labels.filter(Boolean).length} labels on ${B.pages} page(s).`, 'ok'); }
      catch (err) { say(`The PDF could not be made: ${err.message || err}`, 'bad'); }
      b.disabled = false;
    }
    if (e.target.closest('[data-word]')) {
      try { save(labelsDocx(B.labels, o), `${fileBase()}.docx`); say(`Word file downloaded: ${B.labels.filter(Boolean).length} labels on ${B.pages} page(s). Open it in Word to edit or print.`, 'ok'); }
      catch (err) { say(`The Word file could not be made: ${err.message || err}`, 'bad'); }
    }
    if (e.target.closest('[data-print]')) {
      const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
      fr.contentDocument.write(`<!doctype html><html><head><meta charset="utf-8"><title>Medicine labels</title><style>${LABEL_PRINT_CSS}</style></head><body>${labelsHtml(B.labels, o)}</body></html>`);
      fr.contentDocument.close();
      setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => { try { window.focus(); } catch { /* ignore */ } }, 0); setTimeout(() => fr.remove(), 60000); }, 300);
      say('Print: choose A4, margins “None”, scale 100% and tick “Background graphics” so the coloured labels print.', 'ok');
    }
  });
  d.addEventListener('close', () => d.remove());
  // start on the saved filters, except "all medicines" when nothing special was saved
  if (Object.keys(DEF).some(k => st[k] !== DEF[k]) || st.forms.size) st.mode = 'custom';
  paint(); d.showModal(); draw();
  new ResizeObserver(() => { clearTimeout(draw.r); draw.r = setTimeout(draw, 150); }).observe(q('[data-prev]'));
  return d;
}

// v99.10 · The list is read when the button is clicked (array or function). If it is empty — e.g. the page is still
// loading, or an earlier load failed — the medicines are loaded again first, so the sheet is never silently empty.
export async function openLabelSheet(opts) {
  const get = () => { const m = typeof opts.medicines === 'function' ? opts.medicines() : opts.medicines; return Array.isArray(m) ? m : []; };
  let meds = get();
  if (!meds.filter(m => m && (m.name || m.brand || m.generic_name)).length && typeof opts.reload === 'function') {
    const note = document.createElement('div');
    note.setAttribute('role', 'status');
    note.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:3000;background:#0d1b4b;color:#fff;padding:10px 16px;border-radius:10px;font:600 14px system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25)';
    note.textContent = 'Loading medicines…'; document.body.appendChild(note);
    try { const r = await opts.reload(); if (Array.isArray(r) && r.length) meds = r; else meds = get(); } catch (err) { console.error('Labels: medicines could not be loaded', err); }
    note.remove();
  }
  if (!meds.length) { alert('No medicines could be loaded for the labels. Please refresh the page and try again.'); return null; }
  return openLabelSheetNow({ ...opts, medicines: meds });
}

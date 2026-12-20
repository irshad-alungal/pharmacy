// v98 · Site-wide helpers for every staff page (loaded by navigation.js → mountShell):
//   1. Image viewer — zoom (wheel, pinch, buttons, double-click), pan, rotate, flip, enhance (for faded bills),
//      previous / next, download, print, open in a new tab, full screen. Opens for uploaded photos and bills.
//   2. Right-click menu — "Open in new window" and other quick actions (Shift + right-click = browser menu).
//   3. Keyboard shortcuts — Ctrl+F search on this page, Ctrl+K search everything, Ctrl+P print, Alt+N new window,
//      Alt + letter to jump between pages, F1 / Ctrl+/ for the list. Pages can add their own (registerShortcuts).

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const IC = {
  zin: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>'),
  zout: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  one: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 9.5 12 8v8"/>'),
  rl: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  rr: svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  flip: svg('<path d="M12 3v18M16 7l4 5-4 5M8 7l-4 5 4 5"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  dl: svg('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'),
  pr: svg('<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>'),
  ext: svg('<path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>'),
  full: svg('<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  l: svg('<path d="m15 18-6-6 6-6"/>'),
  r: svg('<path d="m9 18 6-6-6-6"/>'),
  win: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M12 13v5M9.5 15.5h5"/>'),
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  reload: svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'),
  back: svg('<path d="M19 12H5M12 19l-7-7 7-7"/>'),
  fwd: svg('<path d="M5 12h14M12 5l7 7-7 7"/>'),
  key: svg('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  cart: svg('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 7H6"/>'),
  truck: svg('<path d="M1 3h15v13H1zM16 8h4l3 3v5h-7"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>'),
  img: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'),
  link: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>')
};

const CSS = `
.gv-dlg{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:rgba(10,18,14,.97);color:#fff;overflow:hidden;z-index:2147483000}
.gv-dlg::backdrop{background:rgba(0,0,0,.6)}
.gv-bar{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;gap:4px;padding:8px 10px;background:linear-gradient(#000a,#0000);z-index:3;flex-wrap:wrap}
.gv-title{flex:1;min-width:120px;font:600 14px/1.3 system-ui,Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gv-title small{display:block;font-weight:400;opacity:.75;font-size:12px}
.gv-btn{display:inline-grid;place-items:center;min-width:38px;height:38px;padding:0 8px;border:1px solid #ffffff2e;border-radius:9px;background:#ffffff14;color:#fff;cursor:pointer;font:600 12.5px system-ui,Arial,sans-serif}
.gv-btn:hover{background:#ffffff2b}.gv-btn.on{background:#1f9d55;border-color:#1f9d55}
.gv-btn svg{width:19px;height:19px}.gv-sep{width:1px;height:24px;background:#ffffff33;margin:0 3px}
.gv-zoom{min-width:58px}
.gv-stage{position:absolute;inset:0;display:grid;place-items:center;overflow:hidden;cursor:grab;touch-action:none;user-select:none}
.gv-stage.drag{cursor:grabbing}
.gv-img{max-width:none;max-height:none;transform-origin:center center;will-change:transform;box-shadow:0 10px 40px #0008;background:#fff;user-select:none;-webkit-user-drag:none}
.gv-img.enh{filter:contrast(1.45) brightness(1.08) saturate(.9)}
.gv-nav{position:absolute;top:50%;transform:translateY(-50%);z-index:3;width:46px;height:64px;border:0;border-radius:12px;background:#0007;color:#fff;cursor:pointer;display:grid;place-items:center}
.gv-nav svg{width:28px;height:28px}.gv-nav:hover{background:#000a}.gv-prev{left:10px}.gv-next{right:10px}
.gv-thumbs{position:absolute;left:0;right:0;bottom:0;display:flex;gap:6px;justify-content:center;padding:8px;background:linear-gradient(#0000,#000a);z-index:3;overflow-x:auto}
.gv-thumbs button{flex:0 0 auto;width:54px;height:54px;padding:0;border:2px solid transparent;border-radius:8px;overflow:hidden;background:#fff2;cursor:pointer}
.gv-thumbs button.on{border-color:#3ddc84}.gv-thumbs img{width:100%;height:100%;object-fit:cover}
.gv-help{position:absolute;right:12px;bottom:12px;z-index:2;font:12px system-ui,Arial,sans-serif;opacity:.7;background:#0006;padding:5px 9px;border-radius:8px}
.gv-dlg.has-thumbs .gv-help{bottom:78px}
.gv-msg{font:14px system-ui,Arial,sans-serif;opacity:.85}
img.gv-zoomable{cursor:zoom-in}
@media (max-width:640px){.gv-btn{min-width:34px;height:34px;padding:0 5px}.gv-hide-sm{display:none}.gv-help{display:none}}
.gx-menu{position:fixed;z-index:2147483100;min-width:236px;max-width:300px;padding:6px;border:1px solid #d5e3db;border-radius:12px;background:#fff;box-shadow:0 14px 40px rgba(16,40,28,.22);font:500 13.5px/1.2 system-ui,Arial,sans-serif;color:#11251a}
.gx-menu button{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.gx-menu button:hover,.gx-menu button:focus-visible{background:#eaf6ef;outline:none}
.gx-menu button:disabled{opacity:.45;cursor:default;background:none}
.gx-menu svg{width:17px;height:17px;color:#1f7a45;flex:0 0 auto}
.gx-menu kbd{margin-left:auto;font:600 11px system-ui,Arial,sans-serif;color:#5b6f63;background:#f1f5f3;border:1px solid #dbe5df;border-radius:5px;padding:1px 5px}
.gx-menu hr{border:0;border-top:1px solid #e5ede8;margin:5px 2px}
.gx-menu .gx-tip{padding:4px 10px 2px;font-size:11.5px;color:#6b7d72}
.gk-dlg{width:min(760px,94vw);max-height:88vh;overflow:auto;border:0;border-radius:16px;padding:18px 20px;box-shadow:0 24px 60px rgba(0,0,0,.25);font:14px/1.4 system-ui,Arial,sans-serif;color:#11251a}
.gk-dlg::backdrop{background:rgba(8,20,14,.45)}
.gk-dlg h3{margin:0 0 4px;font-size:18px}.gk-dlg p{margin:0 0 12px;color:#5b6f63;font-size:13px}
.gk-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:4px 24px}
.gk-cols h4{grid-column:1/-1;margin:10px 0 4px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#1f7a45}
.gk-row{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px dashed #e3ebe6}
.gk-row span:first-child{color:#2c3f33}.gk-row kbd{font:600 11.5px system-ui,Arial,sans-serif;background:#f1f5f3;border:1px solid #d5e0d9;border-bottom-width:2px;border-radius:6px;padding:1px 6px;white-space:nowrap}
.gk-foot{display:flex;justify-content:flex-end;margin-top:14px}
.gk-foot button{border:1px solid #cfe0d6;background:#fff;border-radius:9px;padding:8px 16px;font:600 13px system-ui,Arial,sans-serif;cursor:pointer}
.gk-flash{outline:3px solid #3ddc84 !important;outline-offset:2px;transition:outline-color .6s}
.gk-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483200;background:#11251a;color:#fff;padding:9px 16px;border-radius:10px;font:500 13.5px system-ui,Arial,sans-serif;box-shadow:0 10px 30px #0004;pointer-events:none;opacity:0;transition:opacity .2s}
.gk-toast.show{opacity:1}
`;

let installed = false;
function addCss() {
  if (document.getElementById('gx-css')) return;
  const st = document.createElement('style'); st.id = 'gx-css'; st.textContent = CSS; document.head.appendChild(st);
}
function toast(t) {
  let el = document.getElementById('gkToast');
  if (!el) { el = document.createElement('div'); el.id = 'gkToast'; el.className = 'gk-toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 1800);
}
// Dialogs opened with showModal() sit in the top layer: our pop-ups go inside the open one so they stay on top.
const topHost = () => [...document.querySelectorAll('dialog[open]')].filter(d => !d.classList.contains('gv-dlg')).pop() || document.body;

// ============================================================================ 1 · image viewer
const IMG_SEL = [
  'img.purchase-preview', '.dc-prev img', 'img.md-thumb.lg', 'img.md-thumb.xl', 'img.mv-photo', 'img.pos-thumb', '.mc-photo img', '.mc-thumbs img',
  '#mpGrid img', '.wa-cd-img', 'img.ds-prof-logo', '.st-photo-prev img', '[data-viewer] img', 'img[data-viewer]', '.expense-receipt-img', '.rx-preview img'
].join(',');
const isImgUrl = (url, mime) => /^image\//.test(mime || '') || /\.(jpe?g|png|webp|gif|bmp|avif)(\?|#|$)/i.test(String(url || '').split('?')[0]) || /^(data:image|blob:)/.test(String(url || ''));

let V = null;
export function openImageViewer(list, start = 0) {
  addCss();
  const items = (Array.isArray(list) ? list : [list]).map(x => typeof x === 'string' ? { src: x } : x).filter(x => x && x.src);
  if (!items.length) return;
  closeViewer();
  const d = document.createElement('dialog');
  d.className = 'gv-dlg' + (items.length > 1 ? ' has-thumbs' : '');
  d.setAttribute('aria-label', 'Image viewer');
  d.innerHTML = `<div class="gv-bar">
      <div class="gv-title"><span data-name></span><small data-info></small></div>
      <button type="button" class="gv-btn" data-a="zout" title="Zoom out (−)">${IC.zout}</button>
      <button type="button" class="gv-btn gv-zoom" data-a="one" title="Actual size (1)" data-zoom>100%</button>
      <button type="button" class="gv-btn" data-a="zin" title="Zoom in (+)">${IC.zin}</button>
      <button type="button" class="gv-btn" data-a="fit" title="Fit to screen (0)">${IC.fit}</button>
      <span class="gv-sep"></span>
      <button type="button" class="gv-btn" data-a="rl" title="Rotate left (Shift + R)">${IC.rl}</button>
      <button type="button" class="gv-btn" data-a="rr" title="Rotate right (R)">${IC.rr}</button>
      <button type="button" class="gv-btn gv-hide-sm" data-a="flip" title="Flip (F)">${IC.flip}</button>
      <button type="button" class="gv-btn gv-hide-sm" data-a="enh" title="Make faded text darker (E)">${IC.sun}</button>
      <span class="gv-sep gv-hide-sm"></span>
      <button type="button" class="gv-btn" data-a="dl" title="Download (D)">${IC.dl}</button>
      <button type="button" class="gv-btn gv-hide-sm" data-a="pr" title="Print (P)">${IC.pr}</button>
      <button type="button" class="gv-btn gv-hide-sm" data-a="tab" title="Open in a new tab">${IC.ext}</button>
      <button type="button" class="gv-btn gv-hide-sm" data-a="full" title="Full screen">${IC.full}</button>
      <button type="button" class="gv-btn" data-a="close" title="Close (Esc)">${IC.x}</button>
    </div>
    <div class="gv-stage" data-stage><img class="gv-img" alt="" draggable="false" data-img></div>
    ${items.length > 1 ? `<button type="button" class="gv-nav gv-prev" data-a="prev" title="Previous (←)">${IC.l}</button><button type="button" class="gv-nav gv-next" data-a="next" title="Next (→)">${IC.r}</button>
      <div class="gv-thumbs">${items.map((x, k) => `<button type="button" data-k="${k}" title="${esc(x.name || `Image ${k + 1}`)}"><img src="${esc(x.src)}" alt=""></button>`).join('')}</div>` : ''}
    <div class="gv-help">Scroll or pinch to zoom · drag to move · double-click: zoom · R rotate · Esc close</div>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s), img = q('[data-img]'), stage = q('[data-stage]');
  const st = { i: Math.min(Math.max(0, start), items.length - 1), s: 1, fit: 1, r: 0, fx: 1, x: 0, y: 0, enh: false };
  const apply = () => {
    img.style.transform = `translate(${st.x}px, ${st.y}px) rotate(${st.r}deg) scale(${st.s * st.fx}, ${st.s})`;
    q('[data-zoom]').textContent = `${Math.round(st.s * 100)}%`;
    img.classList.toggle('enh', st.enh); q('[data-a="enh"]').classList.toggle('on', st.enh); q('[data-a="flip"]').classList.toggle('on', st.fx < 0);
  };
  const fitScale = () => {
    const w = img.naturalWidth || 1, h = img.naturalHeight || 1, side = st.r % 180 !== 0;
    const bw = stage.clientWidth - 40, bh = stage.clientHeight - (items.length > 1 ? 150 : 90);
    return Math.min(bw / (side ? h : w), bh / (side ? w : h), 1) || 1;
  };
  const fit = () => { st.fit = fitScale(); st.s = st.fit; st.x = 0; st.y = 0; apply(); };
  const zoomAt = (ns, cx = null, cy = null) => {
    ns = Math.min(12, Math.max(0.05, ns));
    if (cx != null) {
      const r = stage.getBoundingClientRect(), ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2);
      st.x = ox - (ox - st.x) * ns / st.s; st.y = oy - (oy - st.y) * ns / st.s;
    }
    st.s = ns; apply();
  };
  const show = k => {
    st.i = (k + items.length) % items.length; st.r = 0; st.fx = 1;
    const it = items[st.i];
    q('[data-name]').textContent = it.name || 'Image';
    q('[data-info]').textContent = items.length > 1 ? `${st.i + 1} of ${items.length}` : '';
    d.querySelectorAll('.gv-thumbs button').forEach((b, n) => b.classList.toggle('on', n === st.i));
    img.onload = () => { q('[data-info]').textContent = `${items.length > 1 ? `${st.i + 1} of ${items.length} · ` : ''}${img.naturalWidth} × ${img.naturalHeight}px`; fit(); };
    img.onerror = () => { q('[data-info]').textContent = 'This image could not be loaded.'; };
    img.src = it.src;
    if (img.complete && img.naturalWidth) img.onload();
  };
  const download = async () => {
    const it = items[st.i], name = (it.name || 'image').replace(/[\\/:*?"<>|]+/g, '_');
    try {
      const b = await (await fetch(it.src)).blob(); const u = URL.createObjectURL(b);
      const a = document.createElement('a'); a.href = u; a.download = /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.${(b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 4000);
    } catch { window.open(it.src, '_blank', 'noopener'); }
  };
  const print = () => {
    // prints the picture as it is shown (rotated / flipped), fitted to the page
    const c = document.createElement('canvas'), w = img.naturalWidth, h = img.naturalHeight, side = st.r % 180 !== 0;
    let url = items[st.i].src;
    try {
      c.width = side ? h : w; c.height = side ? w : h; const x = c.getContext('2d');
      x.translate(c.width / 2, c.height / 2); x.rotate(st.r * Math.PI / 180); x.scale(st.fx, 1); if (st.enh) x.filter = 'contrast(1.45) brightness(1.08)';
      x.drawImage(img, -w / 2, -h / 2); url = c.toDataURL('image/jpeg', 0.92);
    } catch { /* cross-origin picture: print the original */ }
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
    f.contentDocument.write(`<!doctype html><html><head><title>${esc(items[st.i].name || 'Image')}</title><style>@page{margin:8mm}html,body{margin:0;height:100%}img{display:block;max-width:100%;max-height:100vh;margin:0 auto;object-fit:contain}</style></head><body><img src="${url}"></body></html>`);
    f.contentDocument.close();
    const im = f.contentDocument.images[0];
    const go = () => setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => { try { window.focus(); V?.d.querySelector('[data-a="close"]')?.focus(); } catch { /* ignore */ } }, 0); setTimeout(() => f.remove(), 60000); }, 100);
    if (im.complete) go(); else im.onload = im.onerror = go;
  };
  const act = a => {
    if (a === 'zin') zoomAt(st.s * 1.25);
    else if (a === 'zout') zoomAt(st.s / 1.25);
    else if (a === 'fit') fit();
    else if (a === 'one') { st.s = 1; st.x = st.y = 0; apply(); }
    else if (a === 'rl' || a === 'rr') { st.r = (st.r + (a === 'rr' ? 90 : -90) + 360) % 360; st.s = fitScale(); st.x = st.y = 0; apply(); }
    else if (a === 'flip') { st.fx *= -1; apply(); }
    else if (a === 'enh') { st.enh = !st.enh; apply(); }
    else if (a === 'dl') download();
    else if (a === 'pr') print();
    else if (a === 'tab') window.open(items[st.i].src, '_blank', 'noopener');
    else if (a === 'full') { if (document.fullscreenElement) document.exitFullscreen?.(); else d.requestFullscreen?.().catch(() => {}); }
    else if (a === 'prev') show(st.i - 1);
    else if (a === 'next') show(st.i + 1);
    else if (a === 'close') closeViewer();
  };
  d.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (b) { e.preventDefault(); act(b.dataset.a); return; }
    const t = e.target.closest('.gv-thumbs [data-k]'); if (t) show(+t.dataset.k);
  });
  d.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); e.stopPropagation(); print(); } return; }
    const k = e.key, m = { '+': 'zin', '=': 'zin', '-': 'zout', _: 'zout', 0: 'fit', 1: 'one', r: 'rr', R: 'rl', f: 'flip', F: 'flip', e: 'enh', E: 'enh', d: 'dl', D: 'dl', p: 'pr', P: 'pr', ArrowLeft: 'prev', ArrowRight: 'next' }[k];
    if (m && (items.length > 1 || !/prev|next/.test(m))) { e.preventDefault(); e.stopPropagation(); act(m); }
    else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); st.y += k === 'ArrowUp' ? 60 : -60; apply(); }
  });
  d.addEventListener('cancel', e => { e.preventDefault(); closeViewer(); });
  // wheel zoom at the pointer
  stage.addEventListener('wheel', e => { e.preventDefault(); zoomAt(st.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); }, { passive: false });
  // drag to move; two fingers to pinch-zoom
  const ptrs = new Map(); let last = null, pinch = null;
  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { last = { x: e.clientX, y: e.clientY }; stage.classList.add('drag'); }
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), s: st.s }; }
  });
  stage.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()]; zoomAt(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist, (a.x + b.x) / 2, (a.y + b.y) / 2); return; }
    if (last) { st.x += e.clientX - last.x; st.y += e.clientY - last.y; last = { x: e.clientX, y: e.clientY }; apply(); }
  });
  const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) { last = null; stage.classList.remove('drag'); } };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('dblclick', e => { if (Math.abs(st.s - st.fit) < 0.01) zoomAt(Math.max(st.fit * 2.5, 1), e.clientX, e.clientY); else fit(); });
  const onResize = () => { if (Math.abs(st.s - st.fit) < 0.01) fit(); else st.fit = fitScale(); };
  addEventListener('resize', onResize);
  V = { d, onResize, items, act, get state() { return { ...st, index: st.i }; } };
  window.__ppViewer = V;
  d.showModal();
  show(st.i);
  q('[data-a="close"]').focus();
  return V;
}
export function closeViewer() {
  if (!V) return;
  removeEventListener('resize', V.onResize);
  if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
  V.d.close(); V.d.remove(); V = null; window.__ppViewer = null;
}
// Open an uploaded file: pictures in the viewer, PDFs and others in a new tab.
export function openFile(url, { mime = '', name = '' } = {}) {
  if (isImgUrl(url, mime) || /\.(jpe?g|png|webp|gif)$/i.test(name)) return openImageViewer([{ src: url, name: name || 'Image' }]);
  window.open(url, '_blank', 'noopener');
}
function viewerGroup(img) {
  const toItem = x => ({ src: x.dataset.full || x.currentSrc || x.src, name: x.dataset.name || x.alt || 'Image' });
  const ph = img.closest('.mc-photos');
  if (ph) { const th = [...ph.querySelectorAll('.mc-thumbs img')]; if (th.length) return { list: th.map(toItem), start: img.closest('.mc-thumbs') ? Number(img.dataset.k || 0) : 0 }; }
  const box = img.closest('[data-viewer-group]') || img.closest('.gv-group, #mpGrid, dialog[open]');
  const all = box ? [...box.querySelectorAll(IMG_SEL)].filter(x => x.src && x.offsetParent !== null && !x.closest('.mc-thumbs')) : [];
  const list = all.includes(img) ? all : [img];
  return { list: list.map(toItem), start: Math.max(0, list.indexOf(img)) };
}
function hookImages() {
  document.addEventListener('click', e => {
    const img = e.target.closest?.('img');
    if (!img || !img.matches(IMG_SEL) || img.closest('.gv-dlg, [data-no-viewer]')) return;
    if (!img.src || (!/^(https?:|blob:|data:image)/.test(img.src))) return;
    e.preventDefault(); e.stopPropagation();
    const { list, start } = viewerGroup(img);
    openImageViewer(list, start);
  }, true);
  // zoom-in cursor + keyboard access for viewable pictures
  const mark = root => root.querySelectorAll?.(IMG_SEL).forEach(im => { if (!im.classList.contains('gv-zoomable') && !im.closest('.gv-dlg')) { im.classList.add('gv-zoomable'); if (!im.title) im.title = 'Click to zoom / rotate'; } });
  mark(document);
  new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(n => n.nodeType === 1 && (n.matches?.(IMG_SEL) ? mark(n.parentNode || n) : mark(n))); }).observe(document.body, { childList: true, subtree: true });
}

// ============================================================================ 2 · new window + right-click menu
export function openNewWindow(url = location.href) {
  const w = Math.min(screen.availWidth || 1366, 1600), h = Math.min(screen.availHeight || 800, 1000);
  const win = window.open(url, '_blank', `popup=yes,width=${w},height=${h},left=${Math.max(0, (screen.availWidth - w) / 2 + 24)},top=${Math.max(0, (screen.availHeight - h) / 2 + 24)}`);
  if (!win) { toast('The browser blocked the new window — allow pop-ups for this site.'); window.open(url, '_blank'); }
  return win;
}
let menu = null;
const closeMenu = () => { menu?.remove(); menu = null; };
function openMenu(e, items) {
  closeMenu(); addCss();
  menu = document.createElement('div'); menu.className = 'gx-menu'; menu.setAttribute('role', 'menu');
  menu.innerHTML = items.map((x, k) => x === '-' ? '<hr>' : x.tip ? `<div class="gx-tip">${esc(x.tip)}</div>` : `<button type="button" role="menuitem" data-k="${k}" ${x.disabled ? 'disabled' : ''}>${x.icon || ''}<span>${esc(x.label)}</span>${x.kbd ? `<kbd>${esc(x.kbd)}</kbd>` : ''}</button>`).join('');
  topHost().appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(6, Math.min(e.clientX, innerWidth - r.width - 6))}px`;
  menu.style.top = `${Math.max(6, Math.min(e.clientY, innerHeight - r.height - 6))}px`;
  menu.onclick = ev => { const b = ev.target.closest('[data-k]'); if (!b) return; const it = items[+b.dataset.k]; closeMenu(); it.run?.(); };
  menu.addEventListener('keydown', ev => {
    const bs = [...menu.querySelectorAll('button:not(:disabled)')], k = bs.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); bs[(k + 1) % bs.length]?.focus(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); bs[(k - 1 + bs.length) % bs.length]?.focus(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMenu(); }
  });
  menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}
function hookContextMenu(prof) {
  const can = p => (prof?.__can ? prof.__can(p) : true);
  document.addEventListener('contextmenu', e => {
    if (e.shiftKey || e.defaultPrevented) return;                                   // Shift + right-click: the browser's own menu
    if (e.target.closest('input, textarea, select, [contenteditable="true"], .gv-dlg, iframe')) return;   // typing fields keep copy / paste
    e.preventDefault();
    const sel = String(getSelection?.() || '').trim();
    const a = e.target.closest('a[href]'), img = e.target.closest('img');
    const href = a && !/^(javascript:|#)/.test(a.getAttribute('href') || '') ? a.href : '';
    const items = [];
    if (href) items.push({ label: 'Open link in new window', icon: IC.link, run: () => openNewWindow(href) }, { label: 'Open link in new tab', icon: IC.ext, run: () => window.open(href, '_blank') }, '-');
    if (img && img.src && /^(https?:|blob:|data:image)/.test(img.src) && !img.closest('.pp-brand, .pp-mobile-logo')) items.push({ label: 'View image (zoom / rotate)', icon: IC.img, run: () => { const g = img.matches(IMG_SEL) ? viewerGroup(img) : { list: [{ src: img.currentSrc || img.src, name: img.alt || 'Image' }], start: 0 }; openImageViewer(g.list, g.start); } }, '-');
    items.push({ label: 'Add new window', icon: IC.win, kbd: 'Alt+N', run: () => openNewWindow() });
    if (can('billing') && !/billing\.html$/.test(location.pathname)) items.push({ label: 'New billing window', icon: IC.cart, run: () => openNewWindow('billing.html') });
    if (can('purchases')) items.push({ label: 'New purchase bill window', icon: IC.truck, run: () => openNewWindow('purchases.html?new=1') });
    items.push('-');
    if (sel) items.push({ label: 'Copy', icon: IC.copy, kbd: 'Ctrl+C', run: () => navigator.clipboard?.writeText(sel).then(() => toast('Copied')).catch(() => document.execCommand('copy')) });
    items.push(
      { label: 'Search on this page', icon: IC.search, kbd: 'Ctrl+F', run: () => focusPageSearch() },
      { label: 'Back', icon: IC.back, kbd: 'Alt+←', disabled: history.length < 2, run: () => history.back() },
      { label: 'Forward', icon: IC.fwd, run: () => history.forward() },
      { label: 'Reload', icon: IC.reload, kbd: 'F5', run: () => location.reload() },
      { label: 'Print this page', icon: IC.pr, run: () => window.print() },
      { label: 'Keyboard shortcuts', icon: IC.key, kbd: 'F1', run: () => showShortcutHelp() },
      { label: 'Page options (auto-refresh, idle sign-out)', icon: IC.reload, kbd: 'Alt+O', run: () => window.ppPageOptions?.() },
      { tip: 'Shift + right-click opens the browser menu' }
    );
    openMenu(e, items);
  });
  document.addEventListener('pointerdown', e => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
  addEventListener('blur', closeMenu); addEventListener('resize', closeMenu);
  document.addEventListener('scroll', closeMenu, true);
}

// ============================================================================ 3 · keyboard shortcuts
const PAGE_KEYS = [
  ['h', 'dashboard', 'Dashboard (home)'], ['b', 'billing', 'Billing'], ['m', 'medicines', 'Medicines'], ['i', 'inventory', 'Inventory'],
  ['p', 'purchases', 'Purchases'], ['s', 'sales', 'Sales'], ['r', 'returns', 'Returns'], ['c', 'customers', 'Customers'],
  ['x', 'expenses', 'Expenses'], ['a', 'finance', 'Finance (accounts)'], ['o', 'reports', 'Reports'], ['t', 'distributors', 'Distributors']
];
const pageShortcuts = [];   // [{ keys: 'Ctrl+P', label, run, when? }]
export function registerShortcuts(list) { pageShortcuts.push(...list); }
const comboOf = e => [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey && e.key.length > 1 ? 'Shift' : '', e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join('+');
const visible = el => !!el && el.offsetParent !== null && !el.disabled && getComputedStyle(el).visibility !== 'hidden';
// The page's own list search (Ctrl+F). Pages may mark theirs with data-page-search.
const SEARCH_SEL = ['[data-page-search]', '#q', '#search', '#searchInput', '#fSearch', '#purchaseSearch', '#salesSearch', '#exSearch', '#retSearch', 'input[type="search"]:not(#ppSearch):not(#ppSearchM)', 'input[placeholder^="Search" i]:not(#ppSearch)', '#ppSearch'];
export function focusPageSearch() {
  const host = topHost();
  const scopes = host === document.body ? [document] : [host];
  for (const sc of scopes) for (const s of SEARCH_SEL) {
    const el = [...sc.querySelectorAll(s)].find(visible);
    if (el) {
      el.closest('.md-search')?.classList.add('open');
      el.focus(); el.select?.();
      el.classList.add('gk-flash'); setTimeout(() => el.classList.remove('gk-flash'), 900);
      el.scrollIntoView({ block: 'nearest' });
      return true;
    }
  }
  const g = document.getElementById('ppSearch');
  if (g) { g.focus(); return true; }
  return false;
}
function clickPrintInOpenDialog() {
  const d = [...document.querySelectorAll('dialog[open]')].filter(x => !x.classList.contains('gk-dlg')).pop();
  if (!d) return false;
  const b = [...d.querySelectorAll('[data-print], #pr, #abPrint, button')].find(x => visible(x) && (x.matches('[data-print], #pr, #abPrint') || /^\s*(🖨\s*)?print\b/i.test(x.textContent)));
  if (b) { b.click(); return true; }
  return false;
}
// The page's main "add / new" button (Insert key)
function mainAddButton() {
  if (document.querySelector('dialog[open]')) return null;
  const ids = ['#newPurchase', '#newSale', '#addMed', '#addMedicine', '#addBtn', '#newBtn', '#newExpense', '#addExpense', '#addCustomer', '#newCustomer', '#addDist', '#newDist', '#newNote', '#addStaff', '#newReturn', '#gen'];
  for (const id of ids) { const b = document.querySelector(id); if (visible(b)) return b; }
  return [...document.querySelectorAll('.pos-head-actions .pos-btn-solid, .pos-head-actions a.pos-btn-solid')].find(visible) || null;
}
// Ctrl + S: the save / submit button of the form in the open pop-up
function saveButtonInDialog() {
  const d = [...document.querySelectorAll('dialog[open]')].filter(x => !x.classList.contains('gk-dlg') && !x.classList.contains('gv-dlg')).pop();
  if (!d) return null;
  const cands = [...d.querySelectorAll('button[type="submit"], button.pos-btn-solid, button.solid, #beSave, #postNow, #saveDraft')].filter(b => visible(b) && !b.disabled);
  return cands.find(b => /^\s*(save|post|submit|add|record|update|apply|confirm)/i.test(b.textContent)) || cands.find(b => b.type === 'submit') || null;
}
let helpExtra = [];
export function setShortcutHelp(sectionTitle, rows) { helpExtra = [[sectionTitle, rows]]; }
export function showShortcutHelp() {
  addCss();
  document.getElementById('gkHelp')?.remove();
  const d = document.createElement('dialog'); d.id = 'gkHelp'; d.className = 'gk-dlg';
  const row = (k, t) => `<div class="gk-row"><span>${esc(t)}</span><span>${k.split(' / ').map(x => `<kbd>${esc(x)}</kbd>`).join(' / ')}</span></div>`;
  const page = [...helpExtra, ...(pageShortcuts.length ? [['On this page', pageShortcuts.filter(s => s.label).map(s => [s.keys, s.label])]] : [])];
  d.innerHTML = `<h3>Keyboard shortcuts</h3><p>Work faster without the mouse. Shortcuts with letters do not run while you type in a box (except Ctrl / Alt ones).</p>
    <div class="gk-cols">
      ${page.map(([t, rows]) => `<h4>${esc(t)}</h4>${rows.map(([k, l]) => row(k, l)).join('')}`).join('')}
      <h4>Everywhere</h4>
      ${row('Ctrl+F', 'Search on this page')}${row('Ctrl+K', 'Search medicines, bills, customers')}${row('Ctrl+P', 'Print (the open bill, or this page)')}
      ${row('Alt+N', 'Open this page in a new window')}${row('Alt+O', 'Page options (auto-refresh, idle sign-out)')}${row('Alt+Shift+B', 'New billing window')}${row('Alt+Shift+P', 'New purchase bill window')}
      ${row('Insert', 'Add new (the main button of the page)')}${row('Ctrl+S', 'Save the open form')}${row('Ctrl+E', 'Export the list')}${row('Alt+PageDown / Alt+PageUp', 'Next / previous page of the list')}
      ${row('Esc', 'Close the pop-up / menu')}${row('F5', 'Reload')}${row('Alt+← / Alt+→', 'Back / forward')}${row('F1 / Ctrl+/', 'This list')}${row('Shift + right-click', 'Browser menu (right-click = quick menu)')}
      <h4>Go to page (Alt + letter)</h4>
      ${PAGE_KEYS.map(([k, , l]) => row(`Alt+${k.toUpperCase()}`, l)).join('')}
      <h4>Image viewer</h4>
      ${row('+ / −', 'Zoom in / out (or mouse wheel, pinch)')}${row('0 / 1', 'Fit to screen / actual size')}${row('R / Shift+R', 'Rotate right / left')}${row('F', 'Flip')}${row('E', 'Darken faded text')}${row('← / →', 'Previous / next picture')}${row('D / P', 'Download / print')}
    </div><div class="gk-foot"><button type="button" data-x>Close</button></div>`;
  topHost().appendChild(d);
  d.querySelector('[data-x]').onclick = () => { d.close(); d.remove(); };
  d.addEventListener('close', () => d.remove());
  d.showModal();
}
function hookKeys(prof) {
  const can = p => (prof?.__can ? prof.__can(p) : true);
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing) return;
    if (document.querySelector('.gv-dlg[open]')) return;          // the viewer handles its own keys
    const combo = comboOf(e);
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    // page shortcuts first
    for (const s of pageShortcuts) {
      if (s.keys.split(' / ').some(k => k.toLowerCase() === combo.toLowerCase()) && (!s.when || s.when(e))) {
        if (typing && !/Ctrl|Alt|^F\d/.test(combo) && !s.inInputs) continue;
        e.preventDefault(); s.run(e); return;
      }
    }
    const go = fn => { e.preventDefault(); fn(); };
    if (combo === 'Ctrl+F') return go(() => { if (!focusPageSearch()) toast('No search box on this page.'); });
    if (combo === 'F1' || combo === 'Ctrl+/') return go(showShortcutHelp);
    if (combo === 'Ctrl+P') { if (clickPrintInOpenDialog()) e.preventDefault(); return; }    // otherwise the browser prints the page
    if (combo === 'Alt+N') return go(() => openNewWindow());
    if (combo === 'Alt+O' && window.ppPageOptions) return go(() => window.ppPageOptions());
    if (combo === 'Alt+Shift+B' && can('billing')) return go(() => openNewWindow('billing.html'));
    if (combo === 'Alt+Shift+P' && can('purchases')) return go(() => openNewWindow('purchases.html?new=1'));
    if (combo === 'Insert' && !typing) return go(() => { const b = mainAddButton(); if (b) b.click(); else toast('Nothing to add on this page.'); });
    if (combo === 'Ctrl+E') { const b = [...document.querySelectorAll('#exportBtn, [data-shortcut="export"]')].find(visible); if (b && !document.querySelector('dialog[open]')) return go(() => b.click()); return; }
    if (combo === 'Ctrl+S') { const b = saveButtonInDialog(); if (b) return go(() => b.click()); return; }
    if (combo === 'Alt+PageDown' || combo === 'Alt+PageUp') {
      const want = combo === 'Alt+PageDown' ? /next/i : /previous/i;
      const b = [...document.querySelectorAll('button[aria-label]')].find(x => want.test(x.getAttribute('aria-label')) && /page/i.test(x.getAttribute('aria-label')) && visible(x));
      if (b) return go(() => b.click());
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.length === 1) {
      const pk = PAGE_KEYS.find(([k]) => k === e.key.toLowerCase());
      if (pk && can(pk[1])) return go(() => { location.href = `${pk[1]}.html`; });
    }
    if (e.key === 'Escape' && menu) return go(closeMenu);
  });
}

// v99.9: KPI numbers (₹1,01,000 …) shrink to fit their card instead of spilling out of it
function fitKpis() {
  const fit = () => {
    for (const el of document.querySelectorAll('.dz-kpi strong, .md-kpi strong')) {
      el.style.fontSize = '';
      if (!el.clientWidth || el.scrollWidth <= el.clientWidth + 1) continue;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      while (el.scrollWidth > el.clientWidth + 1 && size > base * 0.6) { size -= 1; el.style.fontSize = size + 'px'; }
    }
  };
  let t = null;
  const soon = () => { clearTimeout(t); t = setTimeout(fit, 120); };
  new MutationObserver(muts => { if (muts.some(m => (m.target.closest ? m.target : m.target.parentElement)?.closest?.('.dz-kpi, .md-kpi') || [...m.addedNodes].some(n => n.querySelector?.('.dz-kpi')))) soon(); })
    .observe(document.body, { childList: true, subtree: true, characterData: true });
  addEventListener('resize', soon);
  soon();
}

export function installGlobalUi(prof, canFn) {
  if (installed) return;
  installed = true;
  if (prof && canFn) Object.defineProperty(prof, '__can', { value: p => canFn(prof.role, p), enumerable: false });
  addCss();
  hookImages();
  hookContextMenu(prof);
  fitKpis();
  hookKeys(prof);
  window.ppOpenImageViewer = openImageViewer;
  window.ppOpenFile = openFile;
  window.ppNewWindow = openNewWindow;
}

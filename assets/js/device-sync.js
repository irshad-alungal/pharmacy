// v99.5 · Sync on this billing computer: settings, push queue and the panel shown in Billing and Settings.
//
//  Download — the medicine list and batch stock kept on this computer (local-catalog.js).
//             Automatic (every 20 s / 1 min / 5 min) or "Download now" for a full fresh copy.
//  Push     — bills are saved straight to the database. Only when the internet drops while a bill
//             is being saved is it kept here ("waiting") and pushed later: automatically when the
//             internet is back, or with "Push now". finalize_sale_push (0054) saves each bill once,
//             even if it is pushed twice.
//
// Settings are per computer (localStorage), so each billing laptop can have its own.

import { sb } from './supabase-client.js?v=100.7.0';
import { esc } from './utils.js?v=100.7.0';
import { isDesktop, desktopFolders, desktopChoose, desktopClear, desktopOpen } from './desktop-folder.js?v=100.7.0';
import { folderSupported, getFcSettings, saveFcSettings, getFcStatus, onFc, getFolder, chooseFolder, forgetFolder, folderPermission, runFolderCopy } from './folder-copy.js?v=100.7.0';

const SET_KEY = 'pp_sync_settings_v1';
export const SYNC_DEFAULTS = { autoDownload: true, everySec: 20, autoPush: true };
export function getSyncSettings() {
  try { return { ...SYNC_DEFAULTS, ...JSON.parse(localStorage.getItem(SET_KEY) || '{}') }; } catch { return { ...SYNC_DEFAULTS }; }
}
export function saveSyncSettings(s) {
  const v = { ...getSyncSettings(), ...s };
  try { localStorage.setItem(SET_KEY, JSON.stringify(v)); } catch { /* ignore */ }
  dispatchEvent(new CustomEvent('pp-sync-settings', { detail: v }));
  return v;
}

const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = t => t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '';
const ago = t => { if (!t) return 'never'; const s = Math.round((Date.now() - t) / 1000); return s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : when(t); };

// "the request never got an answer" (no internet, Supabase unreachable) — as opposed to the
// database saying no (stock changed, permission …), which a retry would not fix.
export function isNetworkError(error, status) {
  if (!error) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(error.message || error || '');
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out|aborted|err_internet|err_network|connection/i.test(msg)) return true;
  return (status === 0 || status >= 500) && !error.code;
}
export const isMissingFn = e => /finalize_sale_push|schema cache|Could not find the function|does not exist/i.test(String(e?.message || ''));

// ---------------------------------------------------------------------------
// Push queue (outbox) — kept in localStorage, per branch
// ---------------------------------------------------------------------------
export function createOutbox({ branchId, onChange } = {}) {
  const KEY = `pp_outbox_v1:${branchId || 'branch'}`;
  let pushing = null, timer = null;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
  const write = list => {
    const keep = list.filter(e => e.status !== 'done' || Date.now() - new Date(e.doneAt || 0).getTime() < 24 * 3600 * 1000);
    try { localStorage.setItem(KEY, JSON.stringify(keep)); } catch { /* full */ }
    changed();
  };
  const listeners = new Set(onChange ? [onChange] : []);
  const counts = () => { const l = read(); return { waiting: l.filter(e => e.status === 'waiting').length, problem: l.filter(e => e.status === 'problem').length, done: l.filter(e => e.status === 'done').length }; };
  const changed = () => { const c = counts(); for (const f of listeners) { try { f(c); } catch { /* ignore */ } } };
  addEventListener('storage', e => { if (e.key === KEY) changed(); });

  function add(entry) {
    const l = read();
    if (!l.some(e => e.ref === entry.ref)) l.push({ status: 'waiting', tries: 0, ...entry });
    write(l);
  }
  const update = (ref, patch) => write(read().map(e => e.ref === ref ? { ...e, ...patch } : e));
  const remove = ref => write(read().filter(e => e.ref !== ref));

  // Push every waiting bill, oldest first. Stops at the first "no internet".
  async function push({ manual = false } = {}) {
    if (pushing) return pushing;
    pushing = (async () => {
      const res = { sent: 0, already: 0, problems: 0, offline: false, invoices: [] };
      for (const e of read().filter(x => x.status === 'waiting' || (manual && x.status === 'problem' && x.retryable))) {
        let data, error, status;
        try { ({ data, error, status } = await sb.rpc('finalize_sale_push', { p_cart: e.ref, ...e.args, p_made_at: e.madeAt })); }
        catch (err) { error = err; }
        if (error && isNetworkError(error, status)) { res.offline = true; update(e.ref, { tries: (e.tries || 0) + 1, lastTry: new Date().toISOString() }); break; }
        if (error) {
          res.problems++;
          update(e.ref, { status: 'problem', error: String(error.message || error), retryable: isMissingFn(error), tries: (e.tries || 0) + 1, lastTry: new Date().toISOString() });
          continue;
        }
        if (data?.already) res.already++; else res.sent++;
        res.invoices.push(data);
        update(e.ref, { status: 'done', invoice: data, doneAt: new Date().toISOString(), error: null });
      }
      return res;
    })().finally(() => { pushing = null; });
    return pushing;
  }

  // a bill the database refused (e.g. stock changed): back to Hold Bills, where Resume re-allocates
  async function toHold(ref) {
    const e = read().find(x => x.ref === ref); if (!e) return;
    const a = e.args || {};
    const byMed = new Map();
    for (const l of e.lines || []) byMed.set(l.medicine_id, { medicine_id: l.medicine_id, qty: l.qty, discount_pct: l.discount_pct ?? null, edits: [], batch_id: null });
    const { error } = await sb.from('held_bills').insert({
      label: `Not uploaded ${when(e.madeAt)}${e.customer ? ' · ' + e.customer : ''}`.slice(0, 120),
      customer_id: a.p_customer ?? null,
      discount: a.p_discount || 0,
      cart: [...byMed.values()].concat(a.p_patient ? [{ type: 'patient', ...a.p_patient }] : []),
      payments: (a.p_payments || []).map(p => ({ method: p.method, amount: String(p.amount) }))
    });
    if (error) throw error;
    remove(ref);
  }

  function start() {
    stop();
    const tick = () => { if (getSyncSettings().autoPush && counts().waiting && navigator.onLine !== false) push(); };
    timer = setInterval(tick, 15000);
    addEventListener('online', () => setTimeout(tick, 1500));
    tick();
  }
  const stop = () => clearInterval(timer);
  return { add, update, remove, list: read, counts, push, toHold, start, stop, on: f => listeners.add(f), off: f => listeners.delete(f) };
}

// ---------------------------------------------------------------------------
// Panel (Billing dialog and Settings → This Computer · Sync)
// ---------------------------------------------------------------------------
const CSS = `
.ds{display:grid;gap:14px}
.ds-box{border:1px solid #e3e9f2;border-radius:14px;padding:14px 16px;background:#fff}
.ds-h{display:flex;align-items:center;gap:8px;margin:0 0 4px;font-size:1rem;font-weight:800;color:#0b2a55}
.ds-sub{margin:0 0 12px;color:#5b6b85;font-size:.84rem;line-height:1.45}
.ds-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:12px}
.ds-stat{background:#f5f8fc;border-radius:10px;padding:8px 10px}
.ds-stat b{display:block;font-size:1.05rem;color:#0b2a55}
.ds-stat span{font-size:.74rem;color:#5b6b85}
.ds-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.ds-row+.ds-row{margin-top:10px}
.ds-tog{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:.9rem;color:#1d2b44;cursor:pointer}
.ds .ds-tog input{width:18px;height:18px;accent-color:#0b63ce}
.ds select{border:1px solid #cfd9e6;border-radius:8px;padding:6px 8px;font:inherit;font-size:.88rem;background:#fff}
.ds button.ds-btn{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:10px;padding:9px 14px;font:inherit;font-weight:800;font-size:.88rem;cursor:pointer;background:#0b63ce;color:#fff}
.ds button.ds-btn.alt{background:#fff;color:#0b3a73;border:1.5px solid #cfd9e6}
.ds button.ds-btn.warn{background:#fff;color:#b42318;border:1.5px solid #f2c4c0}
.ds button.ds-btn:disabled{opacity:.55;cursor:default}
.ds button.ds-btn:hover:not(:disabled){filter:brightness(.95)}
.ds .ds-tog input{box-shadow:none;outline-offset:2px}
.ds-msg{font-size:.85rem;color:#12813a;min-height:1.2em}
.ds-msg.err{color:#b42318}
.ds-list{width:100%;border-collapse:collapse;margin-top:10px;font-size:.85rem}
.ds-list th{text-align:left;font-size:.74rem;color:#5b6b85;font-weight:700;padding:6px 8px;border-bottom:1px solid #e3e9f2}
.ds-list td{padding:8px;border-bottom:1px solid #eef2f7;vertical-align:top}
.ds-list td.num{text-align:right;white-space:nowrap}
.ds-st{display:inline-block;font-size:.72rem;font-weight:800;border-radius:999px;padding:2px 8px;white-space:nowrap}
.ds-st.waiting{background:#fff4dc;color:#8a5a00}.ds-st.problem{background:#fdecea;color:#b42318}.ds-st.done{background:#e8f7ee;color:#12813a}
.ds-err{display:block;color:#b42318;font-size:.78rem;margin-top:3px}
.ds-act{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.ds .ds-act button,.ds .ds-act a{border:1px solid #cfd9e6;background:#fff;border-radius:8px;padding:4px 9px;font:inherit;font-size:.78rem;font-weight:700;color:#0b3a73;cursor:pointer;text-decoration:none}
.ds-empty{color:#5b6b85;font-size:.86rem;padding:8px 0 0}
@media (max-width:640px){.ds-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.ds-list .ds-hide{display:none}}
`;
function injectCss() { if (document.getElementById('ds-css')) return; const s = document.createElement('style'); s.id = 'ds-css'; s.textContent = CSS; document.head.appendChild(s); }

export function mountSyncPanel(el, opts) {
  if (el._dsPanel) { el._dsPanel.render(); return el._dsPanel; }   // opened again: same panel, fresh view
  el._dsPanel = makePanel(el, opts);
  return el._dsPanel;
}
function makePanel(el, { catalog, outbox, canDelete = false, admin = false, confirmFn = t => Promise.resolve(confirm(t)) }) {
  injectCss();
  let policy = null, folderName = null, perm = 'none', progress = '';
  const refreshFolder = async () => {
    if (isDesktop()) { try { window.__ppFolders = await desktopFolders(); } catch { /* ignore */ } }
    try { const h = await getFolder(); folderName = h ? (h.name || 'app storage') : null; perm = h ? await folderPermission(false) : 'none'; } catch { folderName = null; }
    try { const { data } = await sb.rpc('folder_copy_policy'); policy = data || null; } catch { policy = null; }
    if (el.isConnected) render();
  };
  refreshFolder();
  let msg = '', msgErr = false;
  const say = (t, err = false) => { msg = t; msgErr = err; const m = el.querySelector('[data-msg]'); if (m) { m.textContent = t; m.classList.toggle('err', err); } };

  function folderBox() {
    const f = getFcSettings(), st = getFcStatus(), last = st.last;
    const head = `<h3 class="ds-h">Full copy of the database in a folder</h3>
      <p class="ds-sub">A copy of the data kept in a folder on this computer, updated by itself: only changes every ${f.everyMin} min, everything again every ${f.fullEveryDays} days.</p>`;
    if (!folderSupported()) return `<div class="ds-box">${head}<p class="ds-sub" style="color:#b42318">This app or browser cannot write to a folder. It works in Google Chrome and Microsoft Edge, and in desktop apps built on them.</p></div>`;
    const noRpc = policy === null;
    const denied = policy && !policy.allowed;
    return `<div class="ds-box" data-fc>
      ${head}
      ${noRpc ? '<p class="ds-sub" style="color:#8a5a00">Run database migration 0055 to use the folder copy.</p>' : ''}
      ${denied ? '<p class="ds-sub" style="color:#b42318">Staff logins cannot make the folder copy. An Admin can allow it in Settings → This Computer · Sync, or sign in as Admin on this computer.</p>' : ''}
      ${policy?.allowed ? `<p class="ds-sub" style="margin-top:-6px">This login copies <b>${policy.scope === 'all' ? 'every table' : 'billing data (medicines, stock, customers, sales, returns)'}</b>.</p>` : ''}
      <div class="ds-stats">
        <div class="ds-stat"><b>${esc(folderName ? folderName : 'Not chosen')}</b><span>Folder</span></div>
        <div class="ds-stat"><b>${last ? last.rows.toLocaleString('en-IN') : '—'}</b><span>Rows copied</span></div>
        <div class="ds-stat"><b data-k="fclast">${st.running ? 'Copying…' : ago(st.lastRun)}</b><span>Last copy</span></div>
        <div class="ds-stat"><b>${st.lastFull ? ago(st.lastFull) : '—'}</b><span>Last full copy</span></div>
      </div>
      ${perm === 'prompt' || perm === 'denied' ? `<p class="ds-sub" style="color:#8a5a00">The app needs permission to write to the folder again (after a restart). <button type="button" class="ds-btn alt" data-fc="allow" style="padding:5px 10px">Allow</button></p>` : ''}
      ${st.error ? `<p class="ds-sub" style="color:#b42318">Last copy failed: ${esc(st.error)}</p>` : ''}
      ${st.running || progress ? `<p class="ds-sub" data-k="fcstep">${esc(progress || st.step || '')}</p>` : ''}
      <div class="ds-row">
        <label class="ds-tog"><input type="checkbox" data-fcset="enabled" ${f.enabled ? 'checked' : ''}> Copy automatically</label>
        <select data-fcset="everyMin" aria-label="How often" ${f.enabled ? '' : 'disabled'}>
          ${[[15, 'changes every 15 min'], [30, 'changes every 30 min'], [60, 'changes every hour'], [180, 'changes every 3 hours']].map(([v, l]) => `<option value="${v}" ${+f.everyMin === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <select data-fcset="fullEveryDays" aria-label="Full copy" ${f.enabled ? '' : 'disabled'}>
          ${[[1, 'full copy daily'], [7, 'full copy weekly'], [30, 'full copy monthly']].map(([v, l]) => `<option value="${v}" ${+f.fullEveryDays === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
      <div class="ds-row">
        <button type="button" class="ds-btn${folderName ? ' alt' : ''}" data-fc="choose" ${noRpc || denied ? 'disabled' : ''}>📁 ${folderName ? 'Change folder' : 'Choose folder'}</button>
        <button type="button" class="ds-btn" data-fc="now" ${!folderName || noRpc || denied || st.running ? 'disabled' : ''}>⟳ Copy changes now</button>
        <button type="button" class="ds-btn alt" data-fc="full" ${!folderName || noRpc || denied || st.running ? 'disabled' : ''}>Full copy now</button>
        ${folderName ? '<button type="button" class="ds-btn warn" data-fc="forget">Stop using this folder</button>' : ''}
        ${isDesktop() && folderName ? '<button type="button" class="ds-btn alt" data-fc="open">Open folder</button>' : ''}
      </div>
      ${isDesktop() ? `<p class="ds-sub" style="margin-top:10px">Extra copy (a second place — USB drive, Google Drive / OneDrive folder): <b>${esc(window.__ppFolders?.mirror?.name || 'not set')}</b>
        <button type="button" class="ds-btn alt" data-fc="mirror">📁 ${window.__ppFolders?.mirror ? 'Change' : 'Choose'}</button>${window.__ppFolders?.mirror ? ' <button type="button" class="ds-btn warn" data-fc="mirror-clear">Remove</button>' : ''}</p>` : ''}
      <div class="ds-row" style="display:none">
      </div>
      ${admin && policy ? `<div class="ds-row" style="border-top:1px solid #eef2f7;padding-top:10px;margin-top:12px">
        <label class="ds-tog"><input type="checkbox" data-fcstaff ${policy.staff_allowed ? 'checked' : ''}> Allow billing staff logins to make the folder copy (billing data only) — for all computers</label></div>` : ''}
    </div>`;
  }

  function render() {
    const s = getSyncSettings(), st = catalog?.status?.() || {}, c = outbox.counts(), list = outbox.list().slice().reverse();
    el.innerHTML = `
      <div class="ds">
        <div class="ds-box">
          <h3 class="ds-h">Medicine list on this computer (download)</h3>
          <p class="ds-sub">Billing searches this copy instantly. Only changes are downloaded; "Download now" makes a full fresh copy.</p>
          <div class="ds-stats">
            <div class="ds-stat"><b data-k="meds">${st.disabled ? '—' : (st.medicines || 0).toLocaleString('en-IN')}</b><span>Medicines</span></div>
            <div class="ds-stat"><b>${st.disabled ? '—' : (st.batches || 0).toLocaleString('en-IN')}</b><span>Batches in stock</span></div>
            <div class="ds-stat"><b>${st.disabled ? '—' : (st.sizeMB != null ? st.sizeMB.toFixed(1) + ' MB' : '—')}</b><span>Size</span></div>
            <div class="ds-stat"><b data-k="last">${st.disabled ? 'Off' : ago(st.lastSync)}</b><span>Last download</span></div>
          </div>
          ${st.disabled ? '<p class="ds-sub" style="color:#b42318">Run database migration 0053 to keep a copy on this computer. Billing searches online until then.</p>' : ''}
          ${st.error && !st.disabled ? `<p class="ds-sub" style="color:#8a5a00">Last download failed (${esc(st.error)}). The copy on this computer is still used; it will try again.</p>` : ''}
          <div class="ds-row">
            <label class="ds-tog"><input type="checkbox" data-set="autoDownload" ${s.autoDownload ? 'checked' : ''}> Download changes automatically</label>
            <select data-set="everySec" aria-label="How often" ${s.autoDownload ? '' : 'disabled'}>
              ${[[20, 'every 20 seconds'], [60, 'every minute'], [300, 'every 5 minutes']].map(([v, l]) => `<option value="${v}" ${+s.everySec === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          <div class="ds-row">
            <button type="button" class="ds-btn" data-do="download" ${st.disabled ? 'disabled' : ''}>⟳ Download now (refresh copy)</button>
            <button type="button" class="ds-btn alt" data-do="clear" ${st.disabled ? 'disabled' : ''}>Clear copy</button>
          </div>
        </div>

        <div class="ds-box">
          <h3 class="ds-h">Bills to upload (push)</h3>
          <p class="ds-sub">Every bill goes straight to the database while the internet works. If the internet drops while a bill is saved, it is kept here and pushed later. A bill is never saved twice.</p>
          <div class="ds-row">
            <label class="ds-tog"><input type="checkbox" data-set="autoPush" ${s.autoPush ? 'checked' : ''}> Push automatically when the internet is back</label>
          </div>
          <div class="ds-row">
            <button type="button" class="ds-btn" data-do="push" ${c.waiting + c.problem ? '' : 'disabled'}>⬆ Push now${c.waiting ? ` (${c.waiting} waiting)` : ''}</button>
            <span class="ds-sub" style="margin:0">${c.waiting} waiting · ${c.problem} need attention · ${c.done} uploaded today</span>
          </div>
          ${list.length ? `<table class="ds-list"><thead><tr><th>Made</th><th class="ds-hide">Customer · items</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
            ${list.map(e => `<tr data-ref="${esc(e.ref)}">
              <td>${esc(when(e.madeAt))}<br><small style="color:#5b6b85">${esc(e.by || '')}</small></td>
              <td class="ds-hide">${esc(e.customer || 'Walk-in')}<br><small style="color:#5b6b85">${esc((e.lines || []).map(l => `${l.name} × ${l.qty}`).join(', ').slice(0, 140))}</small></td>
              <td class="num">${inr(e.total)}</td>
              <td>${e.status === 'done' ? `<span class="ds-st done">Uploaded${e.invoice?.invoice_no ? ' · ' + esc(e.invoice.invoice_no) : ''}</span>`
                : e.status === 'problem' ? `<span class="ds-st problem">Needs attention</span><span class="ds-err">${esc(e.error || '')}</span>`
                : `<span class="ds-st waiting">Waiting</span>${e.tries ? `<small style="display:block;color:#5b6b85">tried ${e.tries}×</small>` : ''}`}</td>
              <td><div class="ds-act">
                ${e.status === 'done' && e.invoice?.id ? `<a href="invoice-view.html?id=${encodeURIComponent(e.invoice.id)}" target="_blank" rel="noopener">Print</a>` : ''}
                ${e.status === 'problem' ? `<button type="button" data-hold>To Hold Bills</button>` : ''}
                ${e.status !== 'done' && canDelete ? `<button type="button" data-del>Delete</button>` : ''}
                ${e.status === 'done' ? `<button type="button" data-del>Hide</button>` : ''}
              </div></td></tr>`).join('')}
          </tbody></table>` : '<p class="ds-empty">Nothing waiting — every bill from this computer is in the database.</p>'}
        </div>
        ${folderBox()}
        <div class="ds-msg${msgErr ? ' err' : ''}" data-msg role="status">${esc(msg)}</div>
      </div>`;
  }

  el.addEventListener('change', async e => {
    if (e.target.dataset.fcset) {
      const k = e.target.dataset.fcset;
      saveFcSettings({ [k]: e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value) });
      say('Saved for this computer.'); render(); return;
    }
    if (e.target.hasAttribute('data-fcstaff')) {
      const { data, error } = await sb.rpc('folder_copy_policy_save', { p_staff: e.target.checked });
      if (error) say(error.message, true); else { policy = data; say(e.target.checked ? 'Staff logins may now make the folder copy (billing data only).' : 'Staff logins can no longer make the folder copy.'); }
      render(); return;
    }
    const k = e.target.dataset.set; if (!k) return;
    saveSyncSettings({ [k]: e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value) });
    say(k === 'autoPush' ? (e.target.checked ? 'Bills will be pushed automatically.' : 'Automatic push is off — use "Push now".')
      : 'Saved for this computer.');
    render();
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.dataset.busy) return;
    const ref = b.closest('[data-ref]')?.dataset.ref;
    b.dataset.busy = '1';
    try {
      if (b.dataset.fc === 'choose') {
        await chooseFolder(); await refreshFolder();
        say('Folder chosen. Making the first full copy…');
        progress = 'Starting…'; render();
        const r = await runFolderCopy({ full: true, reason: 'first', onProgress: t => { progress = t; const x = el.querySelector('[data-k="fcstep"]'); if (x) x.textContent = t; } });
        progress = '';
        say(r?.skipped ? 'Copy did not start.' : `Copied ${r.rows.toLocaleString('en-IN')} rows from ${r.tables} tables into the folder.`);
      } else if (b.dataset.fc === 'now' || b.dataset.fc === 'full') {
        const full = b.dataset.fc === 'full';
        progress = 'Starting…'; render();
        const r = await runFolderCopy({ full, reason: 'manual', onProgress: t => { progress = t; const x = el.querySelector('[data-k="fcstep"]'); if (x) x.textContent = t; } });
        progress = '';
        say(r?.skipped ? (r.why === 'permission' ? 'Allow access to the folder first.' : 'Another window is copying right now.') : r.full
          ? `Full copy done: ${r.rows.toLocaleString('en-IN')} rows, ${r.tables} tables (${Math.round(r.ms / 1000)} s).`
          : `Copied ${r.changed.toLocaleString('en-IN')} changed row(s) (${Math.round(r.ms / 1000)} s).`, !!r?.skipped);
      } else if (b.dataset.fc === 'mirror') {
        const r = await desktopChoose('mirror'); await refreshFolder(); if (r) say(`Every copy and backup is now also saved in “${r.name}”.`);
      } else if (b.dataset.fc === 'mirror-clear') {
        await desktopClear('mirror'); await refreshFolder(); say('The extra copy folder was removed. The files already in it are kept.');
      } else if (b.dataset.fc === 'open') {
        desktopOpen('primary');
      } else if (b.dataset.fc === 'allow') {
        await folderPermission(true); await refreshFolder();
      } else if (b.dataset.fc === 'forget') {
        if (!(await confirmFn('Stop copying to this folder? The files already in it are kept.'))) return;
        await forgetFolder(); await refreshFolder(); say('This computer no longer copies to a folder.');
      } else if (b.dataset.do === 'download') {
        b.disabled = true; say('Downloading the full medicine list…');
        const st = await catalog.sync(true);
        say(st.error ? `Download failed: ${st.error}` : `Downloaded ${st.medicines.toLocaleString('en-IN')} medicines and ${st.batches.toLocaleString('en-IN')} batches.`, !!st.error);
      } else if (b.dataset.do === 'clear') {
        if (!(await confirmFn('Clear the medicine list kept on this computer? Billing searches online until it downloads again.'))) return;
        await catalog.clear(); try { (await import('./instant-cache.js?v=100.7.0')).clearInstantCache(); } catch { /* ignore */ } say('Copy cleared. "Download now" makes a fresh one.');
      } else if (b.dataset.do === 'push') {
        b.disabled = true; say('Pushing…');
        const r = await outbox.push({ manual: true });
        say(r.offline ? 'Still no internet — the bills stay here and will be pushed later.'
          : `Pushed ${r.sent} bill(s)${r.already ? `, ${r.already} were already saved` : ''}${r.problems ? `, ${r.problems} need attention` : ''}.`, r.offline || r.problems > 0);
      } else if (b.hasAttribute('data-hold') && ref) {
        await outbox.toHold(ref); say('Moved to Hold Bills. Open it in Billing → Hold Bills; Resume re-allocates the stock.');
      } else if (b.hasAttribute('data-del') && ref) {
        const ent = outbox.list().find(x => x.ref === ref);
        if (ent?.status !== 'done' && !(await confirmFn(`Delete this bill (${inr(ent?.total)}) from this computer? It has NOT been saved to the database and will be lost.`))) return;
        outbox.remove(ref); say(ent?.status === 'done' ? '' : 'Bill deleted from this computer.');
      }
    } catch (err) { progress = ''; say(err?.name === 'AbortError' ? 'No folder chosen.' : String(err?.message || err), err?.name !== 'AbortError'); }
    finally { delete b.dataset.busy; render(); }
  });
  const rerender = () => { if (el.isConnected) render(); };
  outbox.on(rerender);
  onFc(() => { if (el.isConnected && !el.querySelector('[data-busy]')) render(); });
  const t = setInterval(() => { if (!el.isConnected) { clearInterval(t); outbox.off(rerender); delete el._dsPanel; return; } const x = el.querySelector('[data-k="last"]'); if (x && catalog?.status) x.textContent = catalog.status().disabled ? 'Off' : ago(catalog.status().lastSync);
    const y = el.querySelector('[data-k="fclast"]'); if (y) { const st = getFcStatus(); y.textContent = st.running ? 'Copying…' : ago(st.lastRun); } }, 5000);
  render();
  return { render };
}

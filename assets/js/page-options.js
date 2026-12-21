// v100.5 · PAGE OPTIONS — shared by every signed-in page.
//  • Auto-refresh this page every 1 / 2 / 5 / 10 / 15 minutes (per page; only when nothing is being typed or open).
//  • Sign out automatically after 10 / 20 / 30 / 60 idle minutes (this computer; a 60-second warning comes first).
//  • "No internet" notice at the top of every page, and "back online" when it returns.
// Open it from the user menu (top right → Page options), right-click → Page options, or Alt+O.
// Settings are kept on this computer (localStorage) — nothing is stored in the database.
import { signOut } from './auth.js?v=100.6.0';

const KEY = 'pp_page_options_v1';
const READ_ONLY_REFRESH = /(dashboard|sales|returns|purchases|expenses|finance|reports|customers|distributors|medicines|inventory|delivery|dc-notes|notes|whatsapp|documents|staff|audit-logs)\.html$/i;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pageName = () => location.pathname.split('/').pop() || 'index.html';

export const readOptions = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const saveOptions = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* private mode */ } };
export const refreshAllowedHere = () => READ_ONLY_REFRESH.test(location.pathname);

let prof = null, refreshTimer = null, idleTimer = null, warnTimer = null, warnEl = null, chip = null, lastLoad = Date.now(), lastActive = Date.now();

function css() {
  if (document.getElementById('po-css')) return;
  const st = document.createElement('style'); st.id = 'po-css';
  st.textContent = `
  .po-net{position:fixed;left:0;right:0;top:0;z-index:100001;background:#b42318;color:#fff;text-align:center;font:600 .86rem Inter,system-ui,sans-serif;padding:7px 12px;transform:translateY(-110%);transition:transform .2s}
  .po-net.show{transform:none}.po-net.ok{background:#0b7a14}
  .po-chip{position:fixed;left:12px;bottom:12px;z-index:9000;background:#0d1b4b;color:#fff;border:0;border-radius:999px;padding:6px 12px;font:600 .74rem Inter,system-ui,sans-serif;cursor:pointer;opacity:.82;box-shadow:0 6px 18px rgba(13,27,75,.25)}
  .po-chip:hover{opacity:1}.po-chip[hidden]{display:none}
  .po-warn{position:fixed;right:16px;bottom:16px;z-index:100002;background:#fff;border:1px solid #f0b429;border-left:5px solid #f0b429;border-radius:12px;padding:12px 16px;max-width:320px;box-shadow:0 14px 40px rgba(13,27,75,.25);font:500 .88rem Inter,system-ui,sans-serif;color:#10213d}
  .po-warn b{display:block;margin-bottom:4px}.po-warn button{margin-top:8px;border:0;background:#12a01b;color:#fff;border-radius:8px;padding:6px 14px;font:700 .82rem Inter,system-ui,sans-serif;cursor:pointer}
  dialog.po-dlg{border:0;border-radius:16px;padding:0;width:min(460px,94vw);box-shadow:0 24px 70px rgba(13,27,75,.3);color:#10213d}
  dialog.po-dlg::backdrop{background:rgba(13,27,75,.45)}.po-in{padding:20px 22px;font:500 .92rem/1.45 Inter,system-ui,sans-serif}
  .po-in h3{margin:0 0 4px;font-size:1.1rem}.po-in p{margin:0 0 12px;color:#66748a;font-size:.84rem}
  .po-in label{display:flex;flex-direction:column;gap:4px;font-weight:700;font-size:.82rem;margin:12px 0 0}.po-in select{min-height:40px;border:1px solid #d0d7e2;border-radius:10px;padding:0 10px;font:inherit;background:#fff}
  .po-in small{font-weight:500;color:#66748a}.po-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
  .po-foot button{min-height:38px;border-radius:9px;border:1px solid #d0d7e2;background:#fff;padding:0 16px;font:700 .86rem Inter,system-ui,sans-serif;cursor:pointer}.po-foot .go{background:#12a01b;border-color:#12a01b;color:#fff}`;
  document.head.appendChild(st);
}

// ---- no-internet notice
function netBanner() {
  const el = document.createElement('div'); el.className = 'po-net'; el.setAttribute('role', 'status'); document.body.appendChild(el);
  let hide;
  const show = (msg, ok) => { clearTimeout(hide); el.textContent = msg; el.classList.toggle('ok', !!ok); el.classList.add('show'); if (ok) hide = setTimeout(() => el.classList.remove('show'), 3000); };
  addEventListener('offline', () => show('No internet connection — changes cannot be saved until it returns.', false));
  addEventListener('online', () => show('Back online.', true));
  if (navigator.onLine === false) show('No internet connection — changes cannot be saved until it returns.', false);
}

// ---- auto-refresh
const busy = () => {
  if (document.hidden) return true;
  if (document.querySelector('dialog[open]')) return true;
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'button' && a.type !== 'checkbox' && a.type !== 'radio') return true;   // person is typing
  if (Date.now() - lastActive < 15000) return true;                                              // used in the last 15 s
  return false;
};
function paintChip() {
  const o = readOptions(), mins = o.refresh?.[pageName()] || 0;
  if (!chip) return;
  chip.hidden = !mins || !refreshAllowedHere();
  if (!chip.hidden) chip.textContent = `⟳ Auto-refresh ${mins} min · updated ${new Date(lastLoad).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}`;
}
function armRefresh() {
  clearInterval(refreshTimer); refreshTimer = null;
  const mins = readOptions().refresh?.[pageName()] || 0;
  paintChip();
  if (!mins || !refreshAllowedHere()) return;
  refreshTimer = setInterval(() => {
    if (Date.now() - lastLoad < mins * 60000 - 1000) return;
    if (busy()) return;                      // try again in 20 s
    location.reload();
  }, 20000);
}

// ---- idle sign-out
const loginPage = () => ['super_admin', 'admin'].includes(prof?.role) ? 'admin-login.html' : 'staff-login.html';
function armIdle() {
  clearTimeout(idleTimer); clearTimeout(warnTimer); warnEl?.remove(); warnEl = null;
  const mins = readOptions().idleSignOut || 0;
  if (!mins) return;
  idleTimer = setTimeout(() => {
    warnEl = document.createElement('div'); warnEl.className = 'po-warn'; warnEl.setAttribute('role', 'alert');
    warnEl.innerHTML = '<b>Still there?</b>You will be signed out in <span data-s>60</span> seconds because the computer was idle.<br><button type="button">Stay signed in</button>';
    document.body.appendChild(warnEl);
    let s = 60; const span = warnEl.querySelector('[data-s]');
    warnEl.querySelector('button').onclick = armIdle;
    warnTimer = setInterval(() => { s -= 1; if (span) span.textContent = String(s); if (s <= 0) { clearInterval(warnTimer); signOut(loginPage()); } }, 1000);
  }, mins * 60000);
}
const touch = () => { lastActive = Date.now(); };
const activity = () => { touch(); if (readOptions().idleSignOut && !warnEl) armIdle(); };

// ---- the dialog
export function openPageOptions() {
  css();
  document.getElementById('poDlg')?.remove();
  const o = readOptions(), here = pageName(), can = refreshAllowedHere();
  const d = document.createElement('dialog'); d.id = 'poDlg'; d.className = 'po-dlg';
  const sel = (id, cur, opts) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  d.innerHTML = `<div class="po-in"><h3>Page options</h3><p>Saved on this computer only.</p>
    <label>Refresh this page automatically ${can ? '' : '<small>(not available on this page)</small>'}
      ${can ? sel('poRefresh', o.refresh?.[here] || 0, [[0, 'Off'], [1, 'Every 1 minute'], [2, 'Every 2 minutes'], [5, 'Every 5 minutes'], [10, 'Every 10 minutes'], [15, 'Every 15 minutes']]) : '<select disabled><option>Off</option></select>'}
      <small>It waits while you are typing or a pop-up is open.</small></label>
    <label>Sign out when this computer is idle
      ${sel('poIdle', o.idleSignOut || 0, [[0, 'Never'], [10, 'After 10 minutes'], [20, 'After 20 minutes'], [30, 'After 30 minutes'], [60, 'After 60 minutes']])}
      <small>A 60-second warning appears first. Good for a shared counter computer.</small></label>
    <div class="po-foot"><button type="button" data-x>Cancel</button><button type="button" class="go" data-save>Save</button></div></div>`;
  (document.querySelector('dialog[open]') || document.body).appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.querySelector('[data-x]').onclick = () => d.close();
  d.querySelector('[data-save]').onclick = () => {
    const n = readOptions(); n.refresh = n.refresh || {};
    if (can) { const v = +d.querySelector('#poRefresh').value; if (v) n.refresh[here] = v; else delete n.refresh[here]; }
    const idle = +d.querySelector('#poIdle').value; if (idle) n.idleSignOut = idle; else delete n.idleSignOut;
    saveOptions(n); armRefresh(); armIdle(); d.close();
  };
  d.showModal();
}

export function installPageOptions(profile) {
  if (installPageOptions.done) return; installPageOptions.done = true;
  prof = profile; css(); netBanner();
  chip = document.createElement('button'); chip.type = 'button'; chip.className = 'po-chip'; chip.hidden = true; chip.title = 'Page options'; chip.onclick = openPageOptions; document.body.appendChild(chip);
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, activity, { passive: true, capture: true });
  addEventListener('pointermove', touch, { passive: true });
  armRefresh(); armIdle();
  window.ppPageOptions = openPageOptions;
  // user menu entry (top right)
  const menu = document.getElementById('ppUserMenu');
  if (menu && !menu.querySelector('#ppOpts')) {
    const a = document.createElement('a'); a.href = '#'; a.id = 'ppOpts'; a.textContent = 'Page options';
    a.onclick = e => { e.preventDefault(); openPageOptions(); };
    menu.insertBefore(a, menu.querySelector('#so') || null);
  }
}

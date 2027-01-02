// v100.8 · SYNC STATUS — one small line in the top bar (next to the clock) that tells the truth about the figures on screen:
//     ● Updated 12:39 PM                         everything on this page was refreshed from the database at that time (India time)
//     ⟳ Updating…                                 a saved copy is on screen while the newest figures are being fetched
//     ⚠ Could not refresh · data from 12:30 PM    the internet is slow/blocked or the database did not answer: the figures shown are OLD (click to try again)
//     ○ Offline · data from 12:39 PM · 2 bills waiting   no internet: the saved data is shown, bills made offline wait on this computer and upload by themselves
//     ↑ Uploading 2 bills…
// Hover for details (software version, role, time zone and language of this device) — handy when two people see different figures.
import { APP_VERSION } from './app-settings.js';

const IST = 'Asia/Kolkata';
let lastOk = 0, failed = 0, updating = false, el = null, prof = null;
const fmtTime = t => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
const fmtDay = t => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: IST });
const sameDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone: IST }) === new Date().toLocaleDateString('en-CA', { timeZone: IST });
const when = t => sameDay(t) ? fmtTime(t) : `${fmtDay(t)}, ${fmtTime(t)}`;

function pending() {      // bills made without internet that are still waiting on this computer
  let waiting = 0, problem = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('pp_outbox_v1:')) continue;
      for (const e of JSON.parse(localStorage.getItem(k) || '[]')) { if (e.status === 'waiting') waiting++; else if (e.status === 'problem') problem++; }
    }
  } catch { /* ignore */ }
  return { waiting, problem };
}
function css() {
  if (document.getElementById('pp-sync-css')) return;
  const st = document.createElement('style'); st.id = 'pp-sync-css';
  st.textContent = `.pp-sync{display:inline-flex;align-items:center;gap:6px;max-width:330px;font:600 .74rem Inter,system-ui,sans-serif;color:#0b7a14;background:#f1faf2;border:1px solid #d3ead6;border-radius:999px;padding:5px 11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:default;user-select:none}
  .pp-sync.busy{color:#1d4ed8;background:#eef3ff;border-color:#d4e0ff}.pp-sync.warn{color:#946200;background:#fff8e6;border-color:#f1dca6;cursor:pointer}.pp-sync.off{color:#b42318;background:#fff1f0;border-color:#f3c5c0}
  @media (max-width:1100px){.pp-sync{max-width:44px;padding:5px 9px}.pp-sync .t{display:none}}`;
  document.head.appendChild(st);
}
function ensure() {
  if (el?.isConnected) return true;
  const clock = document.getElementById('ppClock');
  if (!clock) return false;
  css(); el = document.createElement('div'); el.className = 'pp-sync'; el.id = 'ppSync'; el.setAttribute('role', 'status');
  el.addEventListener('click', () => { if (failed || !lastOk) { try { window.ppLive?.notify('manual'); } catch { /* ignore */ } } });
  clock.parentNode.insertBefore(el, clock); return true;
}
export function paint() {
  if (!ensure()) return;
  const off = navigator.onLine === false, p = pending();
  let cls = '', icon = '●', text = '';
  if (off) { cls = 'off'; icon = '○'; text = `Offline${lastOk ? ` · data from ${when(lastOk)}` : ''}${p.waiting ? ` · ${p.waiting} bill${p.waiting === 1 ? '' : 's'} waiting` : ''}`; }
  else if (p.waiting) { cls = 'busy'; icon = '↑'; text = `Uploading ${p.waiting} bill${p.waiting === 1 ? '' : 's'}…`; }
  else if (p.problem) { cls = 'warn'; icon = '⚠'; text = `${p.problem} bill${p.problem === 1 ? '' : 's'} need attention`; }
  else if (failed) { cls = 'warn'; icon = '⚠'; text = `Could not refresh${lastOk ? ` · data from ${when(lastOk)}` : ''} · tap to retry`; }
  else if (updating && !lastOk) { cls = 'busy'; icon = '⟳'; text = 'Updating…'; }
  else if (updating) { cls = 'busy'; icon = '⟳'; text = `Updating… (showing ${when(lastOk)})`; }
  else if (lastOk) text = `Updated ${when(lastOk)}`;
  else text = 'Loading…';
  el.className = `pp-sync ${cls}`; el.innerHTML = `<span>${icon}</span><span class="t">${text}</span>`;
  const live = window.ppLive?.mode?.() || '—';
  let tz = '', loc = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; loc = navigator.language; } catch { /* ignore */ }
  el.title = [`Figures last refreshed: ${lastOk ? new Date(lastOk).toLocaleString('en-IN', { timeZone: IST }) + ' (India time)' : 'not yet'}`,
    `Live connection: ${live === 'live' ? 'connected' : live === 'poll' ? 'checking every 20 s' : live}`,
    `Software ${APP_VERSION} · signed in as ${prof?.role || '—'}`, `Shown in India time (this device: ${tz || '?'}, ${loc || '?'}) and in ₹ (INR) everywhere`].join('\n');
}
export function setProfile(p) { prof = p; paint(); }
export const markFresh = () => { lastOk = Date.now(); failed = 0; updating = false; paint(); };
export const markFailed = (n = 1) => { failed = Math.max(1, n); updating = false; paint(); };
export const markUpdating = () => { updating = true; paint(); };
if (typeof window !== 'undefined') {
  window.ppSync = { fresh: markFresh, failed: markFailed, updating: markUpdating, paint };
  addEventListener('online', paint); addEventListener('offline', paint); addEventListener('storage', paint);
  setInterval(paint, 15000);                                   // keeps the waiting-bills count and wording current
  let tries = 0; const t = setInterval(() => { paint(); if (el?.isConnected || ++tries > 40) clearInterval(t); }, 250);   // wait for the top bar to exist
}

// v99.6 · Automatic copy of the database into a folder on this computer (migration 0055).
//
// Choose a folder once; every logged-in page then keeps it up to date by itself:
//   • first copy: every table, whole
//   • then every N minutes (30 by default): only rows changed since the last copy
//   • every 7 days (or "Full refresh now"): whole again, so deleted rows disappear
//
// Folder layout:   <chosen folder>/PALLIKKAL_PHARMACY_DATA/
//     README.txt · manifest.json (tables, rows, last copy) · tables/<table>/part-001.json …
// Each part is a JSON array of rows exactly as in the database. Rows are spread over parts by id,
// so an update rewrites one part, not the whole table.
//
// Works where the browser / app allows writing to a folder (Chrome, Edge, and apps built on
// them). After the app restarts, Chrome may ask once more for permission to the folder: a small
// bar appears with "Allow".

import { sb } from './supabase-client.js?v=100.7.0';
import { isDesktop, desktopRoot, desktopChoose, desktopClear } from './desktop-folder.js?v=100.7.0';

const SET_KEY = 'pp_folder_copy_v1', STATUS_KEY = 'pp_folder_copy_status_v1';
const DIR_NAME = 'PALLIKKAL_PHARMACY_DATA';
const PART_ROWS = 25000, PAGE = 2000, OVERLAP_MS = 2 * 60 * 1000;
export const FC_DEFAULTS = { enabled: true, everyMin: 30, fullEveryDays: 7 };

export const folderSupported = () => typeof window !== 'undefined' && (isDesktop() || 'showDirectoryPicker' in window || isTestOpfs());
const isTestOpfs = () => { try { return localStorage.getItem('pp_fc_test_opfs') === '1'; } catch { return false; } };

export function getFcSettings() { try { return { ...FC_DEFAULTS, ...JSON.parse(localStorage.getItem(SET_KEY) || '{}') }; } catch { return { ...FC_DEFAULTS }; } }
export function saveFcSettings(v) { const s = { ...getFcSettings(), ...v }; try { localStorage.setItem(SET_KEY, JSON.stringify(s)); } catch { /* ignore */ } emit(); return s; }
export function getFcStatus() { try { return JSON.parse(localStorage.getItem(STATUS_KEY) || '{}'); } catch { return {}; } }
function setStatus(v) { const s = { ...getFcStatus(), ...v }; try { localStorage.setItem(STATUS_KEY, JSON.stringify(s)); } catch { /* ignore */ } emit(); return s; }
const listeners = new Set();
export const onFc = f => { listeners.add(f); return () => listeners.delete(f); };
function emit() { for (const f of listeners) { try { f(); } catch { /* ignore */ } } }
if (typeof window !== 'undefined') addEventListener('storage', e => { if (e.key === SET_KEY || e.key === STATUS_KEY) emit(); });

// ---- the chosen folder (a "handle") is kept in IndexedDB
function kv() {
  return new Promise((res, rej) => { const r = indexedDB.open('pp_folder_copy', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function kvGet(k) { try { const db = await kv(); return await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); }); } catch { return null; } }
async function kvSet(k, v) { const db = await kv(); await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); if (v == null) t.objectStore('kv').delete(k); else t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

export async function getFolder() {
  if (isDesktop()) return desktopRoot();             // v100.8: Windows app — its own folder access (never asks again after a restart)
  if (isTestOpfs()) return navigator.storage.getDirectory();
  return kvGet('folder');
}
export async function chooseFolder() {
  if (isDesktop()) {
    const r = await desktopChoose('primary');
    if (!r) throw new Error('No folder was chosen.');
    setStatus({ folderName: r.name, needsPermission: false, lastFull: null, since: null, error: null });
    return r.handle;
  }
  if (isTestOpfs()) { const t = await navigator.storage.getDirectory(); setStatus({ folderName: 'app storage', needsPermission: false, lastFull: null, since: null, error: null }); return t; }
  const h = await window.showDirectoryPicker({ id: 'pp-folder-copy', mode: 'readwrite', startIn: 'documents' });
  if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Permission to write to the folder was not given.');
  await kvSet('folder', h);
  setStatus({ folderName: h.name, needsPermission: false, lastFull: null, since: null, error: null });
  return h;
}
export async function forgetFolder() { if (isDesktop()) await desktopClear('primary'); await kvSet('folder', null); setStatus({ folderName: null, since: null, lastFull: null, needsPermission: false }); }
export async function folderPermission(ask = false) {
  const h = await getFolder(); if (!h) return 'none';
  if (!h.queryPermission) return 'granted';
  let p = await h.queryPermission({ mode: 'readwrite' });
  if (p !== 'granted' && ask) p = await h.requestPermission({ mode: 'readwrite' });
  setStatus({ needsPermission: p !== 'granted' });
  return p;
}

// ---- files
async function writeText(dir, name, text) {
  const f = await dir.getFileHandle(name, { create: true });
  const w = await f.createWritable(); await w.write(text); await w.close();
}
async function readJson(dir, name, fallback) {
  try { const f = await dir.getFileHandle(name); return JSON.parse(await (await f.getFile()).text()); } catch { return fallback; }
}
const partName = i => `part-${String(i + 1).padStart(3, '0')}.json`;
function bucketOf(id, parts) {
  if (parts <= 1) return 0;
  let h = 2166136261; const s = String(id);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % parts;
}

async function fetchAll(table, since, onPage) {
  const out = []; let after = null, whole = since == null;
  for (let guard = 0; guard < 100000; guard++) {
    const { data, error } = await sb.rpc('folder_copy_rows', { p_table: table, p_since: since, p_after: after, p_limit: PAGE });
    if (error) throw error;
    out.push(...(data.rows || [])); whole = whole || data.whole; onPage?.(out.length);
    if (!data.next) break;
    after = data.next;
  }
  return { rows: out, whole };
}

const README = `PALLIKKAL PHARMACY — copy of the database on this computer
==========================================================

Made automatically by the PALLIKKAL PHARMACY app (Settings → This Computer · Sync).

  manifest.json         when the copy was made, which tables, how many rows
  tables/<name>/        one folder per table; part-001.json, part-002.json … are JSON arrays
                        of the rows exactly as stored in the database

The copy is updated every few minutes (only changes) and fully refreshed every few days.
Do not edit these files: the next copy overwrites them. Keep this folder in a backed-up place
(for example OneDrive / Google Drive folder, or copy it to a pen drive now and then).
`;

let running = null;
// Copy now. full = true → every table whole; otherwise only what changed since the last copy.
export async function runFolderCopy({ full = false, reason = 'auto', onProgress } = {}) {
  if (running) return running;
  running = (async () => {
    const t0 = Date.now();
    const lock = navigator.locks?.request ? (fn => navigator.locks.request('pp-folder-copy', { ifAvailable: true }, l => l ? fn() : { skipped: true })) : (fn => fn());
    return lock(async () => {
      const h = await getFolder();
      if (!h) return { skipped: true, why: 'no folder' };
      if ((await folderPermission(false)) !== 'granted') return { skipped: true, why: 'permission' };
      setStatus({ running: true, error: null, step: 'Starting…' });
      try {
        const { data: man, error } = await sb.rpc('folder_copy_manifest');
        if (error) throw error;
        const root = await h.getDirectoryHandle(DIR_NAME, { create: true });
        const tablesDir = await root.getDirectoryHandle('tables', { create: true });
        const old = await readJson(root, 'manifest.json', null);
        const st = getFcStatus();
        const sameBranch = old && old.branch_id === man.branch_id;
        const doFull = full || !sameBranch || !st.since || !st.lastFull;
        const since = doFull ? null : st.since;
        const info = {}; let total = 0, changed = 0, files = 0;
        for (const [i, t] of man.tables.entries()) {
          const step = `${i + 1}/${man.tables.length} · ${t.table}`;
          setStatus({ step }); onProgress?.(step);
          const dir = await tablesDir.getDirectoryHandle(t.table, { create: true });
          const prev = old?.tables?.[t.table];
          const inc = !doFull && t.incremental && prev?.parts;
          const { rows } = await fetchAll(t.table, inc ? since : null, n => onProgress?.(`${step} · ${n.toLocaleString('en-IN')} rows`));
          if (!inc || !t.has_id) {
            // whole table: spread over parts, remove parts no longer used
            const parts = t.has_id ? Math.max(1, Math.ceil(rows.length / PART_ROWS)) : 1;
            const buckets = Array.from({ length: parts }, () => []);
            for (const r of rows) buckets[t.has_id ? bucketOf(r.id, parts) : 0].push(r);
            for (let b = 0; b < parts; b++) { await writeText(dir, partName(b), JSON.stringify(buckets[b])); files++; }
            for (let b = parts; b < (prev?.parts || 0); b++) { try { await dir.removeEntry(partName(b)); } catch { /* gone */ } }
            info[t.table] = { rows: rows.length, parts }; total += rows.length; if (doFull || t.incremental) changed += rows.length;
          } else {
            const parts = prev.parts; let count = prev.rows;
            if (rows.length) {
              const byPart = new Map();
              for (const r of rows) { const b = bucketOf(r.id, parts); if (!byPart.has(b)) byPart.set(b, []); byPart.get(b).push(r); }
              for (const [b, list] of byPart) {
                const cur = await readJson(dir, partName(b), []);
                const m = new Map(cur.map(r => [String(r.id), r]));
                const before = m.size;
                for (const r of list) m.set(String(r.id), r);
                count += m.size - before;
                await writeText(dir, partName(b), JSON.stringify([...m.values()])); files++;
              }
            }
            info[t.table] = { rows: count, parts }; total += count; changed += rows.length;
          }
        }
        const now = man.now;
        await writeText(root, 'manifest.json', JSON.stringify({
          app: 'PALLIKKAL PHARMACY', format: 'folder-copy', version: 1, branch: man.branch, branch_id: man.branch_id,
          scope: man.policy.scope, copied_at: now, full_copy_at: doFull ? now : old?.full_copy_at, tables: info
        }, null, 1));
        if (!old) await writeText(root, 'README.txt', README);
        const res = { full: doFull, rows: total, changed, files, tables: man.tables.length, ms: Date.now() - t0, scope: man.policy.scope };
        setStatus({
          running: false, step: null, error: null, folderName: h.name,
          since: new Date(new Date(now).getTime() - OVERLAP_MS).toISOString(),
          lastRun: Date.now(), lastFull: doFull ? Date.now() : st.lastFull, last: res, reason
        });
        return res;
      } catch (e) {
        setStatus({ running: false, step: null, error: String(e?.message || e), lastTry: Date.now() });
        throw e;
      }
    });
  })().finally(() => { running = null; });
  return running;
}

// ---- runs by itself on every logged-in page
let started = false;
export function startFolderCopy() {
  if (started || typeof window === 'undefined') return; started = true;
  const tick = async () => {
    const s = getFcSettings(), st = getFcStatus();
    if (!s.enabled || !folderSupported() || st.running) return;
    const h = await getFolder(); if (!h) return;
    const perm = await folderPermission(false);
    if (perm !== 'granted') { showAllowBar(h.name); return; }
    hideAllowBar();
    const dueFull = !st.lastFull || Date.now() - st.lastFull >= s.fullEveryDays * 86400000;
    const due = dueFull || !st.lastRun || Date.now() - st.lastRun >= s.everyMin * 60000;
    if (!due || navigator.onLine === false) return;
    if (st.lastTry && st.error && Date.now() - st.lastTry < 5 * 60000) return;   // failed recently: wait 5 min
    try { await runFolderCopy({ full: dueFull }); } catch { /* status keeps the error */ }
  };
  setTimeout(tick, 8000);              // let the page finish loading first
  setInterval(tick, 60000);
}

// Chrome forgets folder permission when the app restarts (unless "Allow on every visit" was chosen).
function showAllowBar(name) {
  if (document.getElementById('ppFcAllow')) return;
  try { if (Date.now() - Number(sessionStorage.getItem('pp_fc_later') || 0) < 3600000) return; } catch { /* ignore */ }
  const bar = document.createElement('div');
  bar.id = 'ppFcAllow';
  bar.setAttribute('role', 'status');
  bar.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;background:#0b2a55;color:#fff;padding:10px 12px 10px 16px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.25);display:flex;gap:12px;align-items:center;font:600 14px system-ui,sans-serif;max-width:92vw';
  bar.innerHTML = `<span>Database copy to the folder “${String(name || '').replace(/[<>&"]/g, '')}” is paused — allow access to continue.</span>
    <button type="button" data-a style="border:0;border-radius:8px;padding:7px 12px;font:inherit;background:#22c55e;color:#04210f;cursor:pointer">Allow</button>
    <button type="button" data-x aria-label="Later" style="border:0;background:none;color:#cbd5e1;font:inherit;cursor:pointer">Later</button>`;
  bar.querySelector('[data-a]').onclick = async () => {
    try { if ((await folderPermission(true)) === 'granted') { hideAllowBar(); runFolderCopy({}).catch(() => {}); } } catch { /* ignore */ }
  };
  bar.querySelector('[data-x]').onclick = () => { try { sessionStorage.setItem('pp_fc_later', String(Date.now())); } catch { /* ignore */ } bar.remove(); };
  document.body.appendChild(bar);
}
function hideAllowBar() { document.getElementById('ppFcAllow')?.remove(); }

// v99.10 · Instant loading for every page (same idea as the Billing copy, for all other pages).
//
// How it works
//   1. The first time a page loads, its database reads are saved on this computer (IndexedDB).
//   2. The next time the page opens, it is drawn at once from that saved copy — no waiting for the internet.
//   3. In the background the same reads are repeated. If anything changed, the page is drawn again with
//      the fresh numbers (usually a blink — nothing moves if nothing changed).
//
// Safety
//   • Only reads are ever saved: table SELECTs and the read-only database functions in READ_RPCS below
//     (every one is declared STABLE in the database). Saving a bill, a stock change, a payment etc. is
//     never cached and never delayed.
//   • Saved reads are private to the signed-in person + branch and are wiped on sign-out.
//   • A saved read older than MAX_AGE_MS is ignored.
//   • Anything not saved yet (first visit, new filter) is simply fetched online as before.
//   • No SQL migration needed. If the browser blocks storage the pages work exactly as before.
//
// Page code only changes its first call:   await instantLoad(load, { scope })

import { sb } from './supabase-client.js?v=100.7.0';
import { registerLive } from './live-updates.js?v=100.7.0';
import { markFresh, markFailed, markUpdating } from './sync-status.js?v=100.7.0';   // v100.8: the top bar says when the figures were really refreshed

const DB_NAME = 'pp_page_cache', STORE = 'reads';
const MAX_AGE_MS = 24 * 3600 * 1000;
const READ_RPCS = new Set([
  'low_stock', 'delivery_management_list', 'delivery_management_list_v2', 'customer_dues', 'payable_balances',
  'purchase_list', 'purchase_list_v2', 'purchase_order_list', 'purchase_draft_list', 'purchase_return_list',
  'purchase_document_list', 'purchase_history', 'expense_get_list', 'expense_get_summary', 'expense_category_get_list',
  'expense_heads_list', 'ledger_summary', 'sales_summary', 'medicine_deactivation_request_list', 'inventory_valuation',
  'customer_outstanding', 'customer_stats', 'expiry_return_candidates', 'returns_base_total', 'returns_top_medicines',
  'cash_closing_list', 'documents_list', 'stock_transfer_branches', 'my_role', 'staff_list', 'staff_overview',
  'sales_list', 'sales_daily', 'sales_top_medicines', 'reports_overview', 'reports_sales_by_category', 'report_pnl',
  'report_period_summary', 'finance_overview', 'finance_balances', 'finance_monthly', 'finance_transactions', 'cash_book'
]);

const state = { active: false, mode: 'live', scope: '', mem: new Map(), served: new Map(), watching: false, dirty: false, floor: 0 };
// housekeeping calls that are not a person saving something
const QUIET_RPCS = new Set(['touch_work_session', 'billing_touch', 'billing_log_event', 'document_log_access', 'delivery_set_presence', 'start_work_session', 'end_work_session']);
let installed = false, dbp = null;
const flying = new Map();   // reads on their way to the database, by key

// ---------------------------------------------------------------- IndexedDB (any failure = no saved copy)
function idb() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (!('indexedDB' in globalThis)) return rej(new Error('no indexedDB'));
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
async function loadScope(scope) {
  const out = new Map();
  try {
    const db = await idb();
    await new Promise(res => {
      const range = IDBKeyRange.bound(scope + '|', scope + '|\uffff');
      const q = db.transaction(STORE).objectStore(STORE).openCursor(range);
      q.onsuccess = () => { const c = q.result; if (!c) return res(); out.set(c.key, c.value); c.continue(); };
      q.onerror = () => res();
    });
  } catch { /* no saved copy */ }
  return out;
}
async function put(key, val) {
  try { const db = await idb(); await new Promise(res => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(val, key); t.oncomplete = res; t.onerror = res; t.onabort = res; }); }
  catch { /* storage full / private window: just not kept between visits */ }
}
export async function clearInstantCache() {
  state.mem.clear(); state.served.clear();
  try { const db = await idb(); await new Promise(res => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).clear(); t.oncomplete = res; t.onerror = res; t.onabort = res; }); }
  catch { /* ignore */ }
}

// ---------------------------------------------------------------- recognising a read
const hdr = (h, k) => { try { return h ? (typeof h.get === 'function' ? h.get(k) : (h[k] ?? h[k.toLowerCase()])) : null; } catch { return null; } };
function describe(b) {
  try {
    if (!b || !b.url || !b.method) return null;
    const url = b.url instanceof URL ? b.url : new URL(String(b.url));
    const m = String(b.method).toUpperCase();
    const rpc = /\/rest\/v1\/rpc\/([A-Za-z0-9_]+)$/.exec(url.pathname);
    if (rpc) {
      if (!READ_RPCS.has(rpc[1])) return null;
      const body = b.body == null ? '' : (typeof b.body === 'string' ? b.body : JSON.stringify(b.body));
      return { key: `${state.scope}|${m}|${url.pathname}${url.search}|${body}`, rpc: rpc[1] };
    }
    if (m !== 'GET' && m !== 'HEAD') return null;          // inserts, updates, deletes are never cached
    if (!/\/rest\/v1\//.test(url.pathname)) return null;
    // single-row / count / range variants are different reads: their headers are part of the key
    const sig = [hdr(b.headers, 'Accept'), hdr(b.headers, 'Prefer'), hdr(b.headers, 'Range')].join('~');
    return { key: `${state.scope}|${m}|${url.pathname}${url.search}|${sig}` };
  } catch { return null; }
}

// ---------------------------------------------------------------- the patched .then
function install() {
  if (installed) return; installed = true;
  let proto = null;
  try {
    let o = sb.from('__probe__').select('*');
    while (o && !Object.prototype.hasOwnProperty.call(o, 'then') && !Object.prototype.hasOwnProperty.call(Object.getPrototypeOf(o) || {}, 'then')) o = Object.getPrototypeOf(o);
    proto = Object.prototype.hasOwnProperty.call(o, 'then') ? o : Object.getPrototypeOf(o);
  } catch { /* leave everything as is */ }
  if (!proto || typeof proto.then !== 'function' || proto.__ppInstant) return;
  const orig = proto.then;
  proto.__ppInstant = true;

  proto.then = function (onOk, onErr) {
    if (state.watching) {                      // a save by the person while the page refreshes in the background
      try {
        const m = String(this.method || '').toUpperCase(), name = (/\/rpc\/([A-Za-z0-9_]+)$/.exec(this.url?.pathname || '') || [])[1];
        if (this.url && ((name && !READ_RPCS.has(name) && !QUIET_RPCS.has(name)) || (!name && m && m !== 'GET' && m !== 'HEAD'))) state.dirty = true;
      } catch { /* ignore */ }
    }
    const info = state.active ? describe(this) : null;
    if (!info) return orig.call(this, onOk, onErr);
    const self = this;
    // v100.6: the same read asked twice at the same moment (for example the Sales summary, drawn by three parts of the page)
    // goes to the database once; every asker gets its own copy of the answer.
    const net = () => {
      const k = info.key, hit = flying.get(k);
      if (hit) return hit.then(r => JSON.parse(JSON.stringify(r)));
      const p = new Promise((ok, bad) => orig.call(self, ok, bad));
      flying.set(k, p);
      const done = () => { if (flying.get(k) === p) flying.delete(k); };
      p.then(done, done);
      return p;
    };
    const run = async () => {
      if (state.mode === 'cache') {
        const e = state.mem.get(info.key);
        if (e && Date.now() - e.t < MAX_AGE_MS && e.t >= state.floor) {
          state.served.set(info.key, { s: e.s, again: net });
          return JSON.parse(e.s);
        }
      }
      const res = await net();
      remember(info.key, res);
      return res;
    };
    return run().then(onOk, onErr);
  };
}
// a result is saved only when the database answered without an error
function remember(key, res) {
  if (!res || res.error || res.data === undefined) return null;
  let s;
  try { s = JSON.stringify({ data: res.data, count: res.count ?? null, status: res.status ?? 200, statusText: res.statusText ?? 'OK', error: null }); }
  catch { return null; }
  const prev = state.mem.get(key);
  if (prev && prev.s === s) { prev.t = Date.now(); put(key, prev); return false; }
  const e = { s, t: Date.now() };
  state.mem.set(key, e); put(key, e);
  return true;
}

// ---------------------------------------------------------------- the one call pages use
/**
 * Runs a page's loader the instant-loading way.
 *   await instantLoad(load, { scope: `${prof.branch_id}:${prof.id}` })
 * `load` must be a function that (re)draws the page from the database — the page's normal loader.
 */
export async function instantLoad(load, { scope } = {}) {
  registerLive(load, { auto: true });   // v100.7: the page reloads this same loader whenever the database changes
  if (!scope) { await load(); markFresh(); return; }
  try { install(); } catch { /* ignore */ }
  if (state.scope !== scope) { state.scope = scope; state.mem = await loadScope(scope); }
  state.active = true; state.mode = 'cache'; state.floor = 0; state.served.clear();
  let served = [];
  try {
    await load();                                   // pass 1: from the saved copy (anything missing is fetched online)
    served = [...state.served.entries()];
  } finally {
    state.mode = 'live'; state.active = false; state.served.clear();
  }
  if (!served.length) { markFresh(); return; }      // nothing was saved yet: pass 1 already used the internet
  markUpdating();
  refreshInBackground(load, served);                // not awaited: the page is already usable
}

async function refreshInBackground(load, served) {
  const started = Date.now();
  state.watching = true; state.dirty = false;
  try {
    let changed = false, i = 0, bad = 0;
    const worker = async () => {
      while (i < served.length) {
        const [key, v] = served[i++];
        let res = null;
        try { res = await v.again(); } catch { /* offline: keep what is on screen */ }
        if (!res || res.error) { bad++; continue; }
        if (remember(key, res)) changed = true;
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, served.length) }, worker));
    if (bad) markFailed(bad); else markFresh();   // never show a saved copy as if it were new
    // something moved and the person has not saved anything meanwhile: draw again from the fresh copy
    if (changed && !state.dirty) {
      state.floor = started; state.active = true; state.mode = 'cache'; state.served.clear();
      try { await load(); } finally { state.mode = 'live'; state.active = false; state.floor = 0; state.served.clear(); }
    }
  } catch (e) { console.warn('Instant loading: background refresh stopped', e); markFailed(); }
  finally { state.watching = false; }
}

// Seconds since the page last had everything fresh could be shown by pages that want it
export const instantCacheInfo = () => ({ entries: state.mem.size, scope: state.scope });

// wipe saved reads when somebody signs out (another person may use this computer next)
try { sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') clearInstantCache(); }); } catch { /* ignore */ }

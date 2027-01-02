// v99.4 · Fast Billing search — a copy of the branch's medicines and batch stock kept on this computer.
//
// The copy lives in the browser's own storage (IndexedDB), so it is there instantly the next time
// Billing opens, even before the internet answers. Searching it takes a few milliseconds instead of
// 3–5 trips to the database for every letter typed.
//
// Keeping it current: on a timer set in Settings → This Computer · Sync (20 s by default) (and when the tab comes back, and right after a bill is saved)
// it asks the database only for rows changed since the last check (migration 0053, billing_catalog).
// A full reload happens when the copy is older than FULL_MS, to drop anything deleted.
//
// Supabase stays the only real database. Adding a medicine to the bill still reserves stock on the
// server (FEFO allocator), so a stock figure that is a few seconds old can never oversell.

import { sb } from './supabase-client.js?v=100.7.0';
import { getSyncSettings } from './device-sync.js?v=100.7.0';

// how often to look for changes: Settings → This Computer · Sync (20 s by default)
const FULL_MS = 6 * 3600 * 1000;    // full reload after 6 hours
const OVERLAP_MS = 60000;           // re-read the last minute each time (bills saved at the same moment)
const DB_NAME = 'pp_local_catalog', STORE = 'catalog';

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const words = s => String(s ?? '').toLowerCase().replace(/([a-z])([0-9])/g, '$1 $2').replace(/([0-9])([a-z])/g, '$1 $2').split(/[^a-z0-9]+/).filter(Boolean);
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---- IndexedDB (tiny wrapper; any failure just means "no saved copy")
function idb() {
  return new Promise((res, rej) => {
    if (!('indexedDB' in globalThis)) return rej(new Error('no indexedDB'));
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(key) {
  try { const db = await idb(); return await new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); }); }
  catch { return null; }
}
async function idbDel(key) {
  try { const db = await idb(); await new Promise(res => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(key); t.oncomplete = res; t.onerror = res; }); }
  catch { /* ignore */ }
}
async function idbPut(key, val) {
  try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(val, key); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  catch { /* storage full or private window: the copy simply is not kept between visits */ }
}

// ---- rows
function medFrom(a) {
  const [id, name, strength, barcode, brand, generic_name, mrp, selling_price, shelf_location, tax_rate,
    need_doctor_sheet, dosage_form, discount_percentage, discount_amount, active] = a;
  const m = { id, name, strength, barcode, brand, mrp: Number(mrp), selling_price: Number(selling_price), shelf_location,
    tax_rate: Number(tax_rate), need_doctor_sheet: need_doctor_sheet === true, dosage_form,
    discount_percentage: discount_percentage == null ? null : Number(discount_percentage),
    discount_amount: discount_amount == null ? null : Number(discount_amount) };
  // search keys, worked out once
  Object.defineProperty(m, '_k', { enumerable: false, value: {
    active: active !== false, generic: generic_name, lower: String(name || '').toLowerCase(),
    nameN: norm(name), nameStrN: norm(`${name} ${strength || ''}`), brandN: norm(brand), genN: norm(generic_name),
    allN: norm(`${name} ${strength || ''} ${brand || ''} ${generic_name || ''}`) } });
  return m;
}
const batchFrom = ([id, medicine_id, batch_no, expiry, qty, quarantined, stock_status]) =>
  ({ id, medicine_id, batch_no, expiry, qty: Number(qty) || 0, quarantined: quarantined === true, stock_status: stock_status || 'active', n: norm(batch_no) });

export function createCatalog({ userId, branchId, onChange, auto = true } = {}) {
  const key = `${branchId || 'branch'}:${userId || 'user'}`;
  const meds = new Map(), batches = new Map();
  let since = null, fullAt = 0, ready = false, disabled = false, syncing = null, timer = null, saveTimer = null, lastSync = 0, lastError = null, sizeMB = null;

  const raw = () => ({ since, fullAt, m: [...meds.values()].map(m => m._raw), b: [...batches.values()].map(b => b._raw) });
  const putMed = a => { const m = medFrom(a); Object.defineProperty(m, '_raw', { enumerable: false, value: a }); if (m._k.active) meds.set(m.id, m); else meds.delete(m.id); };
  const putBatch = a => { const b = batchFrom(a); Object.defineProperty(b, '_raw', { enumerable: false, value: a }); if (b.qty > 0) batches.set(b.id, b); else batches.delete(b.id); };
  const status = () => ({ ready, disabled, medicines: meds.size, batches: batches.size, lastSync, error: lastError, sizeMB });
  const save = () => { const r = raw(); try { sizeMB = JSON.stringify(r).length / 1e6; } catch { /* ignore */ } idbPut(key, { ...r, lastSync }); changed(); };
  const changed = () => { try { onChange?.(status()); } catch { /* ignore */ } };

  function apply(d) {
    if (d.full) { meds.clear(); batches.clear(); fullAt = Date.now(); }
    (d.m || []).forEach(putMed);
    (d.b || []).forEach(putBatch);
    since = new Date(new Date(d.now).getTime() - OVERLAP_MS).toISOString();
    ready = true; lastSync = Date.now(); lastError = null; stockMap = null;
    clearTimeout(saveTimer); saveTimer = setTimeout(save, 1500);
    changed();
  }

  async function sync(forceFull = false) {
    if (disabled) return status();
    if (syncing) return syncing;
    syncing = (async () => {
      const full = forceFull || !since || Date.now() - fullAt > FULL_MS;
      let data, error;
      try { ({ data, error } = await sb.rpc('billing_catalog', { p_since: full ? null : since })); }
      catch (e) { error = e; }   // no internet: keep the copy, try again next time
      if (error) {
        // Without migration 0053 Billing keeps searching online, as before.
        if (/billing_catalog|schema cache|does not exist|Could not find/i.test(error.message || '')) { disabled = true; ready = false; }
        lastError = error.message || String(error);
        changed();
        return status();
      }
      apply(data || {});
      return status();
    })().finally(() => { syncing = null; });
    return syncing;
  }

  async function start() {
    const saved = await idbGet(key);
    if (saved && Array.isArray(saved.m)) {
      saved.m.forEach(putMed); saved.b?.forEach(putBatch);
      since = saved.since; fullAt = saved.fullAt || 0; lastSync = saved.lastSync || 0; ready = meds.size > 0; stockMap = null;
      try { sizeMB = JSON.stringify(saved).length / 1e6; } catch { /* ignore */ }
      changed();
    }
    if (!auto) return;
    const s = getSyncSettings();
    if (s.autoDownload || !ready) sync();   // not awaited: a saved copy is usable at once
    schedule();
    document.addEventListener('visibilitychange', () => { if (getSyncSettings().autoDownload && document.visibilityState === 'visible' && Date.now() - lastSync > 5000) sync(); });
    addEventListener('online', () => { if (getSyncSettings().autoDownload) sync(); });
    addEventListener('pp-sync-settings', schedule);
    addEventListener('storage', e => { if (e.key === 'pp_sync_settings_v1') schedule(); });
  }
  function schedule() {
    clearInterval(timer); timer = null;
    const s = getSyncSettings();
    if (!s.autoDownload) return;
    timer = setInterval(() => { if (document.visibilityState === 'visible') sync(); }, Math.max(10, Number(s.everySec) || 20) * 1000);
  }
  async function clear() {
    clearTimeout(saveTimer);
    meds.clear(); batches.clear(); since = null; fullAt = 0; ready = false; lastSync = 0; sizeMB = null; stockMap = null;
    await idbDel(key); changed();
  }

  // usable stock per medicine, worked out once per change (not once per search)
  let stockMap = null, stockDay = '';
  function stockOf(id, today) {
    if (!stockMap || stockDay !== today) {
      stockMap = new Map(); stockDay = today;
      for (const b of batches.values()) if (!b.quarantined && b.stock_status === 'active' && b.qty > 0 && String(b.expiry) > today) stockMap.set(b.medicine_id, (stockMap.get(b.medicine_id) || 0) + b.qty);
    }
    return stockMap.get(id) || 0;
  }

  // Same matching and order as billing_find_medicines (0050) plus batch-number hits (v98).
  // Returns null when the copy is not ready yet (the caller then searches online).
  function search(term, today, limit = 12) {
    if (!ready || disabled) return null;
    const rawT = String(term ?? '').trim(), n = norm(rawT), w = words(rawT);
    let list = [];
    if (n.length >= 2 || /^[0-9]{4,}$/.test(rawT)) {
      const w0 = w[0] ? new RegExp('(^|[^a-z0-9])' + reEsc(w[0])) : null;
      for (const m of meds.values()) {
        const k = m._k;
        const bc = m.barcode && m.barcode === rawT;
        const inName = n && k.nameStrN.includes(n), inBrand = n && k.brandN.includes(n), inGen = n && k.genN.includes(n);
        const allWords = w.length > 0 && w.every(x => k.allN.includes(x));
        if (!(bc || inName || inBrand || inGen || allWords)) continue;
        const rk = bc ? 0 : (n && k.nameN.startsWith(n)) ? 1 : (inName && w0 && w0.test(k.lower)) ? 2 : inName ? 3 : (inBrand || inGen) ? 4 : 5;
        list.push([rk, k.lower, m]);
      }
      list.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      list = list.slice(0, Math.max(limit * 4, 40)).map(x => ({ ...x[2] }));   // v100.8: a wider net, so in-stock medicines are not pushed out by out-of-stock ones
    }
    let hadBatch = false;
    // batch numbers: "XC1", "xc-1", "x c 1" find batch XC-1
    if (n.length >= 2) {
      const found = [];
      for (const b of batches.values()) if (b.n.includes(n) && meds.has(b.medicine_id)) found.push(b);
      const hits = found
        .sort((a, b) => String(a.expiry).localeCompare(String(b.expiry))).slice(0, 15);
      if (hits.length) {
        const rows = hits.map(b => ({ ...meds.get(b.medicine_id), batch_hit: { id: b.id, batch_no: b.batch_no, expiry: b.expiry, qty: b.qty,
          usable: !b.quarantined && b.stock_status === 'active' && String(b.expiry || '') > today } }));
        const exact = rows.filter(r => norm(r.batch_hit.batch_no) === n);
        const rest = rows.filter(r => !exact.includes(r));
        list = [...exact, ...list, ...rest]; hadBatch = true;
      }
    }
    list.forEach(m => { m.available_stock = stockOf(m.id, today); });
    // v100.8: medicines that can be sold come first (best match first inside each group); out-of-stock ones only after them
    const sellable = m => m.available_stock > 0 || !!m.batch_hit;
    return [...list.filter(sellable), ...list.filter(m => !sellable(m))].slice(0, hadBatch ? 20 : limit);
  }

  // After a bill: stock changed on the server — fetch the changes now rather than in 20 s.
  const syncSoon = () => { if (getSyncSettings().autoDownload) setTimeout(() => sync(), 300); };
  const stop = () => clearInterval(timer);

  return { start, sync, syncSoon, search, status, stop, clear };
}

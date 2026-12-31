// v100.7 · LIVE UPDATES — every page keeps its figures current without a refresh.
//
//   • The database tells the page when something it shows has changed (a bill saved on any computer, a payment, a stock
//     change, a value edited directly in Supabase …). The page then reloads its own data, all of it together, so cards,
//     charts and tables always agree with each other.
//   • If the live connection is not available (not enabled in Supabase yet, or no internet) the page asks again by itself every 20 seconds
//     (only while the tab is visible), and straight away when you come back to the tab.
//   • It never interrupts you: nothing is reloaded while a pop-up is open or you are typing in a form field —
//     it waits and updates as soon as you are done.
//   • A small badge at the bottom-left shows the state:  ● Live  ·  ⟳ Auto 20s  ·  ○ Offline
//
// How a page joins in: instantLoad() registers the page's loader automatically; a page whose loader is special
// calls registerLive(fn) itself. Tables listened to for each page are listed in TABLES below
// (they must be in the Supabase "supabase_realtime" publication — migration 0062 does that).
import { sb } from './supabase-client.js?v=100.8.0';

const PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/i, '');
const SALES = ['sales_invoices', 'sales_items', 'payments', 'sales_returns', 'sales_return_items', 'customer_receipts'];
const BUY = ['purchase_invoices', 'purchase_items', 'purchase_returns', 'purchase_return_items', 'supplier_payments'];
const STOCK = ['medicines', 'medicine_batches', 'stock_movements'];
const MONEY = ['financial_ledger', 'cash_movements', 'daily_cash_openings', 'daily_cash_closings'];
export const TABLES = {
  dashboard: [...SALES, ...BUY, ...STOCK, ...MONEY, 'delivery_jobs', 'shop_notes', 'customers'],
  billing: [...STOCK, 'customers', 'delivery_person_presence', 'branch_shop_status'],
  delivery: ['delivery_jobs', 'delivery_person_presence', 'sales_invoices', 'payments'],
  medicines: [...STOCK, 'categories', 'manufacturers', 'units', 'storage_locations'],
  inventory: [...STOCK, 'purchase_invoices', 'purchase_items', 'purchase_returns', 'sales_items', 'sales_returns', 'stock_transfers', 'opening_stock_sessions', 'opening_stock_items'],
  customers: ['customers', ...SALES, 'customer_doctor_sheets'],
  sales: [...SALES, 'sales_invoices'],
  returns: ['sales_returns', 'sales_return_items', 'purchase_returns', 'purchase_return_items', 'medicine_batches', 'sales_invoices'],
  'dc-notes': ['dc_notes', 'purchase_invoices', 'purchase_returns'],
  distributors: ['distributors', ...BUY, 'purchase_orders', 'dc_notes', 'party_opening_balances'],
  whatsapp: ['whatsapp_messages', 'whatsapp_campaigns', 'whatsapp_templates', 'whatsapp_settings', 'customers'],
  notes: ['shop_notes'],
  purchases: [...BUY, 'purchase_orders', 'purchase_order_items', 'purchase_drafts', 'distributors', 'medicine_batches', 'medicines'],
  expenses: [...MONEY, 'expense_report_heads'],
  finance: [...SALES, ...BUY, ...MONEY, 'account_opening_balances', 'party_opening_balances'],
  reports: [...SALES, ...BUY, ...STOCK, ...MONEY, 'customers', 'distributors'],
  documents: ['pharmacy_documents', 'pharmacy_doc_folders', 'pharmacy_doc_categories'],
  staff: ['profiles', 'staff_details', 'staff_attendance', 'staff_leaves'],
  'audit-logs': ['audit_logs', 'profiles']
};
const POLL_MS = 20000;          // asking again by itself when the live connection is not working
const SAFETY_MS = 5 * 60000;    // a slow safety check even while live (a missed message can never leave a page old for long)
const QUIET_MS = 700;           // wait for a burst of changes (one bill = several rows) to finish
const MIN_GAP_MS = 2500;        // never reload more often than this

let fn = null, explicit = false, channel = null, started = false, mode = 'starting';   // 'live' | 'poll' | 'offline' | 'starting'
let quietT = null, retryT = null, pollT = null, running = false, again = false, lastRun = Date.now(), hiddenAt = 0, stale = false, badge = null;
let tablesFor = null;

function paint() {
  if (!badge) return;
  const off = navigator.onLine === false;
  const m = off ? 'offline' : mode;
  const refreshed = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(lastRun));
  badge.hidden = false;
  badge.className = `pp-live ${m}`;
  const state = m === 'live' ? '● Live' : m === 'poll' ? `⟳ Auto ${POLL_MS / 1000}s` : m === 'offline' ? '○ Offline' : '◌ …';
  badge.textContent = `${state} · Updated ${refreshed} IST`;
  badge.title = `${m === 'live' ? 'This page updates when something changes.' : m === 'poll' ? 'Live connection is not available; this page checks for changes every 20 seconds.' : m === 'offline' ? 'No internet — figures update when it returns.' : 'Connecting…'} Last successful page refresh: ${refreshed} IST (Asia/Kolkata).`;
}
function css() {
  if (document.getElementById('pp-live-css')) return;
  const st = document.createElement('style'); st.id = 'pp-live-css';
  st.textContent = `.pp-live{position:fixed;left:12px;bottom:12px;z-index:8900;font:700 .72rem Inter,system-ui,sans-serif;border-radius:999px;padding:5px 11px;background:#fff;border:1px solid #d6e9d8;color:#0b7a14;box-shadow:0 4px 14px rgba(13,27,75,.12);pointer-events:auto;cursor:default;user-select:none;max-width:calc(100vw - 24px);white-space:normal;text-align:center}
  .pp-live.poll{color:#946200;border-color:#f1dca6}.pp-live.offline{color:#b42318;border-color:#f3c5c0}.pp-live.starting{color:#66748a;border-color:#dfe5ee}
  .pp-live.pulse{animation:ppLivePulse .9s ease}@keyframes ppLivePulse{0%{box-shadow:0 0 0 0 rgba(18,160,27,.55)}100%{box-shadow:0 0 0 12px rgba(18,160,27,0)}}
  @media(max-width:420px){.pp-live{font-size:.64rem;padding:5px 8px}}@media print{.pp-live{display:none}} .po-chip{left:96px!important}`;
  document.head.appendChild(st);
}

// ---- is it a good moment to redraw? (never while the person is working in a pop-up or form)
function busy() {
  if (typeof window.ppLiveBusy === 'function' && window.ppLiveBusy()) return true;
  if (document.querySelector('dialog[open]')) return true;
  const a = document.activeElement;
  if (a) {
    if (a.tagName === 'TEXTAREA' || a.isContentEditable) return true;
    if (a.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit', 'search'].includes(a.type)) {
      const tag = `${a.id} ${a.name} ${a.placeholder} ${a.className}`.toLowerCase();
      if (!/search|filter|find|\bq\b|^sq$/.test(tag) && a.value) return true;   // search / filter boxes are fine
    }
  }
  return false;
}

async function run(why) {
  if (!fn) return;
  if (document.hidden) { stale = true; return; }                       // redraw when the tab is seen again
  if (running) { again = true; return; }
  if (busy()) { clearTimeout(retryT); retryT = setTimeout(() => run(why), 2500); return; }
  const wait = lastRun + MIN_GAP_MS - Date.now();
  if (wait > 0) { clearTimeout(retryT); retryT = setTimeout(() => run(why), wait); return; }
  running = true; stale = false;
  try { await fn(); lastRun = Date.now(); paint(); if (why === 'event' && badge) { badge.classList.remove('pulse'); void badge.offsetWidth; badge.classList.add('pulse'); } }
  catch (e) { console.warn('Live update could not reload this page', e); }
  finally { running = false; if (again) { again = false; schedule('event'); } }
}
function schedule(why = 'event') { clearTimeout(quietT); quietT = setTimeout(() => run(why), QUIET_MS); }
export function notifyLive(why = 'event') { schedule(why); }   // for pages / tests: "something changed, please reload"

function poll() {
  clearInterval(pollT);
  pollT = setInterval(() => {
    if (document.hidden || navigator.onLine === false) return;
    const every = mode === 'live' ? SAFETY_MS : POLL_MS;
    if (Date.now() - lastRun >= every - 500) run('poll');
  }, 5000);
}

function connect() {
  const tables = tablesFor;
  if (!tables || !tables.length || typeof sb?.channel !== 'function') { mode = 'poll'; paint(); return; }
  try {
    channel = sb.channel(`pp-live-${PAGE}-${Math.random().toString(36).slice(2, 7)}`);
    for (const table of tables) channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => schedule('event'));
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') { const wasPoll = mode !== 'live'; mode = 'live'; paint(); if (wasPoll && Date.now() - lastRun > 3000) schedule('event'); }   // catch up on anything missed while not connected
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') { mode = 'poll'; paint(); }
    });
    setTimeout(() => { if (mode === 'starting') { mode = 'poll'; paint(); } }, 8000);   // never got connected: keep asking every 20 s instead
  } catch (e) { console.warn('Live connection unavailable', e); mode = 'poll'; paint(); }
}

function start() {
  if (started) return; started = true;
  tablesFor = TABLES[PAGE] || null;
  css(); badge = document.createElement('div'); badge.setAttribute('role', 'status'); badge.setAttribute('aria-live', 'off'); document.body.appendChild(badge); paint();
  connect(); poll();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (stale || Date.now() - hiddenAt > 20000 || Date.now() - lastRun > 30000) run('visible');   // back on this tab: show the latest at once
  });
  addEventListener('online', () => { paint(); run('online'); });
  addEventListener('offline', paint);
  addEventListener('focus', () => { if (Date.now() - lastRun > 30000) run('focus'); });
}

// The page's own "reload everything" function. A page may call it itself (explicit wins over the automatic one).
export function registerLive(loader, { auto = false } = {}) {
  if (typeof loader !== 'function') return;
  if (auto && explicit) return;
  fn = loader; if (!auto) explicit = true;
  lastRun = Date.now();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}
if (typeof window !== 'undefined') window.ppLive = { notify: notifyLive, mode: () => mode, register: registerLive };

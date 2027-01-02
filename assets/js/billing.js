// Billing (Point of Sale) — Pallikkal Pharmacy design.
// Totals, FEFO allocation, reservations, permissions and audit all come from the
// billing engine and the database; this file only lays them out.
import { sb, SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-client.js?v=100.7.0';
import { mountShell } from './navigation.js?v=100.7.0';
import { afterBill, sendInvoice, waSettings } from './whatsapp-invoice.js?v=100.7.0';
import { esc, inr } from './utils.js?v=100.7.0';
import { friendly, safeQ } from './ui.js?v=100.7.0';
import { showInvoice } from './invoice.js?v=100.7.0';
import { openAllBills, openDayClose } from './day-close.js?v=100.7.0';
import { fetchMedicineCard, medicineCardHTML } from './med-card.js?v=100.7.0';
import { registerShortcuts, setShortcutHelp } from './global-ui.js?v=100.7.0';
import { openNoteForm, addDays as ndAdd, todayIST as ndToday } from './note-form.js?v=100.7.0';
import { calcLine, validateLineInput, summarize, detectAnomalies, explainAllocation, GST_FALLBACK_RATES } from './billing-engine.js?v=100.7.0';
import { mountAssistant } from './billing-assistant.js?v=100.7.0';
import { openPaymentChange, PAY_ICON } from './bill-edit.js?v=100.7.0';
import { icon, setNotifications } from './brand-shell.js?v=100.7.0';
import { searchBox, mountGlobalSearch } from './global-search.js?v=100.7.0';
import { can } from './permissions.js?v=100.7.0';
import { loadSettings } from './app-settings.js?v=100.7.0';
import { createCatalog } from './local-catalog.js?v=100.7.0';
import { createOutbox, mountSyncPanel, isNetworkError, isMissingFn, getSyncSettings } from './device-sync.js?v=100.7.0';
import { registerLive } from './live-updates.js?v=100.7.0';

const prof = await mountShell('billing', 'Billing', { layout: 'brand' });
waSettings(sb);   // WhatsApp invoice settings, loaded early so the bill is not delayed
const appSetPromise = loadSettings(sb);   // v100.6: starts now, runs beside the other start-up reads
const allowedRoles = ['super_admin', 'admin', 'admin_staff', 'pharmacist', 'billing_staff', 'billing', 'inventory_staff', 'inventory'];   // every staff role (0037)

if (!allowedRoles.includes(prof.role)) {
  document.getElementById('view').textContent = 'Not authorised for billing.';
  throw new Error('Not authorised for billing');
}
const isAdmin = ['super_admin', 'admin'].includes(prof.role);
document.body.classList.add('pos-fit-page');   // v93: billing fills the screen without page scrolling (desktop)

// Daily opening cash is collected during the first successful login of the
// IST day, not whenever the Billing page is opened.

const $ = id => document.getElementById(id);

// ---------------------------------------------------------------------------
// Icons used only on this page (same stroke style as the shell icons)
// ---------------------------------------------------------------------------
const svg = (body, sw = 1.9) => `<svg class="pp-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const I = {
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'),
  tag: svg('<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  ext: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  kbd: svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
  cart: svg('<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.7l2.6 12.2a1.6 1.6 0 0 0 1.6 1.3h8.7a1.6 1.6 0 0 0 1.5-1.2L21.5 7H6.1"/>', 2),
  history: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>'),
  doc: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4.5 21c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>'),
  userPlus: svg('<circle cx="10" cy="8" r="4"/><path d="M2.5 21c.8-4 3.8-6.5 7.5-6.5 1.6 0 3 .4 4.2 1.2"/><path d="M19 15v6M16 18h6"/>'),
  clip: svg('<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>'),
  upload: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>', 2),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', 2),
  scan: svg('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M13 8v8M16 8v8"/>'),
  barcode: svg('<path d="M3 5v14M6 5v14M10 5v14M13 5v14M17 5v14M21 5v14"/>', 2.2),
  trash: svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>'),
  minus: svg('<path d="M5 12h14"/>', 2.2),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 2.4),
  note: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  bookmark: svg('<path d="M19 21 12 16l-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/>'),
  bolt: svg('<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>', 2),
  box: svg('<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>'),
  undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  tag: svg('<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  printer: svg('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>'),
  summary: svg('<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>', 2),
  card: svg('<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>', 2),
  pencil: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>', 2),
  cash: svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>'),
  upi: '<svg class="pp-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 3 14 12l-5.5 9" fill="none" stroke="#f47b20" stroke-width="2.6" stroke-linejoin="round"/><path d="M12.5 3 18 12l-5.5 9" fill="none" stroke="#138808" stroke-width="2.6" stroke-linejoin="round"/></svg>',
  wallet: svg('<path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 7l12-4 2 4"/><circle cx="16.5" cy="13.5" r="1.2"/>'),
  credit: svg('<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.9-3.9a2 2 0 0 0-2.8 0l-.9.9a1 1 0 1 1-3-3l2.8-2.8a3 3 0 0 1 3.6-.5l.5.3a3 3 0 0 0 2 .4L21 4"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"/><path d="M3 4h8"/>'),
  dots: '<svg class="pp-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>',
  check: svg('<path d="m5 12 5 5 9-10"/>', 3),
  chevron: svg('<path d="m6 9 6 6 6-6"/>', 2),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>', 2),
  calendar: svg('<rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9.5h18M8 3v3M16 3v3"/>'),
  truck: svg('<path d="M2 6h11v10H2z"/><path d="M13 9h4.5l3.5 3.5V16h-8"/><circle cx="6" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>'),
  store: svg('<path d="M3 9.5 4.5 4h15L21 9.5"/><path d="M4 9.5V20h16V9.5"/><path d="M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M10 20v-5h4v5"/>'),
  spark: svg('<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>')
};
const PILL_COLORS = ['#1e7be6', '#e5484d', '#7a4ff0', '#12a01b', '#f29a00', '#0e9488'];
const pillThumb = name => {
  const c = PILL_COLORS[[...String(name || 'x')].reduce((s, ch) => s + ch.charCodeAt(0), 0) % PILL_COLORS.length];
  return `<span class="pos-thumb pos-thumb-ph" style="--c:${c}" aria-hidden="true"><svg viewBox="0 0 40 40"><rect x="3" y="9" width="34" height="22" rx="4" fill="#fff" stroke="#d9dfe8"/><rect x="3" y="9" width="12" height="22" rx="4" fill="var(--c)"/><path d="M20 15h12M20 20h9M20 25h11" stroke="#c8d0db" stroke-width="2" stroke-linecap="round"/></svg></span>`;
};

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
document.getElementById('ppSearchSlot').innerHTML = searchBox('ppSearch');
const canSales = can(prof.role, 'sales'), canReturns = can(prof.role, 'returns'), canCustomers = can(prof.role, 'customers');

$('view').innerHTML = `
<div class="pos pos-fit">
  <section class="pos-head">
    <div class="pos-title">
      <span class="pos-title-ic">${I.cart}</span>
      <div><h1>Billing <span>(Point of Sale)</span></h1><p>Create new bills, add medicines, and complete sales instantly.</p></div>
    </div>
    <div class="pos-status">
      <span class="pos-chip pos-chip-date">${I.calendar}<span><span id="billDate"></span><span class="pos-chip-extra"> · Bill no. on save</span></span><b class="pos-clock" id="posClock"></b></span>
      <span class="pos-chip pos-shop">${I.store}<span>Shop</span><button id="shopStateToggle" class="shop-state-toggle is-closed" type="button" aria-pressed="false">Closed</button></span>
      <span id="deliveryIndicator" class="pos-chip delivery-indicator delivery-state-offline" aria-live="polite">
        <span class="delivery-dot"></span><span><strong>Delivery: <span id="deliveryPresenceLabel">Offline</span></strong> <small id="deliveryPresenceDetail">Checking delivery-person availability…</small></span>
      </span>
    </div>
    <div class="pos-head-actions">
      <button type="button" class="pos-btn" id="held" title="Held bills — resume or delete">${I.history}<span>Hold Bills</span><b class="pos-count" id="heldCount" hidden>0</b></button>
      <button type="button" class="pos-btn" id="allBillsBtn" title="Print every bill of today on one 80 mm roll">${I.printer}<span>All Bills for Today</span></button>
      <button type="button" class="pos-btn" id="dayCloseBtn" title="Enter today's closing cash balance">${I.doc}<span>Close Day</span></button>
      ${canSales ? `<a class="pos-btn" href="sales.html" title="Bill History">${I.doc}<span>Bill History</span></a>` : ''}
      <button type="button" class="pos-btn" id="settingsBtn" title="Billing Settings">${I.gear}<span>Billing Settings</span></button>
    </div>
  </section>

  <div class="pos-grid">
    <div class="pos-left">
      <section class="pos-card pos-main">
        <div class="pos-top">
          <div class="pos-box pos-cust">
            <span class="pos-box-ic">${I.user}</span>
            <div class="pos-cust-body">
              <label for="custInput">Customer <kbd>F4</kbd></label>
              <div class="pos-combo" id="cust">
                <input id="custInput" autocomplete="off" placeholder="Walk-in Customer" aria-label="Customer — type a name or phone number">
                <button type="button" class="pos-combo-btn" id="custToggle" aria-label="Show customers">${I.chevron}</button>
                <div class="pos-combo-list" id="custList" hidden></div>
              </div>
            </div>
            <button type="button" class="pos-btn pos-btn-sm" id="custAdd" title="Add a new customer">${I.userPlus}<span>Add</span></button>
          </div>
          <div class="pos-box pos-rx">
            <span class="pos-box-ic">${I.clip}</span>
            <button type="button" class="pos-rx-toggle" id="rxToggle" aria-expanded="false" aria-controls="rxPanel"><b>Prescription</b> <span>(Optional)</span>${I.chevron}</button>
            <label class="pos-btn pos-btn-green pos-btn-sm" id="rxUploadBtn" title="Upload prescription">${I.upload}<span>Upload</span><input type="file" id="rxFile" accept="application/pdf,image/jpeg,image/png,image/webp" hidden></label>
          </div>
          <div class="pos-notes" id="notesBox">
            <button type="button" class="pos-notes-btn" id="notesToggle" aria-expanded="false">${I.note}<span>Add Notes <em>(Optional)</em></span></button>
          </div>
          <div class="pos-scan-btns">
            <button type="button" class="pos-icon-btn" id="camScan" title="Scan with camera" aria-label="Scan barcode with camera">${I.scan}</button>
            <button type="button" class="pos-btn pos-btn-green" id="scanMode" title="Scan Barcode">${I.barcode}<span>Scan Barcode</span></button>
          </div>
        </div>
        <small class="pos-cust-info" id="custInfo"></small>

        <div class="pos-items-head">
          <h2>Items <span id="itemCount">(0)</span></h2>
          <div class="pos-tools">
            <div class="pos-all-disc" title="Set the same discount % on every item in the bill">
              <label for="allDisc">All items</label>
              <span class="pos-in-unit"><input id="allDisc" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="0"><i>%</i></span>
              <button type="button" class="pos-btn pos-btn-sm" id="allDiscApply">Apply</button>
            </div>
            <span class="pos-flow-hint">Type medicine → <kbd>Enter</kbd> → qty → <kbd>Enter</kbd> → next medicine</span>
          </div>
          <div class="pos-tools-end">
            <button type="button" class="pos-btn pos-btn-green pos-btn-sm" id="addMed" title="Add medicine (F2)">${I.plus}<span>Add Medicine</span></button>
            <button type="button" class="pos-btn pos-btn-blue pos-btn-sm" id="mrpSearch" title="Find medicines by MRP (F6)">${I.tag}<span>MRP Search</span></button>
            <button type="button" class="pos-btn pos-btn-red pos-btn-sm" id="clear" title="Clear cart">${I.trash}<span>Clear Cart</span></button>
            <button type="button" class="pos-btn pos-btn-sm" id="hold" title="Save as hold (F8)">${I.bookmark}<span>Save as Hold</span></button>
          </div>
        </div>
        <div class="pos-rx-panel" id="rxPanel" hidden>
          <div class="pos-field"><label for="doctorName">Doctor name</label><input id="doctorName" placeholder="Prescribing doctor's name"></div>
          <div class="pos-field"><label for="patientName">Patient name</label><input id="patientName" placeholder="Patient full name"></div>
          <div class="pos-field"><label for="patientPhone">Patient number</label><input id="patientPhone" inputmode="tel" placeholder="Mobile number"></div>
          <div class="pos-field"><label for="patientAddress">Patient address</label><input id="patientAddress" placeholder="Address"></div>
          <div class="pos-rx-file" id="rxFileInfo"></div>
        </div>
        <textarea id="diagnosis" class="pos-notes-text" rows="2" maxlength="500" placeholder="Diagnosis or notes printed on the bill" hidden></textarea>

        <div class="pos-table-wrap"><table class="pos-table bill-table fefo-table">
          <colgroup><col class="w-no"><col class="w-med"><col class="w-batch"><col class="w-exp"><col class="w-mrp"><col class="w-qty"><col class="w-gst"><col class="w-disc"><col class="w-amt"><col class="w-x"></colgroup>
          <thead><tr>
          <th class="c-no">#</th><th>Medicine</th><th>Batch</th><th>Expiry</th><th class="c-r">MRP (₹)</th><th class="c-c">Qty</th><th class="c-c c-gst">GST</th><th class="c-c">Disc. %</th><th class="c-r">Amount (₹)</th><th class="c-x"></th>
        </tr></thead><tbody id="cart"></tbody>
          <tbody id="entryBody"><tr class="pos-entry-row">
            <td class="c-no" id="entryNo">1</td>
            <td colspan="9" class="pos-entry-cell">
              <div class="pos-search pos-entry" id="searchWrap">
                ${I.search}
                <input id="q" placeholder="Type medicine name, brand, batch no. or barcode — Enter to add" autocomplete="off" spellcheck="false" aria-label="Add medicine: type name, brand, batch number or barcode" autofocus>
                <button type="button" class="pos-cat" id="catBadge" hidden title="Sync on this computer"></button>
                <kbd class="pos-search-kbd">F2</kbd>
              </div>
            </td>
          </tr></tbody>
          <tbody id="emptyBody"><tr class="pos-empty-row"><td colspan="10"><div class="pos-empty">${I.cart}<b>Your bill is empty</b><span>Type the medicine in the box above and press <kbd>Enter</kbd>, type the quantity and press <kbd>Enter</kbd> again — the next row opens. Press <kbd>?</kbd> for shortcuts.</span></div></td></tr></tbody></table></div>
        <div id="res" class="medicine-results pos-res-float" role="listbox"></div>

        <div class="pos-foot">
          <div class="pos-qa">
            <button type="button" data-qa="browse" title="Browse all medicines">${I.box}<span>Browse Medicines</span></button>
            <button type="button" data-qa="last" title="Print the last bill again">${I.printer}<span>Print Last Bill</span></button>
            <button type="button" data-qa="paylast" title="Wrong payment option on the last bill? Change it (Cash / UPI / Card / Credit)">${PAY_ICON.replace("<svg ", "<svg class=\"pp-ic\" ")}<span>Change Payment</span></button>
            <button type="button" data-qa="request" title="Medicine the customer wants but is not in stock">${I.doc}<span>Medicine Request</span></button>
            ${canReturns ? `<a href="returns.html" title="Sales returns">${I.undo}<span>Returns</span></a>` : ''}
            <button type="button" data-qa="assistant" title="Billing assistant: check the bill">${I.spark}<span>Assistant</span></button>
            <button type="button" data-qa="keys" title="Keyboard shortcuts">${I.kbd}<span>Shortcuts</span></button>
          </div>
          <button type="button" class="pos-info-btn" id="permBtn" aria-expanded="false" title="How batches are chosen and what you may edit">${I.info}</button>
          <p class="pos-perm table-footnote" id="permNote" hidden>Batches are allocated First-Expiry-First-Out and reserved for this bill. Expired, quarantined, recalled, blocked and zero-stock batches are never allocated. Stock is revalidated and deducted only when the bill is finalized.</p>
        </div>
      </section>
    </div>

    <aside class="pos-right">
      <section class="pos-card pos-summary">
        <h2>${I.summary}Invoice Summary</h2>
        <div class="pos-sum">
          <div class="pos-sum-pair"><span>Items <b id="totalItems">0</b></span><span>Total Quantity <b id="totalQty">0</b></span></div>
          <div><span>Subtotal <small>(MRP value)</small></span><b id="sumBase">₹0.00</b></div>
          <div class="pos-sub"><span>Item discounts</span><b class="green" id="sumLineDisc">- ₹0.00</b></div>
          <div class="pos-billdisc" id="discBox">
            <div class="pos-billdisc-head"><label for="discPct" title="Discount on the total bill — for preferred customers">Bill discount</label>
              <span class="pos-disc-quick">${[5, 10].map(p => `<button type="button" data-pct="${p}">${p}%</button>`).join('')}<button type="button" data-round="1" title="Round the total down to the rupee">Round</button></span>
              <button type="button" class="pos-pencil" id="discEdit" aria-label="Edit bill discount" title="Bill discount (F7)" hidden>${I.pencil}</button></div>
            <div class="pos-disc-row">
              <span class="pos-in-unit"><input id="discPct" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="0" aria-label="Bill discount percent"><i>%</i></span>
              <span class="pos-disc-or">or</span>
              <span class="pos-in-unit pos-in-rs"><i>₹</i><input id="disc" type="number" min="0" step="0.01" value="0" inputmode="decimal" aria-label="Bill discount in rupees"></span>
              <button type="button" class="pos-disc-clear" data-pct="0" title="Remove bill discount" aria-label="Remove bill discount">${I.close}</button>
            </div>
            <small id="discHint"></small>
          </div>
          <div class="pos-sub" hidden><span>Total discount</span><b class="green" id="sumDisc">- ₹0.00</b></div>
          <div class="pos-sum-pair pos-sub"><span>Taxable <b id="sumTaxable">₹0.00</b></span><span><span id="gstLabel">GST</span> <b id="sumGst">₹0.00</b></span></div>
          <div class="pos-sub" hidden><span>Bill amount</span><b id="sumSub">₹0.00</b></div>
        </div>
        <div class="pos-grand"><span>Grand Total<small id="sumSave"></small></span><strong id="tot">₹0.00</strong></div>
      </section>

      <section class="pos-card pos-pay">
        <h2>${I.card}Payment Method</h2>
        <div class="pos-methods" role="radiogroup" aria-label="Payment method">
          ${[['cash', I.cash, 'Cash'], ['card', I.card, 'Card'], ['upi', I.upi, 'UPI'], ['wallet', I.wallet, 'Wallet'], ['credit', I.credit, 'Credit'], ['split', I.dots, 'Split']]
            .map(([m, ic, l]) => `<button type="button" role="radio" class="pos-method" data-method="${m}" aria-checked="false">${ic}<span>${l}</span><i class="pos-tick">${I.check}</i></button>`).join('')}
        </div>
        <div class="pos-pay-inputs">
          <div id="pays" class="payment-rows"></div>
          <div class="pos-pay-detail" id="payDetail"></div>
        </div>
        <button class="pos-link-btn" id="addp" type="button" hidden>${I.plus}Add another payment method</button>
        <p id="rem" class="remaining-note"></p>
        ${isAdmin ? `<div class="pos-prev" id="prevBox">
          <label class="pos-prev-toggle"><input type="checkbox" id="prevOn"><span>Previous-day bill <small>(printer / system was down)</small></span></label>
          <div class="pos-prev-fields" id="prevFields" hidden>
            <div class="pos-prev-row">
              <div class="pos-field"><label for="prevDate">Bill date</label><input type="date" id="prevDate"></div>
              <div class="pos-field"><label for="prevTime">Time</label><input type="time" id="prevTime" value="20:00"></div>
            </div>
            <div class="pos-field"><label for="prevReason">Reason</label><input id="prevReason" maxlength="200" placeholder="e.g. Printer not working — paper bill entered later"></div>
            <small class="pos-muted">Bill gets that day's bill number and is counted in that day's sales. Up to 30 days back; not for a closed day.</small>
          </div>
        </div>` : ''}
        <button id="pay" class="pos-generate" type="button" title="Generate bill (F9 or Ctrl + Enter)">${I.printer}<span id="payLabel">Generate Bill (₹0.00)</span><kbd>F9</kbd></button>
      </section>
      ${isAdmin ? `<section class="pos-card pos-profit" id="profitCard" aria-label="Rate, MRP, profit and margin">
        <div class="pf-head"><b>Profit &amp; margin</b><small>Admin only</small><span class="pf-headtot" id="profitHeadTot"></span><button type="button" class="pf-eye" id="profitEye" title="Hide / show the figures (e.g. when a customer can see the screen)" aria-pressed="false">${I.eye}<span>Hide</span></button></div>
        <div id="profitBody"></div>
      </section>` : ''}
    </aside>
  </div>
  <div id="msg" class="pos-msg billing-message" aria-live="polite" role="status"></div>
</div>
<dialog id="askDlg" class="pos-dialog pos-ask-dlg"></dialog>
<dialog id="mrpDlg" class="pos-dialog pos-mrp-dlg" aria-labelledby="mrpTitle">
  <div class="pos-mrp-head"><h3 id="mrpTitle">${I.tag}MRP Search</h3><button type="button" class="pos-icon-btn pos-x" id="mrpClose" aria-label="Close" title="Close (Esc)">${I.close}</button></div>
  <form class="pos-mrp-form" id="mrpForm">
    <label class="pos-field"><span>MRP (₹)</span><span class="pos-in-unit pos-in-rs pos-mrp-in"><i>₹</i><input id="mrpVal" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="e.g. 65" required></span></label>
    <button type="submit" class="pos-btn pos-btn-solid" id="mrpGo">${I.search}<span>Find</span></button>
    <label class="pos-field pos-mrp-filter"><span>Search in the list</span><span class="pos-search pos-mrp-q">${I.search}<input id="mrpQ" placeholder="Name, brand, generic or batch" autocomplete="off" disabled></span></label>
  </form>
  <p class="pos-muted pos-mrp-note" id="mrpNote">Type the MRP printed on the strip / pack or the MRP of one unit. Every medicine with that MRP is listed.</p>
  <div class="pos-mrp-list" id="mrpList"></div>
  <div class="pos-dialog-foot"><button type="button" class="pos-btn" id="mrpClose2">Close</button></div>
</dialog>
<dialog id="histDlg" class="pos-dialog pos-hist-dlg" aria-labelledby="histTitle">
  <div class="pos-mrp-head"><h3 id="histTitle">Purchase details</h3><button type="button" class="pos-icon-btn pos-x" aria-label="Close" title="Close (Esc)" onclick="this.closest('dialog').close()">${I.close}</button></div>
  <div id="histBody"></div>
  <div class="pos-dialog-foot"><button type="button" class="pos-btn" onclick="this.closest('dialog').close()">Close</button></div>
</dialog>
<dialog id="aiDlg" class="pos-dialog pos-ai-dlg"><section class="pos-assistant assistant-card" id="assistant"></section><div class="pos-dialog-foot"><button class="pos-btn" type="button" onclick="this.closest('dialog').close()">Close</button></div></dialog>
<dialog id="keysDlg" class="pos-dialog pos-keys-dlg"><h3>Keyboard shortcuts</h3>
  <table class="pos-keys">
    <tr><td><kbd>F2</kbd></td><td>Search medicine (type, then <kbd>Enter</kbd> to add; <kbd>↑</kbd> <kbd>↓</kbd> to choose)</td></tr>
    <tr><td><kbd>F4</kbd></td><td>Select customer</td></tr>
    <tr><td><kbd>F6</kbd></td><td>MRP Search — find medicines by the MRP on the pack</td></tr>
    <tr><td><kbd>F7</kbd></td><td>Bill discount (% on the total)</td></tr>
    <tr><td><kbd>F8</kbd></td><td>Save as hold</td></tr>
    <tr><td><kbd>F9</kbd> / <kbd>Ctrl</kbd> + <kbd>Enter</kbd></td><td>Generate bill</td></tr>
    <tr><td><kbd>Ctrl</kbd> + <kbd>P</kbd></td><td><b>Generate the bill and print it</b> (no items: print the last bill again)</td></tr>
    <tr><td><kbd>Ctrl</kbd> + <kbd>F</kbd></td><td>Medicine search — name, brand, <b>batch no.</b> or barcode</td></tr>
    <tr><td><kbd>Alt</kbd> + <kbd>1</kbd>…<kbd>5</kbd></td><td>Cash · UPI · Card · Credit · Split</td></tr>
    <tr><td><kbd>F3</kbd></td><td>Medicine &amp; purchase details of the last item</td></tr>
    <tr><td><kbd>F10</kbd></td><td>Held bills</td></tr>
    <tr><td><kbd>Ctrl</kbd> + <kbd>B</kbd></td><td>All bills of the day (print / PDF)</td></tr>
    <tr><td><kbd>Ctrl</kbd> + <kbd>Delete</kbd></td><td>Clear the bill</td></tr>
    <tr><td><kbd>Alt</kbd> + <kbd>N</kbd></td><td>Open billing in a new window (right-click → Add new window)</td></tr>
    <tr><td><kbd>F1</kbd></td><td>All shortcuts of the site</td></tr>
    <tr><td><kbd>Enter</kbd> in Qty</td><td>Apply the quantity now</td></tr>
    <tr><td><kbd>Esc</kbd></td><td>Close lists and dialogs</td></tr>
    <tr><td><kbd>?</kbd></td><td>Show this list</td></tr>
  </table>
  <p class="pos-muted">In each row: type a <b>Disc. %</b>, or type the final <b>Amount</b> and the discount % is worked out for you.</p>
  <div class="pos-dialog-foot"><button class="pos-btn" type="button" onclick="this.closest('dialog').close()">Close</button></div></dialog>
<dialog id="syncDlg" class="pos-dialog billing-dialog sync-dialog"><h3 style="margin:0 0 4px">Sync on this computer</h3><p class="table-footnote" style="margin:0 0 12px">Download the medicine list for instant search, and push bills that were saved while the internet was down.</p><div id="syncBody"></div><div class="pos-dialog-foot"><button class="pos-btn" type="button" onclick="this.closest('dialog').close()">Close</button></div></dialog>
<dialog id="hd" class="pos-dialog billing-dialog"><div id="hl"></div><div class="pos-dialog-foot"><button class="pos-btn" type="button" onclick="this.closest('dialog').close()">Close</button></div></dialog>
<dialog id="bd" class="pos-dialog billing-dialog"><div id="bl"></div><div class="pos-dialog-foot"><button class="pos-btn" id="bc" type="button">Close</button></div></dialog>
<dialog id="custDlg" class="pos-dialog"><form id="custForm" method="dialog">
  <h3>Add customer</h3>
  <div class="pos-field"><label for="ncName">Name *</label><input id="ncName" required maxlength="120" placeholder="Customer name"></div>
  <div class="pos-field"><label for="ncPhone">Mobile number *</label><input id="ncPhone" required inputmode="tel" placeholder="10-digit mobile number"></div>
  <div class="pos-field"><label for="ncAddress">Address</label><input id="ncAddress" maxlength="300" placeholder="Optional"></div>
  <p class="pos-form-msg" id="ncMsg"></p>
  <div class="pos-dialog-foot"><button type="button" class="pos-btn" id="ncCancel">Cancel</button><button type="submit" class="pos-btn pos-btn-solid" id="ncSave">Save &amp; select</button></div>
</form></dialog>
<dialog id="setDlg" class="pos-dialog"><div id="setBody"></div></dialog>
<dialog id="browseDlg" class="pos-dialog pos-browse"><div class="pos-browse-head"><h3>Browse medicines</h3><input id="browseQ" placeholder="Filter by name" autocomplete="off"><button type="button" class="pos-icon-btn" id="browseClose" aria-label="Close">${I.close}</button></div><div id="browseList" class="pos-browse-list"></div></dialog>
<dialog id="camDlg" class="pos-dialog"><h3>Scan barcode</h3><video id="camVideo" playsinline muted></video><p class="pos-form-msg" id="camMsg">Point the camera at the barcode.</p><div class="pos-dialog-foot"><button type="button" class="pos-btn" id="camClose">Close</button></div></dialog>`;

mountGlobalSearch({ sb, prof });

// Branch-level delivery availability is supplied by delivery-person status
// buttons and read through a branch-scoped SECURITY DEFINER RPC.
let deliveryState = 'offline';
let heldN = 0;
async function refreshDeliveryPresence() {
  const indicator = $('deliveryIndicator');
  if (!indicator) return;
  const { data, error } = await sb.rpc('delivery_presence_summary');
  if (error || !data) {
    $('deliveryPresenceLabel').textContent = 'Unavailable';
    $('deliveryPresenceDetail').textContent = 'Could not load delivery availability.';
    indicator.classList.remove('delivery-state-available', 'delivery-state-purchasing');
    indicator.classList.add('delivery-state-offline');
    return;
  }
  const state = ['available', 'purchasing', 'offline'].includes(data.status) ? data.status : 'offline';
  const labels = { available: 'Online', purchasing: 'On Purchase', offline: 'Offline' };
  const counts = `Online ${Number(data.available_count || 0)} · On Purchase ${Number(data.purchasing_count || 0)} · Offline ${Number(data.offline_count || 0)}`;
  $('deliveryPresenceLabel').textContent = labels[state];
  $('deliveryPresenceDetail').textContent = counts;
  indicator.classList.remove('delivery-state-available', 'delivery-state-purchasing', 'delivery-state-offline');
  indicator.classList.add(`delivery-state-${state}`);
  deliveryState = state;
  refreshNotifications();
}

// Shop status is stored centrally in Supabase so every device sees the same value.
const shopToggle = $('shopStateToggle');
function renderShopStatus(isOpen) {
  shopToggle.textContent = isOpen ? 'Open' : 'Closed';
  shopToggle.classList.toggle('is-open', isOpen);
  shopToggle.classList.toggle('is-closed', !isOpen);
  shopToggle.setAttribute('aria-pressed', String(isOpen));
  shopToggle.setAttribute('aria-label', isOpen ? 'Shop is open. Click to close.' : 'Shop is closed. Click to open.');
}
let shopIsOpen = false;
let shopStatusBusy = false;

async function loadShopStatus() {
  const { data, error } = await sb.rpc('my_shop_open_status');
  if (error) {
    console.error('Could not load shop status:', error);
    return;
  }
  shopIsOpen = data === true;
  renderShopStatus(shopIsOpen);
  refreshNotifications();
}

renderShopStatus(false);
loadShopStatus();
shopToggle.addEventListener('click', async () => {
  if (shopStatusBusy) return;
  shopStatusBusy = true;
  shopToggle.disabled = true;
  const requestedStatus = !shopIsOpen;
  try {
    const { data, error } = await sb.rpc('set_shop_open_status', { p_is_open: requestedStatus });
    if (error) throw error;
    shopIsOpen = data === true;
    renderShopStatus(shopIsOpen);
    refreshNotifications();
  } catch (error) {
    console.error('Could not update shop status:', error);
    note('Shop status could not be updated. Please try again.', true);
    await loadShopStatus();
  } finally {
    shopStatusBusy = false;
    shopToggle.disabled = false;
  }
});

refreshDeliveryPresence();
setInterval(refreshDeliveryPresence, 15000);

$('billDate').textContent = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date());

// ---- previous-day bill (Admin, v92): bill dated to an earlier day when the printer / system was down
const istDay = (off = 0) => new Date(Date.now() + 5.5 * 3600e3 - off * 86400e3).toISOString().slice(0, 10);
const fmtDay = d => d ? d.split('-').reverse().join('-') : '';
function prevMode() {
  if (!isAdmin || !$('prevOn')?.checked) return null;
  return { date: $('prevDate').value, time: $('prevTime').value || '12:00', reason: $('prevReason').value.trim() };
}
function syncPrev() {
  if (!isAdmin) return;
  const on = $('prevOn').checked;
  $('prevFields').hidden = !on;
  $('prevBox').classList.toggle('is-on', on);
  const p = prevMode();
  $('billDate').textContent = p?.date
    ? `Previous-day bill: ${fmtDay(p.date)}`
    : new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date());
  $('billDate').closest('.pos-chip').classList.toggle('pos-chip-warn', !!p);
  if (typeof renderCart === 'function') try { renderCart(); } catch { /* not ready yet */ }
}
if (isAdmin) {
  $('prevDate').max = istDay(0);
  $('prevDate').min = istDay(30);
  $('prevDate').value = istDay(1);
  $('prevOn').onchange = syncPrev;
  $('prevDate').onchange = syncPrev;
}

// ============================================================================
// Billing configuration & permissions (server-side rules are authoritative)
// ============================================================================
let cfg = {
  permissions: { discount: false, gst_edit: false, mrp_edit: false, batch_override: false },
  max_discount_pct: 30, near_expiry_days: 90, reservation_minutes: 15,
  gst_rates: GST_FALLBACK_RATES,
  today: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
};
async function loadConfig() {
  const { data, error } = await sb.rpc('billing_my_config');
  if (error) console.warn('billing_my_config unavailable — apply migration 0020:', error);
  else cfg = { ...cfg, ...data, gst_rates: (data.gst_rates || GST_FALLBACK_RATES).map(Number) };
}
await loadConfig();

// v99.4: medicines and batch stock are kept on this computer and searched instantly (0053).
const catalog = createCatalog({ userId: prof.user_id || prof.id, branchId: prof.branch_id, onChange: () => catBadge() });
// v99.5: bills saved while the internet is down wait here and are pushed later (0054)
const outbox = createOutbox({ branchId: prof.branch_id, onChange: () => catBadge() });
let pushOK = true;   // false when migration 0054 is not run: bills are saved the old way, nothing is queued
function catBadge() {
  const el = document.getElementById('catBadge'); if (!el) return;
  const st = catalog.status(), c = outbox.counts();
  el.hidden = false;
  el.className = 'pos-cat ' + (c.problem ? 'bad' : c.waiting ? 'wait' : st.ready ? 'on' : 'off');
  el.textContent = c.problem ? `${c.problem} need attention` : c.waiting ? `⬆ ${c.waiting} waiting` : st.ready ? 'Instant' : st.disabled ? 'Online' : 'Loading…';
  el.title = (c.waiting || c.problem ? `${c.waiting} bill(s) waiting to upload, ${c.problem} need attention. ` : '')
    + (st.ready
      ? `Instant search: ${st.medicines.toLocaleString('en-IN')} medicines kept on this computer${st.lastSync ? ` (updated ${new Date(st.lastSync).toLocaleTimeString('en-IN')})` : ''}${st.error ? ' · last update failed, retrying' : ''}.`
      : 'Searching online.') + ' Click for sync options.';
}
$('catBadge').addEventListener('mousedown', e => e.preventDefault());   // keep the cursor in the typing row
$('catBadge').addEventListener('click', e => { e.stopPropagation(); openSync(); });
function openSync() {
  mountSyncPanel($('syncBody'), { catalog, outbox, canDelete: ['super_admin', 'admin'].includes(String(prof.role || '').toLowerCase()), confirmFn: t => ask({ title: 'Please confirm', text: t, ok: 'Yes' }) });
  $('syncDlg').showModal();
}
catalog.start();
outbox.start();
outbox.on(c => { if (c.done) refreshUploaded(); });
let shownUploaded = new Set(outbox.list().filter(e => e.status === 'done').map(e => e.ref));
function refreshUploaded() {
  const fresh = outbox.list().filter(e => e.status === 'done' && !shownUploaded.has(e.ref));
  if (!fresh.length) return;
  fresh.forEach(e => shownUploaded.add(e.ref));
  note(`Internet back: ${fresh.length} saved bill(s) uploaded (${fresh.map(e => e.invoice?.invoice_no).filter(Boolean).join(', ')}). Print them from the sync button in the search box.`);
}
catBadge();
// Payment methods switched on in Settings → Payment Methods (0033); all are on by default.
const appSet = await appSetPromise;
const PAY_ON = new Set(appSet.payments.enabled?.length ? appSet.payments.enabled : ['cash', 'card', 'upi', 'wallet', 'credit', 'split']);
const DEF_PM = ['cash', 'card', 'upi', 'wallet'].includes(appSet.payments.default_method) && PAY_ON.has(appSet.payments.default_method) ? appSet.payments.default_method : 'cash';
const DEF_PAY = DEF_PM === 'wallet' ? 'upi' : DEF_PM;
document.querySelectorAll('.pos-method').forEach(b => { b.hidden = !PAY_ON.has(b.dataset.method); });
const SPLIT_MS = ['cash', 'upi', 'card'].filter(m => PAY_ON.has(m)).length ? ['cash', 'upi', 'card'].filter(m => PAY_ON.has(m)) : ['cash', 'upi', 'card'];
const perm = cfg.permissions;
$('disc').disabled = !perm.discount;
$('discPct').disabled = !perm.discount;
$('allDisc').disabled = $('allDiscApply').disabled = !perm.discount;
if (!perm.discount) {
  $('disc').title = 'You do not have permission to apply discounts';
  $('discEdit').title = 'You do not have permission to apply discounts';
}
const permText = () => ` Editing: discount ${perm.discount ? `allowed (max ${cfg.max_discount_pct}%)` : 'not permitted'} · GST ${perm.gst_edit ? 'allowed' : 'not permitted'} · MRP ${perm.mrp_edit ? 'allowed (up to printed MRP)' : 'not permitted'} · batch override ${perm.batch_override ? 'allowed' : 'not permitted'}.`;
$('permNote').insertAdjacentText('beforeend', permText());

// ============================================================================
// State
// ============================================================================
let cust = null, avail = 0, outstanding = 0, pays = [{ method: DEF_PAY, amount: '' }];
let payMode = DEF_PM;          // cash | card | upi | wallet | credit | split
let cashReceived = '';
let rxFile = null;
let cartToken = crypto.randomUUID();
// One group per medicine. Each group holds the server FEFO allocation (rows)
// and the user's edits, keyed by batch so re-allocation keeps them.
let groups = [];
const qtyTimers = new Map();
const expanded = new Set();     // single-batch groups whose batch details are open

let msgTimer;
const note = (m, bad) => {
  const el = $('msg');
  el.textContent = m;
  el.classList.toggle('bad', !!bad);
  el.classList.toggle('show', !!m);
  clearTimeout(msgTimer);
  if (m && !bad) msgTimer = setTimeout(() => el.classList.remove('show'), 9000);
};

$('bc').onclick = () => $('bd').close();

const digits10 = s => {
  const d = String(s || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};
const num = v => (v === '' || v == null ? NaN : Number(v));
const fmtQty = v => Number(v || 0).toLocaleString('en-IN');
const findGroup = key => groups.find(g => g.key === key);
const money = v => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ============================================================================
// Customer (search by name or phone, walk-in by default)
// ============================================================================
async function setCust(c) {
  cust = c;
  avail = 0;
  outstanding = 0;

  if (c) {
    const { data } = await sb.rpc('customer_outstanding', { p_customer: c.id });
    outstanding = +data || 0;
    avail = Math.max(0, (+c.credit_limit || 0) - outstanding);
  }

  // Credit is represented by the server-generated unpaid remainder, not a cashier-entered row.
  pays.forEach(p => { if (p.method === 'credit') p.method = 'cash'; });
  if (!c && payMode === 'credit') payMode = DEF_PM;

  renderCust();
  renderPays();
}

function renderCust() {
  const input = $('custInput');
  $('cust').classList.toggle('has-value', !!cust);
  if (cust) {
    input.value = `${cust.name} · ${cust.phone}`;
    $('custInfo').innerHTML = `${Number(cust.credit_limit) > 0 ? `Credit available <b>${inr(avail)}</b> of ${inr(cust.credit_limit)}` : 'No credit limit set'}${outstanding > 0 ? ` · owes ${inr(outstanding)}` : ''} · <button type="button" class="pos-text-btn" id="cc">Walk-in instead</button>`;
    $('cc').onclick = () => setCust(null);
  } else {
    input.value = '';
    $('custInfo').textContent = '';
  }
}

let custTimer, custSeq = 0, custItems = [], custActive = -1;
function closeCustList() { $('custList').hidden = true; custActive = -1; }
function paintCustList() {
  $('custList').querySelectorAll('[data-ci]').forEach((b, i) => b.classList.toggle('active', i === custActive));
}
async function searchCustomers(term) {
  const my = ++custSeq;
  const s = safeQ(term || '');
  let q = sb.from('customers').select('id,name,phone,consent,credit_limit,active').eq('branch_id', prof.branch_id).eq('active', true);
  const d = s.replace(/\D/g, '');
  if (s && d.length >= 3 && d.length === s.replace(/\s/g, '').length) q = q.ilike('phone', `%${d}%`);
  else if (s) q = q.or(`name.ilike.%${s}%,phone.ilike.%${s}%`);
  const { data, error } = await q.order('name').limit(8);
  if (my !== custSeq) return;
  custItems = [{ walkin: true }, ...(data || [])];
  $('custList').innerHTML = custItems.map((c, i) => c.walkin
    ? `<button type="button" data-ci="${i}" class="walkin">${I.user}<span><b>Walk-in Customer</b><small>No account · pay now</small></span></button>`
    : `<button type="button" data-ci="${i}"><span class="pos-avatar">${esc((c.name || '?').trim().charAt(0).toUpperCase())}</span><span><b>${esc(c.name)}</b><small>${esc(c.phone)}${Number(c.credit_limit) > 0 ? ` · credit limit ${inr(c.credit_limit)}` : ''}</small></span></button>`).join('')
    + (error ? `<p class="pos-combo-empty">${esc(friendly(error))}</p>` : (data || []).length ? '' : `<p class="pos-combo-empty">${s ? 'No customer matches. Use “Add” to create one.' : 'No customers yet.'}</p>`);
  $('custList').hidden = false;
  custActive = custItems.length > 1 && s ? 1 : 0;
  paintCustList();
}
function pickCustomer(i) {
  const c = custItems[i];
  closeCustList();
  if (!c) return;
  setCust(c.walkin ? null : c);
}
$('custInput').addEventListener('focus', () => { if (!cust) searchCustomers(''); else $('custInput').select(); });
$('custInput').addEventListener('input', () => {
  clearTimeout(custTimer);
  custTimer = setTimeout(() => searchCustomers($('custInput').value), 220);
});
$('custInput').addEventListener('keydown', e => {
  if ($('custList').hidden) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); custActive = Math.min(custItems.length - 1, custActive + 1); paintCustList(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); custActive = Math.max(0, custActive - 1); paintCustList(); }
  else if (e.key === 'Enter') { e.preventDefault(); pickCustomer(custActive); }
  else if (e.key === 'Escape') { closeCustList(); renderCust(); }
});
$('custInput').addEventListener('blur', () => setTimeout(() => { if (!$('cust').contains(document.activeElement)) { closeCustList(); renderCust(); } }, 180));
$('custToggle').onclick = () => { if ($('custList').hidden) { $('custInput').focus(); searchCustomers(''); } else closeCustList(); };
$('custList').addEventListener('mousedown', e => e.preventDefault());
$('custList').onclick = e => { const b = e.target.closest('[data-ci]'); if (b) pickCustomer(+b.dataset.ci); };

// Add customer (same insert the old billing screen used; RLS applies)
$('custAdd').onclick = () => {
  $('ncName').value = '';
  const typed = $('custInput').value.trim();
  $('ncPhone').value = !cust && /\d{6,}/.test(typed) ? typed.replace(/\D/g, '') : '';
  if (!cust && typed && !/\d{6,}/.test(typed)) $('ncName').value = typed;
  $('ncAddress').value = '';
  $('ncMsg').textContent = '';
  $('custDlg').showModal();
  ($('ncName').value ? $('ncPhone') : $('ncName')).focus();
};
$('ncCancel').onclick = () => $('custDlg').close();
$('custForm').onsubmit = async e => {
  e.preventDefault();
  const name = $('ncName').value.trim();
  const d = digits10($('ncPhone').value);
  if (!name) return ($('ncMsg').textContent = 'Enter the customer name.');
  if (!d) return ($('ncMsg').textContent = 'Enter a 10-digit mobile number.');
  $('ncSave').disabled = true;
  const { data: existing } = await sb.from('customers').select('id,name,phone,consent,credit_limit,active').eq('branch_id', prof.branch_id).ilike('phone', '%' + d).limit(1);
  if (existing?.length) {
    $('ncSave').disabled = false;
    if (!existing[0].active) return ($('ncMsg').textContent = 'A customer with this number exists but is inactive.');
    $('custDlg').close();
    await setCust(existing[0]);
    return note(`${existing[0].name} already has this number — selected the existing customer.`);
  }
  const row = { branch_id: prof.branch_id, name, phone: d };
  if ($('ncAddress').value.trim()) row.address = $('ncAddress').value.trim();
  const { data: c, error } = await sb.from('customers').insert(row).select('id,name,phone,consent,credit_limit').single();
  $('ncSave').disabled = false;
  if (error) return ($('ncMsg').textContent = friendly(error));
  $('custDlg').close();
  await setCust(c);
  note(`Customer ${c.name} added and selected.`);
};

// ============================================================================
// Prescription (patient details are saved on the bill; the file is attached to
// the customer's record after the bill is saved)
// ============================================================================
const RX_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
function openRx(open = true) {
  $('rxPanel').hidden = !open;
  $('rxToggle').setAttribute('aria-expanded', String(open));
  $('rxToggle').classList.toggle('open', open);
}
$('rxToggle').onclick = () => openRx($('rxPanel').hidden);
function renderRxFile() {
  $('rxUploadBtn').classList.toggle('has-file', !!rxFile);
  $('rxUploadBtn').querySelector('span').textContent = rxFile ? 'Change' : 'Upload';
  $('rxFileInfo').innerHTML = rxFile
    ? `<span class="pos-file">${I.clip}<b>${esc(rxFile.name)}</b><small>${(rxFile.size / 1024).toFixed(0)} KB · ${cust ? 'saved to the customer after billing' : 'select a customer to save it'}</small><button type="button" class="pos-text-btn" id="rxRemove">Remove</button></span>`
    : '<small class="pos-muted">Attach a photo or PDF of the prescription (PDF, JPG, PNG or WEBP, up to 15 MB). It is saved to the selected customer after the bill is generated.</small>';
  const r = $('rxRemove');
  if (r) r.onclick = () => { rxFile = null; $('rxFile').value = ''; renderRxFile(); };
}
$('rxFile').onchange = () => {
  const f = $('rxFile').files[0];
  if (!f) return;
  if (!RX_TYPES.includes(f.type) || f.size > 15 * 1024 * 1024) {
    $('rxFile').value = '';
    return note('Choose a PDF, JPG, PNG or WEBP file up to 15 MB.', true);
  }
  rxFile = f;
  openRx(true);
  renderRxFile();
  if (!cust) note('Prescription attached. Select or add a customer so it can be saved with their record.');
};
async function uploadPrescription(invoiceId) {
  if (!rxFile || !cust) return '';
  const f = rxFile;
  const ext = f.type === 'application/pdf' ? 'pdf' : f.type === 'image/jpeg' ? 'jpg' : f.type.split('/')[1];
  const path = `${prof.branch_id}/${invoiceId}/${crypto.randomUUID()}.${ext}`;
  const up = await sb.storage.from('customer-doctor-sheets').upload(path, f, { contentType: f.type, upsert: false });
  if (up.error) return `Prescription not saved: ${friendly(up.error)}`;
  const ins = await sb.from('customer_doctor_sheets').insert({
    branch_id: prof.branch_id, customer_id: cust.id, invoice_id: invoiceId,
    file_name: f.name, mime_type: f.type, file_size: f.size, storage_path: path
  });
  if (ins.error) {
    await sb.storage.from('customer-doctor-sheets').remove([path]);
    return `Prescription not saved: ${friendly(ins.error)}`;
  }
  return 'Prescription saved to the customer record.';
}

// Notes (stored in the bill's diagnosis / notes field)
function openNotes(open = true) {
  $('diagnosis').hidden = !open;
  $('notesToggle').setAttribute('aria-expanded', String(open));
  $('notesBox').classList.toggle('open', open);
  if (open) $('diagnosis').focus();
}
$('notesToggle').onclick = () => openNotes($('diagnosis').hidden);

// ============================================================================
// Deterministic per-row values (billing-engine.js; mirrors the database)
// ============================================================================
function rowValues(g, r) {
  const e = g.edits.get(r.batch_id) || {};
  const defaultMrp = Number(r.mrp);
  const defaultDiscountPct = Number(r.default_discount_pct || 0);
  const defaultGstPct = Number(r.tax_rate || 0);
  const mrp = e.mrp ?? defaultMrp;
  const discountPct = e.discountPct ?? g.discountPct ?? defaultDiscountPct;
  const gstPct = e.gstPct ?? defaultGstPct;
  const qty = Number(r.qty);
  const includes = r.price_includes_tax !== false;
  const errors = validateLineInput({ mrp, qty, discountPct, gstPct }, {
    maxDiscountPct: discountPct === defaultDiscountPct ? 100 : Math.max(cfg.max_discount_pct, defaultDiscountPct),
    gstRates: null,
    maxMrp: defaultMrp > 0 ? defaultMrp : 0
  });
  if (mrp !== defaultMrp && !perm.mrp_edit) errors.push('MRP change not permitted.');
  if (discountPct !== defaultDiscountPct && !perm.discount) errors.push('Discount change not permitted.');
  if (gstPct !== defaultGstPct && !perm.gst_edit) errors.push('GST change not permitted.');
  let calc = null;
  if (!errors.length) {
    try { calc = calcLine({ mrp, qty, discountPct, gstPct, priceIncludesTax: includes }); }
    catch (err) { errors.push(err.message); }
  }
  return { mrp, discountPct, gstPct, qty, includes, defaultMrp, defaultDiscountPct, defaultGstPct, errors, calc };
}

function groupTotals(g) {
  const rows = g.alloc?.rows || [];
  const vals = rows.map(r => rowValues(g, r));
  const valid = vals.filter(v => v.calc).map(v => v.calc);
  return { vals, total: summarize(valid).subtotal, errors: vals.some(v => v.errors.length) };
}

function computeBill() {
  const lines = [];
  let qty = 0, batchLines = 0, invalid = false;
  for (const g of groups) {
    for (const r of g.alloc?.rows || []) {
      const v = rowValues(g, r);
      batchLines++;
      qty += v.qty;
      if (v.calc) lines.push(v.calc); else invalid = true;
    }
  }
  const s = summarize(lines, +$('disc').value || 0);
  return { ...s, qty, batchLines, invalid };
}
function computeBillRaw(disc) {
  const lines = [];
  for (const g of groups) for (const r of g.alloc?.rows || []) { const v = rowValues(g, r); if (v.calc) lines.push(v.calc); }
  return summarize(lines, disc);
}

const total = () => computeBill().grandTotal;


// ============================================================================
// Rendering
// ============================================================================
const statusText = g => {
  if (g.pending) return `<span class="fefo-status pending">Allocating ${fmtQty(g.requestedQty)} by earliest expiry…</span>`;
  if (g.error) return `<span class="fefo-status bad">${esc(g.error)}</span>`;
  const a = g.alloc;
  if (!a) return '';
  const bits = [];
  if (Number(a.shortage) > 0) bits.push(`<span class="fefo-status bad">Insufficient stock: requested ${fmtQty(a.requested)}, available ${fmtQty(a.available_total)}, short ${fmtQty(a.shortage)}</span>`);
  else if (a.manual) bits.push(`<span class="fefo-status ok">${fmtQty(a.allocated)} from ${a.rows.length} batch${a.rows.length === 1 ? '' : 'es'}${a.manual ? ' (manual override)' : ' (FEFO)'}</span>`);
  const ex = a.excluded || {};
  const skipped = [ex.expired && `${ex.expired} expired`, ex.blocked_or_recalled && `${ex.blocked_or_recalled} blocked/recalled/quarantined`, ex.fully_reserved && `${ex.fully_reserved} reserved by other bills`].filter(Boolean);
  if (skipped.length) bits.push(`<span class="fefo-status muted-status">Skipped: ${skipped.join(', ')}</span>`);
  return bits.join(' ');
};

const dateShort = d => {
  const x = new Date(String(d) + 'T00:00:00Z');
  return Number.isNaN(x.getTime()) ? esc(d) : x.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};

// Full re-render that keeps the user's caret in the field they were typing in.
function renderCart() {
  const a = document.activeElement;
  const sel = a && $('cart').contains(a)
    ? (a.dataset.gqty ? `[data-gqty="${CSS.escape(a.dataset.gqty)}"]`
      : a.dataset.gdisc ? `[data-gdisc="${CSS.escape(a.dataset.gdisc)}"]`
      : a.dataset.gamt ? `[data-gamt="${CSS.escape(a.dataset.gamt)}"]`
      : a.dataset.row ? `[data-row="${CSS.escape(a.dataset.row)}"][data-field="${a.dataset.field}"]` : null)
    : null;
  const caret = sel && a.type !== 'number' && 'selectionStart' in a ? a.selectionStart : null;
  const typed = sel ? a.value : null;
  renderCartRows();
  if (sel) {
    const n = $('cart').querySelector(sel);
    if (n) {
      if (typed != null && n.tagName === 'INPUT') n.value = typed;
      n.focus();
      if (caret != null) try { n.setSelectionRange(caret, caret); } catch { /* number inputs */ }
    }
  }
}

function paintGroupStatus(g) {
  const tr = $('cart').querySelector(`tr[data-group="${CSS.escape(g.key)}"] .fefo-status-line`);
  if (tr) tr.innerHTML = statusText(g);
}

// Discount presets offered in the per-medicine dropdown (never above the branch limit).
function discOptions(current, defaultPct) {
  const max = Math.max(Number(cfg.max_discount_pct) || 0, defaultPct || 0);
  const set = new Set([0, 2, 5, 8, 10, 12, 15, 20, 25, 30, 40, 50].filter(v => v <= max));
  if (Number.isFinite(defaultPct)) set.add(defaultPct);
  if (Number.isFinite(current)) set.add(current);
  return [...set].sort((a, b) => a - b);
}

function renderCartRows() {
  let sl = 0;
  const html = groups.map(g => {
    const t = groupTotals(g);
    const rows = g.alloc?.rows || [];
    const multi = rows.length > 1;
    const open = multi || expanded.has(g.key);
    const canOverride = perm.batch_override && g.alloc && (g.alloc.candidates || []).length > 0;
    const defaultPct = rows.length ? Number(rows[0].default_discount_pct || 0) : 0;
    const groupDisc = g.discountPct == null ? defaultPct : g.discountPct;
    const first = rows[0];
    const fv = first ? rowValues(g, first) : null;
    const maxPct = Math.max(Number(cfg.max_discount_pct) || 0, defaultPct || 0);
    const gDisc = t.vals.reduce((a, v) => a + (v.calc ? v.calc.discount : 0), 0);
    const discSel = `<div class="pos-disc-cell"><span class="pos-in-unit pos-in-sm"><input type="number" min="0" max="${maxPct}" step="0.01" inputmode="decimal" class="pos-disc-in" aria-label="Discount % for ${esc(g.name)}" data-gdisc="${esc(g.key)}" value="${Number.isFinite(groupDisc) ? +Number(groupDisc).toFixed(2) : ''}" ${perm.discount ? `title="Discount % (max ${maxPct}%)"` : 'disabled title="Discount set on the medicine"'}><i>%</i></span>
        <small class="pos-disc-rs" data-gdiscamt="${esc(g.key)}">${gDisc > 0 ? `−₹${money(gDisc)}` : ''}</small></div>`;
    const sub = [g.manufacturer, g.form].filter(Boolean).map(esc).join(' • ');
    const batchCell = !rows.length ? '<span class="pos-muted">—</span>'
      : multi ? `<button type="button" class="pos-batches" data-toggle="${esc(g.key)}" aria-expanded="true">${rows.length} batches</button>`
      : `<button type="button" class="pos-batch-link" data-toggle="${esc(g.key)}" aria-expanded="${open}" title="Show batch details">${esc(first.batch_no)}</button>`;
    const head = `<tr class="group-row${g.need_doctor_sheet ? ' requires-prescription' : ''}${t.errors ? ' has-error' : ''}" data-group="${esc(g.key)}">
      <td class="c-no">${++sl}</td>
      <td class="c-med"><div class="pos-med">${g.photo ? `<img class="pos-thumb" src="${esc(g.photo)}" alt="" loading="lazy">` : pillThumb(g.name)}
        <div class="pos-med-text"><strong>${esc(g.name)}${g.strength ? ` ${esc(g.strength)}` : ''}</strong>
          <small>${(first?.shelf || g.shelf_location) ? `<b class="pos-shelf">Shelf ${esc(first?.shelf || g.shelf_location)}</b> ` : ''}${sub}${g.need_doctor_sheet ? ' <b class="rx-tag">Rx</b>' : ''}</small>
          <span class="pos-mobile-meta">${first ? `${esc(first.batch_no)}${multi ? ` +${rows.length - 1}` : ''} • ${dateShort(first.expiry)}${(first.shelf || g.shelf_location) ? ` • Shelf ${esc(first.shelf || g.shelf_location)}` : ''} • GST ${+fv.gstPct}%` : ''}</span>
          <div class="fefo-status-line">${statusText(g)}</div>
          <span class="pos-row-links">${canOverride ? `<button type="button" class="link-btn" data-override="${esc(g.key)}" title="Manually choose batches">Choose batches</button>` : ''}<button type="button" class="link-btn" data-explain="${esc(g.key)}" title="Explain allocation">Why?</button></span>
        </div></div></td>
      <td class="c-batch">${batchCell}</td>
      <td class="c-exp${first?.near_expiry && !multi ? ' near' : ''}"${first?.near_expiry && !multi ? ` title="Near expiry: ${first.days_to_expiry ?? ''} day(s) left"` : ''}>${first ? dateShort(first.expiry) : '—'}</td>
      <td class="c-r c-mrp">${fv ? (multi && rows.some(r => rowValues(g, r).mrp !== fv.mrp) ? '<span class="pos-muted">varies</span>' : money(fv.mrp)) : '—'}</td>
      <td class="c-c c-qty"><div class="pos-stepper"><button type="button" data-qminus="${esc(g.key)}" aria-label="Decrease quantity of ${esc(g.name)}">${I.minus}</button><input aria-label="Requested quantity for ${esc(g.name)}" type="number" min="1" step="1" inputmode="numeric" value="${g.requestedQty}" data-gqty="${esc(g.key)}" class="qty-input"><button type="button" data-qplus="${esc(g.key)}" aria-label="Increase quantity of ${esc(g.name)}">${I.plus}</button></div></td>
      <td class="c-c c-gst">${fv ? (multi && rows.some(r => rowValues(g, r).gstPct !== fv.gstPct) ? '<span class="pos-muted">varies</span>' : `${+fv.gstPct}%`) : '—'}</td>
      <td class="c-c c-disc">${discSel}</td>
      <td class="c-r c-amt">${perm.discount && rows.length
        ? `<input type="number" min="0" step="0.01" inputmode="decimal" class="pos-amt-in g-total" data-gamt="${esc(g.key)}" data-gtotal="${esc(g.key)}" value="${t.errors ? '' : t.total.toFixed(2)}" aria-label="Amount for ${esc(g.name)} — type the final amount to set the discount" title="Type the final amount; the discount % is worked out">`
        : `<strong class="g-total" data-gtotal="${esc(g.key)}">${t.errors ? '—' : money(t.total)}</strong>`}</td>
      <td class="c-x"><div class="pos-row-acts"><button type="button" class="pos-view" aria-label="Purchase details of ${esc(g.name)}" title="Purchase details: distributor, bill, cost, GST, discount" data-ghist="${esc(g.key)}">${I.eye}</button><button class="remove-item pos-del" aria-label="Remove ${esc(g.name)}" title="Remove" data-gremove="${esc(g.key)}">${I.trash}</button></div></td>
    </tr>`;
    const body = rows.map(r => {
      const v = rowValues(g, r);
      const id = `${g.key}|${r.batch_id}`;
      const near = r.near_expiry ? `<span class="badge warn" title="Expires in ${r.days_to_expiry} day(s)">Near expiry</span>` : '';
      const man = r.manual ? '<span class="badge info">Manual</span>' : '';
      const mrpCell = perm.mrp_edit
        ? `<input type="number" min="0" step="0.01" value="${v.mrp}" data-field="mrp" data-row="${esc(id)}" class="money-input" aria-label="MRP for batch ${esc(r.batch_no)}">`
        : money(v.mrp);
      const discCell = perm.discount
        ? `<input type="number" min="0" max="100" step="0.01" value="${v.discountPct}" data-field="discountPct" data-row="${esc(id)}" class="pct-input" aria-label="Discount % for batch ${esc(r.batch_no)}">`
        : `${v.discountPct}%`;
      const rates = [...new Set([...cfg.gst_rates, v.gstPct, v.defaultGstPct])].sort((a, b) => a - b);
      void rates;   // GST is shown as entered on the purchase / opening stock (not edited here)
      const gstCell = `${v.gstPct}%`;
      return `<tr class="batch-row${open ? '' : ' collapsed'}${v.errors.length ? ' has-error' : ''}" data-rowid="${esc(id)}" data-parent="${esc(g.key)}">
        <td></td>
        <td class="batch-cell" colspan="2">↳ ${esc(r.batch_no)} ${man}${near}<small class="table-subtext">GST ${gstCell} ${v.includes ? 'incl.' : 'extra'} · Disc ₹<span data-c="disc">${v.calc ? money(v.calc.discount) : '—'}</span> · GST ₹<span data-c="gst">${v.calc ? money(v.calc.gst) : '—'}</span> · Taxable ₹<span data-c="net">${v.calc ? money(v.calc.net) : '—'}</span> · Stock ${fmtQty(r.available)}</small><div class="row-error" data-err="${esc(id)}">${esc(v.errors.join(' '))}</div></td>
        <td class="c-exp">${dateShort(r.expiry)}</td>
        <td class="c-r">${mrpCell}</td>
        <td class="c-c"><b>${fmtQty(v.qty)}</b></td>
        <td class="c-c c-gst">${+v.gstPct}%</td>
        <td class="c-c">${discCell}</td>
        <td class="c-r" data-c="total">${v.calc ? money(v.calc.total) : '—'}</td>
        <td></td>
      </tr>`;
    }).join('');
    return head + body;
  }).join('');
  $('cart').innerHTML = html;
  $('emptyBody').hidden = !!html;
  $('entryNo').textContent = String(groups.length + 1);
  $('itemCount').textContent = `(${groups.length})`;
  updateTot();
}

// Repaint only numbers (keeps focus/caret while typing).
function paintNumbers() {
  for (const g of groups) {
    for (const r of g.alloc?.rows || []) {
      const id = `${g.key}|${r.batch_id}`;
      const tr = $('cart').querySelector(`tr[data-rowid="${CSS.escape(id)}"]`);
      if (!tr) continue;
      const v = rowValues(g, r);
      tr.querySelector('[data-c="disc"]').textContent = v.calc ? money(v.calc.discount) : '—';
      tr.querySelector('[data-c="gst"]').textContent = v.calc ? money(v.calc.gst) : '—';
      tr.querySelector('[data-c="net"]').textContent = v.calc ? money(v.calc.net) : '—';
      tr.querySelector('[data-c="total"]').textContent = v.calc ? money(v.calc.total) : '—';
      tr.querySelector('.row-error').textContent = v.errors.join(' ');
      tr.classList.toggle('has-error', v.errors.length > 0);
      if (v.errors.length) { tr.classList.remove('collapsed'); expanded.add(g.key); }
    }
    const gt = $('cart').querySelector(`[data-gtotal="${CSS.escape(g.key)}"]`);
    if (gt) {
      const t = groupTotals(g);
      if (gt.tagName === 'INPUT') { if (document.activeElement !== gt) gt.value = t.errors ? '' : t.total.toFixed(2); }
      else gt.textContent = t.errors ? '—' : money(t.total);
      gt.closest('tr').classList.toggle('has-error', t.errors);
      const dr = $('cart').querySelector(`[data-gdiscamt="${CSS.escape(g.key)}"]`);
      const gd = t.vals.reduce((a, v) => a + (v.calc ? v.calc.discount : 0), 0);
      if (dr) dr.textContent = gd > 0 ? `−₹${money(gd)}` : '';
    }
  }
  updateTot();
}

// ============================================================================
// FEFO allocation (server: billing_allocate → reserves stock for this bill)
// ============================================================================
async function allocate(g) {
  const run = ++g.run;
  g.pending = true;
  g.error = '';
  if ($('cart').querySelector(`tr[data-group="${CSS.escape(g.key)}"]`)) paintGroupStatus(g); else renderCart();
  let { data, error } = await sb.rpc('billing_allocate', {
    p_cart: cartToken,
    p_medicine: g.medicine_id,
    p_qty: g.requestedQty,
    p_manual: g.manual?.length ? g.manual : null,
    p_override_reason: g.manual?.length ? g.overrideReason : null
  });
  if (run !== g.run || !groups.includes(g)) return;
  // v98: a batch found by batch-number search is used first (when it is not the earliest-expiry batch anyway)
  if (!error && g.pin && !g.manual?.length && data?.rows?.length && data.rows[0].batch_id !== g.pin.id) {
    const pinQty = Math.min(Number(g.requestedQty) || 1, Number(g.pin.qty) || 0);
    const r2 = await sb.rpc('billing_allocate', { p_cart: cartToken, p_medicine: g.medicine_id, p_qty: g.requestedQty,
      p_manual: [{ batch_id: g.pin.id, qty: pinQty }], p_override_reason: `Batch ${g.pin.batch_no} searched in billing` });
    if (run !== g.run || !groups.includes(g)) return;
    if (!r2.error) { data = r2.data; }
    else { g.pinMsg = `${g.name}: batch ${g.pin.batch_no} could not be chosen — ${/permission|not allowed|authori/i.test(r2.error.message || '') ? 'choosing a batch needs the “batch override” permission (ask the admin)' : friendly(r2.error)}. Billed from the earliest expiry instead.`; g.pin = null; }
  }
  g.pending = false;
  if (error) {
    g.error = friendly(error);
    if (g.manual) { g.manual = null; g.overrideReason = ''; g.error += ' Manual selection cleared — re-enter the quantity to use FEFO.'; }
    note(`${g.name}: ${g.error}`, true);
  } else {
    g.alloc = data;
    if (Number(data.shortage) > 0) { note(`${g.name}: requested ${fmtQty(data.requested)}, only ${fmtQty(data.available_total)} eligible in stock. Short by ${fmtQty(data.shortage)} — reduce the quantity to finalize.`, true); stockAlert(g, data); }
    else if (g.pinMsg) { note(g.pinMsg, true); g.pinMsg = ''; }
    else note(explainAllocation(g.name, data));
  }
  renderCart();
}

// Quantity above the stock of all batches together: a clear alert with "Use available".
function stockAlert(g, data) {
  let d = $('stockAlert');
  if (!d) { d = document.createElement('dialog'); d.id = 'stockAlert'; d.className = 'pos-dialog pos-stock-alert'; document.body.appendChild(d); }
  const avail = Number(data.available_total) || 0;
  d.innerHTML = `<div class="psa-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2 21h20Z"/><path d="M12 10v5M12 18h.01"/></svg></div><h3>Not enough stock</h3>
    <p><b>${esc(g.name)}${g.strength ? ' ' + esc(g.strength) : ''}</b>: you entered <b>${fmtQty(data.requested)}</b>, but only <b>${fmtQty(avail)}</b> ${avail === 1 ? 'is' : 'are'} in stock across all batches.</p>
    <div class="pos-dialog-foot">${avail > 0 ? `<button type="button" class="pos-btn pos-btn-solid" id="psaUse">Use ${fmtQty(avail)}</button>` : `<button type="button" class="pos-btn pos-btn-red" id="psaRemove">Remove item</button>`}<button type="button" class="pos-btn" id="psaClose">OK</button></div>`;
  d.querySelector('#psaClose').onclick = () => d.close();
  const use = d.querySelector('#psaUse'); if (use) use.onclick = () => { d.close(); g.requestedQty = avail; allocate(g); };
  const rm = d.querySelector('#psaRemove'); if (rm) rm.onclick = () => { d.close(); removeGroup(g.key); };
  if (!d.open) d.showModal();
}

function scheduleAllocate(g, delay = 350) {
  clearTimeout(qtyTimers.get(g.key));
  qtyTimers.set(g.key, setTimeout(() => { qtyTimers.delete(g.key); allocate(g); }, delay));
}

// Discount set on the medicine (Medicines page): "10%" or "₹5" off each unit.
const medDiscText = m => Number(m?.discount_percentage) > 0 ? `${+Number(m.discount_percentage).toFixed(2)}%` : Number(m?.discount_amount) > 0 ? `₹${+Number(m.discount_amount).toFixed(2)}` : '';
let discWarned = false;
async function addMedicine(med, qty = 1, extra = {}) {
  const key = String(med.id);
  let g = findGroup(key);
  if (g) {
    g.requestedQty = extra.setQty ? qty : g.requestedQty + qty;
  } else {
    g = {
      key, medicine_id: med.id, name: med.name, strength: med.strength || '',
      shelf_location: med.shelf_location || '', need_doctor_sheet: med.need_doctor_sheet === true,
      requestedQty: qty, discountPct: extra.discountPct ?? null, edits: new Map(extra.edits || []),
      manual: null, overrideReason: '', alloc: null, pending: false, error: '', run: 0
    };
    groups.push(g);
    enrichGroup(g);
  }
  if (extra.discountPct != null) g.discountPct = extra.discountPct;
  if (extra.pin) { g.pin = extra.pin; g.manual = null; g.overrideReason = ''; }
  profitKey = key;
  const pAlloc = allocate(g);          // draws the row at once (stock check runs in the background)
  const focusQty = () => { const inp = $('cart').querySelector(`[data-gqty="${CSS.escape(key)}"]`); if (inp) { inp.focus(); inp.select(); inp.closest('tr')?.scrollIntoView({ block: 'nearest' }); } };
  if (!extra.silent) focusQty();
  await pAlloc;
  // The database decides the discount. If the medicine has one but the database returns 0,
  // the billing functions are out of date — say so instead of silently billing without it.
  const r0 = g.alloc?.rows?.[0];
  if (r0 && medDiscText(med) && !(Number(r0.default_discount_pct) > 0) && !discWarned) {
    discWarned = true;
    note(`${med.name} has a ${medDiscText(med)} discount in Medicines, but the database billing functions did not apply it. Ask the admin to run database migration 0038_billing_medicine_discount.sql.`, true);
  }
  // after the stock check: put the cursor back on the quantity only if it is not somewhere else already
  if (!extra.silent && (!document.activeElement || document.activeElement === document.body)) focusQty();
  return g;
}

async function removeGroup(key, quiet) {
  const g = findGroup(key);
  if (!g) return;
  g.run++;
  groups = groups.filter(x => x !== g);
  renderCart();
  await sb.rpc('billing_release', { p_cart: cartToken, p_medicine: g.medicine_id });
  if (!quiet) note(`${g.name} removed from bill; its reserved stock was released.`);
}

async function medicineById(id) {
  const { data, error } = await sb.from('medicines')
    .select('id,name,strength,shelf_location,need_doctor_sheet,active')
    .eq('branch_id', prof.branch_id).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data || !data.active) throw new Error('Medicine not found or inactive in this branch.');
  return data;
}

// ---- audit of live edits (fire-and-forget; finalize also audits the result)
const AUDIT_ACTION = { discountPct: 'billing_discount_change', gstPct: 'billing_gst_change', mrp: 'billing_mrp_change' };
function auditEdit(field, g, batchNo, before, after) {
  sb.rpc('billing_log_event', {
    p_cart: cartToken, p_action: AUDIT_ACTION[field],
    p_before: { medicine: g.name, batch_no: batchNo, value: before },
    p_after: { medicine: g.name, batch_no: batchNo, value: after }
  }).then(({ error }) => { if (error) console.warn('Audit log failed:', error); });
}


// ---- medicine details for the item rows (manufacturer, form, primary photo)
const photoCache = new Map();
async function enrichGroup(g) {
  try {
    const { data: m } = await sb.from('medicines').select('manufacturer_id,dosage_form,brand').eq('branch_id', prof.branch_id).eq('id', g.medicine_id).maybeSingle();
    if (m) {
      g.form = m.dosage_form || '';
      if (m.manufacturer_id) {
        const { data: mf } = await sb.from('manufacturers').select('name').eq('id', m.manufacturer_id).maybeSingle();
        g.manufacturer = mf?.name || m.brand || '';
      } else g.manufacturer = m.brand || '';
    }
    if (!photoCache.has(g.medicine_id)) {
      let url = null;
      const { data: imgs } = await sb.from('medicine_images').select('path,is_primary,sort_order').eq('branch_id', prof.branch_id).eq('medicine_id', g.medicine_id).order('sort_order').limit(5);
      const img = (imgs || []).find(i => i.is_primary) || (imgs || [])[0];
      if (img) {
        const { data: s } = await sb.storage.from('medicine-images').createSignedUrl(img.path, 3600);
        url = s?.signedUrl && /^https?:|^blob:/.test(s.signedUrl) ? s.signedUrl : null;
      }
      photoCache.set(g.medicine_id, url);
    }
    g.photo = photoCache.get(g.medicine_id);
  } catch (err) {
    console.warn('Medicine details unavailable:', err);
  }
  if (groups.includes(g)) renderCart();
}

// ---- cart events
$('cart').addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.gqty) {
    const g = findGroup(t.dataset.gqty);
    const q = Math.floor(num(t.value));
    if (!g) return;
    if (!(q >= 1)) { t.classList.add('invalid'); note('Quantity must be greater than zero.', true); return; }
    t.classList.remove('invalid');
    if (q === g.requestedQty) return;
    g.requestedQty = q;
    scheduleAllocate(g);
    return;
  }
  if (t.dataset.gdisc) {
    const g = findGroup(t.dataset.gdisc);
    if (!g) return;
    const raw = t.value.trim();
    // empty = the medicine's own discount (from Medicines)
    g.discountPct = raw === '' ? null : (Number.isFinite(num(raw)) ? num(raw) : NaN);
    for (const [, e2] of g.edits) delete e2.discountPct;   // medicine-level discount overrides per-batch edits
    $('cart').querySelectorAll(`[data-row^="${CSS.escape(g.key)}|"][data-field="discountPct"]`).forEach(inp => { inp.value = raw === '' ? '' : raw; });
    t.classList.toggle('invalid', raw !== '' && !(num(raw) >= 0 && num(raw) <= 100));
    paintNumbers();
    return;
  }
  if (t.dataset.gamt) return;   // applied on change / Enter (see below)
  if (t.dataset.row && t.dataset.field) {
    const [key, batchId] = t.dataset.row.split('|');
    const g = findGroup(key);
    if (!g) return;
    const ed = g.edits.get(batchId) || {};
    const v = num(t.value);
    ed[t.dataset.field] = Number.isFinite(v) ? v : NaN;
    g.edits.set(batchId, ed);
    paintNumbers();
  }
});

$('cart').addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.target.dataset.gamt || e.target.dataset.gdisc)) { e.preventDefault(); e.target.blur(); return; }
  if (e.key === 'Enter' && e.target.dataset.gqty) {
    e.preventDefault();
    const g = findGroup(e.target.dataset.gqty);
    const qv = Math.floor(num(e.target.value));
    if (g && qv >= 1) {
      const waiting = qtyTimers.has(g.key);
      clearTimeout(qtyTimers.get(g.key)); qtyTimers.delete(g.key);
      if (waiting || qv !== g.requestedQty) { g.requestedQty = qv; allocate(g); }
      focusEntry();                    // next medicine on a new row
    }
  }
  if (e.key === 'Escape' && e.target.dataset.gqty) { e.preventDefault(); focusEntry(); }
});

// Remember values at focus so 'change' can audit before → after.
$('cart').addEventListener('focusin', e => {
  const gk = e.target.closest('tr[data-group]')?.dataset.group;
  if (gk && gk !== profitKey && findGroup(gk)) { profitKey = gk; updateProfit(); }
  if (e.target.dataset.field || e.target.dataset.gdisc || e.target.dataset.gamt) e.target.dataset.before = e.target.value;
  if (e.target.dataset.gdisc || e.target.dataset.gamt || e.target.dataset.gqty) setTimeout(() => { try { e.target.select(); } catch { /* */ } }, 0);
});
$('cart').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.gdisc) {
    const g = findGroup(t.dataset.gdisc);
    if (g && t.dataset.before !== t.value) auditEdit('discountPct', g, '(all batches)', t.dataset.before, t.value);
    t.dataset.before = t.value;
    return;
  }
  if (t.dataset.gamt) { applyAmount(findGroup(t.dataset.gamt), t); return; }
  if (t.dataset.row && t.dataset.field) {
    const [key, batchId] = t.dataset.row.split('|');
    const g = findGroup(key);
    const r = g?.alloc?.rows.find(x => x.batch_id === batchId);
    if (g && r && t.dataset.before !== t.value) auditEdit(t.dataset.field, g, r.batch_no, t.dataset.before, t.value);
    t.dataset.before = t.value;
    if (t.tagName === 'SELECT') paintNumbers();
  }
});

$('cart').addEventListener('click', e => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.gremove) return removeGroup(t.dataset.gremove);
  if (t.dataset.ghist) return openPurchaseHistory(findGroup(t.dataset.ghist));
  if (t.dataset.qminus || t.dataset.qplus) {
    const g = findGroup(t.dataset.qminus || t.dataset.qplus);
    if (!g) return;
    const next = g.requestedQty + (t.dataset.qplus ? 1 : -1);
    if (next < 1) return removeGroup(g.key);
    g.requestedQty = next;
    const input = $('cart').querySelector(`[data-gqty="${CSS.escape(g.key)}"]`);
    if (input) input.value = next;
    scheduleAllocate(g, 300);
    return;
  }
  if (t.dataset.toggle) {
    const g = findGroup(t.dataset.toggle);
    if (!g || (g.alloc?.rows || []).length > 1) return;
    if (expanded.has(g.key)) expanded.delete(g.key); else expanded.add(g.key);
    renderCart();
    return;
  }
  if (t.dataset.explain) {
    const g = findGroup(t.dataset.explain);
    if (g) note(explainAllocation(g.name, g.alloc) || 'No allocation yet.');
    return;
  }
  if (t.dataset.override) openOverride(findGroup(t.dataset.override));
});

// ---- type the final amount of a row → its discount % is worked out (2 decimals, like the database)
function groupTotalAt(g, pct) {
  let tot = 0;
  for (const r of g.alloc?.rows || []) {
    const v = rowValues(g, r);
    const c = calcLine({ mrp: v.mrp, qty: v.qty, discountPct: pct, gstPct: v.gstPct, priceIncludesTax: v.includes });
    tot += c.paise.total;
  }
  return tot / 100;
}
function pctForAmount(g, amount) {
  const full = groupTotalAt(g, 0);
  if (!(full > 0)) return null;
  const want = Math.round(amount * 100) / 100;
  const guess = Math.round((1 - want / full) * 10000) / 100;
  let best = null;
  for (let d = -3; d <= 3; d++) {
    const p = Math.round((guess + d / 100) * 100) / 100;
    if (p < 0 || p > 100) continue;
    const diff = Math.abs(groupTotalAt(g, p) - want);
    const near = Math.abs(p - guess);
    if (!best || diff < best.diff - 1e-9 || (Math.abs(diff - best.diff) < 1e-9 && near < best.near)) best = { p, diff, near };
  }
  return best && { pct: best.p, full, total: groupTotalAt(g, best.p) };
}
function applyAmount(g, input) {
  if (!g?.alloc?.rows?.length) return;
  const before = input.dataset.before;
  const raw = input.value.trim();
  const cur = groupTotals(g);
  if (raw === '' || (!cur.errors && Math.abs(num(raw) - cur.total) < 0.005)) { input.value = cur.errors ? '' : cur.total.toFixed(2); return; }
  const a = num(raw);
  const full = groupTotalAt(g, 0);
  if (Number.isFinite(a) && a > full + 0.004) {
    input.classList.add('invalid');
    note(`${g.name}: the amount cannot be more than the MRP value ${inr(full)}. To charge less, type a smaller amount.`, true);
    input.value = cur.errors ? '' : cur.total.toFixed(2);
    setTimeout(() => input.classList.remove('invalid'), 1600);
    return;
  }
  const r = Number.isFinite(a) && a >= 0 ? pctForAmount(g, a) : null;
  if (!r) { input.classList.add('invalid'); note('Enter a valid amount.', true); return; }
  if (a > r.full + 0.004) {
    input.classList.add('invalid');
    note(`${g.name}: the amount cannot be more than the MRP value ${inr(r.full)}. To charge less, type a smaller amount.`, true);
    input.value = cur.total.toFixed(2);
    setTimeout(() => input.classList.remove('invalid'), 1600);
    return;
  }
  const defaultPct = Number(g.alloc.rows[0].default_discount_pct || 0);
  const maxPct = Math.max(Number(cfg.max_discount_pct) || 0, defaultPct);
  if (r.pct > maxPct + 1e-9) {
    note(`${g.name}: ${inr(a)} needs a ${r.pct}% discount, more than the allowed ${maxPct}%. Lowest allowed amount: ${inr(groupTotalAt(g, maxPct))}.`, true);
    input.value = cur.total.toFixed(2);
    return;
  }
  input.classList.remove('invalid');
  const prev = g.discountPct;
  g.discountPct = r.pct;
  for (const [, e2] of g.edits) delete e2.discountPct;
  renderCart();
  auditEdit('discountPct', g, '(all batches, from amount)', prev, r.pct);
  note(Math.abs(r.total - a) < 0.005
    ? `${g.name}: amount ${inr(a)} → discount ${r.pct}%.`
    : `${g.name}: discount ${r.pct}% gives ${inr(r.total)} (closest to ${inr(a)} — discounts are in steps of 0.01%).`);
  void before;
}

// ---- manual batch override (permission + reason; audited by the server)
function openOverride(g) {
  if (!g?.alloc) return;
  const cands = g.alloc.candidates || [];
  const current = new Map((g.alloc.rows || []).map(r => [r.batch_id, Number(r.qty)]));
  $('bl').innerHTML = `<h3>Choose batches — ${esc(g.name)}</h3>
    <p class="muted">Requested ${fmtQty(g.requestedQty)}. Any quantity you leave unassigned is filled automatically by earliest expiry. Expired, recalled and blocked batches are not listed.</p>
    <table class="bill-table override-table"><thead><tr><th>Batch</th><th>Expiry</th><th class="align-right">Available</th><th class="align-right">MRP</th><th class="align-right">Qty</th></tr></thead><tbody>
    ${cands.map(c => `<tr><td>${esc(c.batch_no)} ${c.near_expiry ? '<span class="badge warn">Near expiry</span>' : ''}</td><td>${dateShort(c.expiry)}</td><td class="align-right">${fmtQty(c.available)}</td><td class="align-right">${inr(c.mrp)}</td>
      <td class="align-right"><input type="number" min="0" step="1" max="${Number(c.available)}" value="${current.get(c.batch_id) || 0}" data-ov="${esc(c.batch_id)}" class="qty-input"></td></tr>`).join('')}
    </tbody></table>
    <label class="override-reason">Reason (recorded in audit log)<input id="ovReason" value="${esc(g.overrideReason || '')}" placeholder="e.g. customer requested a longer expiry"></label>
    <div id="ovMsg" class="row-error"></div>
    <div class="action-buttons"><button type="button" id="ovApply" class="button-primary">Apply override</button><button type="button" id="ovReset" class="button-outline">Reset to FEFO</button></div>`;
  $('ovApply').onclick = async () => {
    const manual = [...$('bl').querySelectorAll('[data-ov]')]
      .map(i => ({ batch_id: i.dataset.ov, qty: Math.floor(num(i.value) || 0) }))
      .filter(x => x.qty > 0);
    const sum = manual.reduce((s, x) => s + x.qty, 0);
    const reason = $('ovReason').value.trim();
    if (!manual.length) return ($('ovMsg').textContent = 'Enter a quantity for at least one batch.');
    if (sum > g.requestedQty) return ($('ovMsg').textContent = `Selected ${sum} is more than the requested ${g.requestedQty}.`);
    if (reason.length < 3) return ($('ovMsg').textContent = 'A reason is required.');
    g.manual = manual; g.overrideReason = reason;
    $('bd').close();
    await allocate(g);
  };
  $('ovReset').onclick = async () => { g.manual = null; g.overrideReason = ''; $('bd').close(); await allocate(g); };
  $('bd').showModal();
}


// ---- medicine search (name, brand or barcode; Enter adds; scanners type + Enter)
let t;
let results = [], resActive = -1;
// v100.8: out-of-stock medicines are listed after everything that can be sold (relevance order is kept inside each group)
const stockFirst = list => [...list.filter(m => m.available_stock > 0 || m.batch_hit), ...list.filter(m => !(m.available_stock > 0 || m.batch_hit))];
// Flexible search (v95): spaces, hyphens and dots ignored, any word order — "K - GLIM", "K GLIM", "KGLIM", "GLIM" all find K-GLIM.
let flexSearch = true;   // false when database migration 0050 is not installed yet
const searchWords = t => String(t || '').toLowerCase().replace(/([a-z])([0-9])/g, '$1 $2').replace(/([0-9])([a-z])/g, '$1 $2').split(/[^a-z0-9]+/).filter(Boolean);
async function findMedicines(term) {
  const local = catalog.search(term, cfg.today);
  if (local?.length) return local;
  if (local) catalog.syncSoon();   // nothing here: maybe just added elsewhere — ask the server too
  let medicines = null;
  if (flexSearch) {
    const { data, error } = await sb.rpc('billing_find_medicines', { p_q: term, p_limit: 12 });
    if (!error) medicines = data || [];
    else if (/billing_find_medicines|schema cache|does not exist|Could not find/i.test(error.message || '')) flexSearch = false;
    else throw error;
  }
  if (!medicines) {
    // Without 0050: words in order, anything between them ("k glim" → %k%glim%)
    const s = safeQ(term);
    const words = searchWords(term);
    const pat = words.length ? `%${words.join('%')}%` : `%${s}%`;
    const base = 'id,name,strength,barcode,brand,mrp,selling_price,shelf_location,tax_rate,need_doctor_sheet,dosage_form';
    const run = cols => sb.from('medicines').select(cols)
      .eq('branch_id', prof.branch_id)
      .eq('active', true)
      .or(`name.ilike.${pat},brand.ilike.${pat},barcode.eq.${s}`)
      .order('name')
      .limit(12);
    let { data, error } = await run(`${base},discount_percentage,discount_amount`);
    if (error && /discount/i.test(error.message || '')) ({ data, error } = await run(base));   // before migration 0037
    if (error) throw error;
    medicines = data || [];
  }
  // v98: batch number search — "XC1", "xc-1" or "xc 1" find the medicine of batch XC1 (that batch is used when added).
  medicines = await addBatchHits(term, medicines);
  // Live eligible branch stock (same eligibility rules as the FEFO allocator).
  const medicineIds = [...new Set(medicines.map(m => m.id))];
  const stockByMedicine = new Map();
  if (medicineIds.length) {
    const { data: batches, error: stockError } = await sb.from('medicine_batches')
      .select('medicine_id,qty')
      .eq('branch_id', prof.branch_id)
      .in('medicine_id', medicineIds)
      .eq('quarantined', false)
      .eq('stock_status', 'active')
      .gt('qty', 0)
      .gt('expiry', cfg.today);
    if (stockError) console.warn('Could not load medicine search stock:', stockError);
    else (batches || []).forEach(batch => stockByMedicine.set(batch.medicine_id, (stockByMedicine.get(batch.medicine_id) || 0) + Number(batch.qty || 0)));
  }
  medicines.forEach(m => { m.available_stock = stockByMedicine.get(m.id) || 0; });
  return medicines;
}
const batchNorm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
async function addBatchHits(term, medicines) {
  const n = batchNorm(term);
  if (n.length < 2) return medicines;
  const chars = String(term).trim().replace(/[%_,()]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!chars.length) return medicines;
  const look = (pat, lim) => sb.from('medicine_batches')
    .select('id,medicine_id,batch_no,expiry,qty,quarantined,stock_status')
    .eq('branch_id', prof.branch_id)
    .ilike('batch_no', pat)
    .gt('qty', 0)
    .order('expiry')
    .limit(lim);
  let { data: bs, error } = await look(`%${chars.join('%')}%`, 15);
  let hits = (bs || []).filter(b => batchNorm(b.batch_no).includes(n));
  // "dc1" should also find "D-C-1": try again allowing a separator between every letter
  if (!error && !hits.length && n.length >= 2) { ({ data: bs, error } = await look(`%${n.split('').join('%')}%`, 60)); hits = (bs || []).filter(b => batchNorm(b.batch_no).includes(n)); }
  if (error || !hits.length) return medicines;
  if (!hits.length) return medicines;
  const known = new Map(medicines.map(m => [m.id, m]));
  const need = [...new Set(hits.map(b => b.medicine_id))].filter(id => !known.has(id));
  if (need.length) {
    const base = 'id,name,strength,barcode,brand,mrp,selling_price,shelf_location,tax_rate,need_doctor_sheet,dosage_form,active';
    let { data, error: e2 } = await sb.from('medicines').select(`${base},discount_percentage,discount_amount`).eq('branch_id', prof.branch_id).in('id', need);
    if (e2) ({ data } = await sb.from('medicines').select(base).eq('branch_id', prof.branch_id).in('id', need));
    (data || []).filter(m => m.active !== false).forEach(m => known.set(m.id, m));
  }
  const rows = hits.filter(b => known.has(b.medicine_id)).map(b => ({ ...known.get(b.medicine_id), batch_hit: {
    id: b.id, batch_no: b.batch_no, expiry: b.expiry, qty: Number(b.qty) || 0,
    usable: !b.quarantined && (b.stock_status || 'active') === 'active' && String(b.expiry || '') > cfg.today } }));
  // exact batch number first, then the name matches, then other batches
  const exact = rows.filter(r => batchNorm(r.batch_hit.batch_no) === n);
  const rest = rows.filter(r => !exact.includes(r));
  return [...exact, ...medicines, ...rest].slice(0, 20);
}
function closeResults() { $('res').innerHTML = ''; $('res').classList.remove('open'); results = []; resActive = -1; }
// The result list floats over the bill, under (or above) the row being typed.
function placeRes() {
  const r = $('searchWrap').getBoundingClientRect(), el = $('res');
  const below = innerHeight - r.bottom - 10, above = r.top - 10;
  const up = below < 240 && above > below;
  el.style.left = `${Math.max(8, r.left)}px`;
  el.style.width = `${Math.min(Math.max(r.width, 460), innerWidth - 16)}px`;
  el.style.maxHeight = `${Math.max(160, Math.min(420, up ? above : below))}px`;
  el.style.top = up ? '' : `${r.bottom + 4}px`;
  el.style.bottom = up ? `${innerHeight - r.top + 4}px` : '';
}
addEventListener('resize', () => { if ($('res').classList.contains('open')) placeRes(); });
document.addEventListener('scroll', () => { if ($('res').classList.contains('open')) placeRes(); }, true);
new MutationObserver(() => { if ($('res').classList.contains('open')) placeRes(); }).observe($('res'), { attributes: true, attributeFilter: ['class'], childList: true });
function paintResults() { $('res').querySelectorAll('.medicine-result').forEach((b, i) => b.classList.toggle('active', i === resActive)); }
function addFromSearch(m) {
  $('q').value = '';
  closeResults();
  addMedicine(m, 1, m.batch_hit?.usable ? { pin: m.batch_hit } : {});
  if (m.batch_hit && !m.batch_hit.usable) note(`Batch ${m.batch_hit.batch_no} is expired or blocked — ${m.name} is billed from other batches (earliest expiry first).`, true);
}
// Back to the typing row (after Enter in a quantity)
function focusEntry() {
  const q = $('q');
  q.focus();
  q.closest('tr')?.scrollIntoView({ block: 'nearest' });
}
async function runSearch(fromEnter = false) {
  const raw = $('q').value.trim();
  const s = safeQ(raw);
  if (s.length < 2) { closeResults(); return; }
  let medicines;
  try { medicines = await findMedicines(raw); medicines = stockFirst(medicines); } catch (error) { $('res').textContent = friendly(error); $('res').classList.add('open'); return; }
  if (safeQ($('q').value.trim()) !== s) return;  // user kept typing
  const exact = medicines.filter(m => m.barcode && m.barcode === s);
  if (exact.length === 1) { addFromSearch(exact[0]); return; }
  if (fromEnter && medicines.length === 1) { addFromSearch(medicines[0]); return; }
  const exactBatch = medicines.filter(m => m.batch_hit && batchNorm(m.batch_hit.batch_no) === batchNorm(raw));
  if (fromEnter && exactBatch.length === 1) { addFromSearch(exactBatch[0]); return; }
  results = medicines;
  resActive = medicines.length ? 0 : -1;
  $('res').classList.add('open');
  $('res').innerHTML = medicines.map((m, i) => {
    const prescription = m.need_doctor_sheet === true;
    const warning = prescription ? '<span class="medicine-result-warning">Rx</span>' : '';
    const out = m.available_stock <= 0;
    const stock = `<span class="medicine-result-stock${out ? ' out' : ''}">${out ? 'No eligible stock' : `Stock: ${Number(m.available_stock).toLocaleString('en-IN')}`}</span>`;
    return `<button class="medicine-result${prescription ? ' requires-prescription' : ''}" type="button" role="option" data-i="${i}">
      ${pillThumb(m.name)}
      <span class="medicine-result-main"><strong>${esc(m.name)} ${esc(m.strength || '')}</strong>
      ${m.batch_hit ? `<span class="medicine-result-batch${m.batch_hit.usable ? '' : ' bad'}">Batch <b>${esc(m.batch_hit.batch_no)}</b> · Exp ${dateShort(m.batch_hit.expiry)} · ${fmtQty(m.batch_hit.qty)} in this batch${m.batch_hit.usable ? '' : ' · expired / blocked'}</span>` : ''}
      <span class="medicine-result-meta">MRP ${inr(m.mrp)} · GST ${Number(m.tax_rate)}%${medDiscText(m) ? ` · <b class="medicine-result-disc">Disc ${medDiscText(m)}</b>` : ''}${m.dosage_form ? ` · ${esc(m.dosage_form)}` : ''} · Shelf ${esc(m.shelf_location || '—')}</span></span>
      <span class="medicine-result-side">${warning}${stock}</span>
    </button>`;
  }).join('') || '<div class="pos-res-empty">No matching medicine.</div>';
  // Out of stock or not stocked → note the customer's request for the team (Notes page).
  const outs = medicines.filter(m => m.available_stock <= 0);
  if (!medicines.length || outs.length) {
    const m1 = outs.length === 1 ? outs[0] : null;
    const label = m1 ? `${m1.name} ${m1.strength || ''}`.trim() : raw;
    $('res').insertAdjacentHTML('beforeend', `<button type="button" class="pos-res-req" data-req='${esc(JSON.stringify({ id: m1?.id || null, name: label }))}'>${I.doc}<span>Customer wants “${esc(label)}”? <b>Add to medicine requests</b></span></button>`);
  }
  paintResults();
}
$('q').oninput = () => {
  clearTimeout(t);
  t = setTimeout(() => runSearch(false), catalog.status().ready ? 40 : 250);
};
$('q').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); resActive = (resActive + 1) % results.length; paintResults(); }
  else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); resActive = (resActive - 1 + results.length) % results.length; paintResults(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(t);
    if (results.length && resActive >= 0 && $('res').classList.contains('open')) addFromSearch(results[resActive]);
    else runSearch(true);
  } else if (e.key === 'Escape') closeResults();
});
$('res').addEventListener('mousedown', e => e.preventDefault());
$('res').onclick = e => {
  const rq = e.target.closest('[data-req]');
  if (rq) { const m = JSON.parse(rq.dataset.req); closeResults(); $('q').value = ''; openMedicineRequest(m); return; }
  const b = e.target.closest('.medicine-result');
  if (b) addFromSearch(results[+b.dataset.i]);
};
document.addEventListener('click', e => { if (!$('searchWrap').contains(e.target) && !$('res').contains(e.target)) $('res').classList.remove('open'); });
$('q').addEventListener('focus', () => { if (results.length) $('res').classList.add('open'); });

$('addMed').onclick = () => focusEntry();
$('scanMode').onclick = () => {
  $('q').value = '';
  $('q').focus();
  $('searchWrap').classList.add('scan-ready');
  $('q').placeholder = 'Ready — scan the barcode now…';
  note('Scanner ready: scan a barcode and the medicine is added automatically.');
};
$('q').addEventListener('blur', () => { $('searchWrap').classList.remove('scan-ready'); $('q').placeholder = 'Type medicine name, brand, batch no. or barcode — Enter to add'; });

// Camera scanning where the browser supports it (Chrome on Android, Edge, Chrome desktop)
let camStream = null, camLoop = 0;
async function stopCamera() {
  cancelAnimationFrame(camLoop);
  camStream?.getTracks().forEach(tr => tr.stop());
  camStream = null;
}
$('camClose').onclick = () => { stopCamera(); $('camDlg').close(); };
$('camDlg').addEventListener('close', stopCamera);
$('camScan').onclick = async () => {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    return note('Camera scanning is not supported in this browser. Use a USB/Bluetooth scanner with “Scan Barcode”, or type the barcode.', true);
  }
  $('camMsg').textContent = 'Point the camera at the barcode.';
  $('camDlg').showModal();
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const v = $('camVideo');
    v.srcObject = camStream;
    await v.play();
    const det = new window.BarcodeDetector();
    const tick = async () => {
      if (!camStream) return;
      try {
        const codes = await det.detect(v);
        if (codes.length) {
          const code = codes[0].rawValue;
          await stopCamera();
          $('camDlg').close();
          $('q').value = code;
          return runSearch(true);
        }
      } catch { /* frame not ready */ }
      camLoop = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    $('camMsg').textContent = `Camera unavailable: ${err.message || err}`;
  }
};

// ============================================================================
// Payment method
// ============================================================================
const MODE_LABEL = { cash: 'Cash', card: 'Card', upi: 'UPI', wallet: 'Wallet', credit: 'Credit', split: 'Split payment' };
function setPayMode(mode) {
  if (mode === 'credit' && !cust) {
    note('Select or add a customer to bill on credit.', true);
    $('custInput').focus();
    return;
  }
  const prev = payMode;
  payMode = mode;
  if (mode === 'split') {
    if (prev !== 'split') {
      const first = ['cash', 'upi', 'card'].includes(prev) ? prev : prev === 'wallet' ? 'upi' : 'cash';
      const tot = total();
      pays = [{ method: first, amount: tot ? String(tot) : '' }];
    }
  } else if (mode === 'credit') {
    pays = [];
  } else {
    const keep = pays.length === 1 && pays[0].amount !== '' ? pays[0].amount : '';
    pays = [{ method: mode === 'wallet' ? 'upi' : mode, amount: prev === 'split' || prev === 'credit' ? '' : keep }];
  }
  renderPays();
}
$('view').querySelector('.pos-methods').onclick = e => { const b = e.target.closest('[data-method]'); if (b) setPayMode(b.dataset.method); };

function renderPays() {
  document.querySelectorAll('.pos-method').forEach(b => {
    const on = b.dataset.method === payMode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
    if (b.dataset.method === 'credit') b.classList.toggle('needs-cust', !cust);
  });
  const ms = SPLIT_MS;
  $('addp').hidden = payMode !== 'split';
  if (payMode === 'split') {
    $('pays').innerHTML = pays.map((p, i) => `<div class="pos-split-row"><select data-m="${i}" aria-label="Payment method ${i + 1}">${ms.map(m => `<option value="${m}" ${m === p.method ? 'selected' : ''}>${m.toUpperCase()}</option>`).join('')}</select>
      <input type="number" min="0" step="0.01" data-a="${i}" value="${p.amount}" placeholder="Amount" aria-label="Amount ${i + 1}"><button type="button" class="pos-icon-btn" data-r="${i}" aria-label="Remove payment ${i + 1}" ${pays.length === 1 ? 'disabled' : ''}>${I.close}</button></div>`).join('');
  } else if (payMode === 'credit') {
    $('pays').innerHTML = '';
  } else {
    $('pays').innerHTML = `<label class="pos-paid"><span>${payMode === 'cash' ? 'Amount paid in cash' : `Amount paid by ${MODE_LABEL[payMode]}`}</span>
      <input type="number" min="0" step="0.01" data-a="0" value="${pays[0]?.amount ?? ''}" placeholder="Full amount" inputmode="decimal"></label>`;
  }
  renderPayDetail();
  updateTot();
}
function renderPayDetail() {
  const el = $('payDetail');
  if (payMode === 'cash') {
    el.innerHTML = `<label class="pos-paid"><span>Cash received</span><input id="cashGiven" type="number" min="0" step="0.01" inputmode="decimal" placeholder="For change" value="${esc(cashReceived)}"></label><div class="pos-cash-quick" id="cashQuick"></div><div class="pos-change" id="changeOut"></div>`;
    $('cashGiven').oninput = e => { cashReceived = e.target.value; paintChange(); };
    $('cashQuick').onclick = e => {
      const b = e.target.closest('[data-cash]');
      if (!b) return;
      cashReceived = b.dataset.cash;
      $('cashGiven').value = cashReceived;
      paintChange();
    };
  } else if (payMode === 'credit') {
    el.innerHTML = `<p class="pos-pay-note">${cust ? `The full bill is added to <b>${esc(cust.name)}</b>'s account. Credit available: <b>${inr(avail)}</b>.` : 'Select a customer to bill on credit.'}</p>`;
  } else if (payMode === 'wallet') {
    el.innerHTML = '<p class="pos-pay-note">Wallet payments (Paytm, PhonePe, Amazon Pay…) are recorded under UPI in the accounts.</p>';
  } else if (payMode === 'split') {
    el.innerHTML = '<p class="pos-pay-note">Split the bill across Cash, UPI and Card. Any unpaid balance goes to the selected customer\'s credit account.</p>';
  } else el.innerHTML = '';
}
function paintChange() {
  const out = $('changeOut');
  if (!out) return;
  const due = paidSum();
  const cq = $('cashQuick');
  if (cq) {
    const opts = due > 0 ? [...new Set([Math.ceil(due), Math.ceil(due / 50) * 50, Math.ceil(due / 100) * 100, Math.ceil(due / 500) * 500, 2000].filter(v => v >= due))].sort((a, b) => a - b).slice(0, 4) : [];
    const html = opts.map(v => `<button type="button" data-cash="${v}">₹${v.toLocaleString('en-IN')}</button>`).join('');
    if (cq.dataset.h !== html) { cq.innerHTML = html; cq.dataset.h = html; }
  }
  const given = Number(cashReceived);
  if (!cashReceived || !Number.isFinite(given)) { out.textContent = ''; out.className = 'pos-change'; return; }
  const diff = Math.round((given - due) * 100) / 100;
  out.className = `pos-change ${diff < 0 ? 'short' : 'ok'}`;
  out.innerHTML = diff >= 0 ? `Return change: <b>${inr(diff)}</b>` : `Short by <b>${inr(-diff)}</b>`;
}

function paidSum() {
  if (payMode === 'credit') return 0;
  return pays.length === 1 && pays[0].amount === ''
    ? total()
    : Math.round(pays.reduce((s, p) => s + (+p.amount || 0), 0) * 100) / 100;
}

// Bill discount: typed as % (kept as % when items change) or as ₹ (kept as ₹).
let billDiscMode = 'amt', billDiscPct = 0;
const pctAmount = (sub, pct) => Math.floor(Math.round(sub * 100) * pct / 100) / 100;
// ============================================================================
// Profit & margin panel (v99.7, Admin / Super Admin only; costs from billing_batch_costs, 0056)
//   Current medicine: the one added last, or the row you click into.
//   Same basis as Reports / Finance and the All Bills PDF (0057): everything without GST.
//   Rate = FIFO purchase cost per unit (excl. GST) · Profit = sale excl. GST − units × rate
//   Margin = profit ÷ sale excl. GST · Bill: after the bill discount (lines whose cost is known).
// ============================================================================
let profitKey = null;
const batchCost = new Map();          // batch_id → { cost, gst, source, bill } | null (not found)
let costMissingFn = false, costTimer = null, costBusy = false;
let profitHidden = (() => { try { return localStorage.getItem('pp_profit_hidden') === '1'; } catch { return false; } })();
const pfPct = v => Number.isFinite(v) ? `${v.toFixed(1)}%` : '—';

function groupProfit(g) {
  let amount = 0, net = 0, units = 0, cost = 0, mrpAmt = 0, known = true, any = false, batches = [];
  for (const r of g.alloc?.rows || []) {
    const v = rowValues(g, r);
    if (!v.calc) continue;
    any = true;
    amount += v.calc.total; net += v.calc.net; units += v.qty; mrpAmt += v.mrp * v.qty;
    batches.push(r.batch_no);
    const c = batchCost.get(r.batch_id);
    if (c && Number.isFinite(Number(c.cost))) cost += Number(c.cost) * v.qty; else known = false;
  }
  if (!any || !units) return null;
  const profit = known ? net - cost : NaN;
  return { amount, net, units, cost: known ? cost : NaN, rate: known ? cost / units : NaN, mrp: mrpAmt / units, sell: amount / units,
    profit, perUnit: known ? profit / units : NaN, margin: known && net > 0 ? profit / net * 100 : NaN, known, batches };
}

function fetchCosts() {
  if (!isAdmin || costMissingFn || costBusy) return;
  const need = [...new Set(groups.flatMap(g => (g.alloc?.rows || []).map(r => r.batch_id)).filter(id => id && !batchCost.has(id)))];
  if (!need.length) return;
  clearTimeout(costTimer);
  costTimer = setTimeout(async () => {
    costBusy = true;
    try {
      const { data, error } = await sb.rpc('billing_batch_costs', { p_batches: need });
      if (error) { if (/billing_batch_costs|schema cache|does not exist|Could not find/i.test(error.message || '')) costMissingFn = true; }
      else for (const id of need) batchCost.set(id, data?.costs?.[id]?.cost != null ? data.costs[id] : null);
    } catch { /* offline: try again on the next change */ }
    costBusy = false;
    renderProfit();
  }, 120);
}

function updateProfit() {
  if (!isAdmin || !$('profitBody')) return;
  fetchCosts();
  renderProfit();
}

function renderProfit() {
  const body = $('profitBody'); if (!body) return;
  const card = $('profitCard');
  card.classList.toggle('pf-hidden', profitHidden);
  const eye = $('profitEye'); eye.setAttribute('aria-pressed', String(profitHidden)); eye.querySelector('span').textContent = profitHidden ? 'Show' : 'Hide';
  if (costMissingFn) { body.innerHTML = '<p class="pf-empty">Profit needs database migration 0056_billing_profit_panel.sql. Ask the admin to run it in Supabase.</p>'; return; }
  const live = groups.filter(g => g.alloc?.rows?.length);
  if (!live.length) { body.innerHTML = '<p class="pf-empty">Add a medicine to see its rate, MRP, profit and margin here.</p>'; if ($('profitHeadTot')) $('profitHeadTot').innerHTML = ''; return; }
  const g = findGroup(profitKey) && findGroup(profitKey).alloc?.rows?.length ? findGroup(profitKey) : live[live.length - 1];
  const c = groupProfit(g);
  const loading = (g.alloc?.rows || []).some(r => !batchCost.has(r.batch_id));
  const cls = v => !Number.isFinite(v) ? '' : v < 0 ? ' bad' : ' good';
  // bill
  let lineAll = 0, lineKnown = 0, netKnown = 0, costKnown = 0, unknown = 0;
  for (const x of live) { const p = groupProfit(x); if (!p) continue; lineAll += p.amount; if (p.known) { lineKnown += p.amount; netKnown += p.net; costKnown += p.cost; } else unknown++; }
  const grand = computeBill().grandTotal;
  const revKnown = lineAll > 0 ? netKnown * grand / lineAll : 0;      // sales excl. GST after the bill discount
  const tProfit = lineKnown > 0 ? revKnown - costKnown : NaN;
  const tMargin = revKnown > 0 ? tProfit / revKnown * 100 : NaN;
  const nm = `${g.name}${g.strength ? ' ' + g.strength : ''}`;
  const ht = $('profitHeadTot');
  if (ht) { ht.className = 'pf-headtot' + cls(tProfit); ht.innerHTML = Number.isFinite(tProfit) ? `Bill <b>${inr(tProfit)}</b> · <b>${pfPct(tMargin)}</b>` : ''; ht.title = 'Total profit · total margin of the bill'; }
  body.innerHTML = `
    <div class="pf-cur" data-pf-cur>
      <div class="pf-name" title="${esc(nm)}"><span>${esc(nm)}</span><small>${fmtQty(c?.units || 0)} unit${c?.units === 1 ? '' : 's'}${c?.batches?.length ? ' · ' + esc(c.batches.join(', ')) : ''}</small></div>
      <div class="pf-grid">
        <div><small title="Purchase cost per unit (FIFO), excl. GST">Rate/unit</small><b data-pf="rate">${c && Number.isFinite(c.rate) ? inr(c.rate) : loading ? '…' : '—'}</b></div>
        <div><small>MRP/unit</small><b data-pf="mrp">${c ? inr(c.mrp) : '—'}</b></div>
        <div class="${cls(c?.profit)}"><small>Profit</small><b data-pf="profit">${c && Number.isFinite(c.profit) ? inr(c.profit) : loading ? '…' : '—'}</b>${c && Number.isFinite(c.perUnit) && c.units > 1 ? `<em>${inr(c.perUnit)}/unit</em>` : ''}</div>
        <div class="${cls(c?.margin)}"><small>Margin</small><b data-pf="margin">${c ? pfPct(c.margin) : '—'}</b></div>
      </div>
      ${c && Math.abs(c.sell - c.mrp) > 0.004 ? `<p class="pf-note">Selling at ${inr(c.sell)}/unit after discount.</p>` : ''}
      ${c && !c.known && !loading ? '<p class="pf-note warn">Purchase rate not found for this batch — profit not counted.</p>' : ''}
      ${c && c.known ? `<p class="pf-note pf-calc">Sale excl. GST ${inr(c.net)} − cost ${inr(c.cost)}.</p>` : ''}
    </div>
    <div class="pf-tot">
      <div><small>Bill cost</small><b data-pf="tcost">${lineKnown > 0 ? inr(costKnown) : '—'}</b></div>
      <div class="${cls(tProfit)}"><small>Total profit</small><b data-pf="tprofit">${Number.isFinite(tProfit) ? inr(tProfit) : '—'}</b></div>
      <div class="${cls(tMargin)}"><small>Total margin</small><b data-pf="tmargin">${pfPct(tMargin)}</b></div>
    </div>
    <p class="pf-foot">${live.length} medicine${live.length === 1 ? '' : 's'} · excl. GST, after bill discount${unknown ? ` · <span class="warn">${unknown} without purchase rate not counted</span>` : ''}</p>`;
}
if (isAdmin && $('profitEye')) {
  $('profitEye').onclick = () => { profitHidden = !profitHidden; try { localStorage.setItem('pp_profit_hidden', profitHidden ? '1' : '0'); } catch { /* ignore */ } renderProfit(); };
  renderProfit();
}

function updateTot() {
  if (billDiscMode === 'pct') {
    const s0 = computeBillRaw(0).subtotal;
    const v = billDiscPct > 0 ? pctAmount(s0, billDiscPct).toFixed(2) : '0';
    if ($('disc').value !== v) $('disc').value = v;
  }
  const b = computeBill();
  $('totalItems').textContent = fmtQty(groups.length);
  $('totalItems').title = `${b.batchLines} batch line(s)`;
  $('totalQty').textContent = fmtQty(b.qty);
  $('sumBase').textContent = inr(b.base);
  const totDisc = Math.round((b.lineDiscount + b.billDiscount) * 100) / 100;
  $('sumDisc').textContent = `- ${inr(totDisc)}`;
  $('sumLineDisc').textContent = `- ${inr(b.lineDiscount)}`;
  $('sumSave').textContent = totDisc > 0 && b.base > 0 ? `Customer saves ${inr(totDisc)} (${(totDisc / b.base * 100).toFixed(1)}%)` : '';
  if (document.activeElement !== $('discPct')) $('discPct').value = billDiscMode === 'pct' ? (billDiscPct ? String(+billDiscPct.toFixed(2)) : '') : (b.billDiscount > 0 && b.subtotal > 0 ? String(+(b.billDiscount / b.subtotal * 100).toFixed(2)) : '');
  $('sumDisc').title = `Line discounts ${inr(b.lineDiscount)} + bill discount ${inr(b.billDiscount)}`;
  $('sumTaxable').textContent = inr(b.taxable);
  $('sumGst').textContent = inr(b.gst);
  $('sumSub').textContent = inr(b.subtotal);
  const rates = new Set(), incl = new Set();
  for (const g of groups) for (const r of g.alloc?.rows || []) { const v = rowValues(g, r); rates.add(v.gstPct); incl.add(v.includes); }
  $('gstLabel').textContent = `GST${rates.size === 1 ? ` (${[...rates][0]}%)` : ''}${incl.size === 1 && incl.has(true) ? ' incl.' : ''}`;
  $('disc').classList.toggle('invalid', b.billDiscountExceeds);
  $('discHint').textContent = b.billDiscountExceeds ? 'Bill discount is more than the bill amount.' : b.billDiscount > 0 ? `${inr(b.subtotal)} − ${inr(b.billDiscount)} = ${inr(b.grandTotal)}` : '';
  $('discBox').classList.toggle('on', b.billDiscount > 0);
  $('tot').textContent = b.invalid ? 'Fix errors' : inr(b.grandTotal);
  const pm = prevMode();
  updateProfit();
  $('payLabel').textContent = b.invalid ? 'Fix errors to generate bill' : `Generate Bill${pm?.date ? ` for ${fmtDay(pm.date).slice(0, 5)}` : ''} (${inr(b.grandTotal)})`;
  const r = Math.round((b.grandTotal - paidSum()) * 100) / 100;
  $('rem').textContent = !groups.length || r === 0 ? '' : r > 0 ? (cust ? `On ${cust.name}'s credit: ${inr(r)}${r > avail ? ` — exceeds available credit ${inr(avail)}` : ''}` : `Remaining: ${inr(r)} — select a customer for credit`) : `Over by ${inr(-r)}`;
  $('rem').classList.toggle('bad', r < 0 || (r > 0 && (!cust || r > avail)));
  paintChange();
}

$('pays').onchange = e => {
  const { m, a } = e.target.dataset;
  if (m !== undefined) pays[m].method = e.target.value;
  if (a !== undefined) pays[a].amount = e.target.value;
  updateTot();
};

$('pays').oninput = e => {
  const a = e.target.dataset.a;
  if (a !== undefined) {
    pays[a].amount = e.target.value;
    updateTot();
  }
};

$('pays').onclick = e => {
  const b = e.target.closest('[data-r]');
  const r = b?.dataset.r;
  if (r !== undefined && pays.length > 1) {
    pays.splice(+r, 1);
    renderPays();
  }
};

$('addp').onclick = () => {
  if (pays.length === 1 && pays[0].amount === '') pays[0].amount = total();
  const rest = Math.max(0, Math.round((total() - paidSum()) * 100) / 100);
  const used = new Set(pays.map(p => p.method));
  pays.push({ method: SPLIT_MS.find(m => !used.has(m)) || SPLIT_MS[0], amount: rest || '' });
  renderPays();
};

// ---- bill discount on the total (% or ₹; for preferred customers)
const logBillDisc = (before, extra = {}) => {
  if (before !== $('disc').value) sb.rpc('billing_log_event', { p_cart: cartToken, p_action: 'billing_discount_change', p_before: { bill_discount: before }, p_after: { bill_discount: $('disc').value, ...extra } }).then(() => {});
};
function openDiscount() {
  if (!perm.discount) return note('You do not have permission to apply discounts.', true);
  $('discPct').focus(); $('discPct').select();
}
$('discEdit').onclick = openDiscount;
let discBefore = '0';
['disc', 'discPct'].forEach(id => $(id).addEventListener('focus', () => { discBefore = $('disc').value; }));
$('disc').oninput = () => { billDiscMode = 'amt'; updateTot(); };
$('discPct').oninput = () => {
  const v = num($('discPct').value);
  billDiscMode = 'pct';
  billDiscPct = Number.isFinite(v) && v > 0 ? Math.min(v, 100) : 0;
  $('discPct').classList.toggle('invalid', Number.isFinite(v) && (v < 0 || v > 100));
  updateTot();
};
['disc', 'discPct'].forEach(id => $(id).addEventListener('change', () => { logBillDisc(discBefore, billDiscMode === 'pct' ? { pct: billDiscPct } : {}); discBefore = $('disc').value; }));
['disc', 'discPct'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('pay').focus(); } }));
$('discBox').onclick = e => {
  const b = e.target.closest('[data-pct],[data-round]');
  if (!b) return;
  if (!perm.discount) return note('You do not have permission to apply discounts.', true);
  const before = $('disc').value;
  if (b.dataset.round) {
    const t = computeBill();
    const frac = Math.round((t.grandTotal - Math.floor(t.grandTotal)) * 100) / 100;
    if (!frac) return note('The total is already a whole rupee.');
    billDiscMode = 'amt';
    $('disc').value = (Math.round(((+$('disc').value || 0) + frac) * 100) / 100).toFixed(2);
    updateTot();
    logBillDisc(before, { round_off: frac });
    return note(`Rounded off ${inr(frac)}. Total ${inr(computeBill().grandTotal)}.`);
  }
  const pct = Number(b.dataset.pct);
  billDiscMode = pct ? 'pct' : 'amt';
  billDiscPct = pct;
  if (!pct) $('disc').value = '0';
  updateTot();
  logBillDisc(before, { preset_pct: pct });
};

// ---- reservations lifecycle
async function releaseAll() {
  const token = cartToken;
  cartToken = crypto.randomUUID();
  await sb.rpc('billing_release', { p_cart: token, p_medicine: null });
}

setInterval(() => {
  if (groups.length) sb.rpc('billing_touch', { p_cart: cartToken }).then(({ error }) => { if (error) console.warn('Reservation refresh failed:', error); });
}, Math.max(60, (cfg.reservation_minutes || 15) * 60 / 3) * 1000);

let accessToken = (await sb.auth.getSession()).data.session?.access_token || '';
sb.auth.onAuthStateChange((_e, session) => { accessToken = session?.access_token || ''; });
window.addEventListener('pagehide', () => {
  if (!groups.length || !accessToken) return;
  // keepalive lets the request finish while the tab closes; reservations also expire on their own.
  fetch(`${SUPABASE_URL}/rest/v1/rpc/billing_release`, {
    method: 'POST', keepalive: true,
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_cart: cartToken, p_medicine: null })
  }).catch(() => {});
});


async function reset({ keepToken = false } = {}) {
  groups.forEach(g => g.run++);
  groups = [];
  expanded.clear();
  if (!keepToken) await releaseAll();
  payMode = DEF_PM;
  cashReceived = '';
  pays = [{ method: DEF_PAY, amount: '' }];
  $('disc').value = 0;
  billDiscMode = 'amt'; billDiscPct = 0; $('discPct').value = ''; $('allDisc').value = '';
  ['doctorName', 'patientName', 'patientPhone', 'patientAddress', 'diagnosis'].forEach(id => { if ($(id)) $(id).value = ''; });
  rxFile = null;
  $('rxFile').value = '';
  renderRxFile();
  openNotes(false);
  setCust(null);
  renderCart();
}

async function clearCart() {
  if (groups.length) sb.rpc('billing_log_event', { p_cart: cartToken, p_action: 'billing_bill_cleared', p_before: { medicines: groups.map(g => ({ name: g.name, qty: g.requestedQty })) }, p_after: null }).then(() => {});
  await reset();
  note('Bill cleared. Reserved stock released.');
}
$('clear').onclick = clearCart;

// ---- patient / prescription details (optional; saved on the invoice)
const PATIENT_FIELDS = { doctorName: 'doctor_name', patientName: 'patient_name', patientPhone: 'patient_phone', patientAddress: 'patient_address', diagnosis: 'diagnosis' };
function patientDetails() {
  const out = {};
  for (const [id, key] of Object.entries(PATIENT_FIELDS)) { const v = $(id)?.value.trim(); if (v) out[key] = v; }
  return Object.keys(out).length ? out : null;
}
function setPatientDetails(p) {
  for (const [id, key] of Object.entries(PATIENT_FIELDS)) if ($(id)) $(id).value = p?.[key] || '';
}


// ---- finalize
function blockingProblems() {
  const problems = [];
  for (const g of groups) {
    if (g.pending) problems.push(`${g.name}: allocation in progress`);
    else if (g.error) problems.push(`${g.name}: ${g.error}`);
    else if (!g.alloc || !g.alloc.rows.length) problems.push(`${g.name}: no eligible stock`);
    else if (Number(g.alloc.shortage) > 0) problems.push(`${g.name}: short by ${fmtQty(g.alloc.shortage)}`);
    else if (groupTotals(g).errors) problems.push(`${g.name}: fix the highlighted values`);
  }
  if (computeBill().billDiscountExceeds) problems.push('Overall discount exceeds the bill amount');
  return problems;
}


// Opens the printable invoice (preview, thermal, A4, PDF) for a saved bill.
async function openInvoice(invoiceId, waStatus = '', opts = {}) {
  const det = await sb.rpc('invoice_detail', { p_invoice: invoiceId });
  if (det.error) { note('The invoice could not be loaded: ' + friendly(det.error), true); return false; }

  // Load the pharmacy profile for this invoice's branch so preview, thermal,
  // A4 and PDF all use the same current branch name and contact details.
  const invoiceBranchId = det.data?.invoice?.branch_id || prof.branch_id;
  let branch = null;
  if (invoiceBranchId) {
    const profileResult = await sb.from('branches')
      .select('name,address,city,state,pincode,phone,email,gstin,drug_licence_nos,invoice_footer')
      .eq('id', invoiceBranchId)
      .maybeSingle();
    if (profileResult.error) console.warn('Invoice pharmacy profile lookup:', profileResult.error);
    branch = profileResult.data;
  }
  const addressParts = [branch?.address, branch?.city, branch?.state, branch?.pincode]
    .map(v => String(v || '').trim()).filter(Boolean);
  det.data.shop = {
    name: branch?.name || 'PALLIKKAL PHARMACY',
    address: addressParts.join(', '),
    phone: branch?.phone || '',
    email: branch?.email || '',
    gstin: branch?.gstin || '',
    drug_licence: Array.isArray(branch?.drug_licence_nos)
      ? branch.drug_licence_nos.filter(Boolean).join(' / ')
      : String(branch?.drug_licence_nos || ''),
    footer_note: branch?.invoice_footer || ''
  };
  if (!branch) note('Pharmacy profile could not be loaded; using the default pharmacy name.', true);
  showInvoice(det.data, undefined, { whatsapp: (d, say) => sendInvoice(sb, invoiceId, d, say), status: waStatus.trim(), autoPrint: !!opts.autoPrint });
  return true;
}

$('pay').onclick = () => generateBill();
// opts.print (Ctrl + P): print the bill as soon as it is saved
async function generateBill(opts = {}) {
  if (!groups.length) return note('Cart is empty.', true);
  const problems = blockingProblems();
  if (problems.length) return note(`Cannot finalize — ${problems.join('; ')}.`, true);

  const bill = computeBill();
  const grand = bill.grandTotal;
  const rows = (payMode === 'credit' ? [] : pays).map(p => ({
    method: p.method,
    amount: pays.length === 1 && p.amount === '' ? grand : +p.amount
  })).filter(p => p.amount > 0);

  const cashPaid = paidSum();
  const due = Math.round((grand - cashPaid) * 100) / 100;
  if (due < 0) return note('Payments cannot exceed the bill total.', true);
  if (due > 0 && !cust) return note('Select a customer before leaving an unpaid balance.', true);
  if (due > avail) return note(`Customer credit limit exceeded. Available: ${inr(avail)}.`, true);
  if (rxFile && !cust && !(await ask({ title: 'Prescription file not saved', text: 'The prescription file can only be saved for a selected customer. Generate the bill without saving the file?', ok: 'Generate bill' }))) return;

  const items = groups.flatMap(g => g.alloc.rows.map(r => {
    const v = rowValues(g, r);
    return {
      batch_id: r.batch_id, qty: v.qty, mrp: v.mrp, discount_pct: v.discountPct, gst_pct: v.gstPct,
      manual: !!g.alloc.manual, override_reason: g.alloc.manual ? g.overrideReason : null
    };
  }));

  const prev = prevMode();
  if (prev) {
    if (!prev.date) return note('Choose the bill date for the previous-day bill.', true);
    if (prev.reason.length < 3) { $('prevReason').focus(); return note('Enter the reason for the previous-day bill.', true); }
    if (prev.date > istDay(0) || prev.date < istDay(30)) return note('Bill date must be within the last 30 days.', true);
  }

  $('pay').disabled = true;
  note(due > 0 ? `Saving bill with ${inr(due)} customer balance…` : 'Saving…');

  const madeAt = new Date().toISOString();
  const args = {
    p_customer: cust?.id ?? null,
    p_discount: +$('disc').value || 0,
    p_items: items,
    p_payments: rows,
    p_expected_total: grand,
    p_patient: patientDetails(),
    p_prev_bill_at: prev ? `${prev.date}T${prev.time}:00+05:30` : null,
    p_prev_reason: prev ? prev.reason : null
  };
  let data, error, status;
  if (pushOK) {
    // 0054: saved once per bill id, even if this request is sent again
    try { ({ data, error, status } = await sb.rpc('finalize_sale_push', { p_cart: cartToken, ...args, p_made_at: madeAt })); }
    catch (e) { error = e; }
    if (error && isMissingFn(error)) { pushOK = false; error = null; }
    else if (data && typeof data === 'object') data = data.id;
  }
  if (!pushOK) {
    try {
      ({ data, error, status } = await sb.rpc(prev ? 'sale_finalize_previous_day' : 'finalize_sale_v3', {
        ...(prev ? { p_bill_at: args.p_prev_bill_at, p_reason: prev.reason } : {}),
        p_customer: args.p_customer, p_discount: args.p_discount, p_items: items, p_payments: rows,
        p_cart: cartToken, p_expected_total: grand, p_patient: args.p_patient
      }));
    } catch (e) { error = e; }
  }

  $('pay').disabled = false;
  if (error && pushOK && isNetworkError(error, status)) {
    // No internet: keep the bill on this computer and push it later. Stock stays reserved for it.
    outbox.add({
      ref: cartToken, madeAt, by: prof.full_name || '', total: grand, customer: cust?.name || '',
      lines: groups.map(g => ({ medicine_id: g.medicine_id, name: g.name, qty: g.requestedQty, discount_pct: Number.isFinite(g.discountPct) ? g.discountPct : null })),
      args
    });
    const hadRx = !!rxFile;
    cartToken = crypto.randomUUID();
    await reset({ keepToken: true });
    const c = outbox.counts();
    note(`No internet — this bill (${inr(grand)}) is kept on this computer${c.waiting > 1 ? ` with ${c.waiting - 1} other(s)` : ''} and will be uploaded ${getSyncSettings().autoPush ? 'automatically when the internet is back' : 'when you press Push now (sync button in the search box)'}. Print it after it is uploaded.${hadRx ? ' The prescription file was not kept.' : ''}`, true);
    focusEntry();
    return true;
  }
  if (error) {
    if (/Stock changed|Insufficient stock|reserved/i.test(error.message || '')) {
      note(`${friendly(error)} Re-allocating from current stock — please review before finalizing again.`, true);
      for (const g of groups) await allocate(g);
      return;
    }
    return note(friendly(error), true);
  }

  // Stock was deducted and reservations released inside the same transaction.
  cartToken = crypto.randomUUID();
  catalog.syncSoon();
  const waNote = await afterBill(sb, data);   // invoice on WhatsApp (0030): prepared and opened while the click is still fresh
  const rxNote = await uploadPrescription(data);
  const changeNote = payMode === 'cash' && Number(cashReceived) > grand ? ` Return change ${inr(Math.round((Number(cashReceived) - cashPaid) * 100) / 100)}.` : '';
  lastInvoiceId = data;
  await reset({ keepToken: true });
  note(`${prev ? `Previous-day bill saved for ${fmtDay(prev.date)}. ` : ''}${due > 0 ? `Bill saved. Customer balance added: ${inr(due)}.` : 'Bill saved.'}${changeNote}${rxNote ? ` ${rxNote}` : ''}${waNote}`, /not saved/.test(rxNote));
  await openInvoice(data, waNote, { autoPrint: !!opts.print });
  return true;
}

// ---- hold / resume (held bills do not reserve stock; they re-allocate FEFO on resume)
async function refreshHeldCount() {
  const { data } = await sb.from('held_bills').select('id').eq('branch_id', prof.branch_id);
  const n = (data || []).length;
  $('heldCount').textContent = n;
  $('heldCount').hidden = !n;
  heldN = n;
  refreshNotifications();
}

$('hold').onclick = async () => {
  if (!groups.length) return note('Nothing to hold.', true);

  const label = await ask({ title: 'Save as hold', text: `${groups.length} item(s) · ${inr(computeBill().grandTotal)}. The bill is kept so you can resume it later; reserved stock is released.`,
    input: { label: 'Label (optional)', placeholder: cust ? cust.name : 'e.g. customer name or token no.', value: cust?.name || '' }, ok: 'Save as hold' });
  if (label === null) return;

  const heldPayments = (payMode === 'credit' ? [] : pays).map(p => ({
    method: p.method,
    amount: p.amount === '' ? '' : String(p.amount)
  }));

  const { error } = await sb.from('held_bills').insert({
    label: label.trim() || null,
    customer_id: cust?.id ?? null,
    discount: +$('disc').value || 0,
    cart: groups.map(g => ({
      medicine_id: g.medicine_id,
      qty: g.requestedQty,
      discount_pct: Number.isFinite(g.discountPct) ? g.discountPct : null,
      edits: [...g.edits.entries()],
      // first batch kept for compatibility with older held-bill readers
      batch_id: g.alloc?.rows?.[0]?.batch_id ?? null
    })).concat(patientDetails() ? [{ type: 'patient', ...patientDetails() }] : []),
    payments: heldPayments
  });

  if (error) return note(`Could not save the held bill: ${friendly(error)}`, true);
  await reset();
  refreshHeldCount();
  note(`Bill held${label.trim() ? ` as “${label.trim()}”` : ''}. Open Hold Bills (top right) to resume it.`);
  focusEntry();
};

$('held').onclick = async () => {
  const { data } = await sb.from('held_bills')
    .select('id,label,cart,created_at,customer_id,payments,discount')
    .eq('branch_id', prof.branch_id)
    .order('created_at', { ascending: false });

  $('hl').innerHTML = `<h3>Held bills</h3>` + ((data || []).map(h => `<div class="pos-held"><span class="pos-held-ic">${I.bookmark}</span><span class="pos-held-text"><b>${esc(h.label || 'Unnamed bill')}</b><small>${h.cart.filter(l => l?.type !== 'patient').length} item(s) · ${new Date(h.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></span><button type="button" class="pos-btn pos-btn-solid pos-btn-sm" data-res="${h.id}">Resume</button><button type="button" class="pos-btn pos-btn-red pos-btn-sm" data-del="${h.id}">Delete</button></div>`).join('') || '<p class="pos-muted">No held bills.</p>');

  $('hl').onclick = async e => {
    const { res, del } = e.target.closest('button')?.dataset || {};

    if (del) {
      if (!(await ask({ title: 'Delete this held bill?', text: 'It cannot be resumed after deleting.', ok: 'Delete', danger: true }))) return;
      await sb.from('held_bills').delete().eq('id', del).eq('branch_id', prof.branch_id);
      refreshHeldCount();
      return $('held').click();
    }

    if (!res) return;
    const h = data.find(x => x.id === res);

    if (groups.length && !(await ask({ title: 'Replace the current bill?', text: 'The items now in the bill will be removed and the held bill opened.', ok: 'Replace' }))) return;
    await reset();

    // Support both the new (medicine_id) and legacy (batch_id only) formats.
    const legacyBatchIds = h.cart.filter(l => !l.medicine_id && l.batch_id).map(l => l.batch_id);
    const batchToMed = new Map();
    if (legacyBatchIds.length) {
      const { data: bs } = await sb.from('medicine_batches').select('id,medicine_id').eq('branch_id', prof.branch_id).in('id', legacyBatchIds);
      (bs || []).forEach(b => batchToMed.set(b.id, b.medicine_id));
    }
    const wanted = new Map();
    for (const l of h.cart) {
      if (l?.type === 'patient') continue;
      const medId = l.medicine_id || batchToMed.get(l.batch_id);
      if (!medId) continue;
      const w = wanted.get(medId) || { qty: 0, discount_pct: l.discount_pct ?? null, edits: l.edits || [] };
      w.qty += Number(l.qty || 0);
      wanted.set(medId, w);
    }

    const dropped = [];
    for (const [medId, w] of wanted) {
      try {
        const med = await medicineById(medId);
        const g = await addMedicine(med, w.qty, { discountPct: w.discount_pct, edits: w.edits, silent: true });
        if (g.error || Number(g.alloc?.shortage) > 0) dropped.push(`${med.name} (check stock)`);
      } catch {
        dropped.push('an unavailable medicine');
      }
    }

    $('disc').value = h.discount ?? 0;
    billDiscMode = 'amt'; billDiscPct = 0;
    const patient = h.cart.find(l => l && l.type === 'patient');
    setPatientDetails(patient);
    if (patient && ['doctor_name', 'patient_name', 'patient_phone', 'patient_address'].some(k => patient[k])) openRx(true);
    if (patient?.diagnosis) openNotes(true);

    pays = Array.isArray(h.payments) && h.payments.length
      ? h.payments.map(p => ({
          method: String(p.method || 'cash').toLowerCase(),
          amount: p.amount == null ? '' : String(p.amount)
        }))
      : [{ method: 'cash', amount: '' }];
    payMode = pays.length > 1 ? 'split' : (pays[0]?.method || 'cash');

    if (h.customer_id) {
      const { data: c } = await sb.from('customers')
        .select('id,name,phone,consent,credit_limit,active')
        .eq('branch_id', prof.branch_id)
        .eq('id', h.customer_id)
        .single();
      await setCust(c?.active ? c : null);
    } else {
      await setCust(null);
    }

    await sb.from('held_bills').delete().eq('id', h.id).eq('branch_id', prof.branch_id);
    refreshHeldCount();
    $('hd').close();
    renderCart();

    note(dropped.length
      ? `Resumed with current FEFO stock. Needs attention: ${dropped.join(', ')}`
      : 'Bill resumed. Batches re-allocated from current stock (FEFO).', dropped.length > 0);
  };

  $('hd').showModal();
};

// ---- quick actions
let lastInvoiceId = null;
async function lastBillId() {
  if (lastInvoiceId) return lastInvoiceId;
  const { data, error } = await sb.from('sales_invoices').select('id').eq('branch_id', prof.branch_id).eq('created_by', prof.user_id || prof.id).order('created_at', { ascending: false }).limit(1);
  if (error) { note(friendly(error), true); return null; }
  return data?.[0]?.id || null;
}
async function changeLastPayment() {
  const id = await lastBillId();
  if (!id) return note('You have not generated any bill yet. For an older bill use Bill History → ⋯ → Change payment.', true);
  openPaymentChange(sb, id, { onSaved: x => note(x.changed ? `${x.invoice_no}: payment changed to ${x.text}.` : `${x.invoice_no}: payment not changed.`) });
}
async function printLastBill() {
  let id = lastInvoiceId;
  if (!id) {
    const { data, error } = await sb.from('sales_invoices').select('id').eq('branch_id', prof.branch_id).eq('created_by', prof.user_id || prof.id).order('created_at', { ascending: false }).limit(1);
    if (error) return note(friendly(error), true);
    id = data?.[0]?.id;
  }
  if (!id) return note('You have not generated any bill yet.', true);
  note('Opening your last bill…');
  if (await openInvoice(id)) note('Last bill opened — choose Thermal or A4 and press Print.');
}

async function openBrowse() {
  $('browseQ').value = '';
  $('browseDlg').showModal();
  $('browseQ').focus();
  await loadBrowse('');
}
let browseT, browseSeq = 0;
async function loadBrowse(term) {
  const my = ++browseSeq;
  $('browseList').innerHTML = '<p class="pos-muted">Loading…</p>';
  const s = safeQ(term);
  let q = sb.from('medicines').select('id,name,strength,brand,mrp,tax_rate,shelf_location,need_doctor_sheet,dosage_form').eq('branch_id', prof.branch_id).eq('active', true);
  if (s) q = q.or(`name.ilike.%${s}%,brand.ilike.%${s}%`);
  const { data, error } = await q.order('name').limit(60);
  if (my !== browseSeq) return;
  if (error) { $('browseList').innerHTML = `<p class="pos-muted">${esc(friendly(error))}</p>`; return; }
  const meds = data || [];
  const stock = new Map();
  if (meds.length) {
    const { data: bs } = await sb.from('medicine_batches').select('medicine_id,qty').eq('branch_id', prof.branch_id).in('medicine_id', meds.map(m => m.id))
      .eq('quarantined', false).eq('stock_status', 'active').gt('qty', 0).gt('expiry', cfg.today);
    (bs || []).forEach(b => stock.set(b.medicine_id, (stock.get(b.medicine_id) || 0) + Number(b.qty || 0)));
  }
  if (my !== browseSeq) return;
  $('browseList').innerHTML = meds.map(m => {
    const st = stock.get(m.id) || 0;
    return `<button type="button" class="pos-browse-item" data-bm='${esc(JSON.stringify(m))}' ${st > 0 ? '' : 'disabled'}>${pillThumb(m.name)}<span><b>${esc(m.name)} ${esc(m.strength || '')}</b><small>MRP ${inr(m.mrp)} · ${st > 0 ? `${fmtQty(st)} in stock` : 'No eligible stock'}${m.shelf_location ? ` · Shelf ${esc(m.shelf_location)}` : ''}</small></span>${st > 0 ? `<i>${I.plus}</i>` : ''}</button>`;
  }).join('') || '<p class="pos-muted">No medicines found.</p>';
}
$('browseQ').oninput = () => { clearTimeout(browseT); browseT = setTimeout(() => loadBrowse($('browseQ').value), 220); };
$('browseClose').onclick = () => $('browseDlg').close();
$('browseList').onclick = async e => {
  const b = e.target.closest('[data-bm]');
  if (!b || b.disabled) return;
  const m = JSON.parse(b.dataset.bm);
  b.classList.add('added');
  await addMedicine(m, 1, { silent: true });
  note(`${m.name} added to the bill.`);
};

document.querySelector('.pos-qa').onclick = e => {
  const b = e.target.closest('[data-qa]');
  if (!b) return;
  const act = b.dataset.qa;
  if (act === 'browse') openBrowse();
  else if (act === 'offer') openDiscount();
  else if (act === 'assistant') $('aiDlg').showModal();
  else if (act === 'keys') $('keysDlg').showModal();
  else if (act === 'last') printLastBill();
  else if (act === 'paylast') changeLastPayment();
  else if (act === 'allbills') openAllBills(sb, prof);
  else if (act === 'dayclose') openDayClose(sb, prof);
  else if (act === 'request') openMedicineRequest({});
  else if (act === 'clear') clearCart();
};

// ---- billing settings (branch limits; admins can change them)
$('settingsBtn').onclick = async () => {
  const { data: row } = await sb.from('billing_settings').select('max_discount_pct,reservation_minutes,near_expiry_days,updated_at').eq('branch_id', prof.branch_id).maybeSingle();
  const v = row || { max_discount_pct: cfg.max_discount_pct, reservation_minutes: cfg.reservation_minutes, near_expiry_days: cfg.near_expiry_days };
  const yes = b => `<span class="pos-perm-pill ${b ? 'on' : ''}">${b ? 'Allowed' : 'Not allowed'}</span>`;
  $('setBody').innerHTML = `<h3>Billing settings</h3>
    <p class="pos-muted">These limits apply to every bill in this branch and are enforced by the server.</p>
    <form id="setForm" class="pos-set-grid">
      <div class="pos-field"><label for="setDisc">Maximum discount %</label><input id="setDisc" type="number" min="0" max="100" step="0.5" value="${Number(v.max_discount_pct)}" ${isAdmin ? '' : 'disabled'}></div>
      <div class="pos-field"><label for="setRes">Stock reservation (minutes)</label><input id="setRes" type="number" min="1" max="240" step="1" value="${Number(v.reservation_minutes)}" ${isAdmin ? '' : 'disabled'}></div>
      <div class="pos-field"><label for="setNear">Near-expiry warning (days)</label><input id="setNear" type="number" min="0" max="730" step="1" value="${Number(v.near_expiry_days)}" ${isAdmin ? '' : 'disabled'}></div>
    </form>
    <h4>Your editing permissions</h4>
    <div class="pos-perm-list"><span>Discount ${yes(perm.discount)}</span><span>GST rate ${yes(perm.gst_edit)}</span><span>MRP ${yes(perm.mrp_edit)}</span><span>Batch override ${yes(perm.batch_override)}</span></div>
    <p class="pos-muted">${isAdmin ? 'Staff permissions are managed under Staff → Permissions.' : 'Only an administrator can change these settings.'}</p>
    <p class="pos-form-msg" id="setMsg"></p>
    <div class="pos-dialog-foot"><button type="button" class="pos-btn" id="setClose">Close</button>${isAdmin ? '<button type="button" class="pos-btn pos-btn-solid" id="setSave">Save settings</button>' : ''}</div>`;
  $('setClose').onclick = () => $('setDlg').close();
  if (isAdmin) $('setSave').onclick = async () => {
    const vals = { max_discount_pct: Number($('setDisc').value), reservation_minutes: Math.round(Number($('setRes').value)), near_expiry_days: Math.round(Number($('setNear').value)) };
    if (!(vals.max_discount_pct >= 0 && vals.max_discount_pct <= 100)) return ($('setMsg').textContent = 'Maximum discount must be between 0 and 100%.');
    if (!(vals.reservation_minutes >= 1 && vals.reservation_minutes <= 240)) return ($('setMsg').textContent = 'Reservation must be 1 to 240 minutes.');
    if (!(vals.near_expiry_days >= 0 && vals.near_expiry_days <= 730)) return ($('setMsg').textContent = 'Near-expiry warning must be 0 to 730 days.');
    $('setSave').disabled = true;
    const payload = { ...vals, updated_at: new Date().toISOString(), updated_by: prof.user_id || prof.id };
    const res = row
      ? await sb.from('billing_settings').update(payload).eq('branch_id', prof.branch_id)
      : await sb.from('billing_settings').insert({ branch_id: prof.branch_id, ...payload });
    $('setSave').disabled = false;
    if (res.error) return ($('setMsg').textContent = friendly(res.error));
    sb.rpc('billing_log_event', { p_cart: cartToken, p_action: 'billing_settings_changed', p_before: row || null, p_after: vals }).then(() => {});
    await loadConfig();
    Object.assign(perm, cfg.permissions);
    $('setMsg').textContent = 'Settings saved.';
    renderCart();
    note('Billing settings saved.');
  };
  $('setDlg').showModal();
};

// ---- notification bell (page-level alerts)
function refreshNotifications() {
  const items = [];
  if (!shopIsOpen) items.push({ tone: 'warn', title: 'Shop is marked Closed', detail: 'Tap the Shop switch on Billing to open it', href: 'billing.html' });
  if (heldN) items.push({ tone: 'info', title: `${heldN} held bill(s) waiting`, detail: 'Open Hold Bills to resume', href: 'billing.html' });
  if (deliveryState === 'offline') items.push({ tone: 'info', title: 'No delivery person available', detail: 'All delivery staff are offline', href: can(prof.role, 'delivery') ? 'delivery.html' : 'billing.html' });
  setNotifications(items);
}

// ============================================================================
// AI assistant — suggestions only. It reads deterministic results and calls
// validated server functions; every change it proposes is applied through the
// same code paths (and server checks) as a manual edit, after the user clicks.
// ============================================================================
function assistantContext() {
  const bill = computeBill();
  const snapshot = groups.map(g => {
    const rows = (g.alloc?.rows || []).map(r => {
      const v = rowValues(g, r);
      return {
        batch_no: r.batch_no, expiry: r.expiry, qty: v.qty, mrp: v.mrp, discountPct: v.discountPct, gstPct: v.gstPct,
        defaultMrp: v.defaultMrp, defaultGstPct: v.defaultGstPct, priceIncludesTax: v.includes,
        daysToExpiry: r.days_to_expiry, total: v.calc?.total ?? null, gst: v.calc?.gst ?? null, discount: v.calc?.discount ?? null
      };
    });
    return {
      medicine_id: g.medicine_id, name: g.name, requestedQty: g.requestedQty,
      shortage: Number(g.alloc?.shortage || 0), available: Number(g.alloc?.available_total || 0),
      manual: !!g.alloc?.manual, rows, excluded: g.alloc?.excluded || null
    };
  });
  return {
    cart_token: cartToken,
    permissions: perm,
    limits: { max_discount_pct: cfg.max_discount_pct, gst_rates: cfg.gst_rates, near_expiry_days: cfg.near_expiry_days },
    groups: snapshot,
    summary: bill,
    anomalies: detectAnomalies(snapshot, { maxDiscountPct: cfg.max_discount_pct, nearExpiryDays: cfg.near_expiry_days })
  };
}

async function applyAssistantAction(a) {
  const qty = Math.floor(Number(a.quantity));
  switch (a.type) {
    case 'add_medicine': {
      if (!(qty >= 1)) throw new Error('Quantity must be greater than zero.');
      const med = await medicineById(a.medicine_id);
      await addMedicine(med, qty, { silent: true });
      break;
    }
    case 'set_quantity': {
      const g = findGroup(String(a.medicine_id));
      if (!g) throw new Error('That medicine is not on the bill.');
      if (!(qty >= 1)) throw new Error('Quantity must be greater than zero.');
      g.requestedQty = qty;
      await allocate(g);
      break;
    }
    case 'set_discount': {
      if (!perm.discount) throw new Error('You do not have permission to change discounts.');
      const g = findGroup(String(a.medicine_id));
      if (!g) throw new Error('That medicine is not on the bill.');
      const d = Number(a.discount_pct);
      if (!(d >= 0 && d <= cfg.max_discount_pct)) throw new Error(`Discount must be between 0% and ${cfg.max_discount_pct}%.`);
      const before = g.discountPct;
      g.discountPct = d;
      for (const [, e] of g.edits) delete e.discountPct;
      renderCart();
      auditEdit('discountPct', g, '(all batches)', before, d);
      break;
    }
    case 'remove_medicine':
      await removeGroup(String(a.medicine_id));
      break;
    default:
      throw new Error('Unsupported suggestion.');
  }
  sb.rpc('billing_log_event', { p_cart: cartToken, p_action: 'billing_ai_suggestion_applied', p_before: null, p_after: a }).then(() => {});
}


mountAssistant({
  container: $('assistant'),
  getContext: assistantContext,
  applyAction: applyAssistantAction,
  onApplied: msg => note(msg)
});

// ---- v96 · MRP Search: every medicine with that MRP (strip / pack MRP or unit MRP)
let mrpRows = [];
const normQ = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function openMrpSearch() {
  const d = $('mrpDlg');
  if (!d.open) d.showModal();
  $('mrpVal').focus(); $('mrpVal').select();
}
function drawMrp() {
  const words = String($('mrpQ').value || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const list = mrpRows.filter(m => {
    if (!words.length) return true;
    const hay = normQ(`${m.name} ${m.strength || ''} ${m.brand || ''} ${m.generic_name || ''} ${(m.batches || []).map(b => b.batch_no).join(' ')}`);
    return words.every(w => hay.includes(w));
  });
  const x = num($('mrpVal').value);
  $('mrpNote').textContent = mrpRows.length
    ? `${list.length} of ${mrpRows.length} medicine(s) with MRP ${inr(x)}${list.length < mrpRows.length ? ' (filtered)' : ''}. Press “Add to Billing” to put one in the bill.`
    : 'Type the MRP printed on the strip / pack or the MRP of one unit. Every medicine with that MRP is listed.';
  if (!mrpRows.length && $('mrpList').dataset.done !== '1') { $('mrpList').innerHTML = ''; return; }
  $('mrpList').innerHTML = list.length ? `<table class="pos-mrp-table"><colgroup><col class="w-med"><col class="w-match"><col class="w-bt"><col class="w-st"><col class="w-add"></colgroup>
    <thead><tr><th>Medicine</th><th>MRP</th><th>Batches with this MRP</th><th class="c-r">Stock</th><th></th></tr></thead><tbody>
    ${list.map(m => {
      const mb = (m.batches || []).filter(b => b.match);
      const matchTxt = m.match === 'pack' && mb[0] ? `${inr(mb[0].pack_mrp)} / pack of ${+mb[0].pack}<small>${inr(mb[0].mrp)} per unit</small>`
        : m.match === 'unit' && mb[0] ? `${inr(mb[0].mrp)} per unit${+mb[0].pack > 1 ? `<small>${inr(mb[0].pack_mrp)} / pack of ${+mb[0].pack}</small>` : ''}`
        : `${inr(m.mrp)}<small>Medicine MRP</small>`;
      const out = !(num(m.stock) > 0);
      return `<tr class="${out ? 'is-out' : ''}">
        <td class="c-med"><b>${esc(m.name)}${m.strength ? ` ${esc(m.strength)}` : ''}</b><small>${esc([[m.brand, m.generic_name].filter(Boolean).join(' · ') || m.dosage_form || '', m.shelf_location ? `Shelf ${m.shelf_location}` : ''].filter(Boolean).join(' · '))}</small></td>
        <td class="c-match">${matchTxt}</td>
        <td class="c-bt">${mb.length ? mb.map(b => `<span class="pos-mrp-batch">${esc(b.batch_no)} · ${esc(dateShort(b.expiry))} · ${+b.qty}</span>`).join('') : '<span class="pos-muted">—</span>'}</td>
        <td class="c-r c-st">${out ? '<span class="pos-out">No stock</span>' : `<b>${+num(m.stock)}</b>`}</td>
        <td class="c-add"><button type="button" class="pos-btn ${out ? '' : 'pos-btn-solid'} pos-btn-sm" data-mrpadd="${esc(m.id)}" ${out ? 'disabled title="No sellable stock"' : ''}>${I.plus}<span>Add to Billing</span></button></td>
      </tr>`;
    }).join('')}</tbody></table>`
    : `<p class="pos-mrp-empty">${mrpRows.length ? 'No medicine in this list matches the search.' : `No medicine has MRP ${inr(x)}.`}</p>`;
}
$('mrpForm').onsubmit = async e => {
  e.preventDefault();
  const x = num($('mrpVal').value);
  if (!(x > 0)) { $('mrpVal').focus(); return; }
  $('mrpGo').disabled = true; $('mrpList').innerHTML = '<p class="pos-mrp-empty">Searching…</p>';
  const { data, error } = await sb.rpc('billing_mrp_search', { p_mrp: x, p_limit: 300 });
  $('mrpGo').disabled = false;
  if (error) {
    mrpRows = [];
    $('mrpList').innerHTML = `<p class="pos-mrp-empty bad">${esc(/billing_mrp_search|schema cache|does not exist/i.test(error.message || '') ? 'MRP Search needs database migration 0051_mrp_search_purchase_history_stock_bulk.sql. Ask the admin to run it in Supabase.' : friendly(error))}</p>`;
    return;
  }
  mrpRows = data || [];
  $('mrpList').dataset.done = '1';
  $('mrpQ').disabled = !mrpRows.length;
  drawMrp();
  if (mrpRows.length > 1) $('mrpQ').focus();
  else $('mrpList').querySelector('[data-mrpadd]:not([disabled])')?.focus();
};
$('mrpQ').addEventListener('input', drawMrp);
$('mrpQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('mrpList').querySelector('[data-mrpadd]:not([disabled])')?.click(); } });
$('mrpList').onclick = e => {
  const b = e.target.closest('[data-mrpadd]'); if (!b) return;
  const m = mrpRows.find(x => String(x.id) === b.dataset.mrpadd); if (!m) return;
  $('mrpDlg').close();
  addMedicine(m);
  note(`${m.name} added from MRP Search.`);
};
const closeMrp = () => $('mrpDlg').close();
$('mrpClose').onclick = closeMrp; $('mrpClose2').onclick = closeMrp;
$('mrpDlg').addEventListener('close', () => { if (!groups.length || document.activeElement === document.body || document.activeElement === $('mrpSearch')) setTimeout(() => { if (document.activeElement === document.body || document.activeElement === $('mrpSearch')) focusEntry(); }, 0); });
$('mrpSearch').onclick = openMrpSearch;

// ---- v96 · Purchase details of a billing row (👁): every purchase / initial-stock entry, the billed batch first
const pct1 = n => `${(Math.round(n * 10) / 10).toFixed(1)}%`;
async function openPurchaseHistory(g) {
  if (!g) return;
  const batch = g.alloc?.rows?.[0]?.batch_id || null;
  $('histTitle').textContent = `${g.name}${g.strength ? ` ${g.strength}` : ''} · medicine & purchase details`;
  $('histBody').innerHTML = '<p class="pos-mrp-empty">Loading…</p>';
  if (!$('histDlg').open) $('histDlg').showModal();
  // v98: the medicine itself first (photo, name, brand, prices, stock, batches), then every purchase entry
  const [card, { data, error }] = await Promise.all([
    fetchMedicineCard(sb, prof.branch_id, g.medicine_id, { today: cfg.today }).catch(err => ({ error: err })),
    sb.rpc('billing_purchase_history', { p_medicine: g.medicine_id, p_batch: batch })
  ]);
  const billedRows = (g.alloc?.rows || []).map(r => `${esc(r.batch_no || '')} × ${fmtQty(r.qty)}`).join(', ');
  const cardHtml = `<section class="pos-hist-card">${medicineCardHTML(card, { compact: true, currentBatch: batch, extraTiles: [['In this bill', `${fmtQty(g.requestedQty)}${billedRows ? ` <small style="font-weight:500;font-size:11px">(${billedRows})</small>` : ''}`]] })}</section>
    <h4 class="pos-hist-h">Purchase details</h4>`;
  if (error) {
    $('histBody').innerHTML = cardHtml + `<p class="pos-mrp-empty bad">${esc(/billing_purchase_history|schema cache|does not exist/i.test(error.message || '') ? 'Purchase details need database migration 0051_mrp_search_purchase_history_stock_bulk.sql. Ask the admin to run it in Supabase.' : friendly(error))}</p>`;
    return;
  }
  const adm = !!data.admin, list = data.entries || [];
  const calc = e => {
    const cost = num(e.cost_unit), gst = num(e.gst) || 0, mrpU = num(e.mrp_unit);
    const costG = Number.isFinite(cost) ? cost * (1 + gst / 100) : NaN;
    const margin = Number.isFinite(costG) && mrpU > 0 ? (mrpU - costG) / mrpU * 100 : NaN;
    return { cost, costG, mrpU, margin };
  };
  const latest = list.find(e => e.current) || list[0];
  const lc = latest ? calc(latest) : null;
  const top = `<div class="pos-hist-top">
    <span><small>Stock now</small><b>${+num(data.medicine.stock)} units</b></span>
    <span><small>MRP per unit${latest?.current ? ' (billed batch)' : ''}</small><b>${latest ? inr(lc.mrpU) : inr(data.medicine.mrp)}</b></span>
    ${adm && lc && Number.isFinite(lc.costG) ? `<span><small>Cost per unit incl. GST</small><b>${inr(lc.costG)}</b></span>
      <span class="${lc.margin < 0 ? 'bad' : 'good'}"><small>Margin = highest discount without loss</small><b>${pct1(lc.margin)} · ${inr(lc.mrpU - lc.costG)}/unit</b></span>` : ''}
    <span><small>Entries</small><b>${list.length}</b></span>
  </div>`;
  const rowHtml = (e, i) => {
    const c = calc(e);
    const billLink = e.kind === 'purchase' ? `purchases.html?id=${encodeURIComponent(e.ref_id)}` : 'inventory.html?view=opening';
    return `<tr class="${e.current ? 'is-current' : ''}${e.cancelled ? ' is-cancelled' : ''}">
      <td class="c-n">${i + 1}</td>
      <td class="c-bill"><b>${esc(e.distributor || (e.kind === 'opening' ? '—' : 'Unknown distributor'))}</b>
        <small>${e.kind === 'purchase' ? `Bill ${esc(e.bill_no || '—')}${e.purchase_no != null ? ` · PO No. ${esc(e.purchase_no)}` : ''}` : 'Initial stock'}${e.cancelled ? ' · <b class="bad">Cancelled</b>' : ''}</small>
        <small>${esc(dateShort2(e.bill_date))}${e.row_no ? ` · Row ${esc(e.row_no)}` : ''}</small></td>
      <td class="c-batch"><b>${esc(e.batch_no || '—')}</b>${e.current ? '<em class="pos-in-bill">In this bill</em>' : ''}<small>Exp ${esc(dateShort(e.expiry))}</small><small>Stock now ${e.stock_now == null ? '—' : +num(e.stock_now)}</small></td>
      <td class="c-r c-qty">${e.kind === 'purchase' ? `<b>${+num(e.qty_packs)}</b> × ${+num(e.pack)}${num(e.free_packs) > 0 ? `<small>+ ${+num(e.free_packs)} free</small>` : ''}` : `<b>${+num(e.units)}</b>`}<small>${+num(e.units)} units</small></td>
      ${adm ? `<td class="c-r c-rate">${e.rate == null ? '—' : `${inr(e.rate)}<small>per pack</small>`}${num(e.disc_amt) > 0 ? `<small class="good">Disc ${inr(e.disc_amt)} (${pct1(num(e.disc_pct))})</small>` : e.kind === 'purchase' ? '<small>No discount</small>' : ''}</td>` : ''}
      <td class="c-r c-gst">${e.gst == null ? '—' : `${+num(e.gst)}%`}</td>
      ${adm ? `<td class="c-r c-cost">${Number.isFinite(c.cost) ? `<b>${inr(c.cost)}</b><small>+GST ${inr(c.costG)}</small>` : '—'}</td>` : ''}
      <td class="c-r c-mrp"><b>${Number.isFinite(c.mrpU) ? inr(c.mrpU) : '—'}</b>${num(e.mrp_pack) > 0 && num(e.pack) > 1 ? `<small>${inr(e.mrp_pack)} / pack</small>` : ''}</td>
      ${adm ? `<td class="c-r c-margin ${c.margin < 0 ? 'bad' : ''}">${Number.isFinite(c.margin) ? `<b>${pct1(c.margin)}</b><small>${inr(c.mrpU - c.costG)}/unit</small>` : '—'}</td>
      <td class="c-open"><a class="pos-btn pos-btn-sm" href="${billLink}" target="_blank" rel="noopener" title="${e.kind === 'purchase' ? 'Open this purchase bill' : 'Open the initial stock'}">${I.ext}<span>Open</span></a></td>` : ''}
    </tr>`;
  };
  $('histBody').innerHTML = cardHtml + top + (list.length ? `<div class="pos-hist-wrap"><table class="pos-hist-table${adm ? '' : ' is-staff'}">
    <colgroup><col class="w-n"><col class="w-bill"><col class="w-batch"><col class="w-qty">${adm ? '<col class="w-rate">' : ''}<col class="w-gst">${adm ? '<col class="w-cost">' : ''}<col class="w-mrp">${adm ? '<col class="w-margin"><col class="w-open">' : ''}</colgroup>
    <thead><tr><th>#</th><th>Distributor · Bill · Date · Row</th><th>Batch</th><th class="c-r">Qty</th>${adm ? '<th class="c-r">Rate · Discount</th>' : ''}<th class="c-r">GST</th>${adm ? '<th class="c-r">Cost / unit</th>' : ''}<th class="c-r">MRP / unit</th>${adm ? '<th class="c-r" title="(MRP − cost incl. GST) ÷ MRP: the highest discount that still covers the cost">Margin</th><th></th>' : ''}</tr></thead>
    <tbody>${list.map(rowHtml).join('')}</tbody></table></div>
    <p class="pos-muted pos-hist-foot">${adm ? 'Cost per unit = line amount after the line discount ÷ all units received (free units included); “+GST” adds the purchase GST. Margin = (MRP − cost incl. GST) ÷ MRP — a discount up to this % still covers the cost.' : 'Purchase rates, discounts, costs and margins are shown to the admin only.'}</p>`
    : '<p class="pos-mrp-empty">No purchase or initial-stock entry found for this medicine.</p>');
}
const dateShort2 = v => { const s = String(v || '').slice(0, 10); const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : (s || '—'); };

// ---- in-page question box (v95). Browser prompt()/confirm() can be switched off by the browser
// ("prevent this page from creating additional dialogs") — then Save as Hold silently did nothing.
function ask({ title, text = '', input = null, ok = 'OK', cancel = 'Cancel', danger = false }) {
  return new Promise(resolve => {
    const d = $('askDlg');
    d.innerHTML = `<form class="pos-ask"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}
      ${input ? `<label class="pos-field"><span>${esc(input.label)}</span><input id="askIn" maxlength="${input.max || 120}" placeholder="${esc(input.placeholder || '')}" value="${esc(input.value || '')}" autocomplete="off"></label>` : ''}
      <div class="pos-dialog-foot"><button type="button" class="pos-btn" id="askNo">${esc(cancel)}</button><button type="submit" class="pos-btn ${danger ? 'pos-btn-red' : 'pos-btn-solid'}" id="askYes">${esc(ok)}</button></div></form>`;
    let done = false;
    const fin = v => { if (done) return; done = true; if (d.open) d.close(); resolve(v); };
    d.querySelector('form').onsubmit = e => { e.preventDefault(); fin(input ? $('askIn').value : true); };
    $('askNo').onclick = () => fin(input ? null : false);
    d.oncancel = e => { e.preventDefault(); fin(input ? null : false); };
    d.addEventListener('close', () => fin(input ? null : false), { once: true });
    d.showModal();
    (input ? $('askIn') : $('askYes')).focus();
  });
}

// ---- v93: one discount % for every item
$('allDiscApply').onclick = () => {
  if (!perm.discount) return note('You do not have permission to apply discounts.', true);
  const raw = $('allDisc').value.trim();
  const v = num(raw);
  if (!groups.length) return note('Add medicines first.', true);
  if (!(v >= 0 && v <= 100)) { $('allDisc').classList.add('invalid'); return note('Enter a discount between 0 and 100%.', true); }
  $('allDisc').classList.remove('invalid');
  const over = [];
  for (const g of groups) {
    const def = Number(g.alloc?.rows?.[0]?.default_discount_pct || 0);
    if (v > Math.max(Number(cfg.max_discount_pct) || 0, def)) { over.push(g.name); continue; }
    const prev = g.discountPct;
    g.discountPct = v;
    for (const [, e2] of g.edits) delete e2.discountPct;
    if (prev !== v) auditEdit('discountPct', g, '(all items)', prev, v);
  }
  renderCart();
  note(over.length ? `${v}% applied. Not applied to ${over.join(', ')}: more than the allowed ${cfg.max_discount_pct}%.` : `${v}% discount applied to all ${groups.length} item(s).`, !!over.length);
};
$('allDisc').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('allDiscApply').click(); } });

// ---- info note (FEFO + permissions)
$('permBtn').onclick = () => {
  const open = $('permNote').hidden;
  $('permNote').hidden = !open;
  $('permBtn').setAttribute('aria-expanded', String(open));
};
document.addEventListener('click', e => { if (!$('permNote').hidden && !e.target.closest('#permBtn,#permNote')) { $('permNote').hidden = true; $('permBtn').setAttribute('aria-expanded', 'false'); } });

// ---- message toast: click to close
$('msg').addEventListener('click', () => $('msg').classList.remove('show'));

// ---- clock
const clockFmt = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const tick = () => { $('posClock').textContent = clockFmt.format(new Date()); };
tick(); setInterval(tick, 15000);

// ---- keyboard shortcuts
const anyDialogOpen = () => !!document.querySelector('dialog[open]');
document.addEventListener('keydown', e => {
  if (e.defaultPrevented) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
  if (anyDialogOpen()) return;
  const go = fn => { e.preventDefault(); fn(); };
  if (e.key === 'F2') return go(() => { $('q').focus(); $('q').select(); });
  if (e.key === 'F4') return go(() => { $('custInput').focus(); $('custInput').select(); });
  if (e.key === 'F7') return go(openDiscount);
  if (e.key === 'F6') return go(openMrpSearch);
  if (e.key === 'F8') return go(() => $('hold').click());
  if (e.key === 'F9' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return go(() => { if (!$('pay').disabled) $('pay').click(); });
  if (e.key === '?' && !typing) return go(() => $('keysDlg').showModal());
  if (e.key === 'Escape' && !typing) return go(focusEntry);   // back to the typing row
});

// ---- v98 shortcuts (also listed under F1 / ?): Ctrl + P = save the bill and print it
async function flushPending() {
  const a = document.activeElement;
  if (a && a !== document.body && a.matches?.('input, select, textarea')) a.blur();   // a typed qty / amount is applied first
  for (const [k, tm] of [...qtyTimers]) { clearTimeout(tm); qtyTimers.delete(k); const g = findGroup(k); if (g) allocate(g); }
  for (let i = 0; i < 80 && groups.some(g => g.pending); i++) await new Promise(r => setTimeout(r, 100));
}
let printBusy = false;
async function savePrint() {
  const inv = [...document.querySelectorAll('dialog[open]')].reverse().find(d => d.querySelector('#pr'));
  if (inv) { inv.querySelector('#pr').click(); return; }                 // the bill is on screen: print it
  if (anyDialogOpen() || printBusy) return;
  if (!groups.length) {
    if (lastInvoiceId) { note('No items in the bill — printing the last bill again.'); await openInvoice(lastInvoiceId, '', { autoPrint: true }); }
    else { note('Add medicines first, then press Ctrl + P to save and print the bill.', true); focusEntry(); }
    return;
  }
  printBusy = true;
  try { await flushPending(); if ($('pay').disabled) return; await generateBill({ print: true }); }
  finally { printBusy = false; }
}
const payKey = m => () => { if (!anyDialogOpen()) setPayMode(m); };
registerShortcuts([
  { keys: 'Ctrl+P', label: 'Save the bill and print it (prints the open bill again if one is shown)', run: savePrint, inInputs: true },
  { keys: 'Ctrl+F', label: 'Go to the medicine search (name, brand, batch, barcode)', run: () => { if (!anyDialogOpen()) { $('q').focus(); $('q').select(); } }, inInputs: true },
  { keys: 'Alt+1', label: 'Pay by Cash', run: payKey('cash'), inInputs: true },
  { keys: 'Alt+2', label: 'Pay by UPI', run: payKey('upi'), inInputs: true },
  { keys: 'Alt+3', label: 'Pay by Card', run: payKey('card'), inInputs: true },
  { keys: 'Alt+4', label: 'Credit (customer pays later)', run: payKey('credit'), inInputs: true },
  { keys: 'Alt+5', label: 'Split payment', run: payKey('split'), inInputs: true },
  { keys: 'F3', label: 'Medicine & purchase details of the last item', run: () => { if (!anyDialogOpen() && groups.length) openPurchaseHistory(groups[groups.length - 1]); }, inInputs: true },
  { keys: 'F10', label: 'Held bills', run: () => { if (!anyDialogOpen()) $('held').click(); }, inInputs: true },
  { keys: 'Ctrl+B', label: 'All bills of the day (print / PDF)', run: () => { if (!anyDialogOpen()) openAllBills(sb, prof); }, inInputs: true },
  { keys: 'Ctrl+Delete', label: 'Clear the bill', run: async () => { if (anyDialogOpen() || !groups.length) return; if (await ask({ title: 'Clear the bill?', text: `${groups.length} item(s) will be removed and their stock released.`, ok: 'Clear bill', danger: true })) clearCart(); }, inInputs: true }
]);
setShortcutHelp('Billing', [['F2', 'Medicine search'], ['F4', 'Customer'], ['F6', 'MRP Search'], ['F7', 'Bill discount'], ['F8', 'Save as hold'], ['F9 / Ctrl+Enter', 'Generate bill'], ['Esc', 'Back to the typing row']]);

renderCust();
renderRxFile();
renderPays();
renderCart();
refreshHeldCount();
// v100.7: stock, prices, held bills, shop status and delivery staff update quietly when anything changes (the cart is never touched)
registerLive(() => { catalog.syncSoon(); refreshHeldCount(); loadShopStatus(); refreshDeliveryPresence(); });
// ?customer=<id> (from the Customers page) starts the bill for that customer.
const startCustomer = new URLSearchParams(location.search).get('customer');
if (startCustomer) {
  const { data: sc } = await sb.from('customers').select('id,name,phone,consent,credit_limit,active').eq('branch_id', prof.branch_id).eq('id', startCustomer).maybeSingle();
  if (sc?.active) { await setCust(sc); note(`Billing ${sc.name}.`); }
}
$('allBillsBtn').onclick = () => openAllBills(sb, prof);
$('dayCloseBtn').onclick = () => openDayClose(sb, prof);
// Medicine request (Notes): pre-filled with the medicine and the customer on the bill.
async function openMedicineRequest(m = {}) {
  let team = [];
  try { const { data } = await sb.rpc('notes_team'); team = data || []; } catch { /* optional */ }
  openNoteForm(sb, {
    team,
    seed: { kind: 'request', medicine_id: m.id || null, medicine_name: m.name || '', due_date: ndAdd(ndToday(), 2),
            customer_id: cust?.id || null, customer_name: cust?.name || '', customer_phone: cust?.phone || '' },
    onSaved: () => note('Medicine request saved in Notes. The team will see it until it is collected.')
  });
}

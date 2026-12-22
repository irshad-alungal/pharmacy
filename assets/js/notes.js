// Notes — the team's shared notebook (Admin and all staff). Migration 0040.
//   Medicine requests: a customer asks for a medicine that is out of stock → Requested → Ordered → Arrived
//   (tell the customer on WhatsApp) → Collected. "In stock now" appears as soon as a purchase brings it in.
//   Reminders (with a due date) and quick Notes (can be pinned).
// Board grouped by due date: Pinned · Overdue · Today · Tomorrow · This week · Later · No due date.
// Shortage list: open requests grouped by medicine, printable for ordering.
import { sb } from './supabase-client.js?v=100.7.0';
import { mountShell } from './navigation.js?v=100.7.0';
import { esc } from './utils.js?v=100.7.0';
import { searchBox, mountGlobalSearch } from './global-search.js?v=100.7.0';
import { refreshNotesBadge, setNotifications } from './brand-shell.js?v=100.7.0';
import { openNoteForm, KIND, todayIST, addDays, noteError } from './note-form.js?v=100.7.0';
import { PRINT_CSS, printDoc } from './invoice.js?v=100.7.0';
import { fmtDateWith, cachedSettings } from './app-settings.js?v=100.7.0';
import { registerLive } from './live-updates.js?v=100.7.0';

const prof = await mountShell('notes', 'Notes', { layout: 'brand' });
const $ = id => document.getElementById(id);
if (!prof?.branch_id) { $('view').innerHTML = '<p class="notice">Your profile has no assigned branch.</p>'; throw new Error('Missing branch'); }
document.getElementById('ppSearchSlot').innerHTML = searchBox('ppSearch');
mountGlobalSearch({ sb, prof });

const isAdmin = ['super_admin', 'admin'].includes(String(prof.role || '').toLowerCase());
const SV = (p, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${p}</svg>`;
const I = {
  note: SV('<path d="M5 3h10l4 4v14H5Z"/><path d="M15 3v4h4"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/>'),
  plus: SV('<path d="M12 5v14M5 12h14"/>'),
  pill: SV('<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>'),
  bell: SV('<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>'),
  clock: SV('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  alert: SV('<path d="M12 3 2 20h20Z"/><path d="M12 10v4M12 17h.01"/>'),
  check: SV('<path d="m5 12 4.5 4.5L19 7"/>'),
  box: SV('<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>'),
  print: SV('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>'),
  pin: SV('<path d="M9 3h6l-1 6 4 4H6l4-4Z"/><path d="M12 13v8"/>'),
  dots: SV('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  user: SV('<circle cx="12" cy="8" r="4"/><path d="M4.5 21c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>'),
  phone: SV('<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/>'),
  wa: SV('<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.1A8.5 8.5 0 1 1 21 11.5Z"/>'),
  search: SV('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  cal: SV('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'),
  truck: SV('<path d="M2 6h11v10H2z"/><path d="M13 9h4.5l3.5 3.5V16h-8"/><circle cx="6" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>')
};
const STEP = { open: 'Requested', ordered: 'Ordered', arrived: 'Arrived', done: 'Done', cancelled: 'Cancelled' };
const PRI = { urgent: 'Urgent', high: 'High' };
const S = { kind: '', status: 'active', mine: false, q: '', list: [], team: [] };
const t0 = todayIST();
const dayLabel = iso => fmtDateWith(iso, cachedSettings().general.date_format);
const ago = ts => {
  const m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`; const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); return d < 30 ? `${d} day${d > 1 ? 's' : ''} ago` : dayLabel(String(ts).slice(0, 10));
};

$('view').innerHTML = `
<div class="pos nt">
  <section class="pos-head">
    <div class="pos-title"><span class="pos-title-ic nt-title-ic">${I.note}</span>
      <div><h1>Notes</h1><p>Customer medicine requests, reminders and quick notes for the whole team.</p></div></div>
    <div class="pos-head-actions nt-head-actions">
      <button type="button" class="pos-btn pos-btn-solid" id="newReq">${I.pill}<span>Medicine Request</span></button>
      <button type="button" class="pos-btn nt-btn-navy" id="newRem">${I.bell}<span>Reminder</span></button>
      <button type="button" class="pos-btn nt-btn-navy" id="newNote">${I.plus}<span>Note</span></button>
      <button type="button" class="pos-btn" id="shortBtn">${I.print}<span>Shortage List</span></button>
    </div>
  </section>

  <section class="nt-kpis">
    <button type="button" class="nt-kpi blue" data-go="request">${I.pill}<span><small>Open medicine requests</small><strong id="kReq">–</strong><em id="kReqN"></em></span></button>
    <button type="button" class="nt-kpi green" data-go="instock">${I.box}<span><small>In stock now · tell the customer</small><strong id="kStock">–</strong><em>requests that can be given</em></span></button>
    <button type="button" class="nt-kpi red" data-go="overdue">${I.alert}<span><small>Overdue</small><strong id="kOver">–</strong><em>past the due date</em></span></button>
    <button type="button" class="nt-kpi amber" data-go="today">${I.clock}<span><small>Due today</small><strong id="kToday">–</strong><em id="kMine"></em></span></button>
  </section>

  <form class="nt-quick" id="quickForm" autocomplete="off">
    <span class="nt-quick-ic">${I.plus}</span>
    <input id="quickText" maxlength="200" placeholder="Quick note — type and press Enter (e.g. Ask Royal Distributor about Dolo 650 rate)">
    <input id="quickDue" type="date" aria-label="Due date (optional)" title="Due date (optional)">
    <button type="submit" class="pos-btn pos-btn-solid">Add</button>
  </form>

  <section class="nt-bar">
    <div class="nt-tabs" role="tablist">
      <button type="button" data-kind="" class="on">All <b id="cAll"></b></button>
      <button type="button" data-kind="request">${I.pill}Requests <b id="cReq"></b></button>
      <button type="button" data-kind="reminder">${I.bell}Reminders <b id="cRem"></b></button>
      <button type="button" data-kind="note">${I.note}Notes <b id="cNote"></b></button>
    </div>
    <div class="nt-filters">
      <label class="nt-search">${I.search}<input id="q" type="search" placeholder="Search notes, medicines, customers…"></label>
      <select id="status" aria-label="Show"><option value="active">Open</option><option value="done">Done</option><option value="all">All</option></select>
      <label class="nt-mine"><input type="checkbox" id="mine"> Mine</label>
    </div>
  </section>
  <div id="msg" class="nt-msg" role="status"></div>
  <div id="board" class="nt-board"><p class="nt-empty">Loading…</p></div>
</div>`;

// ---------------------------------------------------------------- data
async function loadTeam() {
  const { data } = await sb.rpc('notes_team');
  S.team = data || [];
}
async function loadSummary() {
  const { data, error } = await sb.rpc('notes_summary');
  if (error) return;
  $('kReq').textContent = data.open_requests; $('kReqN').textContent = data.arrived ? `${data.arrived} arrived, waiting for pick-up` : 'waiting for stock';
  $('kStock').textContent = data.in_stock_now; $('kOver').textContent = data.overdue; $('kToday').textContent = data.due_today;
  $('kMine').textContent = data.mine ? `${data.mine} assigned to you` : 'nothing assigned to you';
  const items = [];
  if (+data.overdue) items.push({ tone: 'danger', title: `${data.overdue} note${data.overdue > 1 ? 's' : ''} overdue`, detail: 'Open Notes to follow up', href: 'notes.html' });
  if (+data.due_today) items.push({ tone: 'warn', title: `${data.due_today} due today`, detail: 'Reminders and requests for today', href: 'notes.html' });
  if (+data.in_stock_now) items.push({ tone: 'info', title: `${data.in_stock_now} requested medicine${data.in_stock_now > 1 ? 's' : ''} now in stock`, detail: 'Tell the customers', href: 'notes.html' });
  setNotifications(items);
  refreshNotesBadge();
}
async function load() {
  const { data, error } = await sb.rpc('notes_list', { p_status: S.status, p_kind: null, p_search: S.q || null, p_mine: S.mine });
  if (error) { $('board').innerHTML = `<p class="nt-empty bad">${esc(noteError(error))}</p>`; return; }
  S.list = data || [];
  render();
}
const reloadAll = () => Promise.all([load(), loadSummary()]);

// ---------------------------------------------------------------- render
const due = n => {
  if (!n.due_date) return '';
  const d = n.due_date, done = ['done', 'cancelled'].includes(n.status);
  const cls = done ? '' : d < t0 ? 'late' : d === t0 ? 'today' : d === addDays(t0, 1) ? 'soon' : '';
  const txt = d === t0 ? 'Today' : d === addDays(t0, 1) ? 'Tomorrow' : d === addDays(t0, -1) ? 'Yesterday' : dayLabel(d);
  return `<span class="nt-due ${cls}">${I.cal}${!done && d < t0 ? 'Overdue · ' : ''}${esc(txt)}</span>`;
};
const waLink = n => {
  let p = String(n.customer_phone || '').replace(/\D/g, ''); if (p.length === 10) p = '91' + p;
  if (p.length < 11) return '';
  const msg = `Hello ${n.customer_name || ''}, the medicine you asked for (${n.medicine_name || n.title}${n.qty ? ', ' + (+n.qty) : ''}) has arrived at Pallikkal Pharmacy. Please collect it at your convenience. Thank you!`.replace(/\s+/g, ' ');
  return `https://wa.me/${p}?text=${encodeURIComponent(msg)}`;
};
function card(n) {
  const k = KIND[n.kind] || KIND.note, done = ['done', 'cancelled'].includes(n.status);
  const inStock = n.kind === 'request' && n.stock != null && +n.stock > 0 && ['open', 'ordered'].includes(n.status);
  const main = [];
  if (n.kind === 'request' && !done) {
    if (n.status === 'open') main.push(`<button type="button" class="nt-act" data-st="ordered">${I.truck}Ordered</button>`);
    if (['open', 'ordered'].includes(n.status)) main.push(`<button type="button" class="nt-act ${inStock ? 'go' : ''}" data-st="arrived">${I.box}Arrived</button>`);
    if (n.status === 'arrived') {
      const wa = waLink(n);
      if (wa) main.push(`<a class="nt-act wa" href="${esc(wa)}" target="_blank" rel="noopener">${I.wa}Tell customer</a>`);
      main.push(`<button type="button" class="nt-act go" data-st="done">${I.check}Collected</button>`);
    }
  } else if (!done) main.push(`<button type="button" class="nt-act go" data-st="done">${I.check}Done</button>`);
  else main.push(`<button type="button" class="nt-act" data-st="open">Reopen</button>`);
  const steps = n.kind === 'request' ? `<div class="nt-steps">${['open', 'ordered', 'arrived', 'done'].map((s, i, a) => `<span class="${a.indexOf(n.status) >= i ? 'on' : ''}${n.status === s ? ' cur' : ''}">${STEP[s]}</span>`).join('')}</div>` : '';
  const who = n.kind === 'request' && (n.customer_name || n.customer_phone)
    ? `<div class="nt-cust">${I.user}<span>${esc(n.customer_name || 'Customer')}</span>${n.customer_phone ? `<a href="tel:${esc(n.customer_phone)}">${I.phone}${esc(n.customer_phone)}</a>` : ''}</div>` : '';
  return `<article class="nt-card k-${esc(n.kind)} ${done ? 'is-done' : ''} ${n.pinned ? 'is-pin' : ''} p-${esc(n.priority)}" data-id="${esc(n.id)}">
    <div class="nt-top"><span class="nt-kind ${k.tone}">${n.kind === 'request' ? I.pill : n.kind === 'reminder' ? I.bell : I.note}${k.short}</span>
      ${PRI[n.priority] ? `<span class="nt-pri ${esc(n.priority)}">${PRI[n.priority]}</span>` : ''}${n.pinned ? `<span class="nt-pinned" title="Pinned">${I.pin}</span>` : ''}
      ${n.status === 'cancelled' ? '<span class="nt-pri">Cancelled</span>' : ''}
      <div class="nt-menu-anchor"><button type="button" class="nt-more" aria-label="More actions" aria-expanded="false">${I.dots}</button>
        <div class="nt-menu" hidden><button type="button" data-do="edit">Edit</button><button type="button" data-do="pin">${n.pinned ? 'Unpin' : 'Pin to top'}</button>
          ${!done ? `<button type="button" data-st="${n.kind === 'request' ? 'cancelled' : 'done'}">${n.kind === 'request' ? 'Cancel request' : 'Mark done'}</button>` : `<button type="button" data-st="open">Reopen</button>`}
          ${n.can_delete ? '<button type="button" data-do="del" class="bad">Delete</button>' : ''}</div></div></div>
    <h3>${esc(n.kind === 'request' ? n.medicine_name || n.title : n.title)}${n.kind === 'request' && n.qty ? ` <span class="nt-qty">× ${+n.qty}</span>` : ''}</h3>
    ${inStock ? `<p class="nt-stock">${I.box}In stock now: ${+n.stock} unit${+n.stock === 1 ? '' : 's'}</p>` : n.kind === 'request' && n.medicine_id && !done && n.status !== 'arrived' ? '<p class="nt-stock out">Not in stock yet</p>' : ''}
    ${who}${n.details ? `<p class="nt-details">${esc(n.details)}</p>` : ''}${steps}
    <div class="nt-meta">${due(n)}${n.assigned_to_name ? `<span class="nt-asg">${I.user}${esc(n.assigned_to_name)}</span>` : ''}
      <span class="nt-by" title="${esc(new Date(n.created_at).toLocaleString('en-IN'))}">${esc(n.created_by_name || '')} · ${ago(n.created_at)}</span>
      ${done && n.done_by_name ? `<span class="nt-by">${n.status === 'cancelled' ? 'Cancelled' : 'Done'} by ${esc(n.done_by_name)}</span>` : ''}</div>
    <div class="nt-foot">${main.join('')}</div>
  </article>`;
}
function render() {
  let list = S.list;
  const cnt = k => list.filter(n => !k || n.kind === k).length;
  $('cAll').textContent = cnt(''); $('cReq').textContent = cnt('request'); $('cRem').textContent = cnt('reminder'); $('cNote').textContent = cnt('note');
  if (S.kind) list = list.filter(n => n.kind === S.kind);
  if (!list.length) {
    $('board').innerHTML = `<div class="nt-none">${I.note}<h3>${S.status === 'done' ? 'Nothing finished yet' : S.q ? 'No notes match your search' : 'No open notes'}</h3>
      <p>${S.status === 'done' ? 'Finished notes from the last 6 months show here.' : 'Add a medicine request when a customer asks for something out of stock, or a reminder for the team.'}</p></div>`;
    return;
  }
  if (S.status !== 'active') { $('board').innerHTML = `<div class="nt-grid">${list.map(card).join('')}</div>`; return; }
  const wk = addDays(t0, 7), G = [['pin', '📌 Pinned'], ['late', 'Overdue'], ['today', 'Today'], ['tom', 'Tomorrow'], ['week', 'This week'], ['later', 'Later'], ['none', 'No due date']];
  const grp = n => n.pinned ? 'pin' : !n.due_date ? 'none' : n.due_date < t0 ? 'late' : n.due_date === t0 ? 'today' : n.due_date === addDays(t0, 1) ? 'tom' : n.due_date <= wk ? 'week' : 'later';
  $('board').innerHTML = G.map(([g, l]) => {
    const xs = list.filter(n => grp(n) === g); if (!xs.length) return '';
    return `<section class="nt-group g-${g}"><h2>${l} <b>${xs.length}</b></h2><div class="nt-grid">${xs.map(card).join('')}</div></section>`;
  }).join('');
}
const note = (m, bad = false) => { $('msg').textContent = m; $('msg').className = 'nt-msg' + (bad ? ' bad' : ' ok'); clearTimeout(note.t); note.t = setTimeout(() => { $('msg').textContent = ''; }, 4000); };

// ---------------------------------------------------------------- actions
const form = (seed = {}) => openNoteForm(sb, { seed, team: S.team, onSaved: () => { note(seed.id ? 'Saved.' : 'Added.'); reloadAll(); } });
$('newReq').onclick = () => form({ kind: 'request', due_date: addDays(t0, 2) });
$('newRem').onclick = () => form({ kind: 'reminder', due_date: t0 });
$('newNote').onclick = () => form({ kind: 'note' });
$('quickForm').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('quickText').value.trim(); if (!text) { $('quickText').focus(); return; }
  const { error } = await sb.rpc('note_save', { p_note: { kind: $('quickDue').value ? 'reminder' : 'note', title: text, due_date: $('quickDue').value || null, priority: 'normal' } });
  if (error) return note(noteError(error), true);
  $('quickText').value = ''; $('quickDue').value = ''; note('Added.'); reloadAll();
});
document.querySelector('.nt-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-kind]'); if (!b) return;
  S.kind = b.dataset.kind; document.querySelectorAll('.nt-tabs button').forEach(x => x.classList.toggle('on', x === b)); render();
});
$('status').onchange = () => { S.status = $('status').value; load(); };
$('mine').onchange = () => { S.mine = $('mine').checked; load(); };
let qt; $('q').addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(() => { S.q = $('q').value.trim(); load(); }, 300); });
document.querySelector('.nt-kpis').addEventListener('click', e => {
  const b = e.target.closest('[data-go]'); if (!b) return;
  S.status = 'active'; $('status').value = 'active'; S.kind = b.dataset.go === 'request' || b.dataset.go === 'instock' ? 'request' : '';
  document.querySelectorAll('.nt-tabs button').forEach(x => x.classList.toggle('on', x.dataset.kind === S.kind));
  load().then(() => document.querySelector(b.dataset.go === 'overdue' ? '.g-late' : b.dataset.go === 'today' ? '.g-today' : '.nt-board')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
});
$('board').addEventListener('click', async e => {
  const c = e.target.closest('.nt-card'); if (!c) return;
  const n = S.list.find(x => x.id === c.dataset.id); if (!n) return;
  const more = e.target.closest('.nt-more');
  document.querySelectorAll('.nt-menu').forEach(m => { if (!more || m !== c.querySelector('.nt-menu')) m.hidden = true; });
  if (more) { const m = c.querySelector('.nt-menu'); m.hidden = !m.hidden; more.setAttribute('aria-expanded', String(!m.hidden)); return; }
  const st = e.target.closest('[data-st]')?.dataset.st, act = e.target.closest('[data-do]')?.dataset.do;
  if (st) {
    if (st === 'cancelled' && !confirm('Cancel this medicine request?')) return;
    const { error } = await sb.rpc('note_set_status', { p_id: n.id, p_status: st });
    if (error) return note(noteError(error), true);
    note({ ordered: 'Marked as ordered.', arrived: 'Marked as arrived — tell the customer.', done: n.kind === 'request' ? 'Collected. Moved to Done.' : 'Done.', open: 'Reopened.', cancelled: 'Request cancelled.' }[st]);
    reloadAll();
  } else if (act === 'edit') form(n);
  else if (act === 'pin') { const { error } = await sb.rpc('note_toggle_pin', { p_id: n.id }); if (error) return note(noteError(error), true); reloadAll(); }
  else if (act === 'del') {
    if (!confirm('Delete this note permanently?')) return;
    const { error } = await sb.rpc('note_delete', { p_id: n.id }); if (error) return note(noteError(error), true);
    note('Deleted.'); reloadAll();
  }
});
document.addEventListener('click', e => { if (!e.target.closest('.nt-menu-anchor')) document.querySelectorAll('.nt-menu').forEach(m => { m.hidden = true; }); });

// Shortage list: what customers asked for, grouped by medicine — print and take to the distributor.
$('shortBtn').onclick = async () => {
  const { data, error } = await sb.rpc('notes_shortage_list');
  if (error) return note(noteError(error), true);
  const rows = data || [];
  const html = fmt => `${PRINT_CSS}<div class="${fmt === 'thermal' ? 'ppb' : 'ppa'}"><div class="c"><div class="ttl">SHORTAGE LIST</div><div class="sm">Customer requests not yet in stock · ${esc(dayLabel(t0))}</div></div><hr>
    ${rows.length ? `<table><tr><th>#</th><th>Medicine</th><th class="n">Qty</th><th>For</th></tr>${rows.map((r, i) => `<tr><td>${i + 1}</td><td><b>${esc(r.medicine)}</b>${r.ordered ? '<br><span class="sm">ordered</span>' : ''}${r.first_due ? `<br><span class="sm">by ${esc(dayLabel(r.first_due))}</span>` : ''}</td><td class="n">${+r.qty || '—'}</td><td class="sm">${esc(r.customers || '')}${r.requests > 1 ? ` (${r.requests})` : ''}</td></tr>`).join('')}</table>` : '<p class="c">No open medicine requests.</p>'}<hr><div class="c sm">Pallikkal Pharmacy</div></div>`;
  const d = document.createElement('dialog'); d.className = 'nt-dlg';
  d.innerHTML = `<div class="nt-dlg-in"><div class="nt-dlg-head"><h3>${I.print} Shortage list <small>${rows.length} medicine${rows.length === 1 ? '' : 's'}</small></h3>
    <select id="shFmt"><option value="thermal">Thermal 80mm</option><option value="a4">A4</option></select><button type="button" class="pos-btn pos-btn-solid" id="shPrint"${rows.length ? '' : ' disabled'}>Print</button><button type="button" class="pos-btn" data-close>Close</button></div>
    <div class="nt-dlg-pv" id="shPv"></div></div>`;
  document.body.appendChild(d); d.addEventListener('close', () => d.remove());
  d.addEventListener('click', ev => { if (ev.target.closest('[data-close]')) d.close(); });
  const draw = () => { d.querySelector('#shPv').innerHTML = html(d.querySelector('#shFmt').value); };
  d.querySelector('#shFmt').onchange = draw; d.querySelector('#shPrint').onclick = () => printDoc(html(d.querySelector('#shFmt').value), 'Shortage list', d.querySelector('#shFmt').value);
  draw(); d.showModal();
};

// Open a form straight away from links such as notes.html?new=request&med=Dolo
const qs = new URLSearchParams(location.search);
const teamJob = loadTeam(), listJob = reloadAll();   // v100.6: asked together (the team is only needed by the form)
await teamJob;
if (qs.get('new')) form({ kind: KIND[qs.get('new')] ? qs.get('new') : 'note', medicine_name: qs.get('med') || '', due_date: qs.get('new') === 'request' ? addDays(t0, 2) : qs.get('new') === 'reminder' ? t0 : '' });
await listJob;
registerLive(reloadAll);   // v100.7: a note added on another computer appears at once
void isAdmin;

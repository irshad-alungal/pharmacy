// Add / edit a note: customer medicine request, reminder or quick note (migration 0040).
// Used by the Notes page and by Billing ("Medicine request" when a medicine is out of stock).
import { esc } from './utils.js?v=100.7.0';
import { safeQ } from './ui.js?v=100.7.0';
import { attachSuggest } from './suggest.js?v=100.7.0';

const TZ = 'Asia/Kolkata';
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
export const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
export const KIND = {
  request: { label: 'Medicine request', short: 'Request', tone: 'blue' },
  reminder: { label: 'Reminder', short: 'Reminder', tone: 'amber' },
  note: { label: 'Note', short: 'Note', tone: 'green' }
};
const nice = e => {
  const m = String(e?.message || e || '');
  if (/note_save|notes_|shop_notes|does not exist|schema cache/i.test(m)) return 'Notes need database migration 0040_notes.sql. Ask the admin to run it in Supabase.';
  return m.replace(/^.*?ERROR:\s*/, '');
};
export { nice as noteError };

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const st = document.createElement('style');
  st.textContent = `.nf-dlg{border:0;border-radius:18px;padding:0;width:min(600px,96vw);max-height:94vh;box-shadow:0 24px 60px rgba(2,34,77,.28)}
  .nf-dlg::backdrop{background:rgba(2,34,77,.45)}
  .nf{display:flex;flex-direction:column;max-height:94vh;font:500 14px/1.45 Inter,system-ui,sans-serif;color:#0d1b4b}
  .nf-head{display:flex;align-items:center;gap:10px;padding:16px 20px 10px}.nf-head h3{margin:0;font-size:1.12rem;flex:1}
  .nf-x{border:0;background:#f2f4f7;border-radius:10px;width:34px;height:34px;font-size:1.1rem;cursor:pointer;color:#475467}
  .nf-body{padding:4px 20px 8px;overflow:auto}
  .nf-kinds{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:#f2f4f7;border-radius:12px;padding:4px;margin-bottom:14px}
  .nf-kinds button{border:0;border-radius:9px;background:transparent;min-height:38px;font:600 .86rem Inter,system-ui,sans-serif;color:#475467;cursor:pointer}
  .nf-kinds button.on{background:#fff;color:#02224d;box-shadow:0 1px 4px rgba(16,24,40,.12)}
  .nf-kinds button[data-k="request"].on{color:#1d4ed8}.nf-kinds button[data-k="reminder"].on{color:#b45309}.nf-kinds button[data-k="note"].on{color:#0b7a14}
  .nf-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 12px}
  .nf-f{display:flex;flex-direction:column;gap:4px;min-width:0}.nf-f.wide{grid-column:1/-1}
  .nf-f label{font-size:.78rem;font-weight:700;color:#344054}.nf-f label em{font-style:normal;font-weight:500;color:#98a2b3}
  .nf-f input,.nf-f select,.nf-f textarea{min-height:40px;border:1px solid #d0d5dd;border-radius:10px;padding:0 11px;font:inherit;color:#0d1b4b;background:#fff;width:100%;box-sizing:border-box}
  .nf-f textarea{padding:9px 11px;min-height:74px;resize:vertical}
  .nf-f input:focus,.nf-f select:focus,.nf-f textarea:focus{outline:2px solid #12a01b33;border-color:#12a01b}
  .nf-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}.nf-chips button{border:1px solid #d0d5dd;background:#fff;border-radius:999px;padding:3px 10px;font:600 .74rem Inter,system-ui,sans-serif;color:#344054;cursor:pointer}
  .nf-chips button:hover{border-color:#12a01b;color:#0b7a14}
  .nf-pri{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.nf-pri label{display:flex;align-items:center;justify-content:center;gap:6px;border:1px solid #d0d5dd;border-radius:10px;min-height:40px;font-weight:600;font-size:.84rem;cursor:pointer;color:#475467}
  .nf-pri input{position:absolute;opacity:0;pointer-events:none}.nf-pri label:has(input:checked){border-color:#02224d;background:#02224d;color:#fff}
  .nf-pri label.u:has(input:checked){background:#d92d20;border-color:#d92d20}.nf-pri label.h:has(input:checked){background:#f59e0b;border-color:#f59e0b}
  .nf-pin{display:flex;align-items:center;gap:8px;font-weight:600;font-size:.86rem;margin-top:2px;grid-column:1/-1}
  .nf-msg{min-height:20px;font-size:.86rem;color:#d92d20;padding:0 20px}
  .nf-foot{display:flex;gap:8px;justify-content:flex-end;padding:12px 20px 16px;border-top:1px solid #eaecf0}
  .nf-btn{min-height:40px;border-radius:10px;border:1px solid #d0d5dd;background:#fff;padding:0 16px;font:700 .9rem Inter,system-ui,sans-serif;color:#344054;cursor:pointer}
  .nf-btn.solid{background:#12a01b;border-color:#12a01b;color:#fff}.nf-btn:disabled{opacity:.6}
  .nf-hint{font-size:.74rem;color:#667085}
  [data-only]{display:none}.nf[data-kind="request"] [data-only~="request"],.nf[data-kind="reminder"] [data-only~="reminder"],.nf[data-kind="note"] [data-only~="note"]{display:flex}
  @media (max-width:560px){.nf-grid{grid-template-columns:1fr}.nf-head,.nf-body,.nf-foot{padding-left:14px;padding-right:14px}}`;
  document.head.appendChild(st);
}

// seed: existing note (edit) or { kind, medicine_name, medicine_id, customer_* } for a new one.
export function openNoteForm(sb, { seed = {}, team = [], onSaved } = {}) {
  css();
  const n = { kind: 'note', priority: 'normal', ...seed };
  const t = todayIST(), editing = !!n.id;
  const d = document.createElement('dialog'); d.className = 'nf-dlg';
  const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;
  d.innerHTML = `<form class="nf" data-kind="${esc(n.kind)}" novalidate>
    <div class="nf-head"><h3>${editing ? 'Edit' : 'New'} <span id="nfKindTitle">${esc(KIND[n.kind].label.toLowerCase())}</span></h3><button type="button" class="nf-x" data-close aria-label="Close">✕</button></div>
    <div class="nf-body">
      <div class="nf-kinds" role="tablist">${Object.entries(KIND).map(([k, v]) => `<button type="button" data-k="${k}" class="${k === n.kind ? 'on' : ''}" role="tab">${v.label}</button>`).join('')}</div>
      <div class="nf-grid">
        <div class="nf-f wide" data-only="request"><label for="nfMed">Medicine asked for <em>· out of stock / not stocked</em></label><input id="nfMed" maxlength="160" autocomplete="off" placeholder="Type the medicine name" value="${esc(n.medicine_name || '')}"><input type="hidden" id="nfMedId" value="${esc(n.medicine_id || '')}"></div>
        <div class="nf-f" data-only="request"><label for="nfQty">Quantity <em>· strips / bottles</em></label><input id="nfQty" type="number" min="0.01" step="any" inputmode="decimal" placeholder="e.g. 2" value="${esc(n.qty ?? '')}"></div>
        <div class="nf-f" data-only="request"><label for="nfCust">Customer name</label><input id="nfCust" maxlength="120" autocomplete="off" placeholder="Type to find a customer" value="${esc(n.customer_name || '')}"><input type="hidden" id="nfCustId" value="${esc(n.customer_id || '')}"></div>
        <div class="nf-f" data-only="request"><label for="nfPhone">Customer phone <em>· for WhatsApp</em></label><input id="nfPhone" type="tel" inputmode="tel" maxlength="15" placeholder="10-digit mobile" value="${esc(n.customer_phone || '')}"></div>
        <div class="nf-f wide" data-only="reminder note"><label for="nfTitle">${n.kind === 'reminder' ? 'Remind about' : 'Note'}</label><input id="nfTitle" maxlength="200" placeholder="e.g. Call Royal Distributor about the pending order" value="${esc(n.kind === 'request' ? '' : n.title || '')}"></div>
        <div class="nf-f"><label for="nfDue">Due date <em id="nfDueReq">· optional</em></label><input id="nfDue" type="date" value="${esc(n.due_date || '')}">
          <div class="nf-chips">${[['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].map(([l, k]) => `<button type="button" data-due="${addDays(t, k)}">${l}</button>`).join('')}<button type="button" data-due="">Clear</button></div></div>
        <div class="nf-f"><label for="nfAssign">Assign to</label><select id="nfAssign">${opt('', 'Anyone in the team', !n.assigned_to)}${team.map(m => opt(m.id, m.full_name || 'Team member', m.id === n.assigned_to)).join('')}</select></div>
        <div class="nf-f wide"><label>Priority</label><div class="nf-pri">${[['normal', 'Normal', ''], ['high', 'High', 'h'], ['urgent', 'Urgent', 'u']].map(([v, l, c]) => `<label class="${c}"><input type="radio" name="nfPri" value="${v}"${(n.priority || 'normal') === v ? ' checked' : ''}>${l}</label>`).join('')}</div></div>
        <div class="nf-f wide"><label for="nfDetails">Details <em>· optional</em></label><textarea id="nfDetails" maxlength="2000" placeholder="Anything the team should know">${esc(n.details || '')}</textarea></div>
        <label class="nf-pin wide"><input type="checkbox" id="nfPin"${n.pinned ? ' checked' : ''}> 📌 Pin to the top</label>
      </div>
    </div>
    <p class="nf-msg" id="nfMsg" role="alert"></p>
    <div class="nf-foot"><button type="button" class="nf-btn" data-close>Cancel</button><button type="submit" class="nf-btn solid" id="nfSave">${editing ? 'Save changes' : 'Save'}</button></div>
  </form>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s), form = q('form');
  const setKind = k => {
    form.dataset.kind = k; n.kind = k;
    d.querySelectorAll('.nf-kinds button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
    q('#nfKindTitle').textContent = KIND[k].label.toLowerCase();
    q('label[for="nfTitle"]').textContent = k === 'reminder' ? 'Remind about' : 'Note';
    q('#nfTitle').placeholder = k === 'reminder' ? 'e.g. Pay the shop rent / Call Royal Distributor' : 'e.g. New stock of masks kept in shelf B2';
    q('#nfDueReq').textContent = k === 'reminder' ? '· required' : '· optional';
    setTimeout(() => (k === 'request' ? q('#nfMed') : q('#nfTitle')).focus(), 0);
  };
  d.querySelectorAll('.nf-kinds button').forEach(b => b.onclick = () => setKind(b.dataset.k));
  d.querySelectorAll('[data-due]').forEach(b => b.onclick = () => { q('#nfDue').value = b.dataset.due; });
  d.addEventListener('click', e => { if (e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => d.remove());

  // Suggestions: medicines (any stock) and customers. A medicine not in the list can still be typed.
  q('#nfMed').addEventListener('input', () => { if (q('#nfMed').value !== q('#nfMed').dataset.picked) q('#nfMedId').value = ''; });
  attachSuggest(form, '#nfMed', async s => {
    const k = safeQ(s); if (k.length < 2) return [];
    const { data } = await sb.from('medicines').select('id,name,strength').ilike('name', `%${k}%`).order('name').limit(8);
    return (data || []).map(m => ({ label: [m.name, m.strength].filter(Boolean).join(' '), value: [m.name, m.strength].filter(Boolean).join(' '), data: m }));
  }, (input, it) => { q('#nfMedId').value = it.data.id; input.dataset.picked = it.value; }, { min: 2, limit: 8 });
  q('#nfCust').addEventListener('input', () => { if (q('#nfCust').value !== q('#nfCust').dataset.picked) q('#nfCustId').value = ''; });
  attachSuggest(form, '#nfCust', async s => {
    const k = safeQ(s); if (k.length < 2) return [];
    const { data } = await sb.from('customers').select('id,name,phone').or(`name.ilike.%${k}%,phone.ilike.%${k}%`).order('name').limit(8);
    return (data || []).map(c => ({ label: c.name, value: c.name, sub: c.phone || '', data: c }));
  }, (input, it) => { q('#nfCustId').value = it.data.id; input.dataset.picked = it.value; if (it.data.phone && !q('#nfPhone').value) q('#nfPhone').value = it.data.phone; }, { min: 2, limit: 8 });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const k = form.dataset.kind, msg = q('#nfMsg'); msg.textContent = '';
    const v = s => q(s).value.trim();
    if (k === 'request' && !v('#nfMed')) { msg.textContent = 'Enter the medicine the customer asked for.'; q('#nfMed').focus(); return; }
    if (k !== 'request' && !v('#nfTitle')) { msg.textContent = k === 'reminder' ? 'Write what to remember.' : 'Write the note.'; q('#nfTitle').focus(); return; }
    if (k === 'reminder' && !v('#nfDue')) { msg.textContent = 'Choose the due date for this reminder.'; q('#nfDue').focus(); return; }
    const phone = v('#nfPhone').replace(/[^\d+]/g, '');
    if (k === 'request' && phone && phone.replace(/\D/g, '').length < 10) { msg.textContent = 'Phone number should have 10 digits.'; q('#nfPhone').focus(); return; }
    const payload = {
      id: n.id || null, kind: k, pinned: q('#nfPin').checked,
      title: k === 'request' ? v('#nfMed') : v('#nfTitle'), details: v('#nfDetails'),
      medicine_id: k === 'request' ? v('#nfMedId') || null : null, medicine_name: k === 'request' ? v('#nfMed') : null,
      qty: k === 'request' ? v('#nfQty') || null : null,
      customer_id: k === 'request' ? v('#nfCustId') || null : null, customer_name: k === 'request' ? v('#nfCust') : null, customer_phone: k === 'request' ? phone : null,
      due_date: v('#nfDue') || null, priority: q('input[name="nfPri"]:checked')?.value || 'normal', assigned_to: v('#nfAssign') || null
    };
    q('#nfSave').disabled = true;
    const { data, error } = await sb.rpc('note_save', { p_note: payload });
    q('#nfSave').disabled = false;
    if (error) { msg.textContent = nice(error); return; }
    d.close(); onSaved?.(data, payload);
  });
  q('#nfMed').dataset.picked = q('#nfMed').value; q('#nfCust').dataset.picked = q('#nfCust').value;
  d.showModal(); setKind(n.kind);
  return d;
}

// v99.9 · Cash deposited / withdrawn / added (migration 0058, cash_movements).
// One small block used in Billing → Close Day and in Reports → Daily Report:
// list of the day's entries + a form to add one. Admin can cancel an entry (with a reason).

const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = n => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+n || 0);
const time = v => v ? new Date(v).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }) : '';
export const CASH_KINDS = [
  ['bank_deposit', 'Deposited to bank', 'out'],
  ['owner_withdrawal', 'Taken by owner', 'out'],
  ['bank_withdrawal', 'Cash added from bank', 'in'],
  ['owner_cash_in', 'Cash added by owner', 'in']
];
export const cashNice = err => {
  const m = String(err?.message || err || '');
  if (/cash_movement|schema cache|does not exist|Could not find/i.test(m)) return 'This needs database migration 0058_daily_sales_expense_report.sql. Ask the admin to run it in Supabase.';
  return m.replace(/^.*?ERROR:\s*/, '');
};

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const st = document.createElement('style');
  st.textContent = `.cm{border:1px solid #e3e8ef;border-radius:12px;padding:10px 12px;background:#fbfcfe;margin:8px 0}
  .cm-h{display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:6px}.cm-h b{font-size:.92rem;color:#0d1b4b}
  .cm-h small{color:#66748a;font-size:.78rem}
  .cm-list{list-style:none;margin:0 0 8px;padding:0;display:grid;gap:4px}
  .cm-list li{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:.86rem;background:#fff;border:1px solid #eef2f7;border-radius:9px;padding:6px 9px}
  .cm-list li .cm-amt{margin-left:auto;font-weight:800;white-space:nowrap}.cm-list li .out{color:#b42318}.cm-list li .in{color:#12813a}
  .cm-list li small{color:#66748a;font-size:.76rem}.cm-list li.off{opacity:.55;text-decoration:line-through}
  .cm-list li button{border:1px solid #f2c4c0;background:#fff;color:#b42318;border-radius:7px;padding:2px 8px;font:600 .74rem Inter,system-ui,sans-serif;cursor:pointer}
  .cm-form{display:grid;grid-template-columns:minmax(150px,1.2fr) minmax(100px,.8fr) minmax(120px,1.2fr) auto;gap:8px;align-items:end}
  .cm-form label{display:flex;flex-direction:column;gap:3px;font-size:.76rem;font-weight:600;color:#344054;min-width:0}
  .cm-form select,.cm-form input{min-height:36px;border:1px solid #d0d7e2;border-radius:9px;padding:0 9px;font:inherit;font-size:.88rem;background:#fff;min-width:0;width:100%}
  .cm-form button{min-height:36px;border-radius:9px;border:1px solid #12a01b;background:#12a01b;color:#fff;padding:0 14px;font:700 .86rem Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap}
  .cm-form button:disabled{opacity:.6;cursor:default}
  .cm-msg{font-size:.82rem;margin-top:6px;min-height:1em}.cm-msg.bad{color:#d92d20}.cm-msg.ok{color:#0b7a14}
  @media (max-width:560px){.cm-form{grid-template-columns:1fr 1fr}.cm-form label.cm-note{grid-column:1/-1}.cm-form button{grid-column:1/-1}}`;
  document.head.appendChild(st);
}

// el: container · day: 'YYYY-MM-DD' · canAdd / admin · onChange(list) after any change
export function mountCashMoves(el, { sb, day, admin = false, canAdd = true, onChange = null, compact = false } = {}) {
  css();
  let list = [];
  const msg = (t, bad = false) => { const m = el.querySelector('[data-cm-msg]'); if (m) { m.textContent = t; m.className = `cm-msg${t ? bad ? ' bad' : ' ok' : ''}`; } };
  const render = () => {
    const live = list.filter(x => x.status === 'posted');
    const out = live.filter(x => x.out).reduce((s, x) => s + +x.amount, 0), inn = live.filter(x => !x.out).reduce((s, x) => s + +x.amount, 0);
    el.innerHTML = `<div class="cm">
      <div class="cm-h"><b>Cash deposited / withdrawn</b><small>${live.length ? `Out ₹${R(out)}${inn ? ` · In ₹${R(inn)}` : ''}` : 'None for this day'}</small></div>
      ${list.length ? `<ul class="cm-list">${list.map(x => `<li class="${x.status === 'cancelled' ? 'off' : ''}">
          <span>${e(x.label)}${x.note ? ` · <small>${e(x.note)}</small>` : ''}<br><small>${e(time(x.at))}${x.by ? ' · ' + e(x.by) : ''}${x.status === 'cancelled' ? ' · cancelled: ' + e(x.cancel_reason || '') : ''}</small></span>
          <span class="cm-amt ${x.out ? 'out' : 'in'}">${x.out ? '−' : '+'}₹${R(x.amount)}</span>
          ${admin && x.status === 'posted' ? `<button type="button" data-cm-cancel="${e(x.id)}">Cancel</button>` : ''}</li>`).join('')}</ul>` : ''}
      ${canAdd ? `<div class="cm-form">
        <label>What happened<select data-cm-kind>${CASH_KINDS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label>Amount ₹<input data-cm-amt type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00"></label>
        <label class="cm-note">Note${compact ? '' : ' (bank, slip no., who)'}<input data-cm-note maxlength="120" placeholder="e.g. SBI deposit slip 4521"></label>
        <button type="button" data-cm-add>Add</button></div>` : ''}
      <p class="cm-msg" data-cm-msg role="status"></p></div>`;
  };
  const load = async () => {
    const { data, error } = await sb.rpc('cash_movements_for_day', { p_date: day });
    if (error) { list = []; render(); msg(cashNice(error), true); el.querySelectorAll('[data-cm-add]').forEach(b => { b.disabled = true; }); return list; }
    list = data || []; render(); return list;
  };
  el.addEventListener('click', async ev => {
    const add = ev.target.closest('[data-cm-add]'), cancel = ev.target.closest('[data-cm-cancel]');
    if (add) {
      const amt = Number(el.querySelector('[data-cm-amt]').value), kind = el.querySelector('[data-cm-kind]').value, note = el.querySelector('[data-cm-note]').value.trim();
      if (!(amt > 0)) { msg('Enter the amount.', true); return; }
      const lbl = CASH_KINDS.find(k => k[0] === kind)[1];
      if (!confirm(`${lbl}: ₹${R(amt)}?`)) return;
      add.disabled = true;
      const { error } = await sb.rpc('cash_movement_add', { p_kind: kind, p_amount: Math.round(amt * 100) / 100, p_note: note || null, p_date: day });
      add.disabled = false;
      if (error) { msg(cashNice(error), true); return; }
      await load(); msg(`${lbl} ₹${R(amt)} recorded.`); onChange?.(list);
    } else if (cancel) {
      const why = prompt('Why is this entry cancelled?'); if (!why || why.trim().length < 3) return;
      const { error } = await sb.rpc('cash_movement_cancel', { p_id: cancel.dataset.cmCancel, p_reason: why.trim() });
      if (error) { msg(cashNice(error), true); return; }
      await load(); msg('Entry cancelled.'); onChange?.(list);
    }
  });
  render();
  const ready = load();
  return { reload: load, ready, setDay: d => { day = d; return load(); } };
}

// v98 · One date filter for every list page: Today · This Week · This Month · This Year · All Time · Custom date.
// The page keeps its own data loading; the bar only tells it the chosen period (key + from/to, India time).
const TZ = 'Asia/Kolkata';
export const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
export const ALL_FROM = '2000-01-01';
export const PERIOD_LABEL = { today: 'Today', week: 'This Week', month: 'This Month', year: 'This Year', all: 'All Time', custom: 'Custom date' };

// [from, to] for a period key; the week starts on Monday. 'all' gives [null, null] (pages that need dates use ALL_FROM).
export function periodDates(key, custom = {}) {
  const t = istToday();
  if (key === 'today') return [t, t];
  if (key === 'week') { const dow = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7; return [addDays(t, -dow), t]; }
  if (key === 'month') return [t.slice(0, 8) + '01', t];
  if (key === 'year') return [t.slice(0, 5) + '01-01', t];
  if (key === 'all') return [null, null];
  let f = custom.from || t, to = custom.to || f;
  if (to < f) [f, to] = [to, f];
  return [f, to];
}
export function periodText(key, from, to) {
  if (key !== 'custom') return PERIOD_LABEL[key] || '';
  return from === to ? dmy(from) : `${dmy(from)} – ${dmy(to)}`;
}

const CSS = `
.pbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 12px;padding:6px;border:1px solid var(--pp-line,#e3e8ef);border-radius:12px;background:#fff}
.pbar-label{display:inline-flex;align-items:center;gap:6px;padding:0 6px 0 4px;font:600 12.5px/1 system-ui,Arial,sans-serif;color:#5b6f63}
.pbar-label svg{width:16px;height:16px;color:#1f7a45}
.pbar-chips{display:flex;flex-wrap:wrap;gap:4px}
.pbar button{height:34px;padding:0 13px;border:1px solid transparent;border-radius:9px;background:#f3f6f4;color:#24382c;font:600 13px/1 system-ui,Arial,sans-serif;cursor:pointer;white-space:nowrap}
.pbar button:hover{background:#e6f2ea}
.pbar button.on{background:#12a01b;border-color:#12a01b;color:#fff;box-shadow:0 2px 6px rgba(18,160,27,.25)}
.pbar-custom{display:none;align-items:center;gap:6px;flex-wrap:wrap}
.pbar.custom .pbar-custom{display:inline-flex}
.pbar-custom input{height:34px;padding:0 8px;border:1px solid #cfd8d3;border-radius:8px;font:500 13px system-ui,Arial,sans-serif;color:#13261b;background:#fff;min-width:0;width:140px}
.pbar-custom span{color:#5b6f63;font-size:12.5px}
.pbar-custom .pbar-go{background:#13261b;color:#fff}
.pbar-custom .pbar-go:hover{background:#24382c}
.pbar-range{margin-left:auto;padding:0 8px;font:500 12.5px system-ui,Arial,sans-serif;color:#5b6f63;white-space:nowrap}
.pbar-msg{flex-basis:100%;color:#b42318;font:500 12.5px system-ui,Arial,sans-serif;padding:0 6px}
.pbar-msg:empty{display:none}
@media (max-width:640px){.pbar{gap:4px;padding:5px}.pbar-label{display:none}.pbar button{height:32px;padding:0 10px;font-size:12.5px}.pbar-chips{width:100%}.pbar-range{margin-left:0;width:100%;padding:2px 4px}.pbar-custom input{width:128px}}
`;
function addCss() {
  if (document.getElementById('pbar-css')) return;
  const st = document.createElement('style'); st.id = 'pbar-css'; st.textContent = CSS; document.head.appendChild(st);
}
const CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';

// mountPeriodBar(host, { value, from, to, keys, maxDays, onChange(key, from, to) }) → { set(key, from, to), get() }
// host: element to fill, or a selector. onChange gets real dates (for 'all': [null, null]).
export function mountPeriodBar(host, opts = {}) {
  addCss();
  const el = typeof host === 'string' ? document.querySelector(host) : host;
  if (!el) return null;
  const keys = opts.keys || ['today', 'week', 'month', 'year', 'all', 'custom'];
  const st = { key: opts.value || 'month', from: opts.from || istToday(), to: opts.to || istToday() };
  el.classList.add('pbar');
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Period');
  el.innerHTML = `<span class="pbar-label">${CAL}Period</span>
    <div class="pbar-chips">${keys.map(k => `<button type="button" data-p="${k}" aria-pressed="false">${PERIOD_LABEL[k]}</button>`).join('')}</div>
    <span class="pbar-custom"><input type="date" data-from aria-label="From date" max="${istToday()}"><span>to</span><input type="date" data-to aria-label="To date" max="${istToday()}"><button type="button" class="pbar-go" data-go>Apply</button></span>
    <span class="pbar-range" data-range></span><span class="pbar-msg" data-msg role="status"></span>`;
  const q = s => el.querySelector(s);
  const paint = () => {
    el.querySelectorAll('[data-p]').forEach(b => { const on = b.dataset.p === st.key; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    el.classList.toggle('custom', st.key === 'custom');
    const [f, t] = st.key === 'custom' ? [st.from, st.to] : periodDates(st.key);
    q('[data-from]').value = st.key === 'custom' ? st.from : (f || ''); q('[data-to]').value = st.key === 'custom' ? st.to : (t || '');
    q('[data-range]').textContent = !keys.includes(st.key) ? '' : st.key === 'all' ? 'All records' : st.key === 'today' ? dmy(f) : `${dmy(f)} – ${dmy(t)}`;
  };
  const fire = () => { const [f, t] = periodDates(st.key, st); opts.onChange?.(st.key, f, t); };
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-p]');
    if (b) {
      q('[data-msg]').textContent = '';
      if (b.dataset.p === 'custom') {
        if (st.key !== 'custom') { const [f, t] = periodDates(st.key === 'all' ? 'month' : st.key); st.from = f; st.to = t; }
        st.key = 'custom'; paint(); q('[data-from]').focus(); return;      // dates first, then Apply
      }
      st.key = b.dataset.p; paint(); fire(); return;
    }
    if (e.target.closest('[data-go]')) {
      let f = q('[data-from]').value, t = q('[data-to]').value;
      if (!f || !t) { q('[data-msg]').textContent = 'Choose both dates.'; return; }
      if (t < f) [f, t] = [t, f];
      if (opts.maxDays && (new Date(t) - new Date(f)) / 864e5 > opts.maxDays) { q('[data-msg]').textContent = `Choose a period of ${opts.maxDays} days or less.`; return; }
      q('[data-msg]').textContent = '';
      st.key = 'custom'; st.from = f; st.to = t; paint(); fire();
    }
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input[type="date"]')) { e.preventDefault(); q('[data-go]').click(); } });
  paint();
  return {
    set(key, from, to) { st.key = key; if (from) st.from = from; if (to) st.to = to; paint(); },
    get() { const [f, t] = periodDates(st.key, st); return { key: st.key, from: f, to: t }; },
    el
  };
}

// Some list functions accept at most 400 days. "All Time" starts at the first record of the shop (not year 2000)
// and long periods are fetched in pieces.
let firstDayCache = null;
export async function firstDataDay(sb, branchId) {
  if (firstDayCache) return firstDayCache;
  const pick = async (q, key, ts) => { try { const { data } = await q; const v = data?.[0]?.[key]; return v ? (ts ? new Date(v).toLocaleDateString('en-CA', { timeZone: TZ }) : String(v).slice(0, 10)) : null; } catch { return null; } };
  const days = (await Promise.all([
    pick(sb.from('sales_invoices').select('created_at').eq('branch_id', branchId).order('created_at', { ascending: true }).limit(1), 'created_at', true),
    pick(sb.from('purchase_invoices').select('invoice_date').eq('branch_id', branchId).order('invoice_date', { ascending: true }).limit(1), 'invoice_date'),
    pick(sb.from('expenses').select('expense_date').eq('branch_id', branchId).order('expense_date', { ascending: true }).limit(1), 'expense_date')
  ])).filter(Boolean).sort();
  firstDayCache = days[0] || istToday();
  return firstDayCache;
}
export function splitRange(from, to, max = 400) {
  const out = [];
  for (let f = from; f <= to;) { const e = addDays(f, max) < to ? addDays(f, max) : to; out.push([f, e]); f = addDays(e, 1); }
  return out;
}
// Runs fn(from, to) for each piece (one after another) and joins the arrays.
export async function fetchInPieces(fn, from, to, max = 400) {
  const parts = splitRange(from, to, max), all = [];
  for (const [f, t] of parts) { const r = await fn(f, t); if (Array.isArray(r)) all.push(...r); }
  return all;
}


import { requireProfile, esc, sb } from './supabase-client.js?v=100.7.0';
import { can } from './permissions.js?v=100.7.0';
import { signOut } from './auth.js?v=100.7.0';
import { hasDailyLogin, clearDailyLogin } from './daily-session.js?v=100.7.0';
import { brandShellMarkup, wireBrandShell } from './brand-shell.js?v=100.7.0';
import { installGlobalUi } from './global-ui.js?v=100.7.0';

const PAGES = [
  ['dashboard', 'Dashboard'],
  ['billing', 'Billing'],
  ['delivery', 'Delivery'],
  ['medicines', 'Medicines'],
  ['inventory', 'Inventory'],
  ['purchases', 'Purchases'],
  ['order', 'Order'],
  ['distributors', 'Distributors'],
  ['customers', 'Customers'],
  ['sales', 'Sales'],
  ['returns', 'Returns'],
  ['expenses', 'Expenses'],
  ['finance', 'Finance'],
  ['reports', 'Reports'],
  ['whatsapp', 'WhatsApp'],
  ['staff', 'Staff'],
  ['documents', 'Documents'],
  ['settings', 'Settings'],
  ['audit-logs', 'Audit logs']
];

// opts.layout === 'brand' renders the Pallikkal Pharmacy branded shell (used by the dashboard).
export async function mountShell(page, title, opts = {}) {
  // v100.6: the work-session check starts at once and runs beside the profile lookup (it was a third step in a row).
  const touchPromise = sb.rpc('touch_work_session').then(r => r, e => ({ data: null, error: e }));
  const prof = await requireProfile();

  if (!prof) {
    throw new Error('no session');
  }

  // A persisted Supabase auth token must not carry yesterday's login into a
  // new IST day. Require a fresh credential login once per day.
  const dailyUserId = prof.user_id || prof.id;
  if (!hasDailyLogin(dailyUserId)) {
    try { await sb.rpc('end_work_session', { p_reason: 'new_day' }); } catch (_) {}
    clearDailyLogin();
    await sb.auth.signOut();
    const loginPage = ['super_admin', 'admin'].includes(prof.role)
      ? 'admin-login.html' : 'staff-login.html';
    location.replace(`${loginPage}?next=${encodeURIComponent((location.pathname.split('/').pop() || '') + location.search)}&newday=1`);
    throw new Error('daily login required');
  }

  const links = PAGES
    .filter(([p]) => can(prof.role, p))
    .map(([p, l]) =>
      `<a href="${p}.html" class="${p === page ? 'on' : ''}">${l}</a>`
    )
    .join('');

  document.title = `PALLIKKAL PHARMACY — ${title}`;

  if (opts.layout === 'brand') {
    document.body.classList.add('pp-brand-body');
    document.body.innerHTML = brandShellMarkup(page, prof, p => can(prof.role, p));
    wireBrandShell();
  } else document.body.innerHTML = `
    <div class="shell">
      <nav class="side">
        <h1>PALLIKKAL PHARMACY</h1>
        ${links}
        <a href="#" id="so">Sign out (${esc(prof.staff_id)})</a>
      </nav>
      <main class="main">
        <h2>${esc(title)}</h2>
        <div id="view"></div>
        <footer class="pp-dev">Developed by <a href="https://irshad-alungal.github.io/" target="_blank" rel="noopener">Irshad Alungal</a></footer>
      </main>
    </div>
  `;

  document.getElementById('so').onclick = e => {
    e.preventDefault();
    signOut(['super_admin', 'admin'].includes(prof.role) ? 'admin-login.html' : 'staff-login.html');
  };

  if (!can(prof.role, page)) {
    document.getElementById('view').innerHTML =
      '<p>You do not have access to this page.</p>';

    throw new Error('forbidden');
  }

  // A persisted Supabase login can outlive the pharmacy work session.
  // Check the work session whenever an app page is opened or refreshed.
  // An inactive work session requires a fresh credential login; it is never
  // silently restarted from a protected application page.
  let workSessionActive = false;
  try {
    const { data: touchResult, error: touchError } = await touchPromise;
    workSessionActive = !touchError && touchResult === true;
  } catch (error) {
    console.warn('Could not check the current work session:', error);
  }

  if (!workSessionActive) {
    // Do not silently restart an ended/expired work session. A new work
    // session must be established through the login screen. The opening
    // balance remains saved branch-wide and will not be requested twice.
    clearDailyLogin();
    await sb.auth.signOut();
    const loginPage = ['super_admin', 'admin'].includes(prof.role)
      ? 'admin-login.html' : 'staff-login.html';
    location.replace(`${loginPage}?next=${encodeURIComponent((location.pathname.split('/').pop() || '') + location.search)}`);
    throw new Error('work session unavailable; fresh login required');
  }

  // No inactivity auto-logout: a login lasts the whole day (India time).
  // A page left open past midnight asks for a fresh login the next day.
  watchNewDay(prof, dailyUserId);
  installGlobalUi(prof, can);   // v98: image viewer, right-click "new window", keyboard shortcuts
  // v100.5: Page options (auto-refresh, idle sign-out) and the no-internet notice. Opt-in; a failure here never stops a page.
  import('./desktop-backup.js?v=100.7.0').then(m => m.startDesktopBackups(prof)).catch(() => {});   // v100.8: Windows app — daily backup into the chosen folder
  import('./sync-status.js?v=100.7.0').then(m => m.setProfile(prof)).catch(() => {});   // v100.8: "Updated 12:39 PM" in the top bar
  import('./page-options.js?v=100.7.0').then(m => m.installPageOptions(prof)).catch(err => console.warn('Page options unavailable', err));

  // v99.6: keeps the database copy in this computer's folder up to date (if one was chosen)
  import('./folder-copy.js?v=100.7.0').then(m => m.startFolderCopy()).catch(() => {});

  return prof;
}

// Checks every minute (and when the tab comes back) whether the India date has changed
// since this login; if so, the day's session ends and the login page opens.
function watchNewDay(prof, userId) {
  let gone = false;
  const check = async () => {
    if (gone || hasDailyLogin(userId)) return;
    gone = true;
    try { await sb.rpc('end_work_session', { p_reason: 'manual' }); } catch (_) {}
    clearDailyLogin();
    try { await sb.auth.signOut(); } catch (_) {}
    const loginPage = ['super_admin', 'admin'].includes(prof.role) ? 'admin-login.html' : 'staff-login.html';
    location.replace(`${loginPage}?next=${encodeURIComponent((location.pathname.split('/').pop() || '') + location.search)}&newday=1`);
  };
  setInterval(check, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}

// v100.8 · Windows desktop app only — automatic backups of this branch's data into a folder chosen for this laptop.
//   • First time (no folder yet): asks, once a day, to choose the backup folder (and optionally a second folder — USB / cloud).
//   • Then: one full JSON backup a day, taken in the background by an Admin sign-in, saved in  <folder>\PALLIKKAL_PHARMACY_BACKUPS
//     (and copied to the extra folder). The newest 30 automatic backups are kept.
//   • The running copy of the database (folder copy, every 30 minutes) is handled by folder-copy.js into the same folder.
// In a browser this file does nothing.
import { sb } from './supabase-client.js?v=100.7.0';
import { isDesktop, desktopFolders, desktopChoose } from './desktop-folder.js?v=100.7.0';
import { exportBackup } from './backup.js?v=100.7.0';

const istDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const get = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

function ask() {
  return new Promise(resolve => {
    const d = document.createElement('dialog'); d.style.cssText = 'border:0;border-radius:16px;padding:0;width:min(480px,94vw);box-shadow:0 24px 70px rgba(13,27,75,.3)';
    d.innerHTML = `<div style="padding:22px 24px;font:500 .95rem/1.5 Inter,system-ui,sans-serif;color:#10213d"><h3 style="margin:0 0 6px;font-size:1.15rem">Keep an automatic backup on this laptop</h3>
      <p style="margin:0 0 14px;color:#344054">Choose a folder (for example <b>Documents\\Pallikkal Backup</b>). Every day a full backup of the pharmacy data is saved there by itself, and the data is kept up to date in it all day — so it is safe even if the internet or the account is lost.</p>
      <div style="display:flex;gap:10px;justify-content:flex-end"><button type="button" data-no style="min-height:40px;border-radius:10px;border:1px solid #d0d7e2;background:#fff;padding:0 16px;font:700 .9rem Inter,system-ui,sans-serif;cursor:pointer">Later</button>
      <button type="button" data-yes style="min-height:40px;border-radius:10px;border:0;background:#12a01b;color:#fff;padding:0 18px;font:700 .9rem Inter,system-ui,sans-serif;cursor:pointer">📁 Choose folder</button></div></div>`;
    document.body.appendChild(d); d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'yes'); });
    d.querySelector('[data-no]').onclick = () => d.close('no'); d.querySelector('[data-yes]').onclick = () => d.close('yes'); d.showModal();
  });
}

export function startDesktopBackups(prof) {
  if (!isDesktop() || !['super_admin', 'admin'].includes(prof?.role)) return;
  const tick = async () => {
    try {
      const f = await desktopFolders();
      if (!f.primary) {
        if (get('pp.desktop.askedDay') === istDay()) return;
        set('pp.desktop.askedDay', istDay());
        if (document.querySelector('dialog[open]')) return;
        if (await ask()) { const r = await desktopChoose('primary'); if (r) { window.__ppFolders = await desktopFolders(); try { window.ppSync?.paint(); } catch { /* ignore */ } } else return; } else return;
      }
      if (get('pp.desktop.backupDay') === istDay()) return;
      const r = await exportBackup(sb, { kind: 'auto' });
      set('pp.desktop.backupDay', istDay());
      console.info('Automatic backup saved:', r.savedTo || r.name);
    } catch (e) { console.warn('Automatic backup could not run now', e); }
  };
  setTimeout(tick, 20000);                       // a little after the page is up
  setInterval(tick, 30 * 60 * 1000);             // and again every 30 minutes (a new day starts a new backup)
}

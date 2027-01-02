// v100.8 · The Windows desktop app writes its folder copies and backups with its own file access (no browser permission prompt that
// disappears after a restart). This file makes that look like the browser's folder handle, so folder-copy.js and backup.js work unchanged.
// In a normal browser nothing here is used.
export const isDesktop = () => typeof window !== 'undefined' && !!window.ppDesktop?.fs;
const fsx = () => window.ppDesktop.fs;
const join = (a, b) => (a ? a + '/' : '') + b;
const notFound = () => new DOMException('Not found', 'NotFoundError');

function fileHandle(rel, name) {
  return {
    kind: 'file', name,
    async getFile() { const r = await fsx().op({ op: 'read', rel }); if (!r || r.missing) throw notFound(); return { text: async () => r.data, size: r.data.length, lastModified: r.mtime || 0, name }; },
    async createWritable() {
      const parts = [];
      return { async write(d) { parts.push(typeof d === 'string' ? d : d instanceof Blob ? await d.text() : d?.data != null ? String(d.data) : String(d)); }, async close() { await fsx().op({ op: 'write', rel, data: parts.join('') }); }, async abort() { parts.length = 0; } };
    }
  };
}
export function dirHandle(rel = '', name = '') {
  return {
    kind: 'directory', name,
    async getDirectoryHandle(n, { create = false } = {}) {
      const r = join(rel, n);
      if (create) await fsx().op({ op: 'mkdir', rel: r }); else if (!(await fsx().op({ op: 'exists', rel: r }))) throw notFound();
      return dirHandle(r, n);
    },
    async getFileHandle(n, { create = false } = {}) {
      const r = join(rel, n);
      if (!create && !(await fsx().op({ op: 'exists', rel: r }))) throw notFound();
      return fileHandle(r, n);
    },
    async removeEntry(n) { await fsx().op({ op: 'remove', rel: join(rel, n) }); },
    async list() { return (await fsx().op({ op: 'list', rel })) || []; }
  };
}
// the folder chosen on this laptop (null until one is chosen)
export async function desktopRoot() { const f = await fsx().folders(); return f?.primary ? dirHandle('', f.primary.name) : null; }
export async function desktopFolders() { return (await fsx().folders()) || {}; }
export async function desktopChoose(which = 'primary') { const r = await fsx().choose(which); return r ? { ...r, handle: dirHandle('', r.name) } : null; }
export async function desktopClear(which = 'primary') { return fsx().clear(which); }
export const desktopOpen = which => fsx().open(which || 'primary');

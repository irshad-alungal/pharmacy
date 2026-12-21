// Pallikkal Pharmacy · puts the version number on every script / style address:  sales.js  ->  sales.js?v=100.6.0
//
// Why: the old .htaccess made the browser re-check ~40 files on every page open. With a version in the address the
// browser can keep each file until the next version, and a new upload still takes effect at once (new address = new download).
//
// Use (Node 18+ — or ask Claude to do it): after changing version.json, run once from the project folder:
//     node tools/stamp-version.mjs
// It is safe to run again and again (it replaces the old stamp). It changes only the *.html and assets/js/*.js files.
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).version;
if (!/^[0-9][0-9A-Za-z.\-]*$/.test(version)) throw new Error('version.json has no usable version');
const q = `?v=${version}`;
let changed = 0, total = 0;
const save = (file, before, after) => { total++; if (before !== after) { fs.writeFileSync(file, after); changed++; } };

// HTML pages: scripts and stylesheets inside assets/
for (const f of fs.readdirSync(root).filter(n => n.endsWith('.html'))) {
  const file = path.join(root, f), s = fs.readFileSync(file, 'utf8');
  save(file, s, s.replace(/((?:src|href)=")(assets\/[^"?#]+\.(?:js|css))(\?v=[^"]*)?(")/g, `$1$2${q}$4`));
}
// JS modules: every relative import (static, re-export and import())
const jsDir = path.join(root, 'assets', 'js');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []);
for (const file of walk(jsDir)) {
  const s = fs.readFileSync(file, 'utf8');
  let out = s.replace(/(\bfrom\s+|\bimport\s+)(['"])(\.{1,2}\/[^'"?]+\.js)(\?v=[^'"]*)?\2/g, `$1$2$3${q}$2`);
  out = out.replace(/(\bimport\(\s*)(['"])(\.{1,2}\/[^'"?]+\.js)(\?v=[^'"]*)?\2(\s*\))/g, `$1$2$3${q}$2$5`);
  save(file, s, out);
}
// First visit after a new version: tell the browser up front which scripts each page needs, so it fetches them all at once
// instead of discovering them level by level (page -> its imports -> their imports).
const imports = file => {
  const t = fs.readFileSync(file, 'utf8'), out = [];
  for (const m of t.matchAll(/(?:\bfrom\s+|\bimport\s+)['"](\.{1,2}\/[^'"?]+\.js)(?:\?v=[^'"]*)?['"]/g)) out.push(path.resolve(path.dirname(file), m[1]));
  return out;                                   // static imports only; import(...) stays lazy
};
const closure = entry => { const seen = new Set(), todo = [entry]; while (todo.length) { const f = todo.pop(); if (seen.has(f) || !fs.existsSync(f)) continue; seen.add(f); todo.push(...imports(f)); } return [...seen]; };
let hinted = 0;
for (const f of fs.readdirSync(root).filter(n => n.endsWith('.html'))) {
  const file = path.join(root, f); let h = fs.readFileSync(file, 'utf8');
  const m = /<script type="module" src="(assets\/js\/[^"?]+\.js)/.exec(h);
  h = h.replace(/<!--mp-->[\s\S]*?<!--\/mp-->/g, '');
  if (m && h.includes('</head>')) {
    const links = closure(path.join(root, m[1])).map(x => path.relative(root, x).split(path.sep).join('/')).sort()
      .map(x => `<link rel="modulepreload" href="${x}${q}">`).join('');
    h = h.replace('</head>', `<!--mp-->${links}<!--/mp--></head>`); hinted++;
  }
  save(file, fs.readFileSync(file, 'utf8'), h);
}
console.log(`version ${version}: ${changed} of ${total} files updated, ${hinted} pages with script hints`);

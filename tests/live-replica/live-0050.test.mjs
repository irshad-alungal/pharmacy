// Migration 0050 (flexible billing search) on the live-schema replica.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 500)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-9])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m = fs.readFileSync(path.join(dir, '0050_billing_flexible_search.sql'), 'utf8');
try { await db.exec(m); await db.exec(m); ok('0050 runs twice', true); } catch (e) { ok('0050 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch;
const meds = [['K-GLIM', '1 mg', null, null], ['K-GLIM-M', null, null, null], ['GLIMIPREX 2', '2 mg', 'Aristo', 'Glimepiride'], ['ALKEM PARA 650', '650 mg', 'Alkem', 'Paracetamol'], ['DOLO 650', null, 'Micro Labs', 'Paracetamol'], ['GLYCOMET', '500 mg', 'USV', 'Metformin'], ['OLD GLIM', null, null, null]];
for (const [name, strength, brand, gen] of meds) await q(db, `insert into medicines(branch_id,name,strength,brand,generic_name,mrp,selling_price,tax_rate,active,barcode) values ($1,$2,$3,$4,$5,10,10,12,$6,$7)`, [B, name, strength, brand, gen, name !== 'OLD GLIM', name === 'DOLO 650' ? '8901234567890' : null]);
await asUser(db, IDS.billing);
const find = async t => ((await q(db, `select billing_find_medicines($1, 12) r`, [t]))[0].r || []).map(x => x.name);
for (const t of ['K-GLIM', 'K - GLIM', 'K GLIM', 'KGLIM', 'kglim', 'GLIM', 'glim k', 'k.glim']) {
  const r = await find(t); ok(`"${t}" finds K-GLIM`, r.includes('K-GLIM'), r);
}
let r = await find('K GLIM');
ok('"K GLIM": K-GLIM ranked first', r[0] === 'K-GLIM', r);
r = await find('glim2'); ok('"glim2" finds GLIMIPREX 2 (letters + number together)', r.includes('GLIMIPREX 2'), r);
r = await find('glimi 2mg'); ok('"glimi 2mg" finds GLIMIPREX 2 2 mg', r.includes('GLIMIPREX 2'), r);
r = await find('para 650'); ok('"para 650" finds ALKEM PARA 650', r.includes('ALKEM PARA 650'), r);
r = await find('paracetamol'); ok('generic name search', r.includes('ALKEM PARA 650') && r.includes('DOLO 650'), r);
r = await find('aristo'); ok('brand search', r.includes('GLIMIPREX 2'), r);
r = await find('8901234567890'); ok('barcode search', r[0] === 'DOLO 650', r);
r = await find('GLIM'); ok('inactive medicine not shown', !r.includes('OLD GLIM'), r);
ok('"GLIM": names starting with GLIM… first', r[0] === 'GLIMIPREX 2' || r[0] === 'K-GLIM', r);
r = await find('g'); ok('1 letter → nothing', r.length === 0, r);
r = await find('zzzz'); ok('no match → empty', r.length === 0, r);
const one = (await q(db, `select billing_find_medicines('dolo', 5) r`))[0].r[0];
ok('result has the billing columns', ['id', 'name', 'mrp', 'tax_rate', 'shelf_location', 'discount_percentage'].every(k => k in one), Object.keys(one));
await asOwner(db);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// Migration 0062: the tables the pages show are put in the supabase_realtime publication (safe to run twice, skips missing tables).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 400)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-9]|5[0-9]|61)_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m = fs.readFileSync(path.join(dir, '0062_live_updates_realtime.sql'), 'utf8');
let res;
try { res = await db.exec(m); ok('0062 runs', true); } catch (e) { ok('0062 runs', false, e.message); }
try { await db.exec(m); ok('0062 runs a second time', true); } catch (e) { ok('0062 runs a second time', false, e.message); }
const rows = res?.at(-1)?.rows || [];
ok('The check lists every table', rows.length >= 40, rows.length);
const missing = rows.filter(r => !r.live).map(r => r.table_name);
const exist = [];
for (const r of rows) { const x = await db.query(`select to_regclass('public.'||$1) as t`, [r.table_name]); if (x.rows[0].t) exist.push(r.table_name); }
ok('Every table that exists is now live', missing.every(t => !exist.includes(t)), missing.filter(t => exist.includes(t)));
console.log(`${pass} passed, ${fail} failed`);

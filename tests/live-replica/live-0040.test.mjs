// Migration 0040 (Notes) on the live-schema replica: roles, request flow, stock detection, delete rights, reset script.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 400)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m40 = fs.readFileSync(path.join(dir, '0040_notes.sql'), 'utf8');
try { await db.exec(m40); await db.exec(m40); ok('0040 runs twice', true); } catch (e) { ok('0040 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const med = (await q(db, `insert into medicines(branch_id,name,strength,mrp,selling_price) values ($1,'Augmentin','625',200,200) returning id`, [B]))[0].id;
for (const [who, id] of [['billing', IDS.billing], ['inventory', IDS.inventory], ['pharmacist', IDS.pharmacist], ['admin', IDS.superAdmin]]) {
  const r = await as(id, `select note_save($1::jsonb) id`, [JSON.stringify({ kind: 'note', title: 'hello from ' + who })]);
  ok(`${who} can add a note`, !!r.rows?.[0]?.id, r.error);
}
let r = await as(IDS.billing, `select note_save($1::jsonb) id`, [JSON.stringify({ kind: 'request', medicine_id: med, qty: 2, customer_name: 'Rasheed', customer_phone: '98470 12345', due_date: '2026-12-31' })]);
const rid = r.rows?.[0]?.id; ok('Request saved; title taken from the medicine', !!rid, r.error);
ok('Medicine name filled from the medicine', (await q(db, `select medicine_name, customer_phone from shop_notes where id=$1`, [rid]))[0].medicine_name === 'Augmentin 625');
r = await as(IDS.billing, `select notes_summary() s`);
ok('Not in stock yet', r.rows[0].s.in_stock_now === 0 && r.rows[0].s.open_requests === 1, JSON.stringify(r));
await q(db, `insert into medicine_batches(branch_id,medicine_id,batch_no,expiry,qty,mrp) values ($1,$2,'A1',current_date+300,10,200)`, [B, med]);
r = await as(IDS.billing, `select notes_summary() s`);
ok('After stock arrives: "in stock now" = 1', r.rows[0].s.in_stock_now === 1, JSON.stringify(r));
r = await as(IDS.pharmacist, `select notes_list('active', 'request', 'rash', false) l`);
ok('Search by customer name; stock shown', r.rows[0].l.length === 1 && +r.rows[0].l[0].stock === 10, JSON.stringify(r).slice(0, 300));
for (const st of ['ordered', 'arrived', 'done']) await as(IDS.pharmacist, `select note_set_status($1, $2)`, [rid, st]);
const dn = (await q(db, `select status, done_by from shop_notes where id=$1`, [rid]))[0];
ok('Requested → Ordered → Arrived → Done (who did it kept)', dn.status === 'done' && dn.done_by === IDS.pharmacist, JSON.stringify(dn));
r = await as(IDS.pharmacist, `select note_delete($1)`, [rid]);
ok('Others cannot delete it', /Only the person/.test(r.error || ''), r.error);
r = await as(IDS.billing, `select note_delete($1)`, [rid]);
ok('Writer can delete it', !r.error, r.error);
r = await as(IDS.delivery, `select notes_list() l`);
ok('Delivery staff cannot use Notes', /Not authorised/.test(r.error || ''), r.error);
ok('Table is not reachable directly', !!(await as(IDS.billing, `select * from shop_notes`)).error);
ok('Visitors cannot call Notes', !(await q(db, `select has_function_privilege('anon','public.notes_list(text,text,text,boolean)','EXECUTE') x`))[0].x);
r = await as(IDS.billing, `select count(*)::int n from notes_team()`);
ok('Team list for "Assign to"', r.rows?.[0]?.n >= 3, r.error);
// the go-live reset script still works with notes present (shop_notes points at medicines and customers)
await q(db, `select note_save('{"kind":"request","medicine_name":"x"}'::jsonb)`).catch(() => {});
await asUser(db, IDS.billing); await q(db, `select note_save('{"kind":"request","medicine_id":"${med}"}'::jsonb)`); await asOwner(db);
try { await db.exec(fs.readFileSync(path.join(HERE, '../../database/maintenance/reset_test_data_for_go_live.sql'), 'utf8')); ok('Go-live reset script still runs and clears notes', +(await q(db, `select count(*) n from shop_notes`))[0].n === 0); }
catch (e) { ok('Go-live reset script still runs', false, e.message); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

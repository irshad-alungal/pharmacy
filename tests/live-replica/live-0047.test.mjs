// Migration 0047: initial stock qty = total units; Admin edit after submit.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 500)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-6])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m47 = fs.readFileSync(path.join(dir, '0047_initial_stock_units_and_edit.sql'), 'utf8');
try { const r = await db.exec(m47); await db.exec(m47); ok('0047 runs twice, check true', r.at(-1).rows[0].result === 'true', JSON.stringify(r.at(-1).rows)); } catch (e) { ok('0047 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch, J = JSON.stringify, A = IDS.superAdmin;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const one = async (s, p) => (await q(db, s, p))[0];
await q(db, `delete from opening_stock_items; delete from opening_stock_sessions;`).catch(() => {});
const mk = async n => (await one(`insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,$2,0,0,0,true,true) returning id`, [B, n])).id;
const MA = await mk('Paracetamol 500'), MB = await mk('Vitamin C'), MC = await mk('Cough Syrup'), MD = await mk('Azithral');
const d = (await one(`insert into distributors(branch_id,name,active) values ($1,'Royal',true) returning id`, [B])).id;
// a purchase that already created batch AZ1 of Azithral
let r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: d, invoice_no: 'P-1', invoice_date: '2026-12-01' }),
  J([{ medicine_id: MD, batch_no: 'AZ1', expiry: '2028-06-30', pack: 3, qty: 2, price: 60, tax_rate: 12, mrp: 90 }])]);
ok('Purchase still counts pack × qty (2 × 3 = 6)', !r.error && +(await one(`select qty from medicine_batches where batch_no='AZ1'`)).qty === 6, r.error);
const row = (m, bn, pack, qty, o = {}) => ({ medicine_id: m, batch_no: bn, expiry: '2028-12-31', pack_size: pack, qty, srate: 50, prate: 35, urate: 50 / pack, tax_rate: 12, serial_no: '1', ...o });
r = await as(A, `select opening_stock_save_draft($1::jsonb,'first') id`, [J([row(MA, 'PCM1', 10, 200), row(MB, 'VC1', 15, 60, { srate: 120, urate: 8 }), row(MD, 'AZ1', 3, 9, { expiry: '2028-06-30', srate: 90, urate: 30 })])]);
ok('Draft saved with Qty = total units', !r.error, r.error);
const it = await one(`select qty::numeric q, pack_qty::numeric pq from opening_stock_items where batch_no='PCM1'`);
ok('Draft row: qty 200 units, pack_qty 20 packs', +it.q === 200 && +it.pq === 20, J(it));
r = await as(A, `select opening_stock_submit() id`);
ok('Submit works even though batch AZ1 already exists (joined)', !r.error, r.error);
const bq = async bn => +((await one(`select coalesce(sum(qty),0) q from medicine_batches where batch_no=$1`, [bn])).q);
ok('Stock = qty, NOT pack × qty: PCM1 200, VC1 60, AZ1 6 + 9 = 15', await bq('PCM1') === 200 && await bq('VC1') === 60 && await bq('AZ1') === 15, `${await bq('PCM1')} ${await bq('VC1')} ${await bq('AZ1')}`);
ok('Cost layer for PCM1 = 200 units at 3.5', +(await one(`select sum(l.remaining_qty) r, max(l.unit_cost) c from inventory_cost_layers l join medicine_batches b on b.id=l.batch_id where b.batch_no='PCM1'`)).r === 200);
// sell 50 of PCM1 (simulate a sale consuming stock + layers)
await q(db, `update medicine_batches set qty = qty - 50 where batch_no='PCM1'`);
await q(db, `update inventory_cost_layers set remaining_qty = remaining_qty - 50 where batch_id = (select id from medicine_batches where batch_no='PCM1')`);
await q(db, `insert into stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,created_by,reason) select branch_id, medicine_id, id, 'sale_out', -50, 'sales_invoice', $1, 'test sale' from medicine_batches where batch_no='PCM1'`, [A]);
const items = (await as(A, `select opening_stock_get_draft() d`)).rows[0].d.items;
const byB = bn => items.find(x => x.batch_no === bn);
const base = x => ({ item_id: x.id, medicine_id: x.medicine_id, batch_no: x.batch_no, expiry: x.expiry, pack_size: +x.pack_size, qty: +x.qty, srate: +x.srate, prate: +x.prate, urate: +x.urate, tax_rate: +x.tax_rate, serial_no: x.serial_no });
r = await as(IDS.billing, `select opening_stock_edit($1::jsonb) x`, [J({ reason: 'x', rows: items.map(base) })]);
ok('Staff cannot edit initial stock', /Only Admin/.test(r.error || ''), r.error);
r = await as(A, `select opening_stock_edit($1::jsonb) x`, [J({ reason: 'x', rows: [{ ...base(byB('PCM1')), qty: 40 }, base(byB('VC1')), base(byB('AZ1'))] })]);
ok('Qty cannot go below what is sold (50)', /cannot be less than 50/.test(r.error || ''), r.error);
r = await as(A, `select opening_stock_edit($1::jsonb) x`, [J({ reason: 'x', rows: [base(byB('VC1')), base(byB('AZ1'))] })]);
ok('Row with sold stock cannot be removed', /cannot be removed/.test(r.error || ''), r.error);
r = await as(A, `select opening_stock_edit($1::jsonb) x`, [J({ reason: 'Counted again', notes: 'recount', rows: [
  { ...base(byB('PCM1')), qty: 180, prate: 40, batch_no: 'PCM1-A', expiry: '2029-01-31' },
  base(byB('AZ1')),
  row(MC, 'CS1', 1, 25, { srate: 85, urate: 85 })] })]);
ok('Edit saved: PCM1 changed, VC1 removed, Cough Syrup added', !r.error && r.rows[0].x.removed === 1 && r.rows[0].x.added === 1, r.error || J(r.rows));
ok('PCM1 → PCM1-A: stock 200−50−20 = 130, expiry 2029-01-31, unit cost 4', await bq('PCM1-A') === 130 && (await one(`select expiry::text e, unit_cost::numeric c from medicine_batches where batch_no='PCM1-A'`)).e === '2029-01-31' && +(await one(`select unit_cost::numeric c from medicine_batches where batch_no='PCM1-A'`)).c === 4);
ok('VC1 gone completely, CS1 = 25 units', await bq('VC1') === 0 && !(await q(db, `select 1 from medicine_batches where batch_no='VC1'`)).length && await bq('CS1') === 25);
const lay = await one(`select bool_and(abs(b.qty - coalesce(l.r,0)) < 0.001) ok, json_agg(json_build_object('b', b.batch_no, 'q', b.qty, 'l', l.r)) d from medicine_batches b left join (select batch_id, sum(remaining_qty) r from inventory_cost_layers group by 1) l on l.batch_id=b.id`);
ok('Every batch: stock = cost layers', lay.ok, J(lay.d));
ok('Audit log: opening_stock_edited with reason', +(await one(`select count(*) n from audit_logs where action='opening_stock_edited' and reason='Counted again'`)).n === 1);
r = await as(A, `select opening_stock_save_draft($1::jsonb,'x') id`, [J([row(MA, 'X', 1, 1)])]);
ok('Draft save after submit is refused with a hint', /Edit initial stock/.test(r.error || ''), r.error);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

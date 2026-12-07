// Migration 0051: MRP search, purchase history, initial-stock bulk update — on the live-schema replica.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 600)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-9]|50)_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m51 = fs.readFileSync(path.join(dir, '0051_mrp_search_purchase_history_stock_bulk.sql'), 'utf8');
try { await db.exec(m51); await db.exec(m51); ok('0051 runs twice', true); } catch (e) { ok('0051 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch, J = JSON.stringify, A = IDS.superAdmin, S = IDS.billing;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const one = async (s, p) => (await q(db, s, p))[0];
await q(db, `delete from opening_stock_items; delete from opening_stock_sessions;`).catch(() => {});
const mk = async (n, mrp = 0) => (await one(`insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,$2,$3,$3,12,true,true) returning id`, [B, n, mrp])).id;
const MA = await mk('Paracetamol 500'), MB = await mk('Vitamin C'), MC = await mk('Cough Syrup'), MD = await mk('Azithral'), ME = await mk('Glycomet 500', 19.6);
const d1 = (await one(`insert into distributors(branch_id,name,active) values ($1,'Royal Pharma',true) returning id`, [B])).id;
const d2 = (await one(`insert into distributors(branch_id,name,active) values ($1,'Bismik Agencies',true) returning id`, [B])).id;
// two purchases of Azithral (2 batches) + another medicine on the same bill, so row numbers matter
let r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: d1, invoice_no: 'RP-101', invoice_date: '2026-11-01' }),
  J([{ medicine_id: MA, batch_no: 'PX', expiry: '2028-06-30', pack: 10, qty: 5, price: 20, tax_rate: 12, mrp: 30 },
     { medicine_id: MD, batch_no: 'AZ1', expiry: '2028-06-30', pack: 3, qty: 10, price: 60, discount: 60, tax_rate: 12, mrp: 90 }])]);
const P1 = r.rows?.[0]?.id; ok('purchase 1', !!P1, r.error);
r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: d2, invoice_no: 'BS-7', invoice_date: '2026-12-02' }),
  J([{ medicine_id: MD, batch_no: 'AZ2', expiry: '2029-01-31', pack: 3, qty: 4, free_qty: 1, price: 66, tax_rate: 12, mrp: 96 }])]);
const P2 = r.rows?.[0]?.id; ok('purchase 2', !!P2, r.error);

// ---- 1 · MRP search
const mrp = async (u, x) => { const r = await as(u, `select billing_mrp_search($1) r`, [x]); return r.error ? r : r.rows[0].r; };
let m = await mrp(S, 90);
ok('MRP 90 (strip of 3) finds Azithral (pack MRP)', Array.isArray(m) && m.some(x => x.name === 'Azithral' && x.match === 'pack'), J(m));
m = await mrp(S, 30);
ok('MRP 30 finds Azithral (unit MRP 30) and Paracetamol (strip 30)', m.some(x => x.name === 'Azithral' && x.match === 'unit') && m.some(x => x.name === 'Paracetamol 500' && x.match === 'pack'), J(m.map(x => [x.name, x.match])));
m = await mrp(S, 19.6);
ok('MRP 19.60 finds Glycomet by the medicine MRP (no stock)', m.some(x => x.name === 'Glycomet 500' && +x.stock === 0), J(m));
ok('in-stock medicines listed before out-of-stock', m.length === 1 || +m[0].stock > 0, J(m));
const az = (await mrp(S, 96)).find(x => x.name === 'Azithral');
ok('result carries stock and the matching batch', az && +az.stock === 45 && az.batches.find(b => b.batch_no === 'AZ2').match && !az.batches.find(b => b.batch_no === 'AZ1').match, J(az));
ok('result has the billing fields', ['id', 'name', 'mrp', 'tax_rate', 'shelf_location', 'discount_percentage'].every(k => k in az));
r = await as(S, `select billing_mrp_search(0) r`); ok('MRP 0 refused', /Enter the MRP/.test(r.error || ''), r.error);
m = await mrp(S, 123.45); ok('no match → empty list', Array.isArray(m) && !m.length);

// ---- 2 · purchase history
const az2 = (await one(`select id from medicine_batches where batch_no='AZ2'`)).id, az1 = (await one(`select id from medicine_batches where batch_no='AZ1'`)).id;
const hist = async (u, b) => (await as(u, `select billing_purchase_history($1,$2) h`, [MD, b])).rows[0].h;
let h = await hist(A, az1);
ok('admin: 2 purchase entries', h.admin && h.entries.length === 2, J(h));
ok('the billed batch (AZ1) first, then the rest newest first', h.entries[0].batch_no === 'AZ1' && h.entries[0].current && h.entries[1].batch_no === 'AZ2', J(h.entries.map(e => e.batch_no)));
const e1 = h.entries[0];
ok('distributor, bill no., purchase no., date', e1.distributor === 'Royal Pharma' && e1.bill_no === 'RP-101' && e1.purchase_no != null && e1.bill_date === '2026-11-01', J(e1));
ok('row no. in the bill = 1 (Azithral before Paracetamol)', +e1.row_no === 1, e1.row_no);
ok('qty, pack, rate, discount ₹60 = 10%, GST 12', +e1.qty_packs === 10 && +e1.pack === 3 && +e1.rate === 60 && +e1.disc_amt === 60 && +e1.disc_pct === 10 && +e1.gst === 12, J(e1));
ok('cost per unit = 540 / 30 = 18, MRP per unit 30', +e1.cost_unit === 18 && +e1.mrp_unit === 30, J(e1));
const e2 = h.entries[1];
ok('free qty counted in the unit cost: 264 / 15 = 17.6', +e2.units === 15 && +e2.cost_unit === 17.6, J(e2));
h = await hist(S, az2);
ok('staff: same rows, no rates / costs', !h.admin && h.entries.length === 2 && h.entries[0].batch_no === 'AZ2' && h.entries[0].rate == null && h.entries[0].cost_unit == null && h.entries[0].distributor === 'Bismik Agencies', J(h.entries[0]));

// ---- 3 · initial stock with an opening-stock entry, then bulk update
const row = (mm, bn, pack, qty, o = {}) => ({ medicine_id: mm, batch_no: bn, expiry: '2028-12-31', pack_size: pack, qty, srate: 50, prate: 35, urate: 50 / pack, tax_rate: 12, serial_no: '1', ...o });
r = await as(A, `select opening_stock_save_draft($1::jsonb,'first') id`, [J([row(MA, 'PCM1', 10, 200), row(MB, 'VC1', 15, 60, { srate: 120, urate: 8 }), row(MD, 'AZ0', 3, 9, { srate: 90, urate: 30, distributor_id: d1 })])]);
r = await as(A, `select opening_stock_submit() id`); ok('initial stock submitted', !r.error, r.error);
h = await hist(A, null);
ok('purchase history also lists the initial-stock entry', h.entries.some(e => e.kind === 'opening' && e.batch_no === 'AZ0' && e.bill_no === 'Initial stock' && +e.cost_unit === 11.6667 && e.distributor === 'Royal Pharma'), J(h.entries.map(e => [e.kind, e.batch_no, e.cost_unit])));
// sell 50 PCM1
await q(db, `update medicine_batches set qty = qty - 50 where batch_no='PCM1'`);
await q(db, `update inventory_cost_layers set remaining_qty = remaining_qty - 50 where batch_id = (select id from medicine_batches where batch_no='PCM1')`);
await q(db, `insert into stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,created_by,reason) select branch_id, medicine_id, id, 'sale_out', -50, 'sales_invoice', $1, 'test sale' from medicine_batches where batch_no='PCM1'`, [A]);
let items = (await as(A, `select opening_stock_get_draft() d`)).rows[0].d.items;
const byB = bn => items.find(x => x.batch_no === bn);
ok('get_draft shows used 50 and stock now 150 for PCM1', +byB('PCM1').used === 50 && +byB('PCM1').stock_now === 150 && +byB('VC1').used === 0, J(byB('PCM1')));
const base = x => ({ item_id: x.id, medicine_id: x.medicine_id, batch_no: x.batch_no, expiry: x.expiry, pack_size: +x.pack_size, qty: +x.qty, srate: +x.srate, prate: +x.prate, urate: +x.urate, tax_rate: +x.tax_rate, serial_no: x.serial_no });
const bulk = (u, p) => as(u, `select opening_stock_bulk_update($1::jsonb) x`, [J(p)]);
r = await bulk(S, { reason: 'x', rows: [base(byB('VC1'))] }); ok('staff cannot bulk update', /Only Admin/.test(r.error || ''), r.error);
r = await bulk(A, { reason: '', rows: [base(byB('VC1'))] }); ok('reason required', /reason/.test(r.error || ''), r.error);
r = await bulk(A, { reason: 'x', rows: [] }); ok('nothing to save refused', /No changes/.test(r.error || ''), r.error);
r = await bulk(A, { reason: 'x', rows: [{ ...base(byB('PCM1')), qty: 40, row: '7' }] });
ok('qty below sold (50) refused, Excel row named', /Row 7 .*50 unit\(s\) already sold.*cannot be less than 50/.test(r.error || ''), r.error);
r = await bulk(A, { reason: 'x', rows: [], remove: [byB('PCM1').id] }); ok('sold row cannot be removed', /cannot be removed/.test(r.error || ''), r.error);
r = await bulk(A, { reason: 'x', rows: [{ ...base(byB('VC1')), qty: 0 }] }); ok('qty 0 refused', /check batch/.test(r.error || ''), r.error);
r = await bulk(A, { reason: 'x', rows: [row(MB, 'VC1', 15, 5)] }); ok('adding a batch that is already in the initial stock refused', /already in the initial stock/.test(r.error || ''), r.error);
const before = +(await one(`select count(*) n from opening_stock_items`)).n;
r = await bulk(A, { reason: 'Stock count corrected', source: 'excel', rows: [
  { ...base(byB('PCM1')), qty: 50 },                                 // = sold: allowed, stock 0
  { ...base(byB('AZ0')), qty: 12, prate: 45, expiry: '2029-03-31' },
  row(MC, 'CS1', 1, 25, { srate: 85, urate: 85, distributor_name: 'New Agency' })], remove: [byB('VC1').id] });
ok('bulk saved: 2 changed, 1 added, 1 removed', !r.error && r.rows[0].x.changed === 2 && r.rows[0].x.added === 1 && r.rows[0].x.removed === 1, r.error || J(r.rows));
const bq = async bn => +((await one(`select coalesce(sum(qty),0) q from medicine_batches where batch_no=$1`, [bn])).q);
ok('PCM1 qty = sold → stock 0', await bq('PCM1') === 0);
ok('AZ0 12 units, expiry and unit cost changed', await bq('AZ0') === 12 && (await one(`select expiry::text e, unit_cost::numeric c from medicine_batches where batch_no='AZ0'`)).e === '2029-03-31' && +(await one(`select unit_cost::numeric c from medicine_batches where batch_no='AZ0'`)).c === 15);
ok('VC1 removed, CS1 added with a new distributor', await bq('VC1') === 0 && await bq('CS1') === 25 && !!(await one(`select 1 x from distributors where name='New Agency'`)));
ok('rows: 3 − 1 + 1', +(await one(`select count(*) n from opening_stock_items`)).n === before);
const lay = await one(`select bool_and(abs(b.qty - coalesce(l.r,0)) < 0.001) ok, json_agg(json_build_object('b', b.batch_no, 'q', b.qty, 'l', l.r)) d from medicine_batches b left join (select batch_id, sum(remaining_qty) r from inventory_cost_layers group by 1) l on l.batch_id=b.id`);
ok('every batch: stock = cost layers', lay.ok, J(lay.d));
const au = await one(`select after_data a from audit_logs where action='opening_stock_edited' and reason='Stock count corrected'`);
ok('audit log with source excel and the changes', au && au.a.source === 'excel' && au.a.changes.length === 3, J(au));
ok('purchases untouched: AZ1 30, AZ2 15', await bq('AZ1') === 30 && await bq('AZ2') === 15);
// medicine of a row changed (unsold) → moved
items = (await as(A, `select opening_stock_get_draft() d`)).rows[0].d.items;
r = await bulk(A, { reason: 'wrong medicine', rows: [{ ...base(items.find(x => x.batch_no === 'CS1')), medicine_id: MB }] });
ok('unsold row moved to another medicine', !r.error && await bq('CS1') === 25 && (await one(`select m.name from medicine_batches b join medicines m on m.id=b.medicine_id where b.batch_no='CS1'`)).name === 'Vitamin C', r.error);
r = await bulk(A, { reason: 'x', rows: [{ ...base(items.find(x => x.batch_no === 'PCM1')), medicine_id: MB }] });
ok('sold row cannot move to another medicine', /cannot be moved to another medicine/.test(r.error || ''), r.error);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

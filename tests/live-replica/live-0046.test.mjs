// Migration 0046: every detail of a posted purchase bill can be edited by Admin.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 500)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-5])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m46 = fs.readFileSync(path.join(dir, '0046_purchase_edit_everything.sql'), 'utf8');
try { const r = await db.exec(m46); await db.exec(m46); ok('0046 runs twice, check true', r.at(-1).rows[0].result === 'true', JSON.stringify(r.at(-1).rows)); } catch (e) { ok('0046 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch, J = JSON.stringify, A = IDS.superAdmin;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const one = async (s, p) => (await q(db, s, p))[0];
const d1 = (await one(`insert into distributors(branch_id,name,active) values ($1,'Royal',true) returning id`, [B])).id;
const d2 = (await one(`insert into distributors(branch_id,name,active) values ($1,'Malabar',true) returning id`, [B])).id;
const mk = async n => (await one(`insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,$2,10,10,12,true,true) returning id`, [B, n])).id;
const MA = await mk('Alpha'), MB = await mk('Beta'), MC = await mk('Gamma');
const ln = (m, bn, qty, o = {}) => ({ medicine_id: m, batch_no: bn, expiry: '2028-06-30', pack: 10, qty, free_qty: 0, price: 50, tax_rate: 12, mrp: 100, ...o });
let r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,$3::jsonb,null) id`, [J({ distributor_id: d1, invoice_no: 'INV-1', invoice_date: '2026-12-01', payment_terms: 'credit' }),
  J([ln(MA, 'A1', 5), ln(MB, 'B1', 3)]), J({ amount: 100, method: 'cash', reference: 'c1' })]);
const P = r.rows?.[0]?.id; ok('purchase posted with ₹100 cash paid', !!P, r.error);
const L0 = await as(A, `select purchase_edit_load($1) d`, [P]); if (L0.error) console.log("LOAD ERR", L0.error); const L = L0.rows[0].d;
ok('Load: 2 lines + 1 payment', L.items.length === 2 && L.payments.length === 1 && +L.paid === 100, J(L).slice(0, 300));
const la = L.items.find(x => x.name === 'Alpha'), lb = L.items.find(x => x.name === 'Beta');
const base = it => ({ purchase_item_id: it.purchase_item_id, medicine_id: it.medicine_id, batch_no: it.batch_no, expiry: it.expiry, pack: +it.pack, qty: +it.qty, free_qty: +it.free_qty, price: +it.price, tax_rate: +it.tax_rate, mrp: +it.mrp });
const qty = async bn => +((await one(`select coalesce(sum(qty),0) q from medicine_batches where batch_no=$1`, [bn])).q);
// change medicine Beta → Gamma, pack 10 → 15 on Alpha, header details, payments, distributor
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P, J({ reason: 'Wrong medicine and pack', distributor_id: d2, invoice_no: 'INV-1B', invoice_date: '2026-12-02',
  due_date: '2026-12-30', order_no: 'ORD-9', order_date: '2026-11-28', payment_terms: 'cash', printed_total: 999, notes: 'checked',
  items: [{ ...base(la), pack: 15 }, { ...base(lb), medicine_id: MC, batch_no: 'G1' }],
  payments: [{ id: L.payments[0].id, amount: 150, method: 'upi', reference: 'UPI-77' }, { amount: 50, method: 'cash' }] })]);
ok('Edit saved: medicine, pack, distributor, header, payments', !r.error, r.error);
const inv = await one(`select distributor_id, supplier_invoice_no, order_no, order_date::text od, payment_terms, printed_total::numeric pt, due_date::text dd, notes, total::numeric t from purchase_invoices where id=$1`, [P]);
ok('Header saved (distributor, invoice no, order ref/date, terms, printed total, due date, notes)', inv.distributor_id === d2 && inv.supplier_invoice_no === 'INV-1B' && inv.order_no === 'ORD-9' && inv.od === '2026-11-28' && inv.payment_terms === 'cash' && +inv.pt === 999 && inv.dd === '2026-12-30' && inv.notes === 'checked', J(inv));
ok('Stock moved: Alpha A1 = 5×15 = 75, Beta B1 = 0, Gamma G1 = 30', await qty('A1') === 75 && await qty('B1') === 0 && await qty('G1') === 30, `${await qty('A1')} ${await qty('B1')} ${await qty('G1')}`);
const pays = await q(db, `select amount::numeric a, method, reference, status, distributor_id from supplier_payments where purchase_invoice_id=$1 order by created_at`, [P]);
ok('Payments: old one reversed, ₹150 UPI + ₹50 cash posted to the new distributor', pays.filter(x => x.status === 'posted').map(x => `${+x.a}${x.method}${x.distributor_id === d2}`).sort().join() === ['150upitrue', '50cashtrue'].sort().join() && pays.some(x => x.status === 'reversed'), J(pays));
const bal = async d => +(await as(A, `select distributor_balance($1) b`, [d])).rows[0].b;
ok('Old distributor balance 0, new = total − 200', Math.abs(await bal(d1)) < 0.01 && Math.abs((await bal(d2)) - (+inv.t - 200)) < 0.01, `${await bal(d1)} / ${await bal(d2)} / ${inv.t}`);
ok('Ledger balanced', +(await one(`select round(sum(debit)-sum(credit),2) d from financial_ledger`)).d === 0);
// sell some Alpha, then try to change its medicine → refused; qty change still fine
await q(db, `update medicine_batches set qty = qty - 20 where batch_no='A1'`);
await q(db, `update inventory_cost_layers set remaining_qty = remaining_qty - 20 where batch_id=(select id from medicine_batches where batch_no='A1')`);
const L2 = (await as(A, `select purchase_edit_load($1) d`, [P])).rows[0].d;
const la2 = L2.items.find(x => x.name === 'Alpha'), lg = L2.items.find(x => x.name === 'Gamma');
ok('Load shows the sold line as used', la2.used === true && +la2.sold_base === 20, J(la2));
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P, J({ reason: 'x', invoice_no: 'INV-1B', items: [{ ...base(la2), medicine_id: MB }, base(lg)] })]);
ok('Sold line: medicine change refused with a clear message', /already sold, so its medicine cannot be changed/.test(r.error || ''), r.error);
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P, J({ reason: 'Expiry and rate fix', invoice_no: 'INV-1B', items: [{ ...base(la2), qty: 4, price: 55, expiry: '2028-08-31', batch_no: 'A1-X' }, base(lg)] })]);
ok('Sold line: qty, rate, expiry and batch no. (own batch) still change', !r.error && await qty('A1-X') === 40 && (await one(`select expiry::text e from medicine_batches where batch_no='A1-X'`)).e === '2028-08-31', r.error);
// shared batch: another bill with the same batch
r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: d1, invoice_no: 'INV-2', invoice_date: '2026-12-03' }), J([ln(MC, 'G1', 2)])]);
const P2 = r.rows?.[0]?.id; ok('Second bill uses batch G1 too', !!P2, r.error);
const L3 = (await as(A, `select purchase_edit_load($1) d`, [P])).rows[0].d, lg3 = L3.items.find(x => x.name === 'Gamma');
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P, J({ reason: 'Batch printed G2', invoice_no: 'INV-1B', items: [base(L3.items.find(x => x.name === 'Alpha')), { ...base(lg3), batch_no: 'G2' }] })]);
ok('Shared batch renamed → stock moved to new batch G2 (30), G1 keeps the other bill (20)', !r.error && await qty('G2') === 30 && await qty('G1') === 20, r.error);
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P, J({ reason: 'x', invoice_no: 'INV-1B', items: (await as(A, `select purchase_edit_load($1) d`, [P])).rows[0].d.items.map(base), payments: [{ amount: 99999, method: 'cash' }] })]);
ok('Payments above the total refused', /more than the new total/.test(r.error || ''), r.error);
ok('Ledger balanced at the end', +(await one(`select round(sum(debit)-sum(credit),2) d from financial_ledger`)).d === 0);
const lay = await one(`select bool_and(abs(b.qty - coalesce(l.r,0)) < 0.001) ok from medicine_batches b left join (select batch_id, sum(remaining_qty) r from inventory_cost_layers group by 1) l on l.batch_id=b.id`);
ok('Every batch: stock = cost layers', lay.ok);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

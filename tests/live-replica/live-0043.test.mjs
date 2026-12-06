// Migration 0043 (Admin edits of sales bills, purchase bills and returns) on the live-schema replica.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 500)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-2])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m43 = fs.readFileSync(path.join(dir, '0043_admin_bill_edits.sql'), 'utf8');
try { await db.exec(m43); await db.exec(m43); ok('0043 runs twice', true); } catch (e) { ok('0043 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch, J = JSON.stringify;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const one = async (sql, p) => (await q(db, sql, p))[0];
const A = IDS.superAdmin;

// ---------------------------------------------------------------- data: two purchases, a customer, one sale
const dist = (await one(`insert into distributors(branch_id,name,active) values ($1,'Royal Pharma',true) returning id`, [B])).id;
const dist2 = (await one(`insert into distributors(branch_id,name,active) values ($1,'Other Dist',true) returning id`, [B])).id;
const mk = async (n, mrp) => (await one(`insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,$2,$3,$3,12,true,true) returning id`, [B, n, mrp])).id;
const M1 = await mk('Dolo 650', 10), M2 = await mk('Pan 40', 20), M3 = await mk('Azee 500', 30);
const header = (no, d = dist) => ({ distributor_id: d, invoice_no: no, invoice_date: '2026-11-20' });
const line = (m, bn, qty, free = 0, price = 6, mrp = 10) => ({ medicine_id: m, batch_no: bn, expiry: '2028-06-30', pack: 1, qty, free_qty: free, price, tax_rate: 12, mrp });
let r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J(header('RP-1')), J([line(M1, 'D1', 50), line(M2, 'P1', 30, 0, 12, 20)])]);
const P1 = r.rows?.[0]?.id; ok('purchase 1 posted', !!P1, r.error);
r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J(header('RP-2')), J([line(M3, 'AZ1', 20, 2, 5)])]);
const P2 = r.rows?.[0]?.id; ok('purchase 2 posted (20 + 2 free)', !!P2, r.error);
const cust = (await one(`insert into customers(branch_id,name,phone,credit_limit,active) values ($1,'Rasheed','9847012345',5000,true) returning id`, [B])).id;
const batch = async bn => (await one(`select id, qty::numeric qty from medicine_batches where batch_no=$1`, [bn]));
const sell = async (med, qty, cartN) => {
  await asUser(db, IDS.billing);
  try {
    const cart = '11111111-0000-0000-0000-0000000000' + cartN;
    const a = (await one(`select billing_allocate($1,$2,$3) a`, [cart, med, qty])).a;
    const items = a.rows.map(x => ({ batch_id: x.batch_id, qty: x.qty }));
    const t = (await one(`select sum(c.total_amount) t
      from jsonb_array_elements($1::jsonb) x join medicine_batches b on b.id=(x->>'batch_id')::uuid join medicines m on m.id=b.medicine_id
      cross join lateral billing_calc_line(coalesce(b.mrp, m.mrp), (x->>'qty')::numeric, 0, coalesce(b.tax_rate, m.tax_rate), true) c`, [J(items)])).t;
    return (await one(`select finalize_sale_v3(null,$1::jsonb,$3::jsonb,0,$2,null,null) id`, [J(items), cart, J([{ method: 'cash', amount: +t }])])).id;
  } finally { await asOwner(db); }
};
const S1 = await sell(M1, 10, 'b1');
ok('sale of 10 Dolo', !!S1);
const inv0 = await one(`select invoice_no, total from sales_invoices where id=$1`, [S1]);
const ledNet = async (id) => Object.fromEntries((await q(db, `select account || coalesce(':' || party_id::text, '') k, round(sum(debit-credit),2)::numeric n from financial_ledger where ref_id=$1 group by 1`, [id])).map(x => [x.k, +x.n]).filter(x => x[1] !== 0));
const balanced = async () => +(await one(`select round(sum(debit) - sum(credit), 2) d from financial_ledger`)).d === 0;

// ---------------------------------------------------------------- 1 · sales bill
r = await as(IDS.billing, `select sale_edit_load($1) d`, [S1]);
ok('Staff cannot edit bills', /Only Admin/.test(r.error || ''), r.error);
r = await as(A, `select sale_edit_load($1) d`, [S1]);
const L = r.rows?.[0]?.d;
ok('Admin loads the bill: 1 line, cash paid, not blocked', L?.items?.length === 1 && +L.payments.cash === +inv0.total && !L.blocked, J(L).slice(0, 300));
const D1 = (await batch('D1')).id, PB = (await batch('P1')).id;
const it1 = L.items[0];
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ items: [{ sales_item_id: it1.sales_item_id, batch_id: D1, qty: 10 }], payments: [{ method: 'cash', amount: 100 }] })]);
ok('Reason is required', /reason/.test(r.error || ''), r.error);
// qty 10 → 12, add 3 Pan 40, part credit to the customer
const before = { d1: +(await batch('D1')).qty, p1: +(await batch('P1')).qty };
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ reason: 'Customer took 2 more and Pan 40', customer_id: cust,
  items: [{ sales_item_id: it1.sales_item_id, batch_id: D1, qty: 12, mrp: 10, discount_pct: 0, gst_pct: 12 }, { batch_id: PB, qty: 3, mrp: 20, discount_pct: 0, gst_pct: 12 }],
  payments: [{ method: 'cash', amount: 100 }], expected_total: 180 })]);
ok('Sale edited: 12 Dolo + 3 Pan = ₹180, ₹100 cash + ₹80 credit', +r.rows?.[0]?.x?.total === 180, r.error);
ok('Stock: Dolo −2 more, Pan −3', +(await batch('D1')).qty === before.d1 - 2 && +(await batch('P1')).qty === before.p1 - 3);
const invE = await one(`select invoice_no, total, customer_id, edit_count, created_at from sales_invoices where id=$1`, [S1]);
ok('Same bill number, edit counted, customer set', invE.invoice_no === inv0.invoice_no && invE.edit_count === 1 && invE.customer_id === cust);
let pays = await q(db, `select method, amount::numeric a from payments where invoice_id=$1 order by method`, [S1]);
ok('Payments: cash 100 + credit 80', J(pays.map(p => p.method + ':' + +p.a)) === J(['cash:100', 'credit:80']), J(pays));
ok('Customer dues = 80', +(await as(IDS.billing, `select customer_outstanding($1) d`, [cust])).rows[0].d === 80);
let net = await ledNet(S1);
ok('Ledger for the bill: sales −180, cash +100, receivables(customer) +80', net.sales === -180 && net.cash === 100 && net['receivables:' + cust] === 80, J(net));
ok('Whole ledger still balanced', await balanced());
const lay = await one(`select sum(remaining_qty)::numeric r from inventory_cost_layers where batch_id=$1`, [D1]);
ok('FIFO layers follow the stock (Dolo layers = batch qty)', +lay.r === +(await batch('D1')).qty, `${lay.r} vs ${(await batch('D1')).qty}`);
// price only: 10 % discount on Dolo, Pan removed, all cash
r = await as(A, `select sale_edit_load($1) d`, [S1]);
const L2 = r.rows[0].d, dl = L2.items.find(x => x.name === 'Dolo 650');
const mvBefore = +(await one(`select count(*) n from stock_movements where batch_id=$1`, [D1])).n;
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ reason: 'Discount given, Pan returned at counter', customer_id: cust,
  items: [{ sales_item_id: dl.sales_item_id, batch_id: D1, qty: 12, mrp: 10, discount_pct: 10, gst_pct: 12 }], payments: [{ method: 'upi', amount: 108 }] })]);
ok('Second edit: 12 × 10 − 10 % = ₹108 by UPI', +r.rows?.[0]?.x?.total === 108, r.error);
ok('Price-only change does not move Dolo stock', +(await one(`select count(*) n from stock_movements where batch_id=$1`, [D1])).n === mvBefore);
ok('Removed Pan 40 is back in stock', +(await batch('P1')).qty === before.p1);
net = await ledNet(S1);
ok('Ledger now: sales −108, upi +108, nothing left on cash / receivables', net.sales === -108 && net.upi === 108 && !net.cash && !net['receivables:' + cust], J(net));
ok('Customer dues back to 0', +(await as(IDS.billing, `select customer_outstanding($1) d`, [cust])).rows[0].d === 0);
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ reason: 'x', items: [{ batch_id: D1, qty: 9999 }], payments: [] })]);
ok('Cannot sell more than the stock', /Not enough stock/.test(r.error || ''), r.error);
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ reason: 'x', items: [{ sales_item_id: dl.sales_item_id, batch_id: D1, qty: 12, mrp: 50 }], payments: [] })]);
ok('Price cannot be above MRP', /printed MRP/.test(r.error || ''), r.error);
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ reason: 'x', items: [{ sales_item_id: dl.sales_item_id, batch_id: D1, qty: 12, mrp: 10, discount_pct: 10 }], payments: [] })]);
ok('Unpaid balance needs a customer', /Choose a customer/.test(r.error || ''), r.error);
ok('Audit log has both edits with reasons', +(await one(`select count(*) n from audit_logs where action='sale_edited' and entity_id=$1 and reason <> ''`, [S1])).n === 2);

// ---------------------------------------------------------------- 2 · sales return
const L3 = (await as(A, `select sale_edit_load($1) d`, [S1])).rows[0].d;
Object.assign(dl, L3.items.find(x => x.name === 'Dolo 650'));
r = await as(IDS.billing, `select process_sales_return_v2($1,$2::jsonb,'cash','wrong','wrong_medicine','refund') id`, [S1, J([{ sales_item_id: dl.sales_item_id, qty: 4, disposition: 'restock' }])]);
const SR = r.rows?.[0]?.id; ok('Sales return of 4 Dolo', !!SR, r.error);
r = await as(A, `select sale_edit_load($1) d`, [S1]);
ok('Bill with a return is blocked for editing (with the return number)', /return/.test(r.rows?.[0]?.d?.blocked || ''), J(r));
r = await as(A, `select sale_edit($1,$2::jsonb) x`, [S1, J({ reason: 'x', items: [{ sales_item_id: dl.sales_item_id, batch_id: D1, qty: 12, discount_pct: 10 }], payments: [{ method: 'upi', amount: 108 }] })]);
ok('sale_edit refuses while a return exists', /Edit or delete the return first/.test(r.error || ''), r.error);
const srTot0 = +(await one(`select total from sales_returns where id=$1`, [SR])).total;
const d1q = +(await batch('D1')).qty;
r = await as(IDS.billing, `select sales_return_edit_load($1) d`, [SR]);
ok('Staff cannot edit returns', /Only Admin/.test(r.error || ''), r.error);
r = await as(A, `select sales_return_edit($1,$2::jsonb) x`, [SR, J({ edit_reason: 'Only 1 strip came back', refund_method: 'upi', items: [{ sales_item_id: dl.sales_item_id, qty: 1, disposition: 'restock' }] })]);
ok('Return edited 4 → 1, refund by UPI', +r.rows?.[0]?.x?.total === Math.round(srTot0 / 4 * 100) / 100, r.error || J(r.rows));
ok('Stock: 3 units taken back out', +(await batch('D1')).qty === d1q - 3);
net = await ledNet(SR);
ok('Return ledger: sales_returns +total, upi −total, cash 0', net.sales_returns === +r.rows[0].x.total && net.upi === -r.rows[0].x.total && !net.cash, J(net));
ok('Return keeps its number', (await one(`select return_no from sales_returns where id=$1`, [SR])).return_no.startsWith('CN-'));
r = await as(A, `select sales_return_edit($1,$2::jsonb) x`, [SR, J({ edit_reason: 'x', items: [{ sales_item_id: dl.sales_item_id, qty: 50 }] })]);
ok('Cannot return more than sold', /more than sold/.test(r.error || ''), r.error);
r = await as(A, `select sales_return_edit($1,$2::jsonb) x`, [SR, J({ edit_reason: 'x', items: [] })]);
ok('Empty return refused unless deleting', /delete the whole return/.test(r.error || ''), r.error);
const d1q2 = +(await batch('D1')).qty;
r = await as(A, `select sales_return_edit($1,$2::jsonb) x`, [SR, J({ edit_reason: 'Entered by mistake', delete: true })]);
ok('Return deleted', r.rows?.[0]?.x?.deleted === true && !(await q(db, `select 1 from sales_returns where id=$1`, [SR])).length, r.error);
ok('Stock back, ledger for the return nets to 0', +(await batch('D1')).qty === d1q2 - 1 && Object.keys(await ledNet(SR)).length === 0, J(await ledNet(SR)));
r = await as(A, `select sale_edit_load($1) d`, [S1]);
ok('Bill can be edited again after the return is deleted', !r.rows?.[0]?.d?.blocked, J(r).slice(0, 200));
ok('Ledger balanced after return edits', await balanced());

// ---------------------------------------------------------------- 3 · purchase bill
const S2 = await sell(M3, 15, 'b2');
ok('15 Azee sold from purchase 2', !!S2);
const AZ = (await batch('AZ1')).id;
r = await as(A, `select purchase_edit_load($1) d`, [P2]);
const PL = r.rows?.[0]?.d, pl = PL?.items?.[0];
ok('Purchase load: sold 15 shown, not blocked', +pl?.sold_base === 15 && !PL.blocked, J(PL).slice(0, 300));
const pitem = { purchase_item_id: pl.purchase_item_id, medicine_id: M3, batch_no: 'AZ1', expiry: '2028-06-30', pack: 1, free_qty: 2, price: 5, tax_rate: 12, mrp: 10 };
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P2, J({ reason: 'x', invoice_no: 'RP-2', items: [{ ...pitem, qty: 10 }] })]);
ok('Cannot lower below what is sold', /already sold/.test(r.error || ''), r.error);
const bal = async () => +(await as(A, `select distributor_balance($1) b`, [dist])).rows[0].b;
const bal0 = await bal(), az0 = +(await batch('AZ1')).qty;
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P2, J({ reason: 'Bill had 18, rate 6', invoice_no: 'RP-2A', items: [{ ...pitem, qty: 18, price: 6, batch_no: 'AZ1X' }] })]);
ok('Purchase edited: 18 × 6 + 12 % = ₹120.96, new invoice no', +r.rows?.[0]?.x?.total === 120.96, r.error);
ok('Stock −2, batch number corrected', +(await one(`select qty from medicine_batches where id=$1`, [AZ])).qty === az0 - 2 && (await one(`select batch_no from medicine_batches where id=$1`, [AZ])).batch_no === 'AZ1X');
const layer = await one(`select received_qty::numeric rq, remaining_qty::numeric rm, unit_cost::numeric uc from inventory_cost_layers where batch_id=$1 and layer_type='paid'`, [AZ]);
const layAll = +(await one(`select sum(remaining_qty) r from inventory_cost_layers where batch_id=$1`, [AZ])).r;
ok('Paid layer: received 18, cost 6; layers left = stock (5)', +layer.rq === 18 && +layer.uc === 6 && layAll === 5 && +(await one(`select qty from medicine_batches where id=$1`, [AZ])).qty === 5, J(layer) + ' ' + layAll);
ok('Distributor balance follows the new total', Math.abs((await bal()) - (bal0 - 112 + 120.96)) < 0.01, `${bal0} → ${await bal()}`);
ok('Purchase number kept, edit counted', (await one(`select edit_count from purchase_invoices where id=$1`, [P2])).edit_count === 1);
// add a line then remove it
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P2, J({ reason: 'Missed a line', invoice_no: 'RP-2A', items: [{ ...pitem, qty: 18, price: 6, batch_no: 'AZ1X' }, line(M2, 'P2NEW', 10, 0, 12)] })]);
ok('Line added: Pan 40 batch P2NEW with 10 in stock', !r.error && +(await batch('P2NEW')).qty === 10, r.error);
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P2, J({ reason: 'Line was wrong', invoice_no: 'RP-2A', items: [{ ...pitem, qty: 18, price: 6, batch_no: 'AZ1X' }] })]);
ok('Line removed again: stock 0, total back to 120.96', +r.rows?.[0]?.x?.total === 120.96 && +(await batch('P2NEW')).qty === 0, r.error);
const P1load = (await as(A, `select purchase_edit_load($1) d`, [P1])).rows[0].d;
const doloLine = P1load.items.find(x => x.name === 'Dolo 650');
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P1, J({ reason: 'x', invoice_no: 'RP-1', items: [P1load.items.find(x => x.name === 'Pan 40')].map(x => ({ ...x, purchase_item_id: x.purchase_item_id, medicine_id: x.medicine_id, discount: 0 })) })]);
ok('A line with sold stock cannot be removed', /cannot be removed/.test(r.error || ''), r.error);
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P1, J({ reason: 'x', invoice_no: 'RP-2A', items: P1load.items.map(x => ({ ...x, discount: 0 })) })]);
ok('Duplicate supplier invoice no. refused', /already posted/.test(r.error || ''), r.error);
await as(A, `select record_supplier_payment($1, 100, 'cash', null, 'part', $2)`, [dist, P2]);
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P2, J({ reason: 'x', invoice_no: 'RP-2A', distributor_id: dist2, items: [{ ...pitem, qty: 18, price: 6, batch_no: 'AZ1X' }] })]);
ok('Distributor cannot change after a payment', /cannot be changed/.test(r.error || ''), r.error);
r = await as(A, `select purchase_edit($1,$2::jsonb) x`, [P2, J({ reason: 'x', invoice_no: 'RP-2A', items: [{ ...pitem, qty: 16, price: 5, batch_no: 'AZ1X' }], discount: 0 })]);
ok('Total cannot go below the amount paid', !r.error ? false : /already paid|already sold/.test(r.error), r.error);
ok('Ledger balanced after purchase edits', await balanced());

// ---------------------------------------------------------------- 4 · purchase return
r = await as(A, `select process_purchase_return_v2($1,$2::jsonb,'damaged strips','damaged') id`, [P1, J([{ purchase_item_id: doloLine.purchase_item_id, qty: 3 }])]);
const PR = r.rows?.[0]?.id; ok('Purchase return of 3 Dolo', !!PR, r.error);
r = await as(A, `select purchase_edit_load($1) d`, [P1]);
ok('Purchase with a return is blocked for editing', /purchase return/.test(r.rows?.[0]?.d?.blocked || ''));
const dq = +(await batch('D1')).qty, prb0 = await bal();
r = await as(A, `select purchase_return_edit($1,$2::jsonb) x`, [PR, J({ edit_reason: '5 strips went back', items: [{ purchase_item_id: doloLine.purchase_item_id, qty: 5 }] })]);
ok('Purchase return edited 3 → 5 (₹33.60)', +r.rows?.[0]?.x?.total === 33.6, r.error);
ok('Stock −2 more, distributor balance −13.44', +(await batch('D1')).qty === dq - 2 && Math.abs((await bal()) - (prb0 - 13.44)) < 0.01, `${await bal()}`);
r = await as(A, `select purchase_return_edit($1,$2::jsonb) x`, [PR, J({ edit_reason: 'x', items: [{ purchase_item_id: doloLine.purchase_item_id, qty: 9999 }] })]);
ok('Cannot return more than purchased', /more than the purchased/.test(r.error || ''), r.error);
r = await as(A, `select purchase_return_edit($1,$2::jsonb) x`, [PR, J({ edit_reason: 'Distributor refused the return', delete: true })]);
ok('Purchase return deleted: stock back, ledger nets to 0', r.rows?.[0]?.x?.deleted && +(await batch('D1')).qty === dq + 3 && Object.keys(await ledNet(PR)).length === 0, r.error || J(await ledNet(PR)));
r = await as(A, `select purchase_edit_load($1) d`, [P1]);
ok('Purchase editable again', !r.rows?.[0]?.d?.blocked);
ok('Ledger balanced at the end', await balanced());
const layersOk = await one(`select bool_and(abs(b.qty - coalesce(l.r,0)) < 0.001) ok, json_agg(json_build_object('b', b.batch_no, 'q', b.qty, 'l', l.r)) d from medicine_batches b left join (select batch_id, sum(remaining_qty) r from inventory_cost_layers group by 1) l on l.batch_id=b.id`);
ok('Every batch: stock = FIFO layers remaining', layersOk.ok, J(layersOk.d));
ok('Audit: purchase_edited, sales_return_edited/deleted, purchase_return_edited/deleted', +(await one(`select count(distinct action) n from audit_logs where action in ('purchase_edited','sales_return_edited','sales_return_deleted','purchase_return_edited','purchase_return_deleted')`)).n === 5);
ok('Visitors cannot call edit functions', !(await one(`select has_function_privilege('anon','public.sale_edit(uuid,jsonb)','EXECUTE') x`)).x);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

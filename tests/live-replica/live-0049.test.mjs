// Migration 0049 (change the payment of a saved sales bill) on the live-schema replica.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 500)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-8])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m49 = fs.readFileSync(path.join(dir, '0049_sale_change_payment.sql'), 'utf8');
try { await db.exec(m49); await db.exec(m49); ok('0049 runs twice', true); } catch (e) { ok('0049 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch, J = JSON.stringify, A = IDS.superAdmin, S = IDS.billing;
const one = async (sql, p) => (await q(db, sql, p))[0];
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };

const dist = (await one(`insert into distributors(branch_id,name,active) values ($1,'Royal Pharma',true) returning id`, [B])).id;
const M1 = (await one(`insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,'Dolo 650',10,10,12,true,true) returning id`, [B])).id;
let r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: dist, invoice_no: 'RP-1', invoice_date: '2026-11-20' }), J([{ medicine_id: M1, batch_no: 'D1', expiry: '2028-06-30', pack: 1, qty: 200, free_qty: 0, price: 6, tax_rate: 12, mrp: 10 }])]);
const cust = (await one(`insert into customers(branch_id,name,phone,credit_limit,active) values ($1,'Rasheed','9847012345',100,true) returning id`, [B])).id;
let n = 0;
const sell = async (u, qty, pays, customer = null, backAt = null) => {
  const cart = '33333333-0000-0000-0000-0000000000' + String(++n).padStart(2, '0');
  await asUser(db, u);
  try {
    const a = (await one(`select billing_allocate($1,$2,$3) a`, [cart, M1, qty])).a;
    const items = a.rows.map(x => ({ batch_id: x.batch_id, qty: x.qty }));
    if (backAt) return (await one(`select sale_finalize_previous_day($1::timestamptz,'Printer down',$2,$3::jsonb,$4::jsonb,0,$5,null,null) id`, [backAt, customer, J(items), J(pays), cart])).id;
    return (await one(`select finalize_sale_v3($1,$2::jsonb,$3::jsonb,0,$4,null,null) id`, [customer, J(items), J(pays), cart])).id;
  } finally { await asOwner(db); }
};
const led = async id => Object.fromEntries((await q(db, `select account k, round(sum(debit-credit),2)::numeric n from financial_ledger where ref_id=$1 group by 1`, [id])).map(x => [x.k, +x.n]).filter(x => x[1] !== 0));
const pays = async id => Object.fromEntries((await q(db, `select method, amount::numeric a from payments where invoice_id=$1`, [id])).map(x => [x.method, +x.a]));
const balanced = async () => +(await one(`select round(sum(debit) - sum(credit), 2) d from financial_ledger`)).d === 0;
const chg = (u, id, p, reason = 'Wrong payment option selected') => as(u, `select sale_change_payment($1,$2::jsonb,$3) x`, [id, J(p), reason]);

// bill 1: staff, 5 × ₹10 cash
const b1 = await sell(S, 5, [{ method: 'cash', amount: 50 }]);
ok('bill saved as cash', (await pays(b1)).cash === 50);
r = await as(S, `select sale_payment_load($1) d`, [b1]);
const L = r.rows?.[0]?.d;
ok('staff loads today\'s bill (not blocked)', L && !L.blocked && +L.payments.cash === 50 && +L.invoice.total === 50, r.error || J(L));
r = await chg(S, b1, [{ method: 'upi', amount: 50 }], '');
ok('reason required', /why/.test(r.error || ''), r.error);
r = await chg(S, b1, [{ method: 'upi', amount: 40 }]);
ok('must add up to the total', /add up/.test(r.error || ''), r.error);
r = await chg(S, b1, [{ method: 'cheque', amount: 50 }]);
ok('unknown method refused', /Cash, UPI, Card or Credit/.test(r.error || ''), r.error);
const before = (await one(`select created_at from payments where invoice_id=$1`, [b1])).created_at;
r = await chg(S, b1, [{ method: 'upi', amount: 50 }]);
ok('staff: cash → UPI', r.rows?.[0]?.x?.changed && J(await pays(b1)) === J({ upi: 50 }), r.error);
const l1 = await led(b1);
ok('ledger: UPI 50, cash 0, sales -50', l1.upi === 50 && !l1.cash && l1.sales === -50, J(l1));
ok('payment keeps the bill date', +new Date((await one(`select created_at from payments where invoice_id=$1`, [b1])).created_at) === +new Date((await one(`select created_at from sales_invoices where id=$1`, [b1])).created_at), J(before));
ok('audit logged', !!(await one(`select 1 x from audit_logs where action='sale_payment_changed' and entity_id=$1`, [b1])));
r = await chg(S, b1, [{ method: 'cash', amount: 20 }, { method: 'card', amount: 30 }]);
ok('split cash 20 + card 30', J(await pays(b1)) === J({ cash: 20, card: 30 }) || (await pays(b1)).card === 30, r.error);
const l1b = await led(b1);
ok('ledger after split', l1b.cash === 20 && l1b.card === 30 && !l1b.upi, J(l1b));
r = await chg(S, b1, [{ method: 'cash', amount: 20 }, { method: 'card', amount: 30 }]);
ok('no change → nothing posted', r.rows?.[0]?.x?.changed === false, r.error);
r = await chg(S, b1, [{ method: 'credit', amount: 50 }]);
ok('credit without a customer refused', /needs a customer/.test(r.error || ''), r.error);
r = await chg(S, b1, [{ method: 'wallet', amount: 50 }]);
ok('wallet recorded as UPI', (await pays(b1)).upi === 50, r.error);

// bill 2: customer, cash → credit (limit 100)
const b2 = await sell(S, 8, [{ method: 'cash', amount: 80 }], cust);
r = await chg(S, b2, [{ method: 'credit', amount: 80 }]);
ok('cash → credit for a customer', (await pays(b2)).credit === 80, r.error);
const l2 = await led(b2);
ok('ledger: receivables 80', l2.receivables === 80 && !l2.cash, J(l2));
ok('customer outstanding = 80', +(await one(`select customer_outstanding($1) o`, [cust])).o === 80);
const b3 = await sell(S, 3, [{ method: 'cash', amount: 30 }], cust);
r = await chg(S, b3, [{ method: 'credit', amount: 30 }]);
ok('credit limit checked', /credit limit/.test(r.error || ''), r.error);
r = await chg(S, b2, [{ method: 'upi', amount: 80 }]);
ok('credit → UPI clears the due', (await pays(b2)).upi === 80 && +(await one(`select customer_outstanding($1) o`, [cust])).o === 0, r.error);
ok('ledger balanced', await balanced());

// older bill: staff blocked, admin allowed
const y = new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
const b4 = await sell(A, 2, [{ method: 'cash', amount: 20 }], null, `${y}T19:00:00+05:30`);
r = await as(S, `select sale_payment_load($1) d`, [b4]);
ok('staff: yesterday\'s bill is blocked', /today's bills only/.test(r.rows?.[0]?.d?.blocked || ''), J(r));
r = await chg(S, b4, [{ method: 'upi', amount: 20 }]);
ok('staff cannot change it', /today's bills only/.test(r.error || ''), r.error);
r = await chg(A, b4, [{ method: 'upi', amount: 20 }]);
ok('admin can', (await pays(b4)).upi === 20, r.error);
const pd = await one(`select (created_at at time zone 'Asia/Kolkata')::date::text d from payments where invoice_id=$1`, [b4]);
ok('yesterday\'s bill payment stays on yesterday', pd.d === y, J(pd));
// closed day: staff blocked today
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
await q(db, `insert into daily_cash_closings(branch_id, closing_date, amount, created_by) values ($1,$2,0,$3)`, [B, today, A]);
r = await chg(S, b1, [{ method: 'cash', amount: 50 }]);
ok('staff blocked after Day Close', /Day Close/.test(r.error || ''), r.error);
r = await chg(A, b1, [{ method: 'cash', amount: 50 }]);
ok('admin allowed after Day Close (flagged)', r.rows?.[0]?.x?.day_closed === true, r.error);
ok('ledger balanced at the end', await balanced());
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

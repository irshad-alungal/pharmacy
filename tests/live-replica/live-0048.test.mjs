// Migration 0048 (previous-day sales bills) on the live-schema replica.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 500)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-7])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m48 = fs.readFileSync(path.join(dir, '0048_previous_day_bills.sql'), 'utf8');
try { await db.exec(m48); await db.exec(m48); ok('0048 runs twice', true); } catch (e) { ok('0048 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch, J = JSON.stringify, A = IDS.superAdmin;
const one = async (sql, p) => (await q(db, sql, p))[0];
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };

const dist = (await one(`insert into distributors(branch_id,name,active) values ($1,'Royal Pharma',true) returning id`, [B])).id;
const M1 = (await one(`insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,'Dolo 650',10,10,12,true,true) returning id`, [B])).id;
let r = await as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: dist, invoice_no: 'RP-1', invoice_date: '2026-11-20' }), J([{ medicine_id: M1, batch_no: 'D1', expiry: '2028-06-30', pack: 1, qty: 100, free_qty: 0, price: 6, tax_rate: 12, mrp: 10 }])]);
ok('purchase posted', !!r.rows?.[0]?.id, r.error);
const cust = (await one(`insert into customers(branch_id,name,phone,credit_limit,active) values ($1,'Rasheed','9847012345',5000,true) returning id`, [B])).id;

let n = 0;
const prep = async (u, qty) => {
  const cart = '22222222-0000-0000-0000-0000000000' + String(++n).padStart(2, '0');
  await asUser(db, u);
  try {
    const a = (await one(`select billing_allocate($1,$2,$3) a`, [cart, M1, qty])).a;
    const items = a.rows.map(x => ({ batch_id: x.batch_id, qty: x.qty }));
    const t = (await one(`select sum(c.total_amount) t from jsonb_array_elements($1::jsonb) x join medicine_batches b on b.id=(x->>'batch_id')::uuid join medicines m on m.id=b.medicine_id
      cross join lateral billing_calc_line(coalesce(b.mrp, m.mrp), (x->>'qty')::numeric, 0, coalesce(b.tax_rate, m.tax_rate), true) c`, [J(items)])).t;
    return { cart, items, t: +t };
  } finally { await asOwner(db); }
};
const back = async (u, at, reason, s, pays) => as(u, `select sale_finalize_previous_day($1::timestamptz,$2,$3,$4::jsonb,$5::jsonb,0,$6,null,null) id`,
  [at, reason, pays.cust ?? null, J(s.items), J(pays.list), s.cart]);
const ist = (d, hm = '18:30') => `${d}T${hm}:00+05:30`;
const day = off => { const t = new Date(Date.now() + 5.5 * 3600e3 - off * 86400e3); return t.toISOString().slice(0, 10); };
const Y = day(1), Y3 = day(3), T = day(0);

// today's normal bill first, so yesterday's numbering is independent
let s = await prep(IDS.billing, 2);
await asUser(db, IDS.billing);
const today = (await one(`select finalize_sale_v3(null,$1::jsonb,$3::jsonb,0,$2,null,null) id`, [J(s.items), s.cart, J([{ method: 'cash', amount: s.t }])])).id;
await asOwner(db);
ok('normal bill numbered today', (await one(`select invoice_no from sales_invoices where id=$1`, [today])).invoice_no.startsWith(T));

// permissions & validation
s = await prep(IDS.billing, 3);
r = await back(IDS.billing, ist(Y), 'Printer not working', s, { list: [{ method: 'cash', amount: s.t }] });
ok('staff cannot add previous-day bill', /Only Admin/.test(r.error || ''), r.error);
s = await prep(A, 3);
r = await back(A, ist(Y), '', s, { list: [{ method: 'cash', amount: s.t }] });
ok('reason required', /reason/.test(r.error || ''), r.error);
r = await back(A, new Date(Date.now() + 3600e3).toISOString(), 'Printer down', s, { list: [{ method: 'cash', amount: s.t }] });
ok('future refused', /future/.test(r.error || ''), r.error);
r = await back(A, ist(day(31)), 'Printer down', s, { list: [{ method: 'cash', amount: s.t }] });
ok('older than 30 days refused', /30 days/.test(r.error || ''), r.error);

// yesterday, cash
r = await back(A, ist(Y, '19:15'), 'Printer not working', s, { list: [{ method: 'cash', amount: s.t }] });
const b1 = r.rows?.[0]?.id; ok('previous-day bill saved', !!b1, r.error);
const inv = await one(`select invoice_no, backdated, backdate_reason, (created_at at time zone 'Asia/Kolkata')::date::text d, entered_at > created_at later from sales_invoices where id=$1`, [b1]);
ok('numbered on yesterday (#1 of that day)', inv?.invoice_no === `${Y}-0001`, J(inv));
ok('marked entered later with reason', inv.backdated && inv.backdate_reason === 'Printer not working' && inv.later && inv.d === Y, J(inv));
const pay = await one(`select (created_at at time zone 'Asia/Kolkata')::date::text d from payments where invoice_id=$1`, [b1]);
ok('payment dated yesterday', pay?.d === Y, J(pay));
const sm = await q(db, `select (created_at at time zone 'Asia/Kolkata')::date::text d from stock_movements where ref_id=$1 or ref_id in (select id from sales_items where invoice_id=$1)`, [b1]);
ok('stock movement dated yesterday', sm.length > 0 && sm.every(x => x.d === Y), J(sm));
const led = await q(db, `select (entry_at at time zone 'Asia/Kolkata')::date::text d from financial_ledger where ref_id=$1`, [b1]);
ok('ledger dated yesterday', led.length > 0 && led.every(x => x.d === Y), J(led));
const al = await q(db, `select (a.created_at at time zone 'Asia/Kolkata')::date::text d from inventory_sale_allocations a join sales_items i on i.id=a.sales_item_id where i.invoice_id=$1`, [b1]);
ok('FIFO cost dated yesterday', al.length > 0 && al.every(x => x.d === Y), J(al));
ok('stock reduced', +(await one(`select qty from medicine_batches where batch_no='D1'`)).qty === 95);
ok('ledger balanced', +(await one(`select round(sum(debit)-sum(credit),2) d from financial_ledger`)).d === 0);
ok('audit logged', !!(await one(`select 1 x from audit_logs where action='sale_previous_day' and entity_id=$1`, [b1])));

// second bill same day → 0002 ; bill 3 days back, credit customer
s = await prep(A, 1);
r = await back(A, ist(Y, '20:00'), 'Printer not working', s, { list: [{ method: 'upi', amount: s.t }] });
ok('second yesterday bill → -0002', (await one(`select invoice_no from sales_invoices where id=$1`, [r.rows?.[0]?.id]))?.invoice_no === `${Y}-0002`, r.error);
s = await prep(A, 4);
r = await back(A, ist(Y3), 'System down', s, { cust, list: [] });
const b3 = r.rows?.[0]?.id; ok('credit bill 3 days back', !!b3, r.error);
const co = await one(`select (entry_at at time zone 'Asia/Kolkata')::date::text d from financial_ledger where ref_id=$1 and account='receivables'`, [b3]);
ok('receivable dated that day', co?.d === Y3, J(co));

// after: normal billing is not stamped
s = await prep(IDS.billing, 1);
await asUser(db, IDS.billing);
const t2 = (await one(`select finalize_sale_v3(null,$1::jsonb,$3::jsonb,0,$2,null,null) id`, [J(s.items), s.cart, J([{ method: 'cash', amount: s.t }])])).id;
await asOwner(db);
const t2i = await one(`select invoice_no, backdated from sales_invoices where id=$1`, [t2]);
ok('normal bill after it: today, next number, not backdated', t2i.invoice_no === `${T}-0002` && !t2i.backdated, J(t2i));

// closed day
await q(db, `insert into daily_cash_closings(branch_id, closing_date, amount, created_by) values ($1,$2,0,$3) on conflict do nothing`, [B, day(5), A]).catch(e => ok('close day insert', false, e.message));
s = await prep(A, 1);
r = await back(A, ist(day(5)), 'Printer not working', s, { list: [{ method: 'cash', amount: s.t }] });
ok('closed day refused', /already closed/.test(r.error || ''), r.error);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

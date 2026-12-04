// Migration 0042 (Debit / Credit Notes) on the live-schema replica: postings, balances, limits, cancel, roles, cash, reset.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 400)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|40|41)_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m42 = fs.readFileSync(path.join(dir, '0042_debit_credit_notes.sql'), 'utf8');
try { await db.exec(m42); await db.exec(m42); ok('0042 runs twice', true); } catch (e) { ok('0042 runs', false, e.message); }
await asOwner(db);
const B = IDS.branch;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const make = (u, p) => as(u, `select dc_note_create($1::jsonb) n`, [JSON.stringify(p)]);

const dist = (await q(db, `insert into distributors(branch_id,name,phone) values ($1,'Royal Pharma','9847000001') returning id`, [B]))[0].id;
const dist2 = (await q(db, `insert into distributors(branch_id,name) values ($1,'Other Dist') returning id`, [B]))[0].id;
const pi = (await q(db, `insert into purchase_invoices(branch_id,distributor_id,supplier_invoice_no,invoice_date,status,subtotal,total) values ($1,$2,'RP-101',current_date,'confirmed',1000,1000) returning id`, [B, dist]))[0].id;
// a purchase of ₹1000 on credit → payable 1000
await q(db, `insert into financial_ledger(branch_id,journal_id,account,debit,credit,party_type,party_id,ref_type,ref_id,memo) values
  ($1,'00000000-0000-0000-0000-0000000000a1','purchases',1000,0,null,null,'purchase_invoice',$3,'p'),
  ($1,'00000000-0000-0000-0000-0000000000a1','payables',0,1000,'distributor',$2,'purchase_invoice',$3,'p')
  on conflict do nothing`, [B, dist, pi]).catch(() => {});
const bal = async () => +(await as(IDS.superAdmin, `select distributor_balance($1) b`, [dist])).rows[0].b;
const b0 = await bal();

let r = await make(IDS.billing, { note_type: 'dn_distributor', distributor_id: dist, reason_code: 'rate_difference', amount: 150 });
ok('Staff cannot make distributor notes (Admin only, like purchase returns)', /Only Admin/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist, purchase_invoice_id: pi, reason_code: 'rate_difference', amount: 150, gst_rate: 12 });
const dn1 = r.rows?.[0]?.n;
ok('Admin creates a debit note to distributor → DN-1', dn1?.note_no === 'DN-1', r.error);
ok('GST split: 150 incl. 12% = 133.93 + 16.07', +dn1?.taxable_amount === 133.93 && +dn1?.gst_amount === 16.07, JSON.stringify(dn1));
ok('Distributor balance down by 150', Math.abs((await bal()) - (b0 - 150)) < 0.001, `${b0} → ${await bal()}`);
const j = await q(db, `select account, debit, credit from financial_ledger where ref_type='dc_note' and ref_id=$1 order by id`, [dn1.id]);
ok('Ledger: Payables Dr 150 / Purchase returns Cr 150', j.length === 2 && j[0].account === 'payables' && +j[0].debit === 150 && j[1].account === 'purchase_returns' && +j[1].credit === 150, JSON.stringify(j));

r = await make(IDS.superAdmin, { note_type: 'cn_from_distributor', distributor_id: dist, reason_code: 'scheme', amount: 50 });
ok('Credit note from distributor needs their note number', /note number/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'cn_from_distributor', distributor_id: dist, party_note_no: 'RPCN/22', party_note_date: '2026-11-30', reason_code: 'scheme', amount: 50 });
ok('Received credit note → RN-1, balance down 50', r.rows?.[0]?.n?.note_no === 'RN-1' && Math.abs((await bal()) - (b0 - 200)) < 0.001, r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_from_distributor', distributor_id: dist, party_note_no: 'RPDN/5', reason_code: 'billing_error', amount: 30 });
ok('Received debit note → RN-2, balance up 30', r.rows?.[0]?.n?.note_no === 'RN-2' && Math.abs((await bal()) - (b0 - 170)) < 0.001, r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist, purchase_invoice_id: pi, reason_code: 'short_supply', amount: 900 });
ok('Notes against a purchase bill cannot exceed the bill total', /more than the bill total/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist2, purchase_invoice_id: pi, reason_code: 'short_supply', amount: 10 });
ok('Bill of another distributor refused', /does not belong/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist, reason_code: 'other', amount: 10 });
ok('"Other" needs a written reason', /Write the reason/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist, reason_code: 'damaged', amount: 10, gst_rate: 7 });
ok('Only valid GST rates', /GST rate/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist, reason_code: 'damaged', amount: 10, note_date: '2099-01-01' });
ok('Future date refused', /future/.test(r.error || ''), r.error);

// customers
const cust = (await q(db, `insert into customers(branch_id,name,phone) values ($1,'Rasheed','9847012345') returning id`, [B]))[0].id;
const si = (await q(db, `insert into sales_invoices(branch_id,invoice_no,customer_id,subtotal,tax,total,status) values ($1,'INV-900',$2,500,0,500,'final') returning id`, [B, cust]))[0].id;
await q(db, `insert into payments(branch_id,invoice_id,method,amount) values ($1,$2,'credit',500)`, [B, si]);
const due = async () => +(await as(IDS.billing, `select customer_outstanding($1) d`, [cust])).rows[0].d;
const d0 = await due();
ok('Customer owes 500 on credit', d0 === 500, d0);
r = await make(IDS.billing, { note_type: 'cn_customer', sales_invoice_id: si, reason_code: 'overcharged', amount: 40, settlement: 'ledger' });
ok('Credit note to customer → CN-1, customer taken from the bill', r.rows?.[0]?.n?.note_no === 'CN-1' && r.rows[0].n.customer_id === cust, r.error);
ok('Customer dues 500 → 460', (await due()) === 460, await due());
r = await make(IDS.billing, { note_type: 'dn_customer', customer_id: cust, reason_code: 'undercharged', amount: 25, settlement: 'ledger' });
ok('Debit note to customer → DN-2 (same DN series), dues 485', r.rows?.[0]?.n?.note_no === 'DN-2' && (await due()) === 485, r.error);
r = await make(IDS.billing, { note_type: 'cn_customer', sales_invoice_id: si, reason_code: 'discount', amount: 470, settlement: 'cash' });
ok('Credit notes cannot exceed the bill total', /more than the bill total/.test(r.error || ''), r.error);
r = await make(IDS.billing, { note_type: 'cn_customer', reason_code: 'overcharged', amount: 20, settlement: 'ledger', party_name: 'Walk-in Ali' });
ok('Walk-in needs Cash / UPI to settle', /Cash \/ UPI/.test(r.error || ''), r.error);
await q(db, `insert into daily_cash_openings(branch_id, opening_date, amount, created_by) values ($1, (now() at time zone 'Asia/Kolkata')::date, 1000, $2)`, [B, IDS.superAdmin]).catch(e => console.log('opening', e.message));
const exp0 = (await q(db, `select _cash_day_expected($1, (now() at time zone 'Asia/Kolkata')::date) e`, [B]))[0].e;
r = await make(IDS.billing, { note_type: 'cn_customer', reason_code: 'overcharged', amount: 20, settlement: 'cash', party_name: 'Walk-in Ali' });
ok('Walk-in cash refund note', r.rows?.[0]?.n?.party === 'Walk-in Ali', r.error);
const cashId = r.rows?.[0]?.n?.id;
const exp1 = (await q(db, `select _cash_day_expected($1, (now() at time zone 'Asia/Kolkata')::date) e`, [B]))[0].e;
ok('Expected cash in the drawer goes down by 20', +exp1.expected === +exp0.expected - 20, JSON.stringify([exp0, exp1]));
const cl = await q(db, `select account, credit from financial_ledger where ref_type='dc_note' and ref_id=$1 and credit > 0`, [cashId]);
ok('Ledger: Cash Cr 20', cl[0]?.account === 'cash' && +cl[0].credit === 20, JSON.stringify(cl));

// list / summary / get / bills
r = await as(IDS.billing, `select dc_note_list(null,null,null,null,null,'rasheed',null) l`);
ok('Search by customer name', r.rows?.[0]?.l?.length === 2, JSON.stringify(r).slice(0, 300));
r = await as(IDS.superAdmin, `select dc_note_list(null,null,'distributor',null,null,null,null) l`);
ok('Filter distributors: 3 notes', r.rows?.[0]?.l?.length === 3, r.error);
r = await as(IDS.billing, `select dc_note_list() l`);
ok('Staff see only customer notes', r.rows?.[0]?.l?.length === 3 && r.rows[0].l.every(n => n.party_type === 'customer'), JSON.stringify(r).slice(0, 200));
r = await as(IDS.billing, `select dc_note_get($1) g`, [dn1.id]);
ok('Staff cannot open a distributor note', /not found/.test(r.error || ''), r.error);
r = await as(IDS.billing, `select count(*)::int n from dc_notes`);
ok('Table read for staff: customer notes only', r.rows?.[0]?.n === 3, JSON.stringify(r));
r = await as(IDS.billing, `select dc_note_summary() s`);
ok('Staff summary: customer counts only, no amounts', r.rows[0].s.count === 3 && r.rows[0].s.distributor_count === 0 && r.rows[0].s.payable_less === null, JSON.stringify(r.rows[0].s));
r = await as(IDS.superAdmin, `select dc_note_summary() s`);
ok('Admin summary: amounts', +r.rows[0].s.payable_less === 200 && +r.rows[0].s.payable_more === 30 && +r.rows[0].s.customer_credit === 60 && +r.rows[0].s.customer_debit === 25, JSON.stringify(r.rows[0].s));
r = await as(IDS.superAdmin, `select dc_note_get($1) g`, [dn1.id]);
ok('Print data: shop, party, bill, reason', r.rows?.[0]?.g?.shop?.name && r.rows[0].g.party === 'Royal Pharma' && r.rows[0].g.bill_no === 'RP-101' && r.rows[0].g.reason_label === 'Rate difference', JSON.stringify(r).slice(0, 300));
r = await as(IDS.superAdmin, `select dc_note_bills('distributor', $1, null) b`, [dist]);
ok('Purchase bills for the form', r.rows?.[0]?.b?.length === 1 && r.rows[0].b[0].bill_no === 'RP-101', JSON.stringify(r).slice(0, 300));
const ino = (await q(db, `select invoice_no from sales_invoices where id=$1`, [si]))[0].invoice_no;
r = await as(IDS.billing, `select dc_note_bills('customer', null, $1) b`, [ino.toLowerCase()]);
ok('Sales bills searchable for the form', r.rows?.[0]?.b?.[0]?.customer === 'Rasheed', JSON.stringify(r).slice(0, 300));

// purchase bill: per-bill balance (Purchases page) includes notes against the bill
r = await as(IDS.superAdmin, `select returned from purchase_list_v2(null, null, 100) where id = $1`, [pi]);
ok('Purchases: notes against the bill count in the bill balance (150)', +r.rows?.[0]?.returned === 150, JSON.stringify(r));
// cancel
r = await as(IDS.billing, `select dc_note_cancel($1, 'mistake') c`, [dn1.id]);
ok('Staff cannot cancel', /Only Admin/.test(r.error || ''), r.error);
r = await as(IDS.superAdmin, `select dc_note_cancel($1, '') c`, [dn1.id]);
ok('Cancel needs a reason', /Write why/.test(r.error || ''), r.error);
r = await as(IDS.superAdmin, `select dc_note_cancel($1, 'Entered twice') c`, [dn1.id]);
ok('Admin cancels: status cancelled, balance back up 150', r.rows?.[0]?.c?.status === 'cancelled' && Math.abs((await bal()) - (b0 - 20)) < 0.001, r.error);
const rv = await q(db, `select count(*)::int n, sum(debit)::numeric d, sum(credit)::numeric c from financial_ledger where ref_type='dc_note' and ref_id=$1`, [dn1.id]);
ok('Nothing deleted: 4 ledger rows, balanced', rv[0].n === 4 && +rv[0].d === +rv[0].c, JSON.stringify(rv));
r = await as(IDS.superAdmin, `select dc_note_cancel($1, 'again') c`, [dn1.id]);
ok('Cannot cancel twice', /already cancelled/.test(r.error || ''), r.error);
r = await make(IDS.superAdmin, { note_type: 'dn_distributor', distributor_id: dist, purchase_invoice_id: pi, reason_code: 'short_supply', amount: 850 });
ok('Cancelled note frees the bill limit', r.rows?.[0]?.n?.note_no === 'DN-3', r.error);
ok('Audit log records create and cancel', +(await q(db, `select count(*) n from audit_logs where entity_type='dc_note'`))[0].n >= 8);

// access
r = await as(IDS.delivery, `select dc_note_list() l`);
ok('Delivery staff cannot use notes', /Not authorised/.test(r.error || ''), r.error);
ok('Table cannot be written directly', !!(await as(IDS.billing, `insert into dc_notes(branch_id,note_no,series,seq,note_type,party_type,customer_id,amount) values ('${B}','X','CN',99,'cn_customer','customer','${cust}',1)`)).error);
ok('Visitors cannot call notes', !(await q(db, `select has_function_privilege('anon','public.dc_note_create(jsonb)','EXECUTE') x`))[0].x);

// go-live reset clears notes and counters
try {
  await db.exec(fs.readFileSync(path.join(HERE, '../../database/maintenance/reset_test_data_for_go_live.sql'), 'utf8'));
  ok('Go-live reset clears notes and numbering', +(await q(db, `select count(*) n from dc_notes`))[0].n === 0 && +(await q(db, `select count(*) n from dc_note_counters`))[0].n === 0);
} catch (e) { ok('Go-live reset script still runs', false, e.message); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

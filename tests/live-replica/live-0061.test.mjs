// Migration 0061: after 0059 brought the old block back, 0061 makes a known batch with a different expiry acceptable again.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeFixture, IDS, asUser, asOwner, q } from './fixture.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, '../../database/migrations');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : '  → ' + String(x).slice(0, 400)}`); };
const db = await makeFixture({ postgrest: true });
for (const f of fs.readdirSync(dir).filter(f => /^00(2[1-9]|3[0-9]|4[0-9]|5[0-9])_/.test(f)).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
const m61 = fs.readFileSync(path.join(dir, '0061_same_batch_expiry_reapply.sql'), 'utf8');
await asOwner(db);
const B = IDS.branch, J = JSON.stringify, A = IDS.superAdmin;
const as = async (u, sql, p) => { await asUser(db, u); try { return { rows: await q(db, sql, p) }; } catch (e) { return { error: e.message }; } finally { await asOwner(db); } };
const dist = (await q(db, `insert into distributors(branch_id,name,active) values ($1,'Royal',true) returning id`, [B]))[0].id;
const M = (await q(db, `insert into medicines(branch_id,name,mrp,selling_price,tax_rate,active,price_includes_tax) values ($1,'ASCORIL D SYRUP 100 ML',120,120,12,true,true) returning id`, [B]))[0].id;
const buy = (no, exp, qty = 10) => as(A, `select confirm_purchase_v2($1::jsonb,$2::jsonb,null,null) id`, [J({ distributor_id: dist, invoice_no: no, invoice_date: '2026-12-01' }),
  J([{ medicine_id: M, batch_no: '11260566', expiry: exp, pack: 1, qty, price: 80, tax_rate: 12, mrp: 120 }])]);
const bat = async () => (await q(db, `select count(*)::int n, max(expiry)::text e, sum(qty)::numeric q from medicine_batches where medicine_id=$1`, [M]))[0];
let r = await buy('B-1', '2028-03-30');
ok('First purchase creates batch 11260566 (exp 2028-03-30)', !!r.rows?.[0]?.id, r.error);
r = await buy('B-2x', '2028-03-31');
ok('Before 0061 (state after 0059): a known batch with another expiry is refused (the bug)', !!r.error && /different expiry/.test(r.error), r.error || 'accepted');
try { const x = await db.exec(m61); await db.exec(m61); ok('0061 runs twice, check true', x.at(-1).rows[0].result === 'true', JSON.stringify(x.at(-1).rows)); } catch (e) { ok('0061 runs', false, e.message); }
r = await buy('B-2', '2028-03-31');
let b = await bat();
ok('Same month, other day: accepted, one batch, expiry unchanged, stock 20', !!r.rows?.[0]?.id && b.n === 1 && b.e === '2028-03-30' && +b.q === 20, r.error || J(b));
r = await buy('B-3', '2028-09-30', 5);
b = await bat();
ok('Different month: accepted, one batch, expiry = bill (2028-09-30), stock 25', !!r.rows?.[0]?.id && b.n === 1 && b.e === '2028-09-30' && +b.q === 25, r.error || J(b));
const a = await q(db, `select before_data->>'expiry' o, after_data->>'expiry' n from audit_logs where action='batch_expiry_changed'`);
ok('Expiry change written to the audit log', a.length === 1 && a[0].o === '2028-03-30' && a[0].n === '2028-09-30', J(a));
const lay = (await q(db, `select sum(remaining_qty)::numeric r from inventory_cost_layers where medicine_id=$1`, [M]))[0].r;
ok('Cost layers = stock', +lay === 25, lay);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

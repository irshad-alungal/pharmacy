# Version 99.11 · Paid date on purchase bills

## Run first
Supabase → SQL Editor → run `database/migrations/0059_purchase_paid_date.sql` (after 0058). Safe to run twice.

## What changed
1. **Paid date** on every supplier payment (`supplier_payments.paid_date`). Old payments get the day they were recorded.
2. **Purchases → New purchase bill**: when *Amount paid now* is above 0, choose the **Paid date** (default today, not in the future). Shown again in the confirm summary.
3. **Purchases → Record payment** (balance payments): new **Paid date** field.
4. **Edit purchase bill**: every payment row has a **Paid date**. Changing a payment's date is treated like any other payment change (the old payment is reversed in Finance and a new one is recorded).
5. **Purchase bill view**: payments list shows "Paid on <date> · recorded <time>".
6. **Reports → Daily Report → Medicine Purchase Today**: now adds up only the amounts **paid on that date** against purchase bills ("N bills paid"). A credit bill is counted on the day it is paid, partly paid bills count only the paid part, cancelled/draft bills and reversed payments are left out.

## Not changed
Cash in hand, Day Close and the Finance cash book still use the day the payment was recorded.

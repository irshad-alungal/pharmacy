# Pallikkal Pharmacy · Version 89 (database only)

Fix: a purchase stopped with "Batch … already exists with a different expiry".

Now the same batch number of the same medicine is always treated as the same batch:
- **Same month and year** (e.g. 30-03-2028 vs 31-03-2028): the stock is added and nothing else changes.
- **Different month:** the stock is added and the batch takes the expiry printed on the purchase bill.
  The old and new expiry are saved in the Audit Log ("batch_expiry_changed").

Deploy: run `database/migrations/0045_same_batch_expiry.sql` in Supabase SQL Editor. The website files don't change.

# Pallikkal Pharmacy · Version 88

Fix: Initial Stock showed "Medicine missing, inactive or outside this branch".

Cause: the medicine list had been deleted (the go-live reset) while the Initial Stock page was still open. The page still held the old medicine IDs.

Now:
- Every Save / Confirm and every Excel upload reads the medicine list fresh.
- A medicine that doesn't exist yet is created automatically from the Item name.
- A medicine with the same name that was switched off (inactive) is switched back on, instead of being created twice.

No database change. Upload the hosting zip only.

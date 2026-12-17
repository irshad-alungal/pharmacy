# v100.2 — Google Sheets sync acknowledgement

This update adds request-ID based write acknowledgements between the pharmacy
browser and the Apps Script Web App. Historical sync filters to confirmed
purchase invoices, reports per-PO failures, and only marks a bill synced after
the script reports a successful sheet write.

See `../README_V100_2_UPGRADE.md` for required Apps Script redeployment and
Supabase migration/permission checks.

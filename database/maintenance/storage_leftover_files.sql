-- =============================================================================
-- OPTIONAL · Uploaded test files left in Supabase Storage after the reset (read-only)
-- Run after reset_test_data_for_go_live.sql. It only LISTS files; it deletes nothing.
-- These files are no longer linked to anything, so the app never shows them. They only
-- use storage space. To remove them: Supabase → Storage → open the bucket → tick the
-- files / folders listed here → Delete.
-- Staff photos, staff documents and the pharmacy logo are never listed.
-- =============================================================================
SELECT o.bucket_id AS bucket, split_part(o.name, '/', 1) AS folder, count(*) AS files,
       pg_size_pretty(sum(COALESCE((o.metadata->>'size')::bigint, 0))) AS size
FROM storage.objects o
WHERE (o.bucket_id = 'medicine-images'        AND o.name NOT IN (SELECT path FROM public.medicine_images))
   OR (o.bucket_id = 'purchase-documents'     AND o.name NOT IN (SELECT path FROM public.purchase_documents))
   OR (o.bucket_id = 'expense-receipts'       AND o.name NOT IN (SELECT storage_path FROM public.expense_receipts))
   OR (o.bucket_id = 'customer-doctor-sheets' AND o.name NOT IN (SELECT storage_path FROM public.customer_doctor_sheets))
   OR (o.bucket_id = 'distributor-logos'      AND o.name NOT IN (SELECT logo_path FROM public.distributors WHERE logo_path IS NOT NULL))
   OR (o.bucket_id = 'pharmacy-documents'     AND o.name NOT IN (SELECT path FROM public.pharmacy_documents))
   OR  o.bucket_id = 'whatsapp-media'
GROUP BY 1, 2
ORDER BY 1, 2;

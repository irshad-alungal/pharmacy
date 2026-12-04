# Pallikkal Pharmacy · Version 84 (build 2026-12-04)

## What changed
1. **Instagram ID and website in the bill footer.** Settings → Print & Invoice → "Instagram and website (bill footer)".
   - Instagram: type `@yourid`, `yourid` or paste the profile link. It prints as `Instagram: @yourid`.
   - Website: defaults to `pallikkalpharmacy.in` and prints without `https://`.
   - Leave a box empty to hide that line. The lines print under the thank-you note on thermal and A4 bills, PDFs and return bills.
     "All Bills for Today" stays compact and does not repeat them.
2. **New address https://pallikkalpharmacy.in.**
   - Customer invoice links (WhatsApp) and password-reset emails always use `https://pallikkalpharmacy.in/`.
   - Migration 0041 replaces `https://irshad-alungal.github.io/pharmacy/` wherever it was saved in the database
     (WhatsApp settings, prepared messages, templates, home-page and print settings). The old address cannot be saved again.
   - Fix: the "forgot password" link from the shared sign-in code now opens `change-password.html` (the old `reset-password.html` page did not exist).

## Deploy
1. Supabase → SQL Editor: run `database/migrations/0041_footer_social_site_url.sql` (safe to run again).
2. Run `database/diagnostics/verify_final_v84.sql`: every row should show `true` (rows 37 and 38 are new).
3. Supabase → Authentication → URL Configuration:
   - Site URL: `https://pallikkalpharmacy.in`
   - Redirect URLs: add `https://pallikkalpharmacy.in/**` and remove the old GitHub address.
4. Hostinger → File Manager → `public_html`: upload the contents of the hosting zip (replace all files).
5. Settings → Print & Invoice: enter your Instagram ID, check the website, then Save.

## Old GitHub address (optional)
`docs/old_github_redirect/` has an `index.html` and `404.html`. Put only these two files in the old GitHub Pages repository.
Every old link, including invoice links already sent to customers, then opens the same page on pallikkalpharmacy.in.

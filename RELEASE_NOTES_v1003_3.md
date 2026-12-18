# PALLIKKAL PHARMACY v100.3.3 — EOD Readability & PDF

- Increased End Of Day report table text, headers, summary metrics, and report heading sizes.
- Removed the duplicate report title/date heading from the full-screen report tab.
- Added a **Download PDF** action. It opens the browser print dialog; choose **Save as PDF** as the destination.
- Kept landscape A4 print layout and wrapped table cells to avoid horizontal scrolling.
- No database schema or SQL migration changes are required.
- Validation: `node --check assets/js/reports.js` passed.

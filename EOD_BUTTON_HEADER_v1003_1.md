# v100.3.1 — End Of Day Report header button

- Moved the existing `End Of Day Report` button from the lower Quick Reports area into the Reports & Analytics header action row.
- It appears after `Export`, alongside `Daily Report`, `Generate Report`, and `Download full report`.
- The button retains the existing `openEod` ID, so the existing End Of Day Report dialog and its handlers are reused; no duplicate dialog or duplicate event handler is added.
- The lower duplicate EOD card has been removed.
- No SQL migration is required for this placement-only update. The EOD feature still requires the previously supplied migration 0060 if it has not already been run.

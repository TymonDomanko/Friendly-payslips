# Friendly Payslips

Live app: https://tymondomanko.github.io/Friendly-payslips/

Share an Employment Hero payslip PDF to this app and get a readable, date-sorted view: every shift by day with its time range, pay type (ordinary / overtime ×1.5 / ×2 / Sunday / night), hourly rate and estimated pay, plus totals, tax and super. An "All shifts" tab merges every payslip you've added, with CSV export.

- Everything runs in the browser; payslips are parsed locally (pdf.js) and stored in `localStorage`. Nothing is uploaded.
- Installable PWA with a Web Share Target: once installed on Android (Chrome), tap **Share** in Employment Hero's payslip preview and choose *Friendly Payslips*.
- Backup: the Payslips page has Back up / Restore buttons (JSON file) for moving payslips between devices or surviving cleared browser data.
- Checks: each overtime/penalty shift gets a "why" note, and shifts that look below what's expected are flagged. Expected pay is the higher of the Live Performance Award 2020 (casual, Production and Support staff, cl 57-63) and Carriageworks' casual award guidelines (time and a half for 2h then double time, double time on Sundays and midnight-7am). Also checks daily 8h and weekly 38h limits, Sunday 4h minimum, 10 hour break after overtime, meal breaks, 4h minimum engagement, and notes the meal allowance and late-night transport reimbursement. Public holidays (NSW list for 2026-2027 in `holidays.js`, editable under Holidays; update yearly from nsw.gov.au) are checked for double time and a 4h minimum. Other awards or non-casual staff aren't checked.
- Mark as checked: each flagged item has a **Mark as checked** button (and **Undo checked**). Checked items are dimmed, stop counting toward "things to check" on the list, and are kept in backups.
- Fallbacks: choose a PDF manually, or paste the payslip text.
- Query for payroll: a payslip with flagged items gets a ready-to-send message (items you haven't marked as checked, with rough dollar estimates where the app can work one out). Copy or Share it.
- Summary tab: totals by Australian financial year (1 Jul to 30 Jun) and by month, from the payslips added to the app.
- Higher duties: when the shift notes name more than one level in a day, more than 4 hours at the higher level means the higher rate for all work that day (Carriageworks guidelines). The back-to-back performances meal allowance ($21.20) and recording allowance ($158.21) can't be told from a payslip and are listed under "Not checked automatically".
- Reminders: a banner when the built-in holiday list is within 90 days of running out (`THROUGH` in `holidays.js`), and a monthly nudge to back up (last backup is stored on the device only).
- Import errors: if a PDF won't read, the app says which part failed and offers a **Copy report** (checks only, no payslip text).

## Run / host
The live copy is at https://tymondomanko.github.io/Friendly-payslips/ (GitHub Pages, redeployed on every push to `main`). Static files, no build. `python3 -m http.server` for local use. Sharing from other apps needs HTTPS: a GitHub Pages workflow is included (enable Pages → Source: GitHub Actions).

## Test
`node test/parser.test.mjs` (parser against `test/sample.txt`; `test/sample.pdf` is a synthetic PDF with the same text).

## iPhone
- Safari on iPhone can't receive "Share to app", so: Add to Home Screen (payslips are stored per app, Safari and the home screen app don't share data), then in Employment Hero tap Share, **Save to Files**, and use **Choose payslip PDF**.
- PDF reading uses the pdf.js "legacy" build plus small polyfills (`vendor/polyfills.mjs`, loaded in the page and the worker) so it works before iOS 17.4.
- Optional Shortcut: accept PDFs from the Share Sheet, run *Get Text from Input*, URL-encode, then open `<site>/#/import?text=<encoded text>`. The text stays in the URL fragment (never sent to a server) and is removed from the address bar after import. Untested on a real iPhone; the parser copes with text where each table cell is on its own line (`test/fragments.test.mjs`).
- Backup and CSV export use the share sheet (Save to Files) where available.

## Android
- Installing from Chrome (menu, Install app, or the Install button in the app) lets you Share a payslip straight into it. The share target accepts PDFs (including ones sent as a generic file type, verified by the `%PDF-` header), and shared text: payslip text is read, a link is explained rather than ignored.
- Long-press the app icon for shortcuts to All shifts and Holidays.
- When a new version is deployed the app shows a "Reload" banner instead of needing a manual close and reopen.

## Desktop
- Drop a payslip PDF anywhere on the window, or paste it (Ctrl/Cmd+V) from the clipboard; pasted payslip text is also read.
- Wide screens show payslips and days in two columns.
- On a payslip: ← / → move to the older or newer payslip, Esc goes back to the list, and Print gives a clean page with every explanation expanded.

## Tablets
- From 700px wide (most tablets, portrait or landscape) payslips and days show in two columns.
- On a payslip, swipe left or right for the older or newer payslip (a hardware keyboard's arrow keys work too).
- On touch screens buttons and tabs are at least 44px tall, hover highlights are skipped, and content stays clear of rounded corners in landscape.
- iPad: Safari has no share target, so use Save to Files then Choose payslip PDF (see iPhone above). Android tablets can Share straight in once installed.

## First-time walkthrough
New users (no payslips yet) see a five-step walkthrough on first open: what the app does, how to add a payslip on their device, reading the day view, the pay checks, and backing up. It is shown once; reopen it any time from **How it works** at the bottom of the Payslips page.

## Privacy page
**Privacy** (link at the bottom of the Payslips page, `#/privacy`) explains in plain language what is stored, what is never sent, what GitHub Pages can see, and what to be aware of (unencrypted backups, shared devices). It includes a **Delete all data from this device** button.

## Award level
The level is read from the shift notes on each payslip ("LPA Level 8"). From 1 July 2026 the app works out that level's rate (Production and Support Levels 1 to 8, minimum plus 25% casual loading, for example Level 8: $34.46 x 1.25 = $43.08) and uses it for every check, instead of the payslip header's "Base Pay Rate", which can still show your usual level. Ordinary hours paid at or above the level's rate are fine; paid below it is a warning. If the notes name no level (or more than one), the app falls back to the rate the ordinary hours were paid, or the header rate if that is lower.

# Friendly Payslips

Share an Employment Hero payslip PDF to this app and get a readable, date-sorted view: every shift by day with its time range, pay type (ordinary / overtime ×1.5 / ×2 / Sunday / night), hourly rate and estimated pay, plus totals, tax and super. An "All shifts" tab merges every payslip you've added, with CSV export.

- Everything runs in the browser; payslips are parsed locally (pdf.js) and stored in `localStorage`. Nothing is uploaded.
- Installable PWA with a Web Share Target: once installed on Android (Chrome), tap **Share** in Employment Hero's payslip preview and choose *Friendly Payslips*.
- Backup: the Payslips page has Back up / Restore buttons (JSON file) for moving payslips between devices or surviving cleared browser data.
- Checks: each overtime/penalty shift gets a "why" note, and shifts that look below what's expected are flagged. Expected pay is the higher of the Live Performance Award 2020 (casual, Production and Support staff, cl 57-63) and Carriageworks' casual award guidelines (time and a half for 2h then double time, double time on Sundays and midnight-7am). Also checks daily 8h and weekly 38h limits, Sunday 4h minimum, 10 hour break after overtime, meal breaks, 4h minimum engagement, and notes the meal allowance and late-night transport reimbursement. Public holidays (NSW list for 2026-2027 in `holidays.js`, editable under Holidays; update yearly from nsw.gov.au) are checked for double time and a 4h minimum. Other awards or non-casual staff aren't checked.
- Fallbacks: choose a PDF manually, or paste the payslip text.

## Run / host
Static files, no build. `python3 -m http.server` for local use. Sharing from other apps needs HTTPS: a GitHub Pages workflow is included (enable Pages → Source: GitHub Actions).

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
The base-rate check reads the level from the shift notes on each payslip ("LPA Level 5") and compares it with the Production and Support minimum for that level (Levels 1 to 6, from 1 July 2026). If no level is shown, or it is above 6, that one check is skipped.

## Deputy roster check
Import your Deputy calendar (an `.ics` file) from the Payslips page and each payslip gets a **Roster check**: every rostered shift is matched with the paid shifts, and it flags a rostered shift that isn't on the payslip, pay that is less than the roster (after the unpaid meal break), an unpaid break that wasn't taken off, and paid time that isn't in the roster. The calendar is read in your browser and kept on the device; it is included in backups and removed by **Delete all data**. Re-importing a newer file adds new shifts and updates changed ones, and the app remembers when it last saw each shift. Carriageworks pays a shift that is cancelled or edited with under 24 hours' notice, so a shift that disappears, or is shortened, after that cut-off and wasn't paid is flagged (a warning when the imports prove it was late, a note when it could have been either side of the cut-off). Import often, ideally daily: the app can only date a change to between two imports, and it can't see a change made before your first import. Because a rostered shift is paid in full even when you finish early, paying less than the roster is a warning; paying more (for example, working past the finish) is only a note.

## Sync on open (optional)
The roster can refresh itself every time you open the app (and when you return to it after 10 minutes). It is off until you paste a sync address into the **Sync on open** card on the Payslips page.

Deputy's calendar link doesn't send the headers a browser needs to let a web page read it (checked: the response has no `Access-Control-Allow-Origin`), so the app can't fetch it directly. The fix is a tiny helper that you run in your own free Cloudflare account, in `tools/deputy-proxy/worker.js`:

1. In Cloudflare, go to Workers & Pages, create a Worker and paste in `tools/deputy-proxy/worker.js`.
2. In the Worker's Settings, Variables and Secrets, add:
   - `DEPUTY_URL` (secret): your full Deputy calendar link. It stays here and is never put in the app or this repository.
   - `SYNC_KEY` (secret): any long random string.
   - `ALLOW_ORIGIN` (text): `https://tymondomanko.github.io`
3. Deploy, then paste `https://<your-worker>.workers.dev/?key=<your SYNC_KEY>` into **Sync on open** and tap **Turn on**.

The app stores that address on your device only, leaves it out of backups, and **Delete all data** removes it. Cloudflare can see the roster passing through your worker; payslips are never sent anywhere. The sync button shows the last result, and a failed sync (offline, wrong key) keeps the roster you already have.

# Friendly Payslips

Share an Employment Hero payslip PDF to this app and get a readable, date-sorted view: every shift by day with its time range, pay type (ordinary / overtime ×1.5 / ×2 / Sunday / night), hourly rate and estimated pay, plus totals, tax and super. An "All shifts" tab merges every payslip you've added, with CSV export.

- Everything runs in the browser; payslips are parsed locally (pdf.js) and stored in `localStorage`. Nothing is uploaded.
- Installable PWA with a Web Share Target: once installed on Android (Chrome), tap **Share** in Employment Hero's payslip preview and choose *Friendly Payslips*.
- Backup: the Payslips page has Back up / Restore buttons (JSON file) for moving payslips between devices or surviving cleared browser data.
- Checks: each overtime/penalty shift gets a "why" note, and shifts that break the pattern on your own payslips (e.g. 10 ordinary hours in a day, 3h at x1.5 before the step to x2, a weekday paid differently to your other payslips) are flagged. It learns the pattern from your payslips and doesn't know your award, so a flag means worth a look.
- Fallbacks: choose a PDF manually, or paste the payslip text.

## Run / host
Static files, no build. `python3 -m http.server` for local use. Sharing from other apps needs HTTPS: a GitHub Pages workflow is included (enable Pages → Source: GitHub Actions).

## Test
`node test/parser.test.mjs` (parser against `test/sample.txt`; `test/sample.pdf` is a synthetic PDF with the same text).

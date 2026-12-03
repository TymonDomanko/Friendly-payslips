# Friendly Payslips

Share an Employment Hero payslip PDF to this app and get a readable, date-sorted view: every shift by day with its time range, pay type (ordinary / overtime ×1.5 / ×2 / Sunday / night), hourly rate and estimated pay, plus totals, tax and super. An "All shifts" tab merges every payslip you've added, with CSV export.

- Everything runs in the browser; payslips are parsed locally (pdf.js) and stored in `localStorage`. Nothing is uploaded.
- Installable PWA with a Web Share Target: once installed on Android (Chrome), tap **Share** in Employment Hero's payslip preview and choose *Friendly Payslips*.
- Backup: the Payslips page has Back up / Restore buttons (JSON file) for moving payslips between devices or surviving cleared browser data.
- Checks: each overtime/penalty shift gets a "why" note citing the Live Performance Award 2020 clause (Production and Support staff, casual: cl 57-63), and shifts that look below the award are flagged: over 8 ordinary hours in a day, over 38 in a week, Sunday (225%, 4 hour minimum), midnight-7am (225%), 10 hour break after overtime, meal breaks, 3 hour minimum, rates below the award minimum. Employers may pay above the award, which is fine. Public holidays aren't checked. Other awards or non-casual staff aren't checked.
- Fallbacks: choose a PDF manually, or paste the payslip text.

## Run / host
Static files, no build. `python3 -m http.server` for local use. Sharing from other apps needs HTTPS: a GitHub Pages workflow is included (enable Pages → Source: GitHub Actions).

## Test
`node test/parser.test.mjs` (parser against `test/sample.txt`; `test/sample.pdf` is a synthetic PDF with the same text).

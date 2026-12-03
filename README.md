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

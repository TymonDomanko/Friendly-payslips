# Scout Group Inventory

A zero-install inventory & booking tracker for a scout group. Open `index.html` in a browser (or host the folder anywhere static). Data is stored in the browser (localStorage); use **Settings → Export backup** to move it between devices.

## Features
- **Booking calendar** – month view, filter by item, booked / out / overdue / returned colours, maintenance due dates shown too.
- **Multiple of the same item** – each item has a quantity. Bookings reserve quantities for date ranges, over-booking is blocked, and partial returns are supported (missing units stay marked as out).
- **Level awareness** – per item: owned / in store / out / needs repair / reserved, with an optional minimum-stock warning.
- **Alerts** (Dashboard + optional browser notifications)
  - booked soon (window configurable, default 7 days)
  - due back soon, and overdue / not returned
  - **booked soon but the previous borrower hasn't returned it** – flagged as a shortfall naming who still has them
  - bookings never collected, low stock, maintenance due
- **Maintenance on return** – returning an item shows the item's return checklist and asks for damaged units; those are taken out of service and added to the maintenance list until marked fixed.
- **Maintenance list** – open issues plus overdue/due-soon tasks in one place.
- **Regular maintenance** – recurring tasks per item (e.g. check pegs every 90 days); completing one resets the next due date and logs history.
- **Items tracked by name**, with optional codes (names are unique; search covers name, code, category, location).
- Extras: activity log, backup/restore (JSON), items CSV export, print, example data.

## Notes
- Notifications work only while the page is opened (a browser can't email/SMS without a server).
- Tests: `node test/logic.test.js`

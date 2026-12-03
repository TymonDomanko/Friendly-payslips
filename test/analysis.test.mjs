import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePayslipText } from '../parser.js';
import { analyse } from '../analysis.js';

const sample = () => parsePayslipText(readFileSync(new URL('./sample.txt', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const titles = (r) => r.flags.map((f) => f.title);

// Your real payslip: matches the award, no flags; overtime explained with award clauses.
const ps = sample();
const r = analyse(ps, [ps]);
assert.deepEqual(r.flags, [], JSON.stringify(r.flags));
assert.equal(r.rules.minRate.toFixed(2), '30.37');
assert.match(r.shifts.find((s) => s.start === '2026-11-23T19:30').why, /cl 63\.2\(b\).*worked 8h.*\$56\.94.*\$53\.15/);
assert.match(r.shifts.find((s) => s.start === '2026-11-23T21:30').why, /225%.*\$75\.92.*\$68\.33/);
assert.match(r.shifts.find((s) => s.type === 'Sunday').why, /cl 63\.4\(b\)/);
assert.match(r.shifts.find((s) => s.type.startsWith('00:00')).why, /cl 63\.3\(c\)/);

// Missed daily overtime: Friday 10h all ordinary.
const m = clone(ps);
const fri = m.earnings[0].shifts.find((s) => s.start === '2026-11-27T09:00');
fri.end = '2026-11-27T19:00'; fri.hours = 10;
const rm = analyse(m, [m]);
assert.ok(titles(rm).some((t) => /Friday 27\/11: 10h paid at ordinary/.test(t)), titles(rm));
assert.ok(rm.flags.find((f) => /10h paid/.test(f.title)).detail.match(/roughly \$/));
assert.ok(titles(rm).some((t) => /without a meal break/.test(t)));
assert.ok(titles(rm).some((t) => /don't add up/.test(t)));

// Sunday paid at ordinary rate -> below award; 3h Sunday shift -> 4h minimum.
const s = clone(ps);
s.earnings[1].rate = 37.96;
const sh = s.earnings[1].shifts[0]; sh.end = '2026-11-29T18:00'; sh.hours = 3;
const rs = analyse(s, [s]);
assert.ok(titles(rs).some((t) => /below award rate/.test(t)), titles(rs));
assert.ok(titles(rs).some((t) => /on a Sunday/.test(t)), titles(rs));

// Midnight-7am work paid at ordinary rate.
const n = clone(ps);
n.earnings[0].shifts.push({ start: '2026-11-24T01:00', end: '2026-11-24T05:00', hours: 4, code: 'X', role: 'Casual' });
assert.ok(titles(analyse(n, [n])).some((t) => /between midnight and 7am/.test(t)));

// Overtime then starting again within 10 hours at ordinary rate.
const b = clone(ps);
b.earnings[0].shifts.push({ start: '2026-11-24T06:00', end: '2026-11-24T10:00', hours: 4, code: 'X', role: 'Casual' });
assert.ok(titles(analyse(b, [b])).some((t) => /after overtime/.test(t)));

// Base rate below the Level 5 minimum after 1 Jul 2026.
const low = clone(ps); low.baseRate = 36; low.loading = 7.2;
assert.ok(titles(analyse(low, [low])).some((t) => t === 'Base rate below award'));

// Overtime paid below the award minimum.
const lo = clone(ps); lo.earnings[2].rate = 50;
assert.ok(titles(analyse(lo, [lo])).some((t) => /below award rate/.test(t)));

// Weekly > 38 ordinary hours.
const w = clone(ps); w.earnings[0].shifts.push({ start: '2026-11-25T09:00', end: '2026-11-25T17:00', hours: 8, code: 'X', role: 'Casual' });
w.earnings[0].shifts.push({ start: '2026-11-24T09:00', end: '2026-11-24T17:00', hours: 8, code: 'X', role: 'Casual' });
assert.ok(titles(analyse(w, [w])).some((t) => /before overtime/.test(t)));

// Consistency + rate change on other payslips.
const other = clone(ps); other.id = 'other'; other.periodStart = '2026-11-16'; other.periodEnd = '2026-11-22';
const sun = clone(ps); sun.id = 'sun'; sun.earnings[1].label = 'Casual Ordinary Hours'; sun.earnings[1].rate = 37.96;
assert.ok(analyse(sun, [sun, other]).flags.some((f) => /paid ×1$/.test(f.title)));
const later = clone(ps); later.id = 'later'; later.periodStart = '2026-12-07'; later.periodEnd = '2026-12-13'; later.baseRate = 39; later.loading = 7.8;
assert.ok(analyse(later, [ps, later]).flags.some((f) => f.title === 'Base rate changed'));

// Non-casual payslips are not checked against casual rules.
const ft = clone(ps); ft.earnings.forEach((e) => { e.label = e.label.replace(/^Casual\s*-?\s*/i, 'Ordinary'); e.shifts.forEach((q) => { q.role = 'Full time'; }); });
assert.equal(analyse(ft, [ft]).rules.applies, false);
console.log('analysis ok');

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePayslipText } from '../parser.js';
import { analyse } from '../analysis.js';
import { holidayMap, BUILTIN, THROUGH } from '../holidays.js';

const sample = () => parsePayslipText(readFileSync(new URL('./sample.txt', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const titles = (r) => r.flags.map((f) => f.title);

// Your real payslip: matches the award, no flags; overtime explained with award clauses.
const ps = sample();
const r = analyse(ps, [ps]);
assert.deepEqual(r.flags.filter((f) => f.level === 'warn'), [], JSON.stringify(r.flags));
// Info only: the Sat night shift ended 02:00, so late-night transport applies.
assert.deepEqual(titles(r), ['Saturday 28/11: late-night transport']);
assert.match(r.flags[0].detail, /by 29\/12/);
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
assert.ok(titles(rs).some((t) => /below expected rate/.test(t)), titles(rs));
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
const low = clone(ps); low.baseRate = 36; low.loading = 7.2; low.earnings[0].rate = 36; // ordinary hours really were paid at the low rate
assert.ok(titles(analyse(low, [low])).some((t) => t === 'Base rate below award'));

// The level comes from the payslip: Level 3 minimum is $28.89, so 36 - 7.20 loading = $28.80 is below it, but Level 2 ($27.55) is fine.
const setLevel = (p, n) => { const c = clone(p); for (const e of c.earnings) for (const sh of e.shifts || []) sh.role = String(sh.role).replace(/Level \d/, 'Level ' + n); return c; };
const lv3 = setLevel(low, 3), lv2 = setLevel(low, 2);
assert.ok(titles(analyse(lv3, [lv3])).includes('Base rate below award'));
assert.ok(!titles(analyse(lv2, [lv2])).includes('Base rate below award'));
assert.ok(!titles(analyse(ps, [ps])).includes('Base rate below award'));
// Levels 7 and 8: minimum $33.31 and $34.46. A $37.96 base rate (minimum $30.37) is below both.
const lv8 = setLevel(ps, 8), lv7 = setLevel(ps, 7);
assert.ok(titles(analyse(lv8, [lv8])).includes('Base rate below award'));
assert.ok(titles(analyse(lv7, [lv7])).includes('Base rate below award'));
// Carriageworks Level 8 base rate is $43.08 (= $34.46 x 1.25 casual loading), which must not be flagged, with or without the loading line.
const ok8 = setLevel(ps, 8); ok8.baseRate = 43.08; ok8.loading = 8.62; ok8.earnings[0].rate = 43.08;
const ok8b = clone(ok8); ok8b.loading = null;
assert.ok(!titles(analyse(ok8b, [ok8b])).includes('Base rate below award'));
const low8 = clone(ok8); low8.baseRate = 43.0; low8.loading = 8.6; low8.earnings[0].rate = 43.0;
assert.ok(titles(analyse(low8, [low8])).includes('Base rate below award'));
assert.ok(!titles(analyse(ok8, [ok8])).includes('Base rate below award'));

// Overtime paid below the award minimum.
const lo = clone(ps); lo.earnings[2].rate = 50;
assert.ok(titles(analyse(lo, [lo])).some((t) => /below expected rate/.test(t)));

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
// Carriageworks guideline: 4h minimum engagement (info) and meal allowance after midnight-8am work.
const short = clone(ps); short.earnings[0].shifts = [{ start: '2026-11-24T10:00', end: '2026-11-24T13:30', hours: 3.5, code: 'X', role: 'Casual' }];
assert.ok(analyse(short, [short]).flags.some((f) => f.level === 'info' && /only 3\.5h worked/.test(f.title)));
const early = clone(ps); early.earnings[0].shifts = [{ start: '2026-11-24T03:00', end: '2026-11-24T09:00', hours: 6, code: 'X', role: 'Casual' }];
assert.ok(analyse(early, [early]).flags.some((f) => /meal allowance may be owed/.test(f.title)));
const early5 = clone(early); early5.earnings[0].shifts[0].start = '2026-11-24T05:00'; early5.earnings[0].shifts[0].hours = 4;
assert.ok(!analyse(early5, [early5]).flags.some((f) => /meal allowance/.test(f.title)));
// Paid exactly at the award minimum but below the Carriageworks guideline is flagged.
const awardOnly = clone(ps); awardOnly.earnings[2].rate = 53.15;
assert.match(analyse(awardOnly, [awardOnly]).flags.find((f) => /below expected rate/.test(f.title)).detail, /guideline \$56\.94.*award minimum \$53\.15/);
console.log('analysis ok');

// ---- Public holidays ----
const hm = holidayMap();
assert.equal(hm.get('2026-04-27'), 'Anzac Day (additional day)');
assert.equal(hm.get('2026-04-25'), 'Anzac Day');
assert.equal(hm.has('2026-08-03'), false); // bank holiday is not a public holiday
assert.equal(BUILTIN.length, 27);
assert.equal(holidayMap({ removed: ['2026-04-27'] }).has('2026-04-27'), false);
assert.equal(holidayMap({ added: [{ date: '2026-11-24', name: 'Local day' }] }).get('2026-11-24'), 'Local day');

// A holiday on a day with an ordinary-rate shift: flagged as below double time, explained, no daily 8h noise.
const hol = clone(ps);
hol.earnings[0].shifts.push({ start: '2026-11-24T09:00', end: '2026-11-24T14:00', hours: 5, code: 'X', role: 'Casual' });
const hmap = holidayMap({ added: [{ date: '2026-11-24', name: 'Local day' }] });
const rh = analyse(hol, [hol], hmap);
assert.ok(rh.flags.some((f) => /Tuesday 24\/11 09:00: below expected rate/.test(f.title) && /guideline \$75\.92/.test(f.detail)), titles(rh));
assert.match(rh.shifts.find((s) => s.start === '2026-11-24T09:00').why, /Public holiday \(Local day\).*double time/);
// Same shift is fine without the holiday.
assert.ok(!analyse(hol, [hol]).flags.some((f) => /24\/11/.test(f.title) && f.level === 'warn'));

// Two blocks split by a meal break that total 7.5h on a holiday are fine (no 4h flag, no duplicates).
const split = clone(ps); split.earnings[1].shifts.push({ start: '2026-11-24T09:00', end: '2026-11-24T12:45', hours: 3.75, code: 'X', role: 'Casual' }, { start: '2026-11-24T13:15', end: '2026-11-24T17:00', hours: 3.75, code: 'X', role: 'Casual' });
assert.ok(!analyse(split, [split], hmap).flags.some((f) => /on Local day/.test(f.title)));
// Holiday paid at double time but only 3 hours: 4 hour minimum.
const hol2 = clone(ps);
hol2.earnings[1].shifts.push({ start: '2026-11-24T09:00', end: '2026-11-24T12:00', hours: 3, code: 'X', role: 'Casual' });
const r2 = analyse(hol2, [hol2], hmap);
assert.ok(!r2.flags.some((f) => /below expected rate/.test(f.title) && /24\/11/.test(f.title)), titles(r2));
assert.ok(r2.flags.some((f) => /3h on Local day/.test(f.title)), titles(r2));

// Overtime tier paid on a holiday must be double, not time and a half.
const hol3 = clone(ps);
const rh3 = analyse(hol3, [hol3], holidayMap({ added: [{ date: '2026-11-26', name: 'X' }] }));
assert.ok(rh3.flags.some((f) => /26\/11 16:00: below expected rate/.test(f.title)), titles(rh3));

// Payslips after the built-in list ends get a note.
const far = clone(ps); far.periodStart = '2028-01-03'; far.periodEnd = '2028-01-09';
assert.ok(analyse(far, [far]).flags.some((f) => f.title === 'Public holidays not checked' && THROUGH === '2027-12-31'));
console.log('holidays ok');

// A real Level 8 payslip: the header still shows the usual $37.96 base rate, but ordinary hours were paid $43.08 (= $34.46 x 1.25).
// Nothing is wrong, so there must be no warnings, and the notes must explain the rate difference.
const l8 = parsePayslipText(readFileSync(new URL('./level8.txt', import.meta.url), 'utf8'));
assert.equal(l8.baseRate, 37.96); assert.equal(l8.earnings[0].rate, 43.08);
const r8 = analyse(l8, [l8]);
assert.deepEqual(r8.flags.filter((f) => f.level === 'warn').map((f) => f.title), [], 'no false warnings on a correct Level 8 payslip');
assert.ok(!r8.flags.some((f) => /shift notes|base rate shown/.test(f.title)), 'no rate note any more');
// Friday ends in overtime at 23:00 and Saturday starts 07:30 (8.5h later): the Saturday double time is explained by the 10 hour break rule.
const sat = r8.shifts.filter((s) => s.start.startsWith('2026-11-28'));
assert.equal(sat.length, 3);
for (const s of sat) { assert.equal(s.short, 'Under 10 hrs since overtime'); assert.match(s.why, /8\.5h later/); assert.match(s.why, /63\.3\(d\)/); }
assert.ok(r8.shifts.filter((s) => s.start.startsWith('2026-11-29')).every((s) => s.short === 'Sunday rate'), 'Sunday keeps its own explanation');
assert.ok(Math.abs(r8.rules.minRate - 34.46) < 0.01);
// The same payslip with the Saturday overtime paid at the usual-rate multiple is underpaid against the $43.08 base and must be flagged.
const l8bad = clone(l8); l8bad.earnings.find((e) => /Overtime x 2/.test(e.label)).rate = 75.92;
assert.ok(analyse(l8bad, [l8bad]).flags.some((f) => f.level === 'warn' && /rate looks off|below expected/.test(f.title)));
// Ordinary hours paid below the level named in the notes are flagged, and the level's rate (not the low paid rate) is used for the checks.
const under = clone(l8); under.earnings[0].rate = 37.96;
const ur = analyse(under, [under]);
assert.ok(ur.flags.some((f) => f.level === 'warn' && f.title === 'Base rate below award' && /Level 8/.test(f.detail) && /\$43\.08/.test(f.detail)));
assert.ok(Math.abs(ur.rules.minRate - 34.46) < 0.011);
// With no level in the notes, ordinary hours paid below the header keep the header, and paid above it raise the base.
const nolevel = (p) => { const c = clone(p); for (const e of c.earnings) for (const sh of e.shifts || []) sh.role = String(sh.role).replace(/ - LPA Level \d/, ''); return c; };
const nl = nolevel(l8); assert.ok(Math.abs(analyse(nl, [nl]).rules.minRate - 34.464) < 0.01);
const nlLow = nolevel(l8); nlLow.earnings[0].rate = 30; assert.ok(Math.abs(analyse(nlLow, [nlLow]).rules.minRate - (37.96 - 7.59)) < 0.01);
// Mixed levels in one payslip: the level rule is skipped rather than guessing.
const mixed = clone(l8); mixed.earnings[1].shifts[0].role = mixed.earnings[1].shifts[0].role.replace('Level 8', 'Level 5');
assert.ok(!analyse(mixed, [mixed]).flags.some((f) => f.title === 'Base rate below award'));
console.log('level 8 ok');

// If that Saturday had NOT been paid at double time, the short turnaround after Friday's overtime is flagged as missing pay.
const noRest = clone(l8); noRest.earnings.find((e) => /Overtime x 2/.test(e.label)).rate = 43.08;
assert.ok(analyse(noRest, [noRest]).flags.some((f) => f.level === 'warn' && /started 8\.5h after overtime/.test(f.title)));
console.log('rest break ok');
// ---- every Production and Support level 1-8, checked the same way as Level 8 ----
// Loaded rate = award minimum x 1.25. Real payslips confirm Level 5 ($37.96) and Level 8 ($43.08).
const setLevelRates = (p, n, loaded) => {
  const c = clone(p);
  const r2 = (x) => Math.round(x * 100) / 100;
  c.baseRate = loaded; c.loading = r2(loaded * 0.2);
  for (const e of c.earnings) {
    for (const sh of e.shifts || []) sh.role = String(sh.role).replace(/Level \d/, 'Level ' + n);
    if (/ordinary/i.test(e.label)) e.rate = loaded;
    else if (/x 1\.5/.test(e.label)) e.rate = r2(loaded * 1.5);
    else if (/x 2\.0|Sunday/.test(e.label)) e.rate = r2(loaded * 2);
  }
  return c;
};
const LEVEL_MINS = { 1: 25.74, 2: 27.55, 3: 28.89, 4: 29.45, 5: 30.37, 6: 31.30, 7: 33.31, 8: 34.46 };
for (const [n, min] of Object.entries(LEVEL_MINS)) {
  const loaded = Math.round(min * 1.25 * 100) / 100;
  for (const d of [-0.01, 0, 0.01]) { // a cent either way from rounding is fine
    const p = setLevelRates(l8, n, Math.round((loaded + d) * 100) / 100);
    const w = analyse(p, [p]).flags.filter((f) => f.level === 'warn').map((f) => f.title);
    assert.deepEqual(w, [], `Level ${n} paid ${loaded + d}: no warnings`);
  }
  if (n > 1) { // paid the previous level's rate for this level's work
    const prev = Math.round(LEVEL_MINS[n - 1] * 1.25 * 100) / 100;
    const p = setLevelRates(l8, n, prev);
    p.baseRate = prev;
    const bad = clone(p); for (const e of bad.earnings) for (const sh of e.shifts || []) sh.role = String(sh.role).replace(/Level \d/, 'Level ' + n);
    assert.ok(analyse(bad, [bad]).flags.some((f) => f.level === 'warn' && f.title === 'Base rate below award'), `Level ${n} paid at Level ${n - 1} rate is flagged`);
  }
}
console.log('all levels ok');

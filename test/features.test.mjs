import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePayslipText, diagnose, validate } from '../parser.js';
import { analyse } from '../analysis.js';

const text = readFileSync(new URL('./sample.txt', import.meta.url), 'utf8');
const ps = parsePayslipText(text);
const clone = (o) => JSON.parse(JSON.stringify(o));

// Estimated amounts owed travel with the flag.
const m = clone(ps);
const fri = m.earnings[0].shifts.find((s) => s.start === '2026-11-27T09:00');
fri.end = '2026-11-27T19:00'; fri.hours = 10;
const ot = analyse(m, [m]).flags.find((f) => /10h paid/.test(f.title));
assert.ok(ot.owed > 0, 'missed overtime has an estimate');

const s = clone(ps);
s.earnings[1].rate = 37.96;
const below = analyse(s, [s]).flags.find((f) => /below expected rate/.test(f.title));
assert.ok(below.owed > 100 && below.owed < 200, `Sunday shortfall ${below.owed}`); // 4h x (75.92 - 37.96) = 151.84

// Higher duties: more than 4 hours at Level 6 in a day means the whole day is Level 6 ($39.13).
const hd = clone(ps);
for (const sh of hd.earnings[0].shifts) if (sh.start.startsWith('2026-11-23T08') || sh.start.startsWith('2026-11-23T12')) sh.role = sh.role.replace('Level 5', 'Level 6');
const rh = analyse(hd, [hd]).flags.find((f) => /higher duties not paid/.test(f.title));
assert.ok(rh, 'higher duties flagged');
assert.match(rh.detail, /More than 4 hours of higher-level work/);
assert.ok(rh.owed > 0);
// A payslip with a single level never gets the higher duties check.
assert.ok(!analyse(ps, [ps]).flags.some((f) => /higher duties/.test(f.title)));
// Up to 4 hours: only the time actually worked at the higher level is owed the higher rate.
const hd2 = clone(ps);
hd2.earnings[0].shifts.find((x) => x.start === '2026-11-23T19:00').role = hd2.earnings[0].shifts[0].role.replace('Level 5', 'Level 6');
const r2 = analyse(hd2, [hd2]).flags.find((f) => /higher duties not paid/.test(f.title));
assert.ok(r2 && /Up to 4 hours/.test(r2.detail), 'short higher duties');

// Import diagnostics say which part is missing, without payslip text.
const d = diagnose(text, ps);
assert.ok(d.checks.every((c) => c.ok), JSON.stringify(d.checks));
const bad = parsePayslipText('Some other document\nnothing useful here at all, just ordinary text');
const dbad = diagnose('Some other document', bad);
assert.equal(dbad.checks[0].ok, false);
assert.equal(dbad.checks[1].ok, false);
assert.ok(validate(bad).length);
assert.ok(!JSON.stringify(dbad).includes('Some other document'), 'report holds no payslip text');
console.log('features ok');

// Dates without a leading zero (2/12/2026), and text after the closing bracket such as "MMB" (missed meal break).
import { parseShift } from '../parser.js';
const sh = parseShift('2/12/2026 - 16:00 to 16:30. MUS-GENERAL (Technician - LPA Level 5 - Casual) MMB');
assert.equal(sh.start, '2026-12-02T16:00');
assert.equal(sh.hours, 0.5);
assert.equal(sh.role, 'Technician - LPA Level 5 - Casual');
assert.equal(sh.tag, 'MMB');
const unpadded = parsePayslipText(text.replace(/\b0(\d)\/(\d{2})\/2026/g, '$1/$2/2026').replace(/\/0(\d)\/2026/g, '/$1/2026'));
assert.equal(unpadded.earnings.reduce((n, e) => n + e.shifts.length, 0), ps.earnings.reduce((n, e) => n + e.shifts.length, 0), 'every shift is read when dates have no leading zero');
// A long stretch with a shift tagged MMB is explained and not flagged for a missed meal break.
const mm = clone(ps);
mm.earnings[0].shifts.find((x) => x.start === '2026-11-27T09:00').end = '2026-11-27T15:30';
mm.earnings[0].shifts.find((x) => x.start === '2026-11-27T09:00').hours = 6.5;
assert.ok(analyse(mm, [mm]).flags.some((f) => /without a meal break/.test(f.title)), 'long stretch is flagged');
mm.earnings[0].shifts.find((x) => x.start === '2026-11-27T09:00').tag = 'MMB';
const rm2 = analyse(mm, [mm]);
assert.ok(!rm2.flags.some((f) => /without a meal break/.test(f.title)), 'MMB tag means it was paid');
assert.equal(rm2.shifts.find((x) => x.start === '2026-11-27T09:00').short, 'Missed meal break');
console.log('features 2 ok');

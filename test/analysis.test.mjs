import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePayslipText } from '../parser.js';
import { analyse, learnRules } from '../analysis.js';

const sample = () => parsePayslipText(readFileSync(new URL('./sample.txt', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

// Real payslip: no flags, rules learned, overtime explained.
let ps = sample();
let r = analyse(ps, [ps]);
assert.deepEqual(r.flags, []);
assert.equal(r.rules.dailyHours, 8); assert.ok(r.rules.dailyLearned);
assert.equal(r.rules.tier1Hours, 2); assert.ok(r.rules.tierLearned);
const ot = r.shifts.find((s) => s.start === '2026-11-23T19:30');
assert.match(ot.why, /already worked 8h/);
assert.match(r.shifts.find((s) => s.start === '2026-11-23T21:30').why, /beyond the first 2h/);
assert.match(r.shifts.find((s) => s.type === 'Sunday').why, /Sunday rate/);

// Missed overtime: 27 Nov worked 10h all at ordinary.
const bad = clone(ps);
bad.earnings[0].shifts.find((s) => s.start === '2026-11-27T09:00').end = '2026-11-27T19:00';
bad.earnings[0].shifts.find((s) => s.start === '2026-11-27T09:00').hours = 10;
let rb = analyse(bad, [ps, bad].map((p, i) => (i ? p : p)).slice(1));
assert.ok(rb.flags.some((f) => /Friday 27\/11: 10h paid at ordinary/.test(f.title)), JSON.stringify(rb.flags));
assert.ok(rb.flags.some((f) => /don't add up/.test(f.title)));

// Tier: 3h at x1.5 flagged.
const t = clone(ps); t.earnings[2].shifts[0].end = '2026-11-23T22:30'; t.earnings[2].shifts[0].hours = 3;
assert.ok(analyse(t, [ps]).flags.some((f) => /at ×1.5/.test(f.title)));

// Wrong rate arithmetic.
const w = clone(ps); w.earnings[2].rate = 50;
assert.ok(analyse(w, [w]).flags.some((f) => /rate looks off/.test(f.title)));

// Consistency: another payslip pays Sunday at x2, this one at x1.
const other = clone(ps); other.id = 'other'; other.periodStart = '2026-11-16'; other.periodEnd = '2026-11-22';
const sun = clone(ps); sun.id = 'sun'; sun.earnings[1].label = 'Casual Ordinary Hours'; sun.earnings[1].rate = 37.96;
const rs = analyse(sun, [sun, other]);
assert.ok(rs.flags.some((f) => /paid ×1/.test(f.title)), JSON.stringify(rs.flags));

// Rate change info.
const later = clone(ps); later.id = 'later'; later.periodStart = '2026-12-07'; later.periodEnd = '2026-12-13'; later.baseRate = 39;
assert.ok(analyse(later, [ps, later]).flags.some((f) => f.title === 'Base rate changed'));

// Defaults when nothing to learn.
assert.equal(learnRules([]).dailyLearned, false);
console.log('analysis ok');

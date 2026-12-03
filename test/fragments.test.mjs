import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePayslipText } from '../parser.js';

const text = readFileSync(new URL('./sample.txt', import.meta.url), 'utf8');
const normal = parsePayslipText(text);

// Simulate an extractor that puts every table cell (label, hours, each amount) on its own line.
const fragmented = text.split('\n').flatMap((line) => (/^(Notes:|\d{2}\/\d{2}\/\d{4})/.test(line) ? [line] : line.split(/\s+(?=-?\$|\d+\.\d\d(?:\s|$))/))).join('\n');
assert.ok(fragmented.split('\n').length > text.split('\n').length + 20, 'fragmenting should add many lines');

const frag = parsePayslipText(fragmented);
const pick = (p) => ({
  employer: p.employer, start: p.periodStart, end: p.periodEnd, paid: p.datePaid, base: p.baseRate, loading: p.loading,
  hours: p.hoursPaid, gross: p.gross, net: p.net, sup: p.superPaid, emp: p.employeeId,
  earn: p.earnings.map((e) => [e.label, e.hours, e.rate, e.amount, e.ytd, e.shifts.length]),
  tax: p.taxes.map((t) => [t.label, t.amount, t.ytd]), supers: p.supers.map((t) => [t.label, t.amount, t.ytd]),
});
assert.deepEqual(pick(frag), pick(normal));
assert.equal(frag.earnings.length, 5);
assert.equal(frag.earnings.reduce((a, e) => a + e.shifts.length, 0), 12);
console.log('fragments ok');

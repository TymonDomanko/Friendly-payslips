import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parsePayslipText } from '../parser.js';
import { parseIcs, compareRoster, mergeRoster } from '../roster.js';
const ps = parsePayslipText(fs.readFileSync(new URL('./sample.txt', import.meta.url), 'utf8'));
const ev = (s, e, meal, name, id, z) => `BEGIN:VEVENT\nUID:${id}@x\nDTSTART;TZID=Australia/Sydney:${s}\nDTEND;TZID=Australia/Sydney:${e}\nSUMMARY:[X] Technician\nDESCRIPTION:${name}Breaks: \\nMeal Break (Unpaid): ${meal}\\nOpen in Deputy: https://x/record/${id}\nEND:VEVENT\n`;
const ics = (...e) => `BEGIN:VCALENDAR\n${e.join('')}END:VCALENDAR\n`;
const full = ics(
  ev('20261123T080000', '20261123T160000', '30 mins', 'Show A', 1), ev('20261123T190000', '20261123T230000', '0 mins', 'Show B', 2),
  ev('20261126T073000', '20261126T173000', '30 mins', 'Show C', 3), ev('20261127T090000', '20261127T130000', '0 mins', 'Show D', 4),
  ev('20261128T213000', '20261129T020000', '00:00 AM-00:30 AM(30 mins)', 'Show E', 5), ev('20261129T150000', '20261129T190000', '0 mins', 'Show F', 6),
  ev('20261130T083000', '20261130T183000', '30 mins', 'Next period', 7));
const r = parseIcs(full);
assert.equal(r.length, 7); assert.equal(r[4].meal, 30); assert.equal(r[0].name, 'Show A'); assert.equal(r[0].id, 'd1');
const c = compareRoster(ps, r);
console.log(c.state, c.matched, '/', c.total, c.flags.map((f) => f.level + ': ' + f.title));
assert.equal(c.state, 'checked'); assert.equal(c.matched, 6);
assert.deepEqual(c.flags.map((f) => f.level), ['info']); assert.match(c.flags[0].title, /unpaid break not taken off/);
// remove a shift from the roster -> paid but not rostered; drop a paid shift -> rostered but not paid
const missing = parseIcs(ics(...[1, 2, 3, 4, 5].map((i) => ev(['20261123T080000', '20261123T190000', '20261126T073000', '20261127T090000', '20261128T213000'][i - 1], ['20261123T160000', '20261123T230000', '20261126T173000', '20261127T130000', '20261129T020000'][i - 1], '0 mins', 'S' + i, i))));
assert.ok(compareRoster(ps, missing).flags.some((f) => /paid but not in the roster/.test(f.title)));
const extra = parseIcs(ics(ev('20261124T090000', '20261124T170000', '0 mins', 'Ghost', 9)));
assert.ok(compareRoster(ps, extra).flags.some((f) => f.level === 'warn' && /rostered but not on this payslip/.test(f.title)));
// short pay: roster 8h no break but only 7.5 paid on Monday morning
const short = parseIcs(ics(ev('20261123T080000', '20261123T170000', '0 mins', 'Long', 1)));
assert.ok(compareRoster(ps, short).flags.some((f) => f.level === 'warn' && /paid 7\.5h, rostered 9h/.test(f.title)));
// UTC times convert to Sydney (AEDT +11): 21:00Z on 22 Nov = 08:00 on 23 Nov
const utc = parseIcs('BEGIN:VEVENT\nDTSTART:20261122T210000Z\nDTEND:20261123T050000Z\nSUMMARY:x\nEND:VEVENT');
assert.equal(utc[0].start, '2026-11-23T08:00'); assert.equal(utc[0].end, '2026-11-23T16:00');
assert.equal(compareRoster(ps, []).state, 'none');
assert.equal(compareRoster(ps, parseIcs(ics(ev('20270105T090000', '20270105T170000', '0 mins', 'Later', 1)))).state, 'outside');
assert.equal(mergeRoster(r, [{ ...r[0], meal: 5 }]).length, 7);
console.log('roster ok');

// ---- 24 hour notice ----
import { nowLocal } from '../roster.js';
const mk = (id, s, e, meal = 0) => ({ id, start: s, end: e, meal, name: 'T', role: '' });
const day = parseIcs(ics(ev('20261127T090000', '20261127T130000', '0 mins', 'Show D', 4)));
// cancelled shift: imported on 26 Nov 08:00 (25h before), then gone on 26 Nov 12:00 -> ambiguous is avoided if both imports are on the same side
const base = [mk('c1', '2026-11-24T09:00', '2026-11-24T17:00')];
let r1 = mergeRoster([], base, '2026-11-20T10:00');
let early = mergeRoster(r1, [mk('o', '2026-12-30T09:00', '2026-12-30T10:00'), mk('p', '2026-11-20T09:00', '2026-11-30T10:00')], '2026-11-22T10:00');
assert.ok(early.find((e) => e.id === 'c1').removed, 'missing from a newer file that covers its date is marked removed');
assert.equal(compareRoster(ps, early).flags.filter((f) => /removed/.test(f.title)).length, 0, 'cancelled two days before: nothing owed');
// cancelled late: last seen 24 Nov 08:00 (1h before), gone by 24 Nov 12:00
let seen = mergeRoster([], base, '2026-11-24T08:00');
let lateGone = mergeRoster(seen, [mk('x', '2026-11-20T09:00', '2026-11-30T10:00'), mk('y', '2026-12-30T09:00', '2026-12-30T10:00')], '2026-11-24T12:00');
const lf = compareRoster(ps, lateGone).flags.find((f) => /removed from your roster under 24 hours/.test(f.title));
assert.ok(lf && lf.level === 'warn', 'late cancel of an unpaid shift is a warning');
// ambiguous: last seen 22 Nov, gone at 24 Nov 12:00 -> info
let seen2 = mergeRoster([], base, '2026-11-22T08:00');
let amb = mergeRoster(seen2, [mk('x', '2026-11-20T09:00', '2026-11-30T10:00'), mk('y', '2026-12-30T09:00', '2026-12-30T10:00')], '2026-11-24T12:00');
const af = compareRoster(ps, amb).flags.find((f) => /removed from your roster/.test(f.title));
assert.ok(af && af.level === 'info');
// late shortening: rostered 08:00-16:00 (30 min break), changed to 08:00-12:00 less than 24h before; payslip pays only part
const orig = [mk('m', '2026-11-23T08:00', '2026-11-23T16:00', 30)];
let v1 = mergeRoster([], orig, '2026-11-23T06:00'); // seen 2h before start
let v2 = mergeRoster(v1, [mk('m', '2026-11-23T08:00', '2026-11-23T10:00', 0)], '2026-11-23T07:00'); // shortened an hour before
const sh = compareRoster(ps, v2).flags.find((f) => /changed with under 24 hours/.test(f.title));
assert.ok(sh === undefined, 'monday morning was paid in full (7.5h), so nothing owed');
const orig2 = [mk('n', '2026-11-27T09:00', '2026-11-27T17:00')]; // original 8h, payslip only paid 4h on 27 Nov
let w1 = mergeRoster([], orig2, '2026-11-27T07:00'); let w2 = mergeRoster(w1, [mk('n', '2026-11-27T09:00', '2026-11-27T13:00')], '2026-11-27T08:00');
const sh2 = compareRoster(ps, w2).flags.find((f) => /changed with under 24 hours/.test(f.title));
assert.ok(sh2 && sh2.level === 'warn' && /8h/.test(sh2.detail), 'shortened inside 24h: original 8h still owed');
// edited well in advance: no claim
let e1 = mergeRoster([], orig2, '2026-11-20T09:00'); let e2 = mergeRoster(e1, [mk('n', '2026-11-27T09:00', '2026-11-27T13:00')], '2026-11-21T09:00');
assert.ok(!compareRoster(ps, e2).flags.some((f) => /changed with under 24/.test(f.title)));
assert.match(nowLocal(new Date('2026-11-22T21:00:00Z')), /^2026-11-23T08:00$/);
console.log('notice ok');

// ---- real Deputy file shape: folded lines, a VALARM with its own DESCRIPTION, VTIMEZONE blocks ----
const real = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VTIMEZONE', 'TZID:Australia/Sydney', 'BEGIN:STANDARD', 'DTSTART:20260405T020000', 'TZOFFSETTO:+1000', 'END:STANDARD', 'END:VTIMEZONE',
  'BEGIN:VEVENT', 'UID:DEP-abc-42569', 'DTSTAMP:20261203T123355Z', 'CREATED:20261023T134101Z',
  'DESCRIPTION;LANGUAGE=en:Show A - Bump InBreaks: \\nMeal Brea', ' k (Unpaid): 30 mins\\n\\nOpen in Deputy: https://m.dpty.me/?link=https%3A%2F%2Fx.deputy.com%2F%23roster%2Frecord%2F42569&appLink=x',
  'DTSTART;TZID=Australia/Sydney:20261123T080000', 'DTEND;TZID=Australia/Sydney:20261123T160000', 'SUMMARY;LANGUAGE=en:[X] Technician ',
  'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION;LANGUAGE=en:Your shift Technician starts in 1 hour', 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
].join('\r\n');
const re = parseIcs(real);
assert.equal(re.length, 1); assert.equal(re[0].meal, 30, 'the alarm text must not replace the shift description'); assert.equal(re[0].name, 'Show A - Bump In'); assert.equal(re[0].id, 'd42569');
console.log('deputy format ok');

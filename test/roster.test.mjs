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

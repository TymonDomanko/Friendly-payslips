// Deputy roster: read an .ics calendar export and compare it with a payslip.
// Everything runs in the browser; the calendar file is never uploaded.
import { shiftsOf } from './parser.js';

const TZ = 'Australia/Sydney'; // Carriageworks times; used when a calendar gives UTC times
const H = 3600000;

const ms = (iso) => { const [d, t] = iso.split('T'); const [y, mo, da] = d.split('-').map(Number); const [h, mi] = t.split(':').map(Number); return Date.UTC(y, mo - 1, da, h, mi); };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const label = (iso) => `${DAYS[new Date(iso.slice(0, 10) + 'T00:00:00Z').getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const hm = (iso) => iso.slice(11, 16);
const fmtH = (h) => `${Math.round(h * 100) / 100}h`;

function toLocal(value, params) {
  // 20261123T080000 (local or TZID) or 20261122T210000Z (UTC, converted to Sydney time). All-day dates are skipped.
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  if (!z) return `${y}-${mo}-${d}T${h}:${mi}`;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi))).reduce((a, p) => ((a[p.type] = p.value), a), {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

const unescapeIcs = (s) => s.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\;/g, ';').replace(/\\\\/g, '\\');

export function parseIcs(text) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n'); // unfold wrapped lines
  const events = [];
  let cur = null, alarm = false;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; alarm = false; continue; }
    if (line === 'BEGIN:VALARM') { alarm = true; continue; } // an alarm has its own DESCRIPTION, which must not replace the shift's
    if (line === 'END:VALARM') { alarm = false; continue; }
    if (line === 'END:VEVENT') {
      if (cur && cur.start && cur.end && cur.end > cur.start && !/cancel/i.test(cur.status || '')) {
        const desc = cur.description || '';
        const mealMatch = /Meal Break[^:\n]*:[^\n]*?(\d+)\s*mins?/i.exec(desc);
        const idMatch = /record(?:\/|%2F)(\d+)/i.exec(desc) || /shift(?:\/|%2F)(\d+)/i.exec(desc);
        const name = desc.split(/Breaks?:/i)[0].replace(/\s+/g, ' ').trim() || cur.summary || 'Shift';
        events.push({ id: idMatch ? 'd' + idMatch[1] : cur.uid || cur.start, start: cur.start, end: cur.end, role: (cur.summary || '').trim(), name, meal: mealMatch ? +mealMatch[1] : 0 });
      }
      cur = null; continue;
    }
    if (!cur || alarm) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [key, ...ps] = line.slice(0, i).split(';');
    const val = line.slice(i + 1);
    const K = key.toUpperCase();
    if (K === 'DTSTART') cur.start = toLocal(val, ps);
    else if (K === 'DTEND') cur.end = toLocal(val, ps);
    else if (K === 'SUMMARY') cur.summary = unescapeIcs(val);
    else if (K === 'DESCRIPTION') cur.description = unescapeIcs(val);
    else if (K === 'STATUS') cur.status = val;
    else if (K === 'UID') cur.uid = val;
  }
  return events;
}

const NOTICE_H = 24; // Carriageworks: a shift cancelled or edited with less than 24 hours' notice is still paid

// Current Sydney time as 'YYYY-MM-DDTHH:mm', the same form the roster uses.
export function nowLocal(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(d).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Merge a newly imported calendar into the saved roster. Besides adding and updating shifts it remembers when each was last seen,
// so a shift that later disappears (cancelled) or changes (edited) can be dated to between two imports.
export function mergeRoster(saved, incoming, now = nowLocal()) {
  const inc = new Map(incoming.map((e) => [e.id, e]));
  const starts = incoming.map((e) => e.start).sort();
  const lo = starts[0], hi = starts[starts.length - 1];
  const out = new Map();
  for (const old of saved) {
    const n = inc.get(old.id);
    const seen = old.last || old.first || now;
    if (n) {
      const m = { ...n, first: old.first || now, last: now, prev: [...(old.prev || [])] };
      if (old.start !== n.start || old.end !== n.end) m.prev.push({ start: old.start, end: old.end, meal: old.meal, since: seen, until: now });
      out.set(old.id, m);
    } else if (!old.removed && lo && old.start >= lo && old.start <= hi) out.set(old.id, { ...old, removed: { since: seen, at: now } });
    else out.set(old.id, old);
  }
  for (const n of incoming) if (!out.has(n.id)) out.set(n.id, { ...n, first: now, last: now, prev: [] });
  return [...out.values()].sort((a, b) => a.start.localeCompare(b.start));
}

// Was a change made at some point in (since, until] early enough (24h+ before the shift started)?
function notice(start, since, until) {
  const cut = ms(start) - NOTICE_H * H;
  if (ms(until) <= cut) return 'early';
  if (ms(since) > cut) return 'late';
  return 'maybe';
}
const dmhm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;

// Combine a roster from a backup with the saved one without inferring any cancellations.
export function restoreRoster(saved, incoming) {
  const m = new Map(saved.map((e) => [e.id, e]));
  for (const e of incoming) { const cur = m.get(e.id); if (!cur || (e.last || '') >= (cur.last || '')) m.set(e.id, e); }
  return [...m.values()].sort((a, b) => a.start.localeCompare(b.start));
}

const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

// Compare a payslip with the roster. Returns { state, flags, matched }.
// state: 'none' (no roster imported), 'outside' (roster has nothing in this pay period), 'checked'.
export function compareRoster(ps, roster) {
  if (!roster.length) return { state: 'none', flags: [], matched: 0 };
  const all = roster.filter((e) => e.start.slice(0, 10) >= ps.periodStart && e.start.slice(0, 10) <= ps.periodEnd);
  const inPeriod = all.filter((e) => !e.removed), gone = all.filter((e) => e.removed);
  if (!all.length) return { state: 'outside', flags: [], matched: 0, from: roster[0].start.slice(0, 10), to: roster[roster.length - 1].start.slice(0, 10) };

  const paid = shiftsOf(ps).filter((s) => s.start && s.end);
  const flags = [];
  const tol = 0.02; // about a minute
  let matched = 0;

  for (const e of inPeriod) {
    const e0 = ms(e.start), e1 = ms(e.end);
    const when = `${label(e.start)} ${hm(e.start)}–${hm(e.end)}`;
    const got = paid.reduce((a, s) => a + overlap(ms(s.start), ms(s.end), e0, e1), 0) / H;
    const expected = (e1 - e0) / H - e.meal / 60;
    const what = e.name ? ` (${e.name})` : '';
    if (got < tol) {
      flags.push({ level: 'warn', title: `${when}: rostered but not on this payslip`, detail: `Deputy has this shift${what}, but no pay for it appears here. It may be paid on a later payslip or have been cancelled. If you worked it, ask payroll.` });
      continue;
    }
    matched++;
    // Edited with under 24 hours' notice? Then the original, longer shift is still owed.
    const edits = (e.prev || []).map((v) => ({ v, when: notice(v.start, v.since, v.until) })).filter((x) => x.when !== 'early');
    let late = false;
    for (const { v, when: w } of edits) {
      const need = (ms(v.end) - ms(v.start)) / H - (v.meal || e.meal || 0) / 60;
      const hull0 = Math.min(ms(v.start), e0), hull1 = Math.max(ms(v.end), e1);
      const gotHull = paid.reduce((a, sh) => a + overlap(ms(sh.start), ms(sh.end), hull0, hull1), 0) / H;
      if (need > expected + tol && gotHull < need - tol) {
        late = true;
        flags.push({ level: w === 'late' ? 'warn' : 'info', title: `${when}: changed with under 24 hours' notice`, detail: `Deputy first showed ${hm(v.start)}–${hm(v.end)} on ${label(v.start)} and it was changed to ${hm(e.start)}–${hm(e.end)}. ${w === 'late' ? `Your roster imports show the change was made after ${dmhm(v.since)}, inside the 24 hour window.` : `The change was made between your imports on ${dmhm(v.since)} and ${dmhm(v.until)}, so it may have been inside the 24 hour window.`} A shift edited with under 24 hours' notice is still paid as originally rostered (about ${fmtH(need)}), but ${fmtH(gotHull)} was paid.` });
      }
    }
    const diff = got - expected;
    if (late) { /* already flagged above */ } else if (diff < -tol) flags.push({ level: 'warn', title: `${when}: paid ${fmtH(got)}, rostered ${fmtH(expected)}`, detail: `The roster is ${fmtH((e1 - e0) / H)}${e.meal ? ` with a ${e.meal} minute unpaid break` : ''}, so about ${fmtH(expected)} should be paid, but ${fmtH(got)} was. A shift that finishes early is still paid as rostered, so ask payroll about the difference.` });
    else if (diff > tol) {
      if (e.meal && Math.abs(diff - e.meal / 60) < tol) flags.push({ level: 'info', title: `${when}: unpaid break not taken off`, detail: `The roster has a ${e.meal} minute unpaid meal break, but you were paid for the whole ${fmtH(got)}. That is in your favour. It is expected if you worked through the break.` });
      else flags.push({ level: 'info', title: `${when}: paid ${fmtH(got)}, rostered ${fmtH(expected)}`, detail: `More was paid than the roster expects. That is normal if you worked past the rostered finish or started early.` });
    }
  }

  // Shifts that were removed from the roster: owed if they were cancelled with under 24 hours' notice.
  for (const e of gone) {
    const w = notice(e.start, e.removed.since, e.removed.at);
    if (w === 'early') continue;
    const e0 = ms(e.start), e1 = ms(e.end);
    const got = paid.reduce((a, sh) => a + overlap(ms(sh.start), ms(sh.end), e0, e1), 0) / H;
    const expected = (e1 - e0) / H - e.meal / 60;
    if (got >= expected - tol) continue;
    flags.push({ level: w === 'late' ? 'warn' : 'info', title: `${label(e.start)} ${hm(e.start)}–${hm(e.end)}: removed from your roster${w === 'late' ? ' under 24 hours before' : ''}`,
      detail: `This shift${e.name ? ` (${e.name})` : ''} disappeared from Deputy ${w === 'late' ? `after ${dmhm(e.removed.since)}, less than 24 hours before it started` : `between your imports on ${dmhm(e.removed.since)} and ${dmhm(e.removed.at)}, so it may have been under 24 hours before it started`}. A shift cancelled with under 24 hours' notice is still paid (about ${fmtH(expected)}), and ${fmtH(got)} was. If it was a shift swap, ignore this.` });
  }

  // Paid time that no rostered shift covers (a shift that wasn't rostered, or time outside the roster).
  const windows = all.map((e) => [ms(e.start), ms(e.end)]);
  const extra = paid.filter((s) => !windows.some(([w0, w1]) => overlap(ms(s.start), ms(s.end), w0, w1) > 0));
  const groups = [];
  for (const s of extra.sort((a, b) => a.start.localeCompare(b.start))) {
    const last = groups[groups.length - 1];
    if (last && ms(s.start) - ms(last.end) <= 0) { last.end = s.end > last.end ? s.end : last.end; last.hours += s.hours; } else groups.push({ start: s.start, end: s.end, hours: s.hours });
  }
  for (const g of groups) flags.push({ level: 'info', title: `${label(g.start)} ${hm(g.start)}–${hm(g.end)}: paid but not in the roster`, detail: `${fmtH(g.hours)} was paid that Deputy doesn't show. That can be a shift added after the roster was published, or time worked past the rostered finish.` });

  return { state: 'checked', flags, matched, total: inPeriod.length };
}

// Explains why shifts were paid at overtime/penalty rates and checks them against the
// Live Performance Award 2020 (MA000081), Production and Support staff, casual employees:
//   cl 57.3  casual loading 25%          cl 61.2  casual ordinary hours, min 3 consecutive hours/day
//   cl 62.2/62.3  meal breaks            cl 63.2  casual overtime (daily after 8h, weekly after 38h)
//   cl 63.3(c)  midnight-7am 225%        cl 63.3(d)  10 hour break after overtime
//   cl 63.4(b)  Sunday 225%, min 4h      cl 11.1  Level 5 minimum rate $30.37 from 1 Jul 2026
// All award percentages are of the *minimum* hourly rate (no loading); casual overtime/penalty
// percentages already include the loading. Your employer may pay more than the award (an agreement
// can), which is fine; the checks only flag pay that looks BELOW it or inconsistent.
import { shiftsOf } from './parser.js';

export const AWARD = {
  dailyHours: 8, tier1Hours: 2, weeklyHours: 38, weekTier1Hours: 4,
  ot1: 1.75, ot2: 2.25, penalty: 2.25, // × minimum hourly rate (casual, loading included)
  minDayHours: 3, mealAfterHours: 5, mealBreakMin: 30, restHours: 10, sundayMinHours: 4,
  level5Min: 30.37, level5From: '2026-07-01',
};
export const BASIS = 'Live Performance Award 2020, Production and Support staff, casual (cl 57-63)';

const EPS = 0.01, H = 3600000;
const near = (a, b, t = 0.02) => a != null && Math.abs(a - b) < t;
const ms = (iso) => { const [d, t] = iso.split('T'); const [y, mo, da] = d.split('-').map(Number); const [h, mi] = t.split(':').map(Number); return Date.UTC(y, mo - 1, da, h, mi); };
const dow = (iso) => new Date(iso.slice(0, 10) + 'T00:00:00Z').getUTCDay();
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const fmtH = (h) => `${Math.round(h * 100) / 100}h`;
const $ = (n) => '$' + n.toFixed(2);
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const dayName = (iso) => `${DAYS[dow(iso)]} ${dm(iso)}`;
const x = (m) => `×${Math.round(m * 100) / 100}`;

export function kindOf(s) {
  if (/\d{2}:\d{2}\s*-\s*\d{2}:\d{2}/.test(s.type)) return 'night';
  if (/sunday/i.test(s.type)) return 'sunday';
  if (/saturday/i.test(s.type)) return 'saturday';
  if (/public\s*holiday/i.test(s.type)) return 'holiday';
  if (/overtime/i.test(s.type) || (s.mult != null && s.mult > 1.2)) return near(s.mult, 1.5, 0.05) ? 'ot15' : 'ot2';
  return 'ordinary';
}
const isOT = (s) => s.kind === 'ot15' || s.kind === 'ot2';

const byDay = (shifts) => {
  const m = new Map();
  for (const s of shifts) { const d = s.start.slice(0, 10); (m.get(d) || m.set(d, []).get(d)).push(s); }
  return m;
};

// Merge shifts into continuous blocks; a gap of gapMin minutes or more starts a new block.
export function blocks(shifts, gapMin) {
  const out = [];
  for (const s of [...shifts].sort((a, b) => a.start.localeCompare(b.start))) {
    const last = out[out.length - 1];
    if (last && ms(s.start) - ms(last.end) < gapMin * 60000) {
      if (ms(s.end) > ms(last.end)) last.end = s.end;
      last.shifts.push(s);
    } else out.push({ start: s.start, end: s.end, shifts: [s] });
  }
  for (const b of out) b.hours = (ms(b.end) - ms(b.start)) / H;
  return out;
}

// Hours of [start,end) that fall between 00:00 and 07:00 on any day.
function earlyHours(start, end) {
  let t = ms(start.slice(0, 10) + 'T00:00') - 86400000, tot = 0;
  const a = ms(start), b = ms(end);
  for (; t <= b; t += 86400000) tot += Math.max(0, Math.min(b, t + 7 * H) - Math.max(a, t));
  return tot / H;
}

export function analyse(ps, all = [ps]) {
  const shifts = shiftsOf(ps).map((s) => ({ ...s, kind: kindOf(s), why: null, flags: [] }));
  const flags = [];
  const flag = (level, title, detail, sh) => { const f = { level, title, detail }; flags.push(f); if (sh) sh.flags.push(f); };

  const minRate = ps.baseRate ? (ps.loading ? ps.baseRate - ps.loading : ps.baseRate / 1.25) : null; // award "minimum hourly rate"
  const floor = (pct) => (minRate ? minRate * pct : null);
  const casual = ps.earnings.some((e) => /casual/i.test(e.label)) || shifts.some((s) => /casual/i.test(s.role || ''));
  const info = { basis: BASIS, applies: casual && !!minRate, minRate };
  if (!info.applies) return { shifts, flags, rules: info };

  const below = (rate, pct) => rate != null && floor(pct) != null && rate < floor(pct) - 0.011;
  const cmp = (s, pct) => `paid ${$(s.rate)}/h; award minimum ${$(floor(pct))}/h (${Math.round(pct * 100)}% of ${$(minRate)})`;

  // Weekly non-overtime hours, cumulative (Mon-Sun weeks), for explaining weekly overtime.
  const weekKey = (iso) => { const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const weekTotals = new Map(), cumBefore = new Map();
  for (const s of shifts) {
    const k = weekKey(s.start);
    cumBefore.set(s, weekTotals.get(k) || 0);
    if (!isOT(s)) weekTotals.set(k, (weekTotals.get(k) || 0) + s.hours);
  }

  // Per day: why overtime / penalty, plus daily overtime checks.
  for (const [d, ss] of byDay(shifts)) {
    ss.sort((a, b) => a.start.localeCompare(b.start));
    let ord = 0, ot15 = 0;
    for (const s of ss) {
      if (s.kind === 'ordinary') ord += s.hours;
      else if (s.kind === 'ot15') {
        const weekly = cumBefore.get(s) >= AWARD.weeklyHours - 0.26 && ord < AWARD.dailyHours - 0.26;
        s.why = weekly
          ? `Weekly overtime (cl 63.2(c)): casual hours beyond ${AWARD.weeklyHours} in a week are paid at 175% of the minimum rate for the first 4 hours. ${cmp(s, AWARD.ot1)}.`
          : near(ord, AWARD.dailyHours, 0.26)
            ? `Daily overtime (cl 63.2(b)): you'd worked ${fmtH(ord)} of ordinary time that day, and a casual working more than 8 is paid 175% of the minimum rate for the first 2 hours. ${cmp(s, AWARD.ot1)}.`
            : `Paid as overtime after only ${fmtH(ord)} of ordinary time that day. The award starts daily overtime after 8 hours, so this may come from your agreement or a break rule (cl 63.3(d)).`;
        ot15 += s.hours;
      } else if (s.kind === 'ot2') {
        s.why = `Daily overtime beyond the first 2 hours (cl 63.2(b)(ii)): 225% of the minimum rate. ${cmp(s, AWARD.ot2)}.`;
      } else if (s.kind === 'sunday') {
        s.why = `Sunday work (cl 63.4(b)): a casual who starts on a Sunday is paid 225% of the minimum rate for all time worked, overtime included, with a 4 hour minimum. ${cmp(s, AWARD.penalty)}.`;
      } else if (s.kind === 'night') {
        s.why = `Midnight to 7am work (cl 63.3(c)): 225% of the minimum rate for casuals. ${cmp(s, AWARD.penalty)}.`;
      } else if (s.kind === 'holiday') {
        s.why = `Public holiday (cl 21.5(b)): casuals get 225% of the minimum rate with a 4 hour minimum. ${cmp(s, AWARD.penalty)}.`;
      } else if (s.kind === 'saturday') s.why = 'Saturday: the award has no extra rate for Saturday for this role, so this comes from your agreement.';

      // Pay below the award minimum for the kind of work.
      const need = { ot15: AWARD.ot1, ot2: AWARD.ot2, sunday: AWARD.penalty, night: AWARD.penalty, holiday: AWARD.penalty }[s.kind];
      if (need && below(s.rate, need)) flag('warn', `${dayName(d)} ${s.start.slice(11, 16)}: below award rate`, `${s.type}: ${cmp(s, need)}.`, s);
    }

    if (ord > AWARD.dailyHours + EPS) {
      const ordShifts = ss.filter((s) => s.kind === 'ordinary');
      const rate = ordShifts[ordShifts.length - 1].rate;
      const excess = ord - AWARD.dailyHours, h1 = Math.min(AWARD.tier1Hours, excess), h2 = excess - h1;
      const est = minRate ? h1 * (floor(AWARD.ot1) - rate) + h2 * (floor(AWARD.ot2) - rate) : null;
      flag('warn', `${dayName(d)}: ${fmtH(ord)} paid at ordinary rate`,
        `Over 8 ordinary hours in a day is overtime for casuals (cl 63.2(b)): 175% for the first 2 hours, then 225%. About ${fmtH(excess)} should have been overtime${est > 0 ? `, roughly ${$(est)} more before tax` : ''}.`, ordShifts[ordShifts.length - 1]);
    }
    if (ot15 > AWARD.tier1Hours + EPS) {
      flag('warn', `${dayName(d)}: ${fmtH(ot15)} at ×1.5`, 'Daily overtime steps up to 225% of the minimum rate after the first 2 hours (cl 63.2(b)(ii)).', [...ss].reverse().find((s) => s.kind === 'ot15'));
    }
  }

  // Weekly hours over 38 (excluding overtime already paid daily).
  for (const [wk, h] of weekTotals) if (h > AWARD.weeklyHours + EPS) {
    flag('warn', `Week of ${dm(wk)}: ${fmtH(h)} before overtime`, `Casual hours beyond 38 in a week (excluding daily overtime) are paid 175% of the minimum rate for the first 4 hours, then 225% (cl 63.2(c)). About ${fmtH(h - AWARD.weeklyHours)} may be owed at overtime rates.`);
  }

  const blk = blocks(shifts, AWARD.mealBreakMin);

  // Meal breaks: more than 5 continuous hours without a 30 minute break.
  const mealPaid = ps.earnings.some((e) => /meal/i.test(e.label));
  for (const b of blk) if (b.hours > AWARD.mealAfterHours + EPS && !mealPaid) {
    flag('warn', `${dayName(b.start.slice(0, 10))}: ${fmtH(b.hours)} without a meal break`,
      `${b.start.slice(11, 16)} to ${b.end.slice(11, 16)} with no break of ${AWARD.mealBreakMin} minutes or more. Casuals working over 5 continuous hours without a meal break are paid 225% of the minimum rate for the missed break (cl 62.3(a)). No meal break payment is on this payslip.`, b.shifts[0]);
  }

  // Minimum 3 consecutive hours per day (merge gaps up to 1h, e.g. meal breaks).
  const dayBlocks = new Map();
  for (const b of blocks(shifts, 60)) { const d = b.start.slice(0, 10); dayBlocks.set(d, Math.max(dayBlocks.get(d) || 0, b.hours)); }
  for (const [d, h] of dayBlocks) if (h < AWARD.minDayHours - EPS) {
    flag('info', `${dayName(d)}: only ${fmtH(h)} worked`, 'Casual ordinary hours are a minimum of 3 consecutive hours per day (cl 61.2(a)). Check you were paid at least 3 hours.');
  }

  // Sunday: minimum 4 hours when starting work on a Sunday (not when continuing from Saturday).
  for (const b of blk) if (dow(b.start) === 0 && b.hours < AWARD.sundayMinHours - EPS) {
    flag('warn', `${dayName(b.start.slice(0, 10))}: ${fmtH(b.hours)} on a Sunday`, 'A casual who starts work on a Sunday gets a minimum payment of 4 hours (cl 63.4(b)). Check you were paid 4 hours.', b.shifts[0]);
  }

  // Midnight to 7am must be at the 225% rate.
  for (const s of shifts) {
    const eh = earlyHours(s.start, s.end);
    if (eh > EPS && s.kind !== 'night' && below(s.rate, AWARD.penalty)) {
      flag('warn', `${dayName(s.start.slice(0, 10))} ${s.start.slice(11, 16)}: ${fmtH(eh)} between midnight and 7am`,
        `Work between 12 midnight and 7am is paid 225% of the minimum rate for casuals (cl 63.3(c)). ${cmp(s, AWARD.penalty)}.`, s);
    }
  }

  // 10 hour break after overtime: working again sooner is paid at 225% until released.
  const allBlocks = blocks(shifts, 30);
  for (let i = 0; i < allBlocks.length - 1; i++) {
    const a = allBlocks[i], n = allBlocks[i + 1];
    if (!a.shifts.some(isOT)) continue;
    const cutoff = ms(a.end) + AWARD.restHours * H;
    const bad = n.shifts.filter((s) => ms(s.start) < cutoff && below(s.rate, AWARD.penalty));
    if (bad.length) flag('warn', `${dayName(n.start.slice(0, 10))}: started ${fmtH((ms(n.start) - ms(a.end)) / H)} after overtime`,
      `After overtime you're entitled to a 10 hour break; starting sooner is paid at 225% of the minimum rate until released (cl 63.3(d)). ${cmp(bad[0], AWARD.penalty)}.`, bad[0]);
  }

  // Base rate vs award minimum (Level 5 only, after the 1 Jul 2026 increase).
  const level = (shifts.map((s) => (s.role || '').match(/Level\s*(\d)/i)).find(Boolean) || [])[1];
  if (level === '5' && ps.periodEnd >= AWARD.level5From && minRate < AWARD.level5Min - 0.011) {
    flag('warn', 'Base rate below award', `Minimum rate ${$(minRate)}/h (before 25% loading); Level 5 Production and Support is ${$(AWARD.level5Min)}/h from 1 July 2026 (cl 11.1).`);
  }

  // Rate arithmetic and note totals.
  for (const e of ps.earnings) {
    const m = e.label.match(/x\s*(\d+(?:\.\d+)?)/i);
    if (m && e.rate && !near(e.rate, ps.baseRate * parseFloat(m[1]), 0.02)) {
      flag('warn', `${e.label}: rate looks off`, `Paid ${$(e.rate)}/h but base ${$(ps.baseRate)} × ${m[1]} = ${$(ps.baseRate * parseFloat(m[1]))}.`);
    }
    if (e.hours != null && e.shifts.length) {
      const sum = e.shifts.reduce((a, s) => a + s.hours, 0);
      if (Math.abs(sum - e.hours) > 0.05) flag('warn', `${e.label}: hours don't add up`, `Shift notes total ${fmtH(sum)} but ${fmtH(e.hours)} were paid.`);
    }
  }
  if (ps.hoursPaid != null && shifts.length) {
    const t = shifts.reduce((a, s) => a + s.hours, 0);
    if (Math.abs(t - ps.hoursPaid) > 0.05) flag('warn', 'Total hours differ', `Shift notes add up to ${fmtH(t)} but the payslip says ${fmtH(ps.hoursPaid)} paid.`);
  }

  // Consistency with the same weekday/time on your other payslips.
  const seen = new Map();
  const key = (s) => `${dow(s.start)}|${Number(s.start.slice(11, 13)) < 7 ? 'early' : 'day'}`;
  for (const other of all) if (other.id !== ps.id) for (const s of shiftsOf(other)) {
    const k = kindOf(s); if (k === 'ot15' || k === 'ot2' || s.mult == null) continue;
    seen.set(key(s), Math.max(seen.get(key(s)) || 0, s.mult));
  }
  for (const s of shifts) {
    if (isOT(s) || s.mult == null || s.flags.length) continue;
    const top = seen.get(key(s));
    if (top && s.mult < top - 0.4) flag('warn', `${dayName(s.start.slice(0, 10))} ${s.start.slice(11, 16)}: paid ${x(s.mult)}`, `On your other payslips this weekday/time was paid at ${x(top)}.`, s);
  }

  // Base rate changes.
  const prev = all.filter((p) => p.id !== ps.id && p.periodEnd < ps.periodStart && p.baseRate).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  if (prev && ps.baseRate && !near(prev.baseRate, ps.baseRate, 0.005)) flag('info', 'Base rate changed', `Was ${$(prev.baseRate)}/h on the payslip ending ${dm(prev.periodEnd)}, now ${$(ps.baseRate)}/h.`);

  return { shifts, flags, rules: info };
}

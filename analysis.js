// Explains why shifts were paid at overtime/penalty rates and checks them against the
// Live Performance Award 2020 (MA000081), Production and Support staff, casual employees:
//   cl 57.3  casual loading 25%          cl 61.2  casual ordinary hours, min 3 consecutive hours/day
//   cl 62.2/62.3  meal breaks            cl 63.2  casual overtime (daily after 8h, weekly after 38h)
//   cl 63.3(c)  midnight-7am 225%        cl 63.3(d)  10 hour break after overtime
//   cl 63.4(b)  Sunday 225%, min 4h      cl 11.1  Level 5 minimum rate $30.37 from 1 Jul 2026
// Carriageworks' own "Award Guidelines for Casuals" sets the expected pay: time and a half for the first
// 2 overtime hours, then double time, and double time on Sundays and midnight-7am, applied to the
// loaded rate. That is above the award minimum (175% / 225% of the unloaded minimum rate), so the
// expected rate used here is the higher of the two. Guideline minimum engagement is 4 hours (award 3).
// It also adds a $21.20 meal allowance and late-night transport reimbursement.
import { shiftsOf, effectiveBase, LEVEL_MIN, LEVEL_FROM } from './parser.js';
import { defaultMap, THROUGH } from './holidays.js';

export const AWARD = {
  dailyHours: 8, tier1Hours: 2, weeklyHours: 38, weekTier1Hours: 4,
  ot1: 1.75, ot2: 2.25, penalty: 2.25, // × minimum hourly rate (casual, loading included)
  minDayHours: 3, mealAfterHours: 5, mealBreakMin: 30, restHours: 10, sundayMinHours: 4,
  // Production and Support Staff minimum hourly rates, Levels 1-8 (cl 11.1; Levels 7 and 8 are the award's table rows 8 and 10), from 1 Jul 2026. The level is read from each payslip's shift notes ("LPA Level 5").
  levelMin: LEVEL_MIN, levelFrom: LEVEL_FROM,
};
export const GUIDE = { ot1: 1.5, ot2: 2.0, penalty: 2.0, minDayHours: 4, mealAllowance: 21.20, lateAfter: '23:30', earlyBefore: '07:00' }; // × loaded rate
export const BASIS = "Live Performance Award 2020 (casual, Production and Support staff) and Carriageworks' casual award guidelines";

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
  if (/overtime/i.test(s.type) || (s.mult != null && s.mult > 1.2)) {
    // Tier comes from the pay type's own label ("Overtime x 1.5"), not the rate paid, so underpaid lines are still classed correctly.
    const lab = s.type.match(/x\s*(\d+(?:\.\d+)?)/i);
    if (lab) return parseFloat(lab[1]) >= 2 ? 'ot2' : 'ot15';
    return near(s.mult, 1.5, 0.05) ? 'ot15' : 'ot2';
  }
  return 'ordinary';
}
const isOT = (s) => s.kind === 'ot15' || s.kind === 'ot2';
const PENALTY_KINDS = new Set(['sunday', 'night', 'holiday']);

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

export function analyse(ps, all = [ps], hol = defaultMap()) {
  const shifts = shiftsOf(ps).map((s) => ({ ...s, kind: kindOf(s), why: null, flags: [] }));
  const flags = [];
  const flag = (level, title, detail, sh, owed) => { const f = { level, title, detail }; if (owed > 0.005) f.owed = Math.round(owed * 100) / 100; flags.push(f); if (sh) sh.flags.push(f); };

  const eb = effectiveBase(ps), baseRate = eb.rate;
  const minRate = baseRate ? (eb.loading ? baseRate - eb.loading : baseRate / 1.25) : null; // award "minimum hourly rate"
  // Expected rate: the higher of the award minimum and Carriageworks' guideline multiple of the loaded rate.
  const guideMult = (pct) => (pct === AWARD.ot1 ? GUIDE.ot1 : GUIDE.ot2);
  const floor = (pct) => (minRate ? Math.max(minRate * pct, baseRate * guideMult(pct)) : null);
  const casual = ps.earnings.some((e) => /casual/i.test(e.label)) || shifts.some((s) => /casual/i.test(s.role || ''));
  const info = { basis: BASIS, applies: casual && !!minRate, minRate };
  if (!info.applies) return { shifts, flags, rules: info };

  const below = (rate, pct) => rate != null && floor(pct) != null && rate < floor(pct) - 0.011;
  const cmp = (s, pct) => `paid ${$(s.rate)}/h; Carriageworks guideline ${$(baseRate * guideMult(pct))}/h (${x(guideMult(pct))} of ${$(baseRate)}); award minimum ${$(minRate * pct)}/h`;

  // Weekly non-overtime hours, cumulative (Mon-Sun weeks), for explaining weekly overtime.
  const weekKey = (iso) => { const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const weekTotals = new Map(), cumBefore = new Map();
  for (const s of shifts) {
    const k = weekKey(s.start);
    cumBefore.set(s, weekTotals.get(k) || 0);
    if (!isOT(s) && !PENALTY_KINDS.has(s.kind)) weekTotals.set(k, (weekTotals.get(k) || 0) + s.hours); // Sunday, midnight-7am and holiday time is already paid at 225%+
  }

  // Per day: why overtime / penalty, plus daily overtime checks.
  for (const [d, ss] of byDay(shifts)) {
    ss.sort((a, b) => a.start.localeCompare(b.start));
    let ord = 0, ot15 = 0;
    for (const s of ss) {
      const hn = hol.get(s.start.slice(0, 10));
      if (s.kind === 'ordinary') ord += s.hours;
      else if (s.kind === 'ot15') {
        const weekly = cumBefore.get(s) >= AWARD.weeklyHours - 0.26 && ord < AWARD.dailyHours - 0.26;
        s.why = weekly
          ? `Weekly overtime (cl 63.2(c)): casual hours beyond ${AWARD.weeklyHours} in a week are paid at 175% of the minimum rate for the first 4 hours. ${cmp(s, AWARD.ot1)}.`
          : near(ord, AWARD.dailyHours, 0.26)
            ? `Daily overtime (cl 63.2(b)): you'd worked ${fmtH(ord)} of ordinary time that day, and a casual working more than 8 is paid 175% of the minimum rate for the first 2 hours. ${cmp(s, AWARD.ot1)}.`
            : `Paid as overtime after only ${fmtH(ord)} of ordinary time that day. The award starts daily overtime after 8 hours, so this may come from your agreement or a break rule (cl 63.3(d)).`;
        s.short = weekly ? `Over ${AWARD.weeklyHours} hrs this week` : near(ord, AWARD.dailyHours, 0.26) ? `Worked over ${AWARD.dailyHours} hrs` : `Overtime after only ${fmtH(ord)}`;
        if (!weekly && !near(ord, AWARD.dailyHours, 0.26)) s.generic = true;
        ot15 += s.hours;
      } else if (s.kind === 'ot2') {
        if (ot15 >= AWARD.tier1Hours - 0.26 || ord >= AWARD.dailyHours + AWARD.tier1Hours - 0.26) {
          s.short = 'Over 2h of overtime';
          s.why = `Daily overtime beyond the first 2 hours (cl 63.2(b)(ii)): 225% of the minimum rate. ${cmp(s, AWARD.ot2)}.`;
        } else {
          // Paid at double time without 2 hours of time-and-a-half before it, so it is not the daily overtime step.
          s.generic = true;
          s.short = 'Paid at double time';
          s.why = `Paid at double time. The award's 225% applies after the first 2 hours of overtime in a day, after 38 weekly hours, on Sundays, midnight to 7am and public holidays. Only ${fmtH(ord)} of ordinary time and ${fmtH(ot15)} of time-and-a-half came before this on the day, so this rate comes from weekly hours or from your agreement. ${cmp(s, AWARD.ot2)}.`;
        }
      } else if (s.kind === 'sunday') {
        s.short = 'Sunday rate';
        s.why = `Sunday work (cl 63.4(b)): a casual who starts on a Sunday is paid 225% of the minimum rate for all time worked, overtime included, with a 4 hour minimum. ${cmp(s, AWARD.penalty)}.`;
      } else if (s.kind === 'night') {
        s.short = 'Midnight–7am rate';
        s.why = `Midnight to 7am work (cl 63.3(c)): 225% of the minimum rate for casuals. ${cmp(s, AWARD.penalty)}.`;
      } else if (s.kind === 'holiday') {
        s.short = 'Public holiday rate';
        s.why = `Public holiday (cl 21.5(b)): casuals get 225% of the minimum rate with a 4 hour minimum. ${cmp(s, AWARD.penalty)}.`;
      } else if (s.kind === 'saturday') { s.short = 'Saturday rate'; s.why = 'Saturday: the award has no extra rate for Saturday for this role, so this comes from your agreement.'; }

      if (/\bMMB\b|missed meal/i.test(s.tag || '')) {
        s.generic = false; s.short = 'Missed meal break';
        s.why = `Marked MMB (missed meal break) on your payslip. Casuals who work more than 5 hours without a 30 minute meal break are paid 225% of the minimum rate until they get one (cl 62.3(a)). ${cmp(s, AWARD.penalty)}.`;
      }
      if (hn) s.short = `Public holiday: ${hn}`;
      if (hn) s.why = `Public holiday (${hn}): all time worked is paid at double time with a 4 hour minimum (Carriageworks guidelines; award cl 21.5(b) is 225% of the minimum rate). ${cmp(s, AWARD.penalty)}.`;

      // Pay below the expected rate for the kind of work (anything on a public holiday is double time).
      const need = hn ? AWARD.penalty : { ot15: AWARD.ot1, ot2: AWARD.ot2, sunday: AWARD.penalty, night: AWARD.penalty, holiday: AWARD.penalty }[s.kind];
      if (need && below(s.rate, need)) flag('warn', `${dayName(d)} ${s.start.slice(11, 16)}: below expected rate`, `${s.type}: ${cmp(s, need)}.`, s, s.hours * (floor(need) - s.rate));
    }

    if (ord > AWARD.dailyHours + EPS && !hol.has(d)) {
      const ordShifts = ss.filter((s) => s.kind === 'ordinary');
      const rate = ordShifts[ordShifts.length - 1].rate;
      const excess = ord - AWARD.dailyHours, h1 = Math.min(AWARD.tier1Hours, excess), h2 = excess - h1;
      const est = minRate ? h1 * (floor(AWARD.ot1) - rate) + h2 * (floor(AWARD.ot2) - rate) : null;
      flag('warn', `${dayName(d)}: ${fmtH(ord)} paid at ordinary rate`,
        `Over 8 ordinary hours in a day is overtime for casuals (cl 63.2(b)): time and a half for the first 2 hours, then double time (Carriageworks guidelines; the award minimum is 175% then 225% of the unloaded rate). About ${fmtH(excess)} should have been overtime${est > 0 ? `, roughly ${$(est)} more before tax` : ''}.`, ordShifts[ordShifts.length - 1], est);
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
  for (const b of blk) if (b.hours > AWARD.mealAfterHours + EPS && !mealPaid && !b.shifts.some((s) => /\bMMB\b|missed meal/i.test(s.tag || '')) && !b.shifts.every((s) => s.rate != null && s.rate >= minRate * AWARD.penalty - 0.011)) {
    flag('warn', `${dayName(b.start.slice(0, 10))}: ${fmtH(b.hours)} without a meal break`,
      `${b.start.slice(11, 16)} to ${b.end.slice(11, 16)} with no break of ${AWARD.mealBreakMin} minutes or more. Casuals working over 5 continuous hours without a meal break are paid 225% of the minimum rate for the missed break (cl 62.3(a)). No meal break payment is on this payslip.`, b.shifts[0]);
  }

  // Minimum consecutive hours per day (merge gaps up to 1h, e.g. meal breaks): award 3h, Carriageworks 4h.
  const dayBlocks = new Map();
  for (const b of blocks(shifts, 60)) { const d = b.start.slice(0, 10); dayBlocks.set(d, Math.max(dayBlocks.get(d) || 0, b.hours)); }
  for (const [d, h] of dayBlocks) {
    if (h < AWARD.minDayHours - EPS) flag('warn', `${dayName(d)}: only ${fmtH(h)} worked`, 'Casual ordinary hours are a minimum of 3 consecutive hours per day (cl 61.2(a)); Carriageworks engages casuals for at least 4. Check you were paid for the minimum.');
    else if (h < GUIDE.minDayHours - EPS) flag('info', `${dayName(d)}: only ${fmtH(h)} worked`, 'Carriageworks engages casuals for a minimum of 4 consecutive hours (the award minimum is 3). Check you were paid 4 hours.');
  }

  // Minimum payment of 4 hours on a Sunday (when starting work on the Sunday, not continuing from Saturday)
  // and on a public holiday. Judged on the day's total across blocks, so a meal break doesn't trigger it.
  const startedOn = new Map(); // date -> { hours, first shift } for blocks that start that day
  for (const b of blk) {
    const d = b.start.slice(0, 10), e = startedOn.get(d) || { hours: 0, shift: b.shifts[0] };
    e.hours += b.hours; startedOn.set(d, e);
  }
  for (const [d, e] of startedOn) {
    const hn = hol.get(d);
    if (hn) {
      if (e.hours < GUIDE.minDayHours - EPS) flag('warn', `${dayName(d)}: ${fmtH(e.hours)} on ${hn}`, 'Work on a public holiday has a minimum payment of 4 hours (Carriageworks guidelines; award cl 21.5(b)). Check you were paid 4 hours.', e.shift);
    } else if (dow(d) === 0 && e.hours < AWARD.sundayMinHours - EPS) {
      flag('warn', `${dayName(d)}: ${fmtH(e.hours)} on a Sunday`, 'A casual who starts work on a Sunday gets a minimum payment of 4 hours (cl 63.4(b)). Check you were paid 4 hours.', e.shift);
    }
  }

  // Midnight to 7am must be at the 225% rate.
  for (const s of shifts) {
    const eh = earlyHours(s.start, s.end);
    if (eh > EPS && s.kind !== 'night' && below(s.rate, AWARD.penalty)) {
      flag('warn', `${dayName(s.start.slice(0, 10))} ${s.start.slice(11, 16)}: ${fmtH(eh)} between midnight and 7am`,
        `Work between 12 midnight and 7am is paid 225% of the minimum rate for casuals (cl 63.3(c)). ${cmp(s, AWARD.penalty)}.`, s, eh * (floor(AWARD.penalty) - s.rate));
    }
  }

  // 10 hour break after overtime: working again sooner is paid at 225% until released.
  const allBlocks = blocks(shifts, 30);
  for (let i = 0; i < allBlocks.length - 1; i++) {
    const a = allBlocks[i], n = allBlocks[i + 1];
    if (!a.shifts.some(isOT)) continue;
    const cutoff = ms(a.end) + AWARD.restHours * H;
    // Everything worked from the next start until a 10 hour break is paid at 225%, so explain each shift in that stretch.
    if (ms(n.start) < cutoff) {
      const gap = (ms(n.start) - ms(a.end)) / H;
      for (let j = i + 1; j < allBlocks.length && (j === i + 1 || ms(allBlocks[j].start) - ms(allBlocks[j - 1].end) < AWARD.restHours * H); j++) {
        for (const s of allBlocks[j].shifts) {
          if (!s.generic) continue;
          s.generic = false; // the first break that was cut short is the one to explain
          s.short = `Under ${AWARD.restHours} hrs since overtime`;
          s.why = `You finished overtime on ${dayName(a.end.slice(0, 10))} at ${a.end.slice(11, 16)} and started again at ${n.start.slice(11, 16)} on ${dayName(n.start.slice(0, 10))}, only ${fmtH(gap)} later. After overtime you are entitled to a ${AWARD.restHours} hour break, and working before it is complete is paid at double time (225%) until you get one (cl 63.3(d)). ${cmp(s, AWARD.penalty)}.`;
        }
      }
    }
    const bad = n.shifts.filter((s) => ms(s.start) < cutoff && below(s.rate, AWARD.penalty));
    if (bad.length) flag('warn', `${dayName(n.start.slice(0, 10))}: started ${fmtH((ms(n.start) - ms(a.end)) / H)} after overtime`,
      `After overtime you're entitled to a 10 hour break; starting sooner is paid at 225% of the minimum rate until released (cl 63.3(d)). ${cmp(bad[0], AWARD.penalty)}.`, bad[0], bad.reduce((t, s) => t + s.hours * (floor(AWARD.penalty) - s.rate), 0));
  }

  // Meal allowance: worked between 00:00 and 08:00 and continuing past 08:00, unless starting at or after 05:00.
  if (!ps.earnings.some((e) => /meal/i.test(e.label))) {
    for (const b of allBlocks) {
      for (let t = ms(b.start.slice(0, 10) + 'T00:00'); t <= ms(b.end); t += 86400000) {
        if (ms(b.start) < t + 5 * H && ms(b.end) > t + 8 * H) {
          flag('info', `${dayName(b.start.slice(0, 10))}: meal allowance may be owed`, `You worked from ${b.start.slice(11, 16)} past 8am. Carriageworks pays a ${$(GUIDE.mealAllowance)} meal allowance for each interval before you finish when work runs from midnight-8am and past 8am (not if you start at or after 5am). None is on this payslip.`, b.shifts[0]);
          break;
        }
      }
    }
  }

  // Late-night transport: shifts finishing after 23:30 or starting before 07:00 (claim within a month, with receipt).
  for (const b of blocks(shifts, 60)) {
    const late = b.end.slice(0, 10) > b.start.slice(0, 10) || b.end.slice(11) > GUIDE.lateAfter;
    if (late || b.start.slice(11) < GUIDE.earlyBefore) {
      const by = new Date(b.end.slice(0, 10) + 'T00:00:00Z'); by.setUTCMonth(by.getUTCMonth() + 1);
      flag('info', `${dayName(b.start.slice(0, 10))}: late-night transport`, `This shift ${late ? 'finished after 11:30pm' : 'started before 7am'}. Carriageworks reimburses public transport for these; claim with a receipt within one month (by ${dm(by.toISOString().slice(0, 10))}).`);
    }
  }

  if (ps.periodEnd > THROUGH) flag('info', 'Public holidays not checked', `The built-in NSW holiday list ends ${THROUGH.slice(8, 10)}/${THROUGH.slice(5, 7)}/${THROUGH.slice(0, 4)}. Add holidays after that under Holidays.`);

  // Higher duties (Carriageworks guidelines): work at a higher level for more than 4 hours in a day is paid at the higher rate for ALL
  // work that day; otherwise the higher rate applies to the actual time. Only checked when the notes name more than one level, since a
  // single named level already sets the base rate above.
  const lvOf = (s) => { const m = /Level\s*(\d)/i.exec(s.role || ''); return m && LEVEL_MIN[m[1]] ? Number(m[1]) : null; };
  if (new Set(shifts.map(lvOf).filter(Boolean)).size > 1 && ps.periodEnd >= LEVEL_FROM) {
    for (const [d, ss] of byDay(shifts)) {
      const lv = ss.map(lvOf); if (lv.some((l) => !l)) continue;
      const top = Math.max(...lv); if (top === Math.min(...lv)) continue;
      const topHours = ss.filter((s, i) => lv[i] === top).reduce((t, s) => t + s.hours, 0);
      const allDay = topHours > 4 + EPS;
      let owed = 0, n = 0;
      ss.forEach((s, i) => {
        const want = Math.round(LEVEL_MIN[allDay ? top : lv[i]] * 1.25 * 100) / 100;
        if (s.kind === 'ordinary' && s.rate != null && s.rate < want - 0.011) { owed += s.hours * (want - s.rate); n++; }
      });
      if (n) flag('warn', `${dayName(d)}: higher duties not paid`, `Your shift notes show Level ${top} work for ${fmtH(topHours)} that day alongside lower-level work. ${allDay ? 'More than 4 hours of higher-level work means the higher rate applies to all work that day' : 'Up to 4 hours, the higher rate applies to the time actually worked at that level'} (Carriageworks guidelines, Higher Duties). Some ordinary hours were paid below the Level ${allDay ? top : 'of their shift'} rate of ${$(Math.round(LEVEL_MIN[top] * 1.25 * 100) / 100)}/h.`, null, owed);
    }
  }

  // Rates from the level named in the shift notes (Production and Support Levels 1-8, from 1 Jul 2026).
  if (eb.levelRate) {
    if (eb.below) flag('warn', 'Base rate below award', `Your shift notes say Level ${eb.level}, which is ${$(LEVEL_MIN[eb.level])}/h (cl 11.1) or ${$(eb.levelRate)}/h with the 25% casual loading, but ordinary hours were paid ${$(eb.paid)}/h. The checks use ${$(eb.levelRate)}/h.`, null, ps.earnings.filter((e) => /ordinary/i.test(e.label) && e.rate).reduce((t, e) => t + (e.hours || 0) * (eb.levelRate - e.rate), 0));
  } else if (eb.raised) flag('info', 'Paid above the base rate shown', `Ordinary hours were paid ${$(eb.rate)}/h but the payslip header says ${$(eb.header)}/h. The checks use ${$(eb.rate)}/h.`);

  // Rate arithmetic and note totals.
  for (const e of ps.earnings) {
    const m = e.label.match(/x\s*(\d+(?:\.\d+)?)/i);
    if (m && e.rate && !near(e.rate, baseRate * parseFloat(m[1]), 0.02)) {
      flag('warn', `${e.label}: rate looks off`, `Paid ${$(e.rate)}/h but base ${$(baseRate)} × ${m[1]} = ${$(baseRate * parseFloat(m[1]))}.`);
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

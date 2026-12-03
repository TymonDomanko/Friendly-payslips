// Explains why shifts were paid at overtime/penalty rates and flags anything that looks inconsistent.
// It does NOT know your award. Rules are learned from the payslips you've added (defaults: see DEFAULTS),
// so every message is phrased as "based on your payslips".
import { shiftsOf } from './parser.js';

export const DEFAULTS = { dailyHours: 8, tier1Hours: 2, weeklyHours: 38 };
const EPS = 0.01;
const near = (a, b, t = 0.02) => a != null && Math.abs(a - b) < t;
const dow = (iso) => new Date(iso.slice(0, 10) + 'T00:00:00Z').getUTCDay();
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const fmtH = (h) => `${Math.round(h * 100) / 100}h`;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const dayName = (iso) => `${DAYS[dow(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function kindOf(s) {
  if (/\d{2}:\d{2}\s*-\s*\d{2}:\d{2}/.test(s.type)) return 'night';
  if (/sunday/i.test(s.type)) return 'sunday';
  if (/saturday/i.test(s.type)) return 'saturday';
  if (/public\s*holiday/i.test(s.type)) return 'holiday';
  if (/overtime/i.test(s.type) || (s.mult != null && s.mult > 1.2 && !/sunday|saturday|holiday/i.test(s.type))) {
    return near(s.mult, 1.5, 0.05) ? 'ot15' : 'ot2';
  }
  return 'ordinary';
}

const byDay = (shifts) => {
  const m = new Map();
  for (const s of shifts) { const d = s.start.slice(0, 10); (m.get(d) || m.set(d, []).get(d)).push(s); }
  return m;
};

// Learn the overtime pattern from every stored payslip.
export function learnRules(all) {
  const thresholds = [], tiers = [];
  for (const ps of all) {
    for (const ss of byDay(shiftsOf(ps)).values()) {
      const sorted = [...ss].sort((a, b) => a.start.localeCompare(b.start));
      let ord = 0, first = null;
      for (const s of sorted) {
        const k = kindOf(s);
        if (k === 'ordinary') { if (first == null) ord += s.hours; }
        else if ((k === 'ot15' || k === 'ot2') && first == null) first = ord;
      }
      if (first != null && first > 0) thresholds.push(first);
      const h15 = ss.filter((s) => kindOf(s) === 'ot15').reduce((a, s) => a + s.hours, 0);
      if (h15 > 0 && ss.some((s) => kindOf(s) === 'ot2')) tiers.push(h15);
    }
  }
  return {
    dailyHours: thresholds.length ? median(thresholds) : DEFAULTS.dailyHours, dailyLearned: thresholds.length > 0,
    tier1Hours: tiers.length ? median(tiers) : DEFAULTS.tier1Hours, tierLearned: tiers.length > 0,
    weeklyHours: DEFAULTS.weeklyHours,
  };
}

export function analyse(ps, all = [ps]) {
  const rules = learnRules(all);
  const shifts = shiftsOf(ps).map((s) => ({ ...s, kind: kindOf(s), why: null, flags: [] }));
  const flags = [];
  const flag = (level, title, detail, sh) => { const f = { level, title, detail }; flags.push(f); if (sh) sh.flags.push(f); };
  const assumed = (learned) => (learned ? '' : ' (assumed, no earlier overtime day to learn from)');

  // Per day: explain overtime, check ordinary hours and tiers.
  for (const [d, ss] of byDay(shifts)) {
    ss.sort((a, b) => a.start.localeCompare(b.start));
    let ord = 0, ot15 = 0, ot2 = 0;
    for (const s of ss) {
      if (s.kind === 'ordinary') ord += s.hours;
      else if (s.kind === 'ot15') {
        s.why = near(ord, rules.dailyHours, 0.26)
          ? `Overtime: you'd already worked ${fmtH(ord)} of ordinary time that day, and overtime starts after ${fmtH(rules.dailyHours)}${assumed(rules.dailyLearned)}. First ${fmtH(rules.tier1Hours)} of overtime is paid at ×1.5.`
          : `Paid as overtime ×1.5 after ${fmtH(ord)} of ordinary time that day. That's not the usual ${fmtH(rules.dailyHours)} point, so it may be due to a break rule or spread of hours.`;
        ot15 += s.hours;
      } else if (s.kind === 'ot2') {
        s.why = `Overtime beyond the first ${fmtH(rules.tier1Hours)} of the day (${fmtH(ot15)} already paid at ×1.5), so ×${Math.round(s.mult * 100) / 100}.`;
        ot2 += s.hours;
      } else if (s.kind === 'sunday') s.why = `Sunday rate: ×${Math.round(s.mult * 100) / 100} of your base rate.`;
      else if (s.kind === 'saturday') s.why = `Saturday rate: ×${Math.round(s.mult * 100) / 100} of your base rate.`;
      else if (s.kind === 'holiday') s.why = `Public holiday rate: ×${Math.round(s.mult * 100) / 100} of your base rate.`;
      else if (s.kind === 'night') s.why = `Paid under the "${s.type}" rate (×${Math.round(s.mult * 100) / 100})${dow(s.start) === 0 ? ', and it falls on a Sunday' : ''}.`;
    }
    if (ord > rules.dailyHours + EPS) {
      const last = [...ss].reverse().find((s) => s.kind === 'ordinary');
      flag('warn', `${dayName(d)}: ${fmtH(ord)} paid at ordinary rate`,
        `Overtime normally starts after ${fmtH(rules.dailyHours)} of ordinary time${assumed(rules.dailyLearned)}. About ${fmtH(ord - rules.dailyHours)} may have been underpaid.`, last);
    }
    if (ot15 > rules.tier1Hours + EPS) {
      const last = [...ss].reverse().find((s) => s.kind === 'ot15');
      flag('warn', `${dayName(d)}: ${fmtH(ot15)} at ×1.5`,
        `The rate normally steps up to ×2 after ${fmtH(rules.tier1Hours)} of overtime${assumed(rules.tierLearned)}.`, last);
    }
  }

  // Rate arithmetic: labelled "x 1.5" / "x 2.0" must equal base × multiplier.
  for (const e of ps.earnings) {
    const m = e.label.match(/x\s*(\d+(?:\.\d+)?)/i);
    if (m && e.rate && ps.baseRate && !near(e.rate, ps.baseRate * parseFloat(m[1]), 0.02)) {
      flag('warn', `${e.label}: rate looks off`, `Paid ${e.rate.toFixed(2)}/h but base ${ps.baseRate.toFixed(2)} × ${m[1]} = ${(ps.baseRate * parseFloat(m[1])).toFixed(2)}.`);
    }
    // Shift notes should add up to paid hours.
    if (e.hours != null && e.shifts.length) {
      const sum = e.shifts.reduce((a, s) => a + s.hours, 0);
      if (Math.abs(sum - e.hours) > 0.05) flag('warn', `${e.label}: hours don't add up`, `Shift notes total ${fmtH(sum)} but ${fmtH(e.hours)} were paid.`);
    }
  }

  // Weekly ordinary hours (Mon–Sun).
  const weeks = new Map();
  for (const s of shifts) if (s.kind === 'ordinary') {
    const dt = new Date(s.start.slice(0, 10) + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
    const k = dt.toISOString().slice(0, 10); weeks.set(k, (weeks.get(k) || 0) + s.hours);
  }
  for (const [wk, h] of weeks) if (h > rules.weeklyHours + EPS) flag('info', `Week of ${wk.slice(8, 10)}/${wk.slice(5, 7)}: ${fmtH(h)} at ordinary rate`, `Over ${rules.weeklyHours}h in a week. Worth checking whether weekly overtime applies. I couldn't confirm your award's rule.`);

  // Hours in notes vs hours paid overall.
  if (ps.hoursPaid != null && shifts.length) {
    const t = shifts.reduce((a, s) => a + s.hours, 0);
    if (Math.abs(t - ps.hoursPaid) > 0.05) flag('warn', 'Total hours differ', `Shift notes add up to ${fmtH(t)} but the payslip says ${fmtH(ps.hoursPaid)} paid.`);
  }

  // Consistency with the same weekday/time-of-day on your other payslips.
  const seen = new Map();
  const key = (s) => `${dow(s.start)}|${Number(s.start.slice(11, 13)) < 7 ? 'early' : 'day'}`;
  for (const other of all) if (other.id !== ps.id) for (const s of shiftsOf(other)) {
    const k = kindOf(s); if (k === 'ot15' || k === 'ot2' || s.mult == null) continue;
    const kk = key(s); seen.set(kk, Math.max(seen.get(kk) || 0, s.mult));
  }
  for (const s of shifts) {
    if (s.kind === 'ot15' || s.kind === 'ot2' || s.mult == null) continue;
    const top = seen.get(key(s));
    if (top && s.mult < top - 0.4) flag('warn', `${dayName(s.start.slice(0, 10))} ${s.start.slice(11, 16)}: paid ×${Math.round(s.mult * 100) / 100}`,
      `On your other payslips this weekday/time was paid at ×${Math.round(top * 100) / 100}.`, s);
  }

  // Base rate changes.
  const prev = all.filter((p) => p.id !== ps.id && p.periodEnd < ps.periodStart && p.baseRate).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  if (prev && ps.baseRate && !near(prev.baseRate, ps.baseRate, 0.005)) flag('info', 'Base rate changed', `Was ${prev.baseRate.toFixed(2)}/h on the payslip ending ${prev.periodEnd.slice(8, 10)}/${prev.periodEnd.slice(5, 7)}, now ${ps.baseRate.toFixed(2)}/h.`);

  return { shifts, flags, rules };
}

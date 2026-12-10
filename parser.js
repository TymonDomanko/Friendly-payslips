// Parses the text of an Employment Hero payslip into structured data.
// Pure functions only, so it runs in the browser and in Node tests.

const M = '(-?\\$?-?[\\d,]+\\.\\d{2})';
const ROW4 = new RegExp(`^(.+?)\\s+([\\d,]+(?:\\.\\d+)?)\\s+${M}\\s+${M}\\s+${M}$`);
const ROW2 = new RegExp(`^(.+?)\\s+${M}\\s+${M}$`);
const SHIFT = /(\d{1,2}\/\d{1,2}\/\d{4})\s*-?\s*(\d{1,2}:\d{2})\s+to\s+(?:(\d{1,2}\/\d{1,2}\/\d{4})\s+)?(\d{1,2}:\d{2})\.?\s*(.*)$/;

export const money = (s) => {
  if (s == null) return null;
  const neg = /-/.test(s);
  const n = parseFloat(String(s).replace(/[^\d.]/g, ''));
  return Number.isNaN(n) ? null : neg ? -n : n;
};
const isoDate = (dmy) => { const [d, m, y] = dmy.split('/'); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; }; // days and months may have no leading zero (2/12/2026)
const pad = (t) => (t.length === 4 ? '0' + t : t);
const ms = (iso) => { const [d, t] = iso.split('T'); const [y, mo, da] = d.split('-').map(Number); const [h, mi] = t.split(':').map(Number); return Date.UTC(y, mo - 1, da, h, mi); };

export function parseShift(line) {
  const m = line.match(SHIFT);
  if (!m) return null;
  const startDate = isoDate(m[1]);
  const start = `${startDate}T${pad(m[2])}`;
  let endDate = m[3] ? isoDate(m[3]) : startDate;
  let end = `${endDate}T${pad(m[4])}`;
  if (ms(end) < ms(start)) { // overnight with no explicit end date
    const d = new Date(ms(startDate + 'T00:00') + 86400000).toISOString().slice(0, 10);
    end = `${d}T${pad(m[4])}`;
  }
  const hours = (ms(end) - ms(start)) / 3600000;
  let detail = (m[5] || '').trim();
  let code = detail, role = '';
  const p = detail.match(/^(\S+)\s*\((.*)\)([^)]*)$/);
  let tag = ''; // text after the closing bracket, e.g. "MMB" (missed meal break)
  if (p) { code = p[1]; role = p[2]; tag = p[3].trim(); }
  return { start, end, hours, code, role, tag };
}

// Some PDF text extractors (e.g. iPhone Shortcuts) put every table cell on its own line. Re-join a label with its
// numbers: a line that is just a number/amount is appended to the line above until that row has all its amounts.
const SECTION_HEADS = [/^Wages and Earnings\b/i, /^Taxes\b/i, /^Deductions\b/i, /^Superannuation Breakdown\b/i, /^Reimbursements\b/i, /^Bank Payments\b/i, /^Super Contributions\b/i];
export function mergeFragments(lines) {
  const out = [];
  let expected = 2, section = null;
  const moneyCount = (l) => l.split(' ').filter((t) => /^-?\$/.test(t)).length;
  for (const l of lines) {
    const hi = SECTION_HEADS.findIndex((re) => re.test(l));
    if (hi >= 0) { section = hi; expected = hi === 0 ? 3 : 2; out.push(l); continue; }
    const pure = /^-?\$?-?[\d,]+(\.\d+)?%?$/.test(l);
    if (pure && out.length && moneyCount(out[out.length - 1]) < expected && !SECTION_HEADS.some((re) => re.test(out[out.length - 1]))) {
      out[out.length - 1] += ' ' + l;
    } else out.push(l);
  }
  return out;
}

export function parsePayslipText(text) {
  const lines = mergeFragments(text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const flat = lines.join('\n');
  const grab = (re) => { const m = flat.match(re); return m ? m[1].trim() : null; };

  const ps = {
    employer: null, abn: grab(/ABN:?\s*([\d ]{9,})/),
    periodStart: null, periodEnd: null, datePaid: null,
    employeeId: grab(/Employee Id:?\s*(\d+)/),
    jobTitle: grab(/Job Title:?\s*([^\n]+?)(?=\s+Base Pay|\n|$)/),
    baseRate: money(grab(/Base Pay Rate:?\s*(\$[\d,.]+)/)),
    loading: money(grab(/includes\s*(\$[\d,.]+)\s*loading/)),
    hoursPaid: money(grab(/Hours Paid:?\s*([\d,.]+)/)),
    gross: money(grab(/Gross Earnings:?\s*(-?\$[\d,.]+)/)),
    net: money(grab(/Net Payment:?\s*(-?\$[\d,.]+)/)),
    superPaid: money(grab(/Super Payments:?\s*(-?\$[\d,.]+)/)),
    earnings: [], taxes: [], deductions: [], supers: [],
  };
  for (const [k, label] of [['periodStart', 'Period Starting'], ['periodEnd', 'Period Ending'], ['datePaid', 'Date Paid']]) {
    const d = grab(new RegExp(label + ':?\\s*(\\d{1,2}/\\d{1,2}/\\d{4})'));
    ps[k] = d ? isoDate(d) : null;
  }
  const ai = lines.findIndex((l) => /ABN:?/.test(l));
  if (ai > 0) ps.employer = lines.slice(0, ai).reverse().find((l) => /[A-Za-z]{3}/.test(l) && !/Pay Slip/i.test(l)) || null;
  if (!ps.employer) ps.employer = 'Employer';

  let section = null, cur = null;
  const headings = [
    [/^Wages and Earnings\b/i, 'earnings'], [/^Taxes\b/i, 'taxes'], [/^Deductions\b/i, 'deductions'],
    [/^Superannuation Breakdown\b/i, 'supers'], [/^Reimbursements\b/i, 'reimb'],
    [/^Bank Payments\b/i, null], [/^Super Contributions\b/i, null],
  ];
  for (const line of lines) {
    const h = headings.find(([re]) => re.test(line));
    if (h) { section = h[1]; cur = null; continue; }
    if (!section) continue;
    if (/^Pay Slip Components/i.test(line)) continue;

    if (section === 'earnings') {
      const hasNotes = /^Notes:/i.test(line) || /^\d{1,2}\/\d{1,2}\/\d{4}/.test(line);
      if (hasNotes && cur) {
        const sh = parseShift(line);
        if (sh) cur.shifts.push(sh);
        else cur.notes.push(line.replace(/^Notes:\s*/i, ''));
        continue;
      }
      let m = line.match(ROW4);
      if (m) {
        cur = { label: m[1], hours: money(m[2]), rate: money(m[3]), amount: money(m[4]), ytd: money(m[5]), shifts: [], notes: [] };
        ps.earnings.push(cur);
        continue;
      }
      m = line.match(ROW2);
      if (m) { cur = { label: m[1], hours: null, rate: null, amount: money(m[2]), ytd: money(m[3]), shifts: [], notes: [] }; ps.earnings.push(cur); }
    } else if (section) {
      const m = line.match(ROW2);
      if (m && ps[section]) ps[section].push({ label: m[1], amount: money(m[2]), ytd: money(m[3]) });
    }
  }
  ps.id = [ps.employeeId, ps.periodStart, ps.periodEnd].join('_');
  ps.ytdGross = ps.earnings.reduce((a, e) => a + (e.ytd || 0), 0) || null;
  return ps;
}

// What was and wasn't found in the text, so an import failure can say which part failed. Contains no payslip text, only yes/no results.
export function diagnose(text, ps) {
  const t = text || '';
  const checks = [
    ['Text in the PDF', t.replace(/\s/g, '').length > 80],
    ['"Period Starting" / "Period Ending" dates', !!(ps && ps.periodStart && ps.periodEnd)],
    ['Earnings lines', !!(ps && ps.earnings && ps.earnings.length)],
    ['Shift notes with times', !!(ps && ps.earnings && ps.earnings.some((e) => e.shifts && e.shifts.length))],
    ['Gross, net and base rate', !!(ps && ps.gross != null && ps.net != null && ps.baseRate)],
  ].map(([label, ok]) => ({ label, ok }));
  return { checks, chars: t.length, lines: t.split(/\n/).length };
}

export function validate(ps) {
  const problems = [];
  if (!ps.periodStart || !ps.periodEnd) problems.push('pay period not found');
  if (!ps.earnings.length) problems.push('no earnings lines found');
  return problems;
}

// "Casual - Overtime x 1.5" -> "Overtime x 1.5"; "Casual Ordinary Hours" -> "Ordinary"
export function friendlyType(label) {
  let s = label.replace(/^Casual\s*-?\s*/i, '').replace(/\bHours\b/i, '').trim();
  return s || label;
}

// Award minimum hourly rates for Production and Support Staff Levels 1-8 (cl 11.1), from 1 Jul 2026. The level is printed in each
// shift note ("... - LPA Level 8 - Casual"). Level 7 and 8 are the award's table rows 8 and 10.
export const LEVEL_MIN = { 1: 25.74, 2: 27.55, 3: 28.89, 4: 29.45, 5: 30.37, 6: 31.30, 7: 33.31, 8: 34.46 };
export const LEVEL_FROM = '2026-07-01';
const r2 = (n) => Math.round(n * 100) / 100;

// The level named in the shift notes, or null if there is none or the notes disagree.
export function levelOf(ps) {
  const found = new Set();
  for (const e of ps.earnings || []) for (const s of e.shifts || []) { const m = /Level\s*(\d)/i.exec(s.role || ''); if (m) found.add(m[1]); }
  return found.size === 1 ? [...found][0] : null;
}

// The rate the payslip's overtime and penalty rates are really multiples of.
// The header's "Base Pay Rate" is the employee's usual rate, but in a week worked at a higher level the ordinary hours are paid at
// that level's rate (e.g. Level 8: $34.46 + 25% casual loading = $43.08, while the header still says $37.96). So:
//  1. If the shift notes name one level, the level's rate (minimum x 1.25) is the expected base. Ordinary hours paid at or above it
//     use the paid rate; paid below it are an underpayment (below: true) and the level's rate is used for the checks.
//  2. With no level to go on, ordinary hours paid above the header rate are used; paid below, the header is kept.
export function effectiveBase(ps) {
  const ord = (ps.earnings || []).find((e) => /ordinary/i.test(e.label) && e.rate);
  const level = levelOf(ps);
  const levelRate = level && LEVEL_MIN[level] && ps.periodEnd >= LEVEL_FROM ? r2(LEVEL_MIN[level] * 1.25) : null;
  const out = { rate: ps.baseRate, loading: ps.loading, header: ps.baseRate, raised: false, below: false, level, levelRate, paid: ord ? ord.rate : null };
  if (levelRate) {
    const paidOk = ord && ord.rate >= levelRate - 0.02;
    out.rate = paidOk ? ord.rate : levelRate;
    out.below = !!ord && !paidOk;
  } else if (ord && ps.baseRate && ord.rate > ps.baseRate + 0.02) out.rate = ord.rate;
  if (out.rate && ps.baseRate && Math.abs(out.rate - ps.baseRate) > 0.02) { out.loading = r2(out.rate * 0.2); out.raised = out.rate > ps.baseRate; }
  return out;
}

// All shifts of a payslip with pay type, rate, multiplier and estimated pay.
export function shiftsOf(ps) {
  const out = [];
  const base = effectiveBase(ps).rate;
  for (const e of ps.earnings) {
    for (const s of e.shifts) {
      out.push({
        ...s, type: friendlyType(e.label), rate: e.rate,
        mult: e.rate && base ? e.rate / base : null,
        pay: e.rate ? s.hours * e.rate : null, payslipId: ps.id,
      });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

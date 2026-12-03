// NSW public holidays for 2026 and 2027.
// Source: NSW Government, https://www.nsw.gov.au/about-nsw/public-holidays (table checked 3 Dec 2026).
// There is no machine-readable feed for these years, so this list is bundled and must be updated each year.
// The 3 August "Bank Holiday" is left out because NSW says it is not a declared public holiday.
export const THROUGH = '2027-12-31';
export const SOURCE = 'NSW Government public holidays page (nsw.gov.au/about-nsw/public-holidays), 2026-2027, checked 3 Dec 2026';

export const BUILTIN = [
  ['2026-01-01', "New Year's Day"], ['2026-01-26', 'Australia Day'], ['2026-04-03', 'Good Friday'],
  ['2026-04-04', 'Easter Saturday'], ['2026-04-05', 'Easter Sunday'], ['2026-04-06', 'Easter Monday'],
  ['2026-04-25', 'Anzac Day'], ['2026-04-27', 'Anzac Day (additional day)'], ['2026-06-08', "King's Birthday"],
  ['2026-10-05', 'Labour Day'], ['2026-12-25', 'Christmas Day'], ['2026-12-26', 'Boxing Day'],
  ['2026-12-28', 'Boxing Day (additional day)'],
  ['2027-01-01', "New Year's Day"], ['2027-01-26', 'Australia Day'], ['2027-03-26', 'Good Friday'],
  ['2027-03-27', 'Easter Saturday'], ['2027-03-28', 'Easter Sunday'], ['2027-03-29', 'Easter Monday'],
  ['2027-04-25', 'Anzac Day'], ['2027-04-26', 'Anzac Day (additional day)'], ['2027-06-14', "King's Birthday"],
  ['2027-10-04', 'Labour Day'], ['2027-12-25', 'Christmas Day'], ['2027-12-26', 'Boxing Day'],
  ['2027-12-27', 'Christmas Day (additional day)'], ['2027-12-28', 'Boxing Day (additional day)'],
];

// custom = { added: [{date, name}], removed: [date] } (the user's edits, e.g. a local or one-off holiday)
export function holidayMap(custom = {}) {
  const removed = new Set(custom.removed || []);
  const map = new Map(BUILTIN.filter(([d]) => !removed.has(d)));
  for (const { date, name } of custom.added || []) map.set(date, name || 'Public holiday');
  return map;
}
export const defaultMap = () => holidayMap();

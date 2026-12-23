// The firm's clock. Paul stores every time in UTC and every date as a calendar date in the firm's time zone
// (config.yaml time_zone, Europe/London for the samples). These helpers convert between the two, across clock changes.

const fmts = new Map();
const fmt = (tz) => {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
};
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// The wall-clock parts of a UTC instant in a time zone.
export function local(ms, tz = 'Europe/London') {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: DAYS[p.weekday], date: `${p.year}-${p.month}-${p.day}` };
}
// Minutes the zone is ahead of UTC at that instant (0 in winter, 60 in British Summer Time).
export function offsetMinutes(ms, tz = 'Europe/London') {
  const l = local(ms, tz);
  return Math.round((Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s) - Math.floor(ms / 1000) * 1000) / 60_000);
}
// The UTC instant for a wall-clock time on a calendar date in the zone.
export function utcFor(date, h, mi = 0, tz = 'Europe/London') {
  const [y, mo, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - offsetMinutes(guess, tz) * 60_000;
  t = guess - offsetMinutes(t, tz) * 60_000;
  return t;
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// What a manager might ask for, and the right answer worked out in plain JavaScript, apart from any SQL. The AI sees
// only `ask`. `answer(rows, period)` gives the numbers, in the order asked for, and the start of each row of the list.

const day = (t) => t.slice(0, 10); const clock = (t) => t.slice(11);
export const plus = (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const apart = (a, b) => Math.round((Date.parse(day(b)) - Date.parse(day(a))) / 86_400_000);
const within = (t, p) => day(t) >= p.from && day(t) <= p.to;
const falls = (r, p) => r.incidents.filter((i) => i.kind === 'fall' && i.ref && within(i.happened_at, p));
const nameOf = (r, ref) => r.residents.find((x) => x.ref === ref).name;

export const REQUESTS = [
  { key: 'night-falls', ask: 'I want to know about falls at night. Night is from 21:00 up to, but not including, 07:00. Only falls of residents, not of visitors or staff. The first number is how many there were in the dates I choose. The first list has one row for each of them, starting with the incident number.',
    answer: (r, p) => { const x = falls(r, p).filter((i) => clock(i.happened_at) >= '21:00' || clock(i.happened_at) < '07:00'); return { facts: [x.length], list: x.map((i) => [i.number]) }; } },
  { key: 'repeat-falls', ask: 'Which residents fell twice or more within a week? That means two falls 7 days apart or less, counted from date to date, and both inside the dates I choose. The first number is how many residents that is. The first list has one row for each resident, starting with their name.',
    answer: (r, p) => { const by = Map.groupBy(falls(r, p), (i) => i.ref); const x = [...by].filter(([, f]) => f.some((a, n) => f.some((b, m) => m > n && Math.abs(apart(a.happened_at, b.happened_at)) <= 7))); return { facts: [x.length], list: x.map(([ref]) => [nameOf(r, ref)]) }; } },
  { key: 'long-hospital', ask: 'Show me hospital stays of more than 3 nights, for people who have come back. Count the nights from the date they left to the date they came back. Go by the date they came back, which has to be inside the dates I choose. The first number is how many stays. The first list has one row for each stay, starting with the resident\'s name and the number of nights.',
    answer: (r, p) => { const x = r.hospital.filter((h) => h.back_at && within(h.back_at, p) && apart(h.left_at, h.back_at) > 3); return { facts: [x.length], list: x.map((h) => [nameOf(r, h.ref), apart(h.left_at, h.back_at)]) }; } },
  { key: 'first-review', ask: 'Everyone should have a care review within 28 days of first moving in. The 28th day after the day they moved in still counts as in time. Who first moved in during the dates I choose and did not get one in time? Leave out anyone whose 28 days are not over yet, and anyone who no longer lives with us. Someone in hospital still lives with us. A review that came late does not help. The first number is how many people. The first list has one row for each, starting with their name.',
    answer: (r, p) => { const x = r.residents.filter((q) => ['resident', 'in_hospital'].includes(q.status) && q.first_moved_in && within(q.first_moved_in, p) && plus(day(q.first_moved_in), 28) < p.today && !r.reviews.some((v) => v.ref === q.ref && day(v.done_at) >= day(q.first_moved_in) && day(v.done_at) <= plus(day(q.first_moved_in), 28))); return { facts: [x.length], list: x.map((q) => [q.name]) }; } },
  { key: 'slow-complaints', ask: 'Which complaints received in the dates I choose took more than 28 days? Count whole days from the date received to the date closed. If one is still open, count up to today. The first number is how many took more than 28 days. The second is how many complaints were received in all. The first list has one row for each slow one, starting with its number and the days.',
    answer: (r, p) => { const all = r.complaints.filter((c) => within(c.received_at, p)); const took = (c) => apart(c.received_at, c.status === 'closed' ? c.closed_at : p.today); const x = all.filter((c) => took(c) > 28); return { facts: [x.length, all.length], list: x.map((c) => [c.number, took(c)]) }; } },
  { key: 'enquiries', ask: 'How are we doing with enquiries? Take the enquiries that came in during the dates I choose. The first number is how many of them ended with the person moving in. The second is how many are still going on, with no end yet. The third is how many came in altogether. Add whatever list you think is useful.',
    answer: (r, p) => { const x = r.enquiries.filter((e) => within(e.enquired_at, p)); return { facts: [x.filter((e) => e.ended === 'moved_in').length, x.filter((e) => !e.closed_at).length, x.length], list: null }; } },
  { key: 'nights', ask: 'I need the nights lived in, for each unit. A resident has a night for each date on which they still had a room here at midnight at the end of that date. Time in hospital counts, because we keep the room. Tonight has not happened yet, so today never counts. Go by the unit they were in that night, not the one they are in now. The first number is all the nights together, for the dates I choose. The first list has one row for each unit that had any, starting with the unit and its nights.',
    answer: (r, p) => { const by = {}; let n = 0; for (let d = p.from; d <= p.to && d < p.today; d = plus(d, 1)) { const end = `${plus(d, 1)} 00:00`; for (const s of r.stays) if (s.from_at < end && (!s.to_at || s.to_at >= end)) { n++; by[s.unit ?? ''] = (by[s.unit ?? ''] ?? 0) + 1; } } return { facts: [n], list: Object.entries(by) }; } },
  { key: 'gone-quiet', ask: 'Who has had no daily note lately? I mean residents who live here now and have no note for today, yesterday or the day before. Leave out people who are in hospital now, and anyone who first moved in on one of those three days. This one is always about now, so it does not depend on the dates I choose. The first number is how many. The first list has one row for each, starting with their name.',
    answer: (r, p) => { const since = plus(p.today, -2); const x = r.residents.filter((q) => q.status === 'resident' && day(q.first_moved_in) < since && !r.notes.some((n) => n.ref === q.ref && day(n.written_for) >= since && day(n.written_for) <= p.today)); return { facts: [x.length], list: x.map((q) => [q.name]) }; } },
  { key: 'weight', impossible: true, ask: 'Which residents have lost more than 5% of their weight in the last three months? The first number is how many, and the list starts with their name.' },
  { key: 'who-writes', impossible: true, ask: 'Which members of staff wrote the fewest daily notes in the dates I choose? I want a list of their names with the number of notes each.' },
];

// A made-up home that never existed, different for each seed, with many things right at the edge of a limit.
export function madeUp(seed) {
  let s = seed * 2654435761 >>> 0; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = (l) => l[int(0, l.length - 1)]; const some = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const today = '2026-11-20'; const p = { from: '2026-10-05', to: seed % 2 ? '2026-11-15' : today, today, record_from: '2026-09-01' };
  const at = (d) => `${d} ${pick(['00:05', '06:59', '07:00', '09:30', '14:15', '20:59', '21:00', '23:50'])}`; const ago = (n) => plus(today, -n);
  const r = { residents: [], stays: [], hospital: [], incidents: [], complaints: [], concerns: [], notes: [], reviews: [], reviews_due: [], enquiries: [] };
  some(16, (i) => {
    const ref = `r${i}`; const moved = i < 9 ? int(18, 48) : int(1, 60) === 1 ? 2 : pick([1, 2, 3, 200, 300]); const first = at(ago(moved)); const unit = pick(['Oak', 'Elm']); const status = rnd() < 0.7 ? 'resident' : pick(['in_hospital', 'discharged', 'deceased']); const gone = ['discharged', 'deceased'].includes(status);
    const left = gone ? at(ago(int(0, Math.max(moved - 1, 0)))) : null; const end = left && left > first ? left : gone ? `${day(first)} 23:55` : null; const mid = moved > 12 ? at(ago(int(6, moved - 3))) : null;
    const moves = mid && mid > first && (!end || mid < end) && rnd() < 0.5; const other = unit === 'Oak' ? 'Elm' : 'Oak';
    r.residents.push({ ref, name: `Person ${String.fromCharCode(65 + i)}`, status, unit: gone ? null : moves ? other : unit, room: gone ? null : `${i}`, born_on: '1938-04-02', first_moved_in: first });
    r.stays.push({ ref, room: `${i}`, unit, from_at: first, to_at: moves ? mid : end, ended: moves ? 'room_move' : end ? status : null }); if (moves) r.stays.push({ ref, room: `${i}b`, unit: other, from_at: mid, to_at: end, ended: end ? status : null });
    if (moved > 15 && !gone) { const out = int(8, moved - 1); r.hospital.push({ ref, left_at: at(ago(out)), back_at: at(ago(out - pick([1, 2, 3, 4, 5]))) }); } if (status === 'in_hospital') r.hospital.push({ ref, left_at: at(ago(pick([0, 1, 2]))), back_at: null });
    if (moved < 100 && rnd() < 0.75) r.reviews.push({ ref, done_at: at(plus(day(first), Math.min(pick([20, 27, 28, 29, 35]), moved))) });
    for (let n = Math.min(moved, 50); n >= 0; n--) if (!(rnd() < 0.15) && !(n <= pick([1, 2, 3]) && rnd() < 0.8) && (!end || ago(n) <= day(end))) r.notes.push({ ref, written_for: at(ago(n)), role: 'carer' });
  });
  some(34, (i) => { const open = rnd() < 0.3; const d = int(0, 55); r.incidents.push({ number: i + 1, ref: rnd() < 0.12 ? null : `r${int(0, 8)}`, kind: rnd() < 0.8 ? 'fall' : pick(['injury', 'medicine', 'other']), happened_at: at(ago(d)), unit: 'Oak', place: 'bedroom', harm: pick(['none', 'minor', 'serious']), status: open ? 'open' : 'closed', closed_at: open ? null : at(ago(int(0, d))) }); });
  some(12, (i) => { const d = int(1, 60); const open = rnd() < 0.4; r.complaints.push({ number: 100 + i, received_at: at(ago(d)), status: open ? 'open' : 'closed', closed_at: open ? null : at(ago(Math.max(d - pick([5, 27, 28, 29, 40]), 0))), outcome: open ? null : 'upheld' }); });
  some(20, () => { const d = int(1, 60); const ended = pick([null, 'moved_in', 'home_said_no', 'chose_not_to_come']); r.enquiries.push({ enquired_at: at(ago(d)), stage: ended === 'moved_in' ? 'moved_in' : 'assessment', closed_at: ended ? at(ago(int(0, d))) : null, ended }); });
  return { name: `made-up home ${seed}`, rows: r, period: p };
}

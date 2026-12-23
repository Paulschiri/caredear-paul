// SPDX-License-Identifier: AGPL-3.0-or-later
// The fixed reports built on incidents. Plain queries and dates, never AI. What was entered by mistake is left out and counted.

export const INCIDENT_REPORTS = {
  notify: { title: 'Notifications log', about: 'What the CQC and others were told, what was decided not to need telling, and what still waits for a decision.', see: ['care', 'consents', 'incidents', 'complaints', 'safeguarding'], often: 'Every week', period: true },
  safeguarding: { title: 'Safeguarding concerns', about: 'Every concern, who was told and how it ended. Each opens its full timeline.', see: ['incidents', 'safeguarding'], often: 'Every month', period: true },
  falls: { title: 'Falls, injuries and pressure ulcers', about: 'By unit and time of day, people who fell more than once, and serious harm.', see: ['incidents', 'safeguarding'], often: 'Every month', period: true },
  complaints: { title: 'Complaints', about: 'What came in, how it ended, how long it took and what changed.', see: ['complaints', 'safeguarding'], often: 'Every month', period: true },
};
const OUTCOME = { done: 'dealt with', upheld: 'upheld', partly_upheld: 'partly upheld', not_upheld: 'not upheld' };
const FELL = { yes: 'yes', no: 'no', unknown: 'not known' };

export function incidentReports(b, care, h) {
  const { one, all } = b; const { dayOf, daysBetween } = h; const P = b.care.incidents;
  const span = (p) => h.span(p);
  const rows = (p, where = '1') => { const { a, z } = span(p); return all(`SELECT * FROM v_care_incidents i WHERE i.occurred_at >= ? AND i.occurred_at < ? AND i.outcome IS NOT 'error' AND ${where} ORDER BY i.occurred_at, i.number`, a, z); };
  const mistakes = (p, where = '1') => { const { a, z } = span(p); return one(`SELECT count(*) n FROM v_care_incidents i WHERE i.occurred_at >= ? AND i.occurred_at < ? AND i.outcome = 'error' AND ${where}`, a, z).n; };
  const line = (i, ...cells) => ({ href: `/care/incidents/${i.id}`, cells: [`Incident ${i.number}`, dayOf(i.occurred_at), i.full_name ?? 'nobody named', i.unit ?? '', ...cells] });
  const HEAD = ['Incident', 'Happened on', 'Resident', 'Unit'];
  const harm = (i) => (i.harm ? P.harm[i.harm].split(':')[0] : '');
  const notice = (n) => (!n ? 'not decided' : n.decision === 'told' ? `told ${n.told_at ? h.sayDay(dayOf(n.told_at)) : ''}` : 'not needed');
  const stateOf = (subject, id, body) => notice(care.notices(subject, id).find((n) => n.body === body));
  const facts = (i) => JSON.parse(i.facts_json);
  const end = (i) => (i.status === 'open' ? 'open' : OUTCOME[i.outcome] ?? i.outcome);

  function notify(today, p, user) {
    const { a, z } = span(p); const waiting = care.waiting(user);
    const list = [];
    for (const i of rows(p)) { const n = care.notices('incident', i.id).find((x) => x.body === 'cqc'); if (n || care.bodiesFor(i).includes('cqc')) list.push({ at: i.occurred_at, what: `Incident ${i.number}: ${P.kinds[i.kind]}`, who: i.full_name, href: `/care/incidents/${i.id}`, n }); }
    for (const e of care.noticeEvents().filter((x) => x.at >= a && x.at < z)) list.push({ at: e.at, what: e.what, who: e.full_name, href: `/care/incidents/tell/${e.id}`, n: care.notices(e.subject, e.id).find((x) => x.body === 'cqc') });
    list.sort((x, y) => (x.at < y.at ? -1 : 1));
    const others = all("SELECT n.*, i.number, i.id AS inc FROM v_care_notices_current n JOIN incidents i ON i.id = n.incident_id WHERE n.body <> 'cqc' AND i.outcome IS NOT 'error' AND i.occurred_at >= ? AND i.occurred_at < ? ORDER BY i.occurred_at, i.number, n.body", a, z);
    const told = list.filter((x) => x.n?.decision === 'told'); const no = list.filter((x) => x.n?.decision === 'not_needed');
    return {
      facts: [['Waiting for a decision now, whatever the date', waiting.length], ['In these dates: CQC told', told.length], ['CQC need not be told', no.length], ['CQC not decided yet', list.length - told.length - no.length], ['Others told or decided about', others.length]],
      tables: [
        { key: 'waiting', title: 'Waiting for a decision now', cols: ['What', 'Resident', 'Happened on', 'Days waiting', 'To decide'], rows: waiting.map((w) => ({ href: w.subject === 'incident' ? `/care/incidents/${w.id}` : `/care/incidents/tell/${w.id}`, cells: [w.what, w.full_name ?? 'nobody named', dayOf(w.at), daysBetween(dayOf(w.at), today), [...(w.look ? ['is it a safeguarding concern?'] : []), ...w.bodies.map((k) => P.bodies[k])].join(', ')] })) },
        { key: 'cqc', title: 'CQC', cols: ['What', 'Resident', 'Happened on', 'Decision', 'Told on', 'Days after', 'Reference', 'Why, or a note', 'Decided by'], rows: list.map((x) => ({ href: x.href, cells: [x.what, x.who ?? 'nobody named', dayOf(x.at), !x.n ? 'NOT DECIDED' : x.n.decision === 'told' ? 'told' : 'not needed', x.n?.told_at ? dayOf(x.n.told_at) : '', x.n?.told_at ? daysBetween(dayOf(x.at), dayOf(x.n.told_at)) : '', x.n?.reference ?? '', x.n?.reason ?? '', x.n?.recorded_by_name ?? ''] })) },
        { key: 'others', title: 'Everyone else', cols: ['Incident', 'Who', 'Decision', 'Told on', 'Reference', 'Why, or a note'], rows: others.map((n) => ({ href: `/care/incidents/${n.inc}`, cells: [`Incident ${n.number}`, P.bodies[n.body] ?? n.body, n.decision === 'told' ? 'told' : 'not needed', n.told_at ? dayOf(n.told_at) : '', n.reference ?? '', n.reason ?? ''] })) },
      ],
      notes: ['Paul sends nothing to the CQC, the council or anyone else. It keeps what a person says they did.', 'What appears here is a prompt, not a ruling. The CQC\'s own guidance says what must be notified and how fast. Some things it asks for, such as a change of manager, are not in this log.'],
    };
  }

  function safeguarding(today, p) {
    const list = rows(p, 'i.safeguarding = 1'); const open = one("SELECT count(*) n FROM incidents WHERE safeguarding = 1 AND status = 'open'").n;
    const told = (body) => list.filter((i) => care.notices('incident', i.id).some((n) => n.body === body && n.decision === 'told')).length;
    return {
      facts: [['Concerns in these dates', list.length], ['Council told', told('council')], ['CQC told', told('cqc')], ['Police told', told('police')], ['Closed', list.filter((i) => i.status === 'closed').length], ['Open now, whatever the date', open]],
      tables: [
        { key: 'concerns', title: 'Concerns', cols: [...HEAD, 'Kind', 'Harm', 'Council', 'CQC', 'Police', 'State', 'Days to close'], rows: list.map((i) => line(i, P.kinds[i.kind], harm(i), ...['council', 'cqc', 'police'].map((k) => stateOf('incident', i.id, k)), end(i), i.closed_at ? daysBetween(dayOf(i.occurred_at), dayOf(i.closed_at)) : '')) },
      ],
      notes: ['AI cannot see any of this. Open a concern and choose Full timeline for everything about it, word for word.', 'The manager writes the account that goes to the council. Paul gives the facts and the dates.', 'It holds what staff reported here. A worry that someone kept to a daily note is not counted.'],
    };
  }

  function falls(today, p) {
    const { a, z } = span(p); const list = rows(p, "i.kind IN ('fall', 'injury', 'pressure_ulcer')"); const is = (k) => (i) => i.kind === k; const serious = (i) => ['serious', 'death'].includes(i.harm);
    const fell = list.filter(is('fall')); const residents = fell.filter((i) => i.resident_id);
    const days = one('WITH d(a, z) AS (VALUES (?, ?)) SELECT coalesce(sum(julianday(min(coalesce(to_at, z), z)) - julianday(max(from_at, a))), 0) n FROM stays, d WHERE from_at < z AND (to_at IS NULL OR to_at > a)', a, z).n;
    const units = [...new Set([...all('SELECT DISTINCT unit FROM v_care_rooms WHERE unit IS NOT NULL').map((x) => x.unit), ...list.map((i) => i.unit ?? 'Not a resident')])].sort();
    const parts = [['00:00', '06:00'], ['06:00', '12:00'], ['12:00', '18:00'], ['18:00', '24:00']]; const clockOf = (i) => new Date(i.occurred_at).toLocaleTimeString('en-GB', { timeZone: b.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const again = new Map(); for (const i of residents) again.set(i.resident_id, [...(again.get(i.resident_id) ?? []), i]);
    return {
      facts: [['Falls', fell.length], ['Falls of residents for every 1,000 days lived here', days ? Math.round((residents.length * 10000) / days) / 10 : 0], ['People who fell more than once', [...again.values()].filter((x) => x.length > 1).length], ['Falls where nobody saw it', fell.filter((i) => facts(i).seen === 'no').length], ['Other injuries', list.filter(is('injury')).length], ['Pressure ulcers and skin damage', list.filter(is('pressure_ulcer')).length], ['… of these, began here', list.filter((i) => i.kind === 'pressure_ulcer' && facts(i).began === 'here').length], ['Serious harm or death, all three kinds', list.filter(serious).length], ['Entered by mistake, left out', mistakes(p, "i.kind IN ('fall', 'injury', 'pressure_ulcer')")]],
      tables: [
        { key: 'units', title: 'By unit', cols: ['Unit', 'Falls', 'Other injuries', 'Pressure ulcers', 'Serious or death'], rows: units.map((u) => { const x = list.filter((i) => (i.unit ?? 'Not a resident') === u); return { cells: [u, x.filter(is('fall')).length, x.filter(is('injury')).length, x.filter(is('pressure_ulcer')).length, x.filter(serious).length] }; }) },
        { key: 'times', title: 'Falls by time of day', cols: ['Time', 'Falls'], rows: parts.map(([f, t]) => ({ cells: [`${f} to ${t}`, fell.filter((i) => clockOf(i) >= f && clockOf(i) < t).length] })) },
        { key: 'again', title: 'People who fell more than once', cols: ['Resident', 'Unit', 'Falls', 'Last on'], rows: [...again.values()].filter((x) => x.length > 1).sort((x, y) => y.length - x.length || x[0].full_name.localeCompare(y[0].full_name)).map((x) => ({ resident_id: x[0].resident_id, cells: [x[0].full_name, x.at(-1).unit ?? '', x.length, dayOf(x.at(-1).occurred_at)] })) },
        { key: 'falls', title: 'Falls', cols: [...HEAD, 'Time', 'Where', 'Harm', 'Seen', 'Hit head', 'Safeguarding'], rows: fell.map((i) => line(i, clockOf(i), i.place ?? '', harm(i), FELL[facts(i).seen] ?? '', FELL[facts(i).hit_head] ?? '', i.safeguarding ? 'yes' : i.safeguarding === 0 ? 'no' : 'not decided')) },
        { key: 'injuries', title: 'Other injuries', cols: [...HEAD, 'Where', 'Harm'], rows: list.filter(is('injury')).map((i) => line(i, i.place ?? '', harm(i))) },
        { key: 'ulcers', title: 'Pressure ulcers and skin damage', cols: [...HEAD, 'Category', 'On the body', 'Began here'], rows: list.filter(is('pressure_ulcer')).map((i) => line(i, P.ulcer_categories[facts(i).category] ?? '', facts(i).where ?? '', { here: 'yes', before: 'no, came with it', unknown: 'not known' }[facts(i).began] ?? '')) },
      ],
      notes: ['It counts what was reported. A unit that reports more is not always less safe.', 'With few falls, the rate for every 1,000 days jumps about. Look at several months.'],
    };
  }

  function complaints(today, p) {
    const list = rows(p, "i.kind = 'complaint'"); const closed = list.filter((i) => i.status === 'closed'); const took = closed.map((i) => daysBetween(dayOf(i.occurred_at), dayOf(i.closed_at)));
    const n = (o) => closed.filter((i) => i.outcome === o).length;
    return {
      facts: [['Complaints', list.length], ['Upheld', n('upheld')], ['Partly upheld', n('partly_upheld')], ['Not upheld', n('not_upheld')], ['Still open', list.length - closed.length], ['Longest time to close, in days', took.length ? Math.max(...took) : '']],
      tables: [{ key: 'complaints', title: 'Complaints', cols: [...HEAD, 'From', 'State', 'Days', 'What changed'], rows: list.map((i) => line(i, facts(i).from ?? '', end(i), daysBetween(dayOf(i.occurred_at), i.closed_at ? dayOf(i.closed_at) : today), i.learned ?? '')) }],
      notes: ['It counts complaints written down here, by the day they came in. The CQC\'s yearly return asks for the number in 12 months: set the dates to match.'],
    };
  }
  return { notify, safeguarding, falls, complaints };
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// What an AI drafts, checked before a person sees it. A draft names the records it rests on, by id, at the end of each
// line. The server looks every one up: it must exist, be about this resident, be something this person may see, and not
// have been corrected since. An AI that makes up a source is refused at once.

const ID = /\b(cen|cpv|asm|chk)_[0-9A-Z]{26}\b/g;
const LOOK = {
  cen: { info: 'notes', sql: 'SELECT e.resident_id, e.occurred_at at, e.recorded_by_name who, e.note_text words, e.corrected_by newer, e.redacted_at gone FROM v_care_entries e WHERE e.entry_id = ?' },
  asm: { info: 'care', sql: "SELECT a.resident_id, a.assessed_at at, u.display_name who, a.tool || ' ' || coalesce(a.score, '') || ' ' || coalesce(a.band, '') || ' ' || a.answers_json words, (SELECT c.id FROM assessments c WHERE c.corrects = a.id) newer, a.redacted_at gone FROM assessments a JOIN users u ON u.id = a.assessed_by WHERE a.id = ?" },
  cpv: { info: 'care', sql: "SELECT p.resident_id, v.written_at at, u.display_name who, v.body_md words, NULL newer, v.redacted_at gone FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id JOIN users u ON u.id = v.written_by WHERE v.id = ? AND v.status = 'approved'" },
  chk: { info: 'care', sql: "SELECT r.id resident_id, k.done_at at, coalesce(u.display_name, k.done_by_other) who, k.kind || ' ' || k.details_json words, (SELECT c.id FROM checks c WHERE c.corrects = k.id) newer, NULL gone FROM checks k JOIN residents r ON r.client_id = k.client_id LEFT JOIN users u ON u.id = k.done_by WHERE k.id = ? AND k.kind IN ('care_review', 'consent_review', 'dols', 'dols_application', 'care_started')" },
};
const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function drafts(b, care) {
  const { one, all, need, Refused, needSee, needChange, localDate, clock } = b;
  const source = (id) => one(LOOK[id.slice(0, 3)].sql, id);
  const lines = (text) => need(text, 'The points').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !/^#{1,3} /.test(l));
  const openAdmission = (residentId) => one("SELECT w.id, w.value_minor FROM work_items w JOIN residents r ON r.client_id = w.client_id WHERE r.id = ? AND w.pipeline = 'admissions' AND w.closed_at IS NULL", residentId);

  // Every line rests on at least one record, and every record is real, current and about this resident.
  function checkPoints(user, residentId, text) {
    const found = new Set();
    for (const line of lines(text)) {
      const ids = line.match(ID) ?? [];
      const start = line.replace(/^[-*]\s*/, '').slice(0, 60);
      // Anything else that looks like an id is a mistake or an invention.
      for (const m of line.matchAll(/\[([^\]]*)\]/g)) if (!m[1].split(/[,;\s]+/).filter(Boolean).every((x) => /^(cen|cpv|asm|chk)_[0-9A-Z]{26}$/.test(x))) throw new Refused(`"${start}…" has a source Paul does not know: [${m[1].slice(0, 60)}]. Use entry_id, assessment_id, version_id or check_id from the views.`);
      if (!ids.length) throw new Refused(`"${start}…" does not say which record it comes from. End each line with the id in square brackets, such as [cen_…].`);
      for (const id of ids) {
        const s = source(id);
        if (!s || s.gone) throw new Refused(`${id} is not a record in Paul. Use only ids that a query gave you.`);
        if (s.resident_id !== residentId || !user.maySee(LOOK[id.slice(0, 3)].info)) throw new Refused(`${id} is not about this resident.`);
        if (s.newer) throw new Refused(`${id} was corrected. Read ${s.newer} and use that.`);
        found.add(id);
      }
    }
    return [...found];
  }
  const plain = (text) => String(text).replace(/\r/g, '').replace(/[ \t]*\[[^\]]*\]/g, '').trim();

  // What the reviewer sees beside the draft: each source in its own words, and numbers that no source holds.
  function sourceNotes(residentId, text) {
    const out = []; const shown = new Set();
    for (const line of lines(text)) {
      const ids = [...new Set(line.match(ID) ?? [])]; const src = ids.map((id) => [id, source(id)]).filter(([, s]) => s && s.resident_id === residentId);
      const hay = src.map(([, s]) => `${s.words ?? ''} ${day.format(new Date(s.at))} ${time.format(new Date(s.at))} ${s.at.slice(0, 10)}`).join(' ');
      const odd = (plain(line).match(/\d+(?:[.:]\d+)?/g) ?? []).filter((n) => !new RegExp(`(?<![\\d.])0?${n.replace('.', '\\.')}(?![\\d])`).test(hay));
      if (odd.length) out.push({ warn: true, text: `"${plain(line).replace(/^[-*]\s*/, '').slice(0, 80)}": ${[...new Set(odd)].join(', ')} is not in the record it names. Check it.` });
      for (const [id, s] of src) if (!shown.has(id)) { shown.add(id); out.push({ warn: false, text: `${day.format(new Date(s.at))}, ${time.format(new Date(s.at))}, ${s.who}: ${String(s.words ?? '').replace(/\s+/g, ' ').slice(0, 400)}` }); }
    }
    return out;
  }

  return {
    checkPoints, sourceNotes, plainPoints: plain,
    draftReview(user, f) {
      needChange(user, 'care'); const r = care.reviewPeriod(user, f.resident_id).r;
      if (!['resident', 'in_hospital'].includes(r.status)) throw new Refused(`${r.preferred_name} does not live in the home now.`);
      return checkPoints(user, r.id, f.summary);
    },
    finishDraftReview(user, f) {
      const sources = this.draftReview(user, f);
      return care.review(user, f.resident_id, { summary: plain(f.summary), sources, read: f.read });
    },
    draftPlan(user, f) {
      needChange(user, 'care'); const r = care.resident(user, f.resident_id, { info: 'care' });
      if (['discharged', 'deceased'].includes(r.status)) throw new Refused(`${r.preferred_name} does not live in the home now.`);
      const now = one('SELECT version_no, body_md FROM v_care_plan_current WHERE resident_id = ? AND area = ?', r.id, f.area);
      if (Number(f.base_version_no) !== (now?.version_no ?? 0)) throw new Refused(`The plan in force is version ${now?.version_no ?? 0}, not ${f.base_version_no}. Read it again in v_ai_care_plans, then write yours.`);
      if (/\b(cen|cpv|asm|chk)_[0-9A-Z]{10}/.test(f.body)) throw new Refused('Leave ids out of body: staff read it. Put them in because.');
      const waiting = one("SELECT 1 FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE p.resident_id = ? AND p.area = ? AND v.status = 'draft'", r.id, f.area);
      if (waiting) throw new Refused('A draft for this area is already waiting for a decision.');
      return { sources: checkPoints(user, r.id, f.because), now };
    },
    planBefore: (user, f) => { needSee(user, 'care'); const p = one('SELECT version_no, body_md, change_summary, review_due FROM v_care_plan_current WHERE resident_id = ? AND area = ?', f.resident_id, f.area); return { base_version_no: p?.version_no ?? 'No plan yet', body: p?.body_md ?? '', change_summary: p?.change_summary ?? '', review_due: p?.review_due ?? '', area: '' }; },
    saveDraftPlan(user, f) {
      this.draftPlan(user, f);
      return care.writePlan(user, f.resident_id, { area: f.area, body: f.body, change_summary: f.change_summary, review_due: f.review_due, base: String(f.base_version_no), decision: care.maySignOff(user) ? 'approve' : 'draft' });
    },
    admissionOf(user, residentId) {
      needChange(user, 'admissions'); const r = care.resident(user, residentId, { info: 'admissions' });
      const w = openAdmission(r.id); if (!w) throw new Refused(`${r.full_name} has no open admission.`);
      return { w, r };
    },
    // The fee and who signs come from the record, never from the draft.
    draftPack(user, f) {
      needChange(user, 'agreements'); const { w, r } = this.admissionOf(user, f.resident_id);
      if (!w.value_minor) throw new Refused('No weekly fee has been written on the admission. A person has to put it there first.');
      if (care.decision(w)?.result !== 'pass') throw new Refused('A nurse has not recorded that the home can meet the need.');
      const who = care.signers(r).find((x) => x.person_id === f.signer_person_id);
      if (!who) throw new Refused(`signer_person_id must be one of: ${care.signers(r).map((x) => `${x.person_id} (${x.name}, ${x.capacity})`).join('; ')}.`);
      if (who.no) throw new Refused(who.no);
      if (f.start_date < localDate(clock())) throw new Refused('The start date is in the past.');
      return { w, who, fee: w.value_minor / 100 };
    },
    makeDraftPack(user, f) { const { w, fee } = this.draftPack(user, f); return care.preparePack(user, w.id, { weekly_fee: String(fee), start_date: f.start_date, signer_person_id: f.signer_person_id }); },
    packNotes(f) {
      const w = openAdmission(f.resident_id); if (!w) return [];
      const name = one('SELECT full_name FROM people WHERE id = ?', f.signer_person_id)?.full_name; const gaps = care.missing(w);
      return [{ warn: false, text: `Paul makes the agreement, consent form, checklist and welcome letter from the home's templates: £${(w.value_minor / 100).toLocaleString('en-GB')} a week, signed by ${name}.` }, ...(gaps.length ? [{ warn: true, text: `Still to come: ${gaps.map((d) => care.care.documents[d].title).join('; ')}.` }] : [])];
    },
    draftChase(user, f) { const { w } = this.admissionOf(user, f.resident_id); if (!care.missing(w).length) throw new Refused('No papers are missing.'); return w; },
    chaseNotes(f) { const w = openAdmission(f.resident_id); return w ? [{ warn: false, text: `The letter will list: ${care.missing(w).map((d) => care.care.documents[d].title).join('; ') || 'nothing, so approving will be refused'}. It is saved for you to send; Paul sends nothing.` }] : []; },
    allDrafts: (user, residentId) => (user.maySee('care') ? all("SELECT id, action_type, created_at FROM ai_proposals WHERE status = 'pending' AND target_table = 'residents' AND target_id = ? AND requested_by = ? ORDER BY id", residentId, user.id) : []),
  };
}

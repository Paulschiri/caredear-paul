// SPDX-License-Identifier: AGPL-3.0-or-later
// Care plans, assessments, the monthly review, consents and authorities.

import { iso, DAY } from './base.mjs';

export function plans(b) {
  const { one, all, inTx, needChange, need, opt, version, newId, Refused, NotFound, resident, change, dateOf, key, care, when, localDate, clock } = b;

  const plan = (residentId, area) => one('SELECT * FROM care_plans WHERE resident_id = ? AND area = ?', residentId, area);
  const latest = (planId) => one('SELECT max(version_no) n FROM care_plan_versions WHERE care_plan_id = ?', planId)?.n ?? 0;
  const versionRow = (user, id) => {
    const v = one('SELECT v.*, p.resident_id, p.area FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE v.id = ?', id);
    if (!v) throw new NotFound();
    return { v, r: resident(user, v.resident_id, { info: 'care' }) };
  };
  // Writes one version inside a transaction, approved or as a draft.
  function writeVersion(tx, user, r, { area, body, summary, reviewDue, affectsFee, approve, base = null }) {
    const p = plan(r.id, area) ?? tx.insert('care_plans', { id: newId('cpl'), resident_id: r.id, area });
    const draft = one("SELECT id FROM care_plan_versions WHERE care_plan_id = ? AND status = 'draft'", p.id);
    if (draft) throw new Refused(`There is already a draft for ${care.areas[area].toLowerCase()}. Approve it or withdraw it first.`);
    // base: the version the writer had in front of them. If a newer one is in force, they have not read it.
    const now = one("SELECT max(version_no) n FROM care_plan_versions WHERE care_plan_id = ? AND status = 'approved'", p.id).n ?? 0;
    if (base != null && Number(base) !== now) throw new Refused('Someone changed this plan while you were writing. Look at the new version, then write yours again.');
    const id = tx.insert('care_plan_versions', {
      id: newId('cpv'), care_plan_id: p.id, version_no: latest(p.id) + 1, body_md: body, change_summary: summary, review_due: reviewDue ?? null, affects_fee: affectsFee && approve ? 1 : 0,
      written_by: user.id, written_at: tx.at, assisted_by: user.assistedBy ?? null, status: approve ? 'approved' : 'draft', ...(approve ? { decided_by: user.id, decided_at: tx.at } : {}),
    }).id;
    if (approve && affectsFee) feeTask(tx, r);
    return id;
  }
  // Finance is told to look at the fee. The reason stays in the care plan.
  const feeTask = (tx, r) => b.taskFor(tx, r.client_id, 'finance', `Look at the weekly fee: ${r.full_name}`, 7);

  const authority = (user, id, opts) => { const a = one('SELECT * FROM resident_authorities WHERE id = ?', opt(id)); if (!a) throw new NotFound(); return { a, r: opts?.write ? change(user, a.resident_id, 'consents') : resident(user, a.resident_id, { info: 'consents' }) }; };
  const reviewDueOf = (f) => dateOf(f.review_due, 'The review date', { future: true });

  return {
    writeVersion,
    writePlan(user, id, f) {
      const r = change(user, id, 'care');
      if (r.status === 'discharged' || r.status === 'deceased') throw new Refused(`${r.preferred_name} does not live in the home now.`);
      const area = key(care.areas, f.area, 'an area of care');
      const approve = f.decision === 'approve';
      if (approve) b.needSignOff(user);
      const body = need(f.body, 'The plan');
      if (one('SELECT body_md FROM v_care_plan_current WHERE resident_id = ? AND area = ?', r.id, area)?.body_md === body) throw new Refused('Nothing has changed from the plan in force.');
      return inTx(user, (tx) => writeVersion(tx, user, r, { area, body, summary: need(f.change_summary, 'What changed and why'), reviewDue: reviewDueOf(f), affectsFee: f.affects_fee === 'on', approve, base: opt(f.base) })).result;
    },
    approvePlan(user, versionId, f = {}) {
      const { v, r } = versionRow(user, versionId);
      b.needSignOff(user);
      b.access.client(user, r.client_id, { write: true });
      if (v.status !== 'draft') throw new Refused(`That version is already ${v.status}.`);
      inTx(user, (tx) => {
        tx.update('care_plan_versions', v.id, { status: 'approved', decided_by: user.id, decided_at: tx.at, affects_fee: f.affects_fee === 'on' ? 1 : 0 });
        if (f.affects_fee === 'on') feeTask(tx, r);
      });
    },
    withdrawPlan(user, versionId) {
      const { v, r } = versionRow(user, versionId);
      if (v.written_by !== user.id) b.needSignOff(user); else needChange(user, 'care');
      b.access.client(user, r.client_id, { write: true });
      if (v.status !== 'draft') throw new Refused(`That version is already ${v.status}.`);
      inTx(user, (tx) => tx.update('care_plan_versions', v.id, { status: 'withdrawn', decided_by: user.id, decided_at: tx.at }));
    },
    planVersion: versionRow,

    // ---------- assessments ----------
    assess(user, id, f) {
      const r = change(user, id, 'care');
      const tool = key(care.assessment_tools, f.tool, 'an assessment');
      if (tool === 'pre_admission') throw new Refused('That assessment is made from the admission.');
      const scored = care.scored_tools.includes(tool);
      const score = opt(f.score) == null ? null : Number(f.score);
      if (scored && !(Number.isInteger(score) && score >= 0 && score <= 100)) throw new Refused('Give the score as a whole number.');
      const at = when(f, { back: 30 });
      return inTx(user, (tx) => tx.insert('assessments', {
        id: newId('asm'), resident_id: r.id, tool, score, band: scored ? need(f.band, 'The risk level') : opt(f.band), answers_json: JSON.stringify(opt(f.summary) ? { summary: opt(f.summary) } : {}),
        review_due: reviewDueOf(f), assessed_by: user.id, assessed_at: iso(at),
      }).id).result;
    },
    correctAssessment(user, assessmentId, f) {
      const a = one('SELECT * FROM assessments WHERE id = ?', assessmentId);
      if (!a) throw new NotFound();
      change(user, a.resident_id, 'care');
      if (one('SELECT 1 FROM assessments WHERE corrects = ?', a.id)) throw new Refused('That was already corrected. Correct the newer one.');
      const score = opt(f.score) == null ? null : Number(f.score);
      if (a.score != null && !(Number.isInteger(score) && score >= 0 && score <= 100)) throw new Refused('Give the score as a whole number.');
      return inTx(user, (tx) => tx.insert('assessments', { id: newId('asm'), resident_id: a.resident_id, work_item_id: a.work_item_id, tool: a.tool, score, band: opt(f.band), answers_json: opt(f.summary) ? JSON.stringify({ ...JSON.parse(a.answers_json), summary: opt(f.summary) }) : a.answers_json, review_due: reviewDueOf(f) ?? a.review_due, assessed_by: user.id, assessed_at: a.assessed_at, corrects: a.id, correction_reason: need(f.reason, 'Why it is being corrected') }).id).result;
    },

    // ---------- the monthly review ----------
    // What a review looks at: everything written since the last one, beside the plans in force.
    reviewPeriod(user, id) {
      const r = resident(user, id, { info: 'care' });
      const last = one("SELECT max(done_at) t FROM checks WHERE client_id = ? AND kind IN ('care_review', 'care_started')", r.client_id).t;
      return { r, last, from: last ?? iso(clock() - 31 * DAY) };
    },
    review(user, id, f) {
      const r = b.living(change(user, id, 'care'));
      b.needSignOff(user);
      if (f.read !== 'on') throw new Refused('Tick to say you have read the notes and the plans.');
      const summary = need(f.summary, 'What the review found');
      const { from } = this.reviewPeriod(user, id);
      const waiting = one("SELECT count(*) n FROM care_plan_versions v JOIN care_plans p ON p.id = v.care_plan_id WHERE p.resident_id = ? AND v.status = 'draft'", r.id).n;
      if (waiting) throw new Refused(`${waiting} plan draft${waiting === 1 ? ' is' : 's are'} waiting. Approve or withdraw ${waiting === 1 ? 'it' : 'them'} before finishing the review.`);
      return inTx(user, (tx) => {
        b.taskDone(tx, user, r.client_id, 'Check care plans after hospital');
        return b.recordCheck(tx, user, { kind: 'care_review', client_id: r.client_id, person_id: r.person_id, details: { summary, ...(f.sources?.length ? { sources: f.sources } : {}), from, entries_read: one("SELECT count(*) n FROM care_entries WHERE resident_id = ? AND occurred_at > ?", r.id, from).n } });
      }).result;
    },

    // ---------- consents and authorities ----------
    addAuthority(user, id, f) {
      const r = change(user, id, 'consents');
      const kind = key(care.authorities, f.kind, 'the kind of authority');
      const k = one('SELECT person_id FROM contacts WHERE id = ? AND client_id = ? AND ended_at IS NULL', opt(f.contact_id), r.client_id);
      if (!k || k.person_id === r.person_id) throw new Refused('Choose someone from the family and contacts list.');
      if (one('SELECT 1 FROM resident_authorities WHERE resident_id = ? AND person_id = ? AND kind = ? AND to_date IS NULL', r.id, k.person_id, kind)) throw new Refused('That is already recorded.');
      return inTx(user, (tx) => tx.insert('resident_authorities', { id: newId('aut'), resident_id: r.id, person_id: k.person_id, kind, from_date: dateOf(f.from_date, 'The date', { future: false }) }).id).result;
    },
    // Someone has looked at the document itself. Until then it is only what the home was told.
    authoritySeen(user, authorityId, f) {
      const { a, r } = authority(user, authorityId, { write: true });
      if (a.kind === 'next_of_kin') throw new Refused('Next of kin has no document: it gives no power to decide.');
      if (a.evidence_check_id) throw new Refused('The document was already seen.');
      if (f.seen !== 'on') throw new Refused('Tick to say you have seen the document.');
      const file = opt(f.file_id);
      if (file && !one("SELECT 1 FROM files WHERE id = ? AND client_id = ? AND status = 'present'", file, r.client_id)) throw new Refused('Choose a file from this resident\'s folder.');
      inTx(user, (tx) => {
        const chk = b.recordCheck(tx, user, { kind: 'authority_document', client_id: r.client_id, person_id: a.person_id, evidence_file_id: file, details: { authority_id: a.id, kind: a.kind, seen: need(f.what, 'What you saw (for example, stamped on every page)') } });
        tx.update('resident_authorities', a.id, { evidence_check_id: chk }, { version: version(f.version) });
      });
    },
    endAuthority(user, authorityId, f) {
      const { a } = authority(user, authorityId, { write: true });
      if (a.to_date) throw new Refused('That has already ended.');
      inTx(user, (tx) => tx.update('resident_authorities', a.id, { to_date: localDate(tx.ms) }, { version: version(f.version) }));
    },
    recordConsent(user, id, f) {
      const r = change(user, id, 'consents');
      const subject = key(care.consents, f.subject, 'what the consent is for');
      const decision = ['given', 'refused', 'withdrawn'].includes(f.decision) ? f.decision : null;
      if (!decision) throw new Refused('Choose the decision.');
      const basis = ['resident', 'attorney_or_deputy', 'best_interests'].includes(f.basis) ? f.basis : null;
      if (!basis) throw new Refused('Choose who decided.');
      let aut = null;
      if (basis === 'attorney_or_deputy') {
        aut = one("SELECT * FROM resident_authorities WHERE id = ? AND resident_id = ? AND to_date IS NULL AND kind IN ('lpa_health', 'deputy_health')", opt(f.authority_id), r.id);
        if (!aut) throw new Refused('Choose the attorney or deputy for health and welfare. A next of kin or a finance attorney cannot decide about care.');
        if (!aut.evidence_check_id) throw new Refused('Nobody has seen the document for that authority yet. Record that first.');
      }
      const note = basis === 'best_interests' ? need(f.note, 'Who was asked, and why it was decided') : opt(f.note);
      const at = when(f, { back: 400 });
      return inTx(user, (tx) => tx.insert('care_consents', { id: newId('ccn'), resident_id: r.id, subject, decision, basis, authority_id: aut?.id ?? null, note, decided_at: iso(at), recorded_by: user.id }).id).result;
    },
    consentReview(user, id, f) {
      const r = b.living(change(user, id, 'consents'));
      return inTx(user, (tx) => b.recordCheck(tx, user, { kind: 'consent_review', client_id: r.client_id, person_id: r.person_id, details: { summary: need(f.summary, 'What the review found') } })).result;
    },
    // Deprivation of liberty (DoLS): applied for, then authorised until a date by the local authority.
    recordDols(user, id, f) {
      const r = change(user, id, 'consents');
      const at = when(f, { back: 400 });
      const granted = f.step === 'authorised'; const refused = f.step === 'refused';
      if (!granted && !refused && f.step !== 'applied') throw new Refused('Choose applied for, authorised or not authorised.');
      const until = granted ? dateOf(need(f.expires_on, 'The date it ends'), 'The date it ends') : null;
      if (granted && until <= localDate(at)) throw new Refused('It must end after it was authorised.');
      return inTx(user, (tx) => b.recordCheck(tx, user, { kind: granted ? 'dols' : refused ? 'dols_refused' : 'dols_application', client_id: r.client_id, person_id: r.person_id, done_at: iso(at), done_by_other: granted || refused ? 'Local authority' : null, expires_at: until ? iso(b.localTime(until, '23:59')) : null, details: opt(f.note) ? { note: opt(f.note) } : {} })).result;
    },
    authority, plan, all,
  };
}

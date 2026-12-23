// SPDX-License-Identifier: AGPL-3.0-or-later
// Admissions, from an enquiry to moving in, and the resident agreement.
// An admission is a work item in Paul's admissions pipeline; it moves only through these functions, because each step
// has something that must be true first. Paul's general work screen is stopped by the guards at the end.

import { iso } from './base.mjs';

const STAGES = ['enquiry', 'show_round', 'assessment', 'decision', 'pack', 'signed', 'moved_in'];
const pounds = (minor) => `£${(minor / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function admissions(b, docs, plans) {
  const { one, all, inTx, needSee, needChange, need, opt, version, newId, money, Refused, NotFound, access, pack, care, dateOf, key, localDate, clock, slugify, validate, saveDocument } = b;
  const home = b.config.business?.name ?? 'the home';
  const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
  const list = (rows) => (rows.length ? rows.map((x) => `- ${String(x).replace(/\s*[\r\n]+\s*/g, ' ')}`).join('\n') : '- Nothing');

  function admission(user, id, { write = false } = {}) {
    needSee(user, 'admissions');
    const w = one("SELECT * FROM work_items WHERE id = ? AND pipeline = 'admissions'", id);
    if (!w) throw new NotFound();
    access.client(user, w.client_id, { write });
    const v = one('SELECT * FROM v_care_residents WHERE client_id = ?', w.client_id);
    return { w, r: { id: v.resident_id, ...v }, d: JSON.parse(w.details_json) };
  }
  // For the office steps the admissions right; for the nurse's steps the care right and sign-off.
  const office = (user, id) => { needChange(user, 'admissions'); return open(admission(user, id, { write: true })); };
  const clinical = (user, id) => { needChange(user, 'care'); b.needSignOff(user); return open(admission(user, id, { write: true })); };
  const open = (a) => { if (a.w.closed_at) throw new Refused('This admission is finished.'); return a; };
  const saveDetails = (tx, w, d, fields = {}, v = null) => {
    const clean = Object.fromEntries(Object.entries(d).filter(([, x]) => x != null && x !== ''));
    const problems = validate(pack.pipelines[w.pipeline].details_schema, clean);
    if (problems.length) throw new Refused(`The details do not fit the care pack: ${problems.join('; ').replace(/\$\./g, '')}.`);
    tx.update('work_items', w.id, { details_json: JSON.stringify(clean), ...fields }, { version: v ?? one('SELECT version FROM work_items WHERE id = ?', w.id).version });
  };
  const setStage = (tx, w, stage, fields = {}) => tx.update('work_items', w.id, { stage, ...fields }, { version: one('SELECT version FROM work_items WHERE id = ?', w.id).version });
  const at = (w, stage) => STAGES.indexOf(w.stage) >= STAGES.indexOf(stage);

  const decision = (w) => one("SELECT k.*, u.display_name FROM checks k LEFT JOIN users u ON u.id = k.done_by WHERE k.work_item_id = ? AND k.kind = 'needs_decision' ORDER BY k.done_at DESC, k.id DESC LIMIT 1", w.id);
  const preAssessment = (r, w) => one("SELECT a.*, u.display_name FROM assessments a JOIN users u ON u.id = a.assessed_by WHERE a.resident_id = ? AND a.work_item_id = ? AND a.tool = 'pre_admission' AND NOT EXISTS (SELECT 1 FROM assessments c WHERE c.corrects = a.id) ORDER BY a.assessed_at DESC, a.id DESC LIMIT 1", r.id, w.id);
  const agreementOf = (w) => one("SELECT * FROM work_items WHERE client_id = ? AND pipeline = 'agreements' AND details_json ->> 'admission_id' = ? AND closed_at IS NULL", w.client_id, w.id);
  const signedFor = (a) => a && one("SELECT * FROM signature_requests WHERE work_item_id = ? AND status = 'signed' ORDER BY closed_at DESC LIMIT 1", a.id);
  const missing = (w) => all('SELECT document FROM v_care_missing_documents WHERE admission_id = ?', w.id).map((x) => x.document);
  const plansReady = (r) => { const have = new Set(all('SELECT area FROM v_care_plan_current WHERE resident_id = ?', r.id).map((x) => x.area)); return { have: [...have], missing: care.first_plans.filter((a) => !have.has(a)) }; };

  // What stands between this admission and moving in. `must` cannot be put aside; `should` can, with a reason.
  function readiness(w, r) {
    const must = []; const should = [];
    if (decision(w)?.result !== 'pass') must.push('A nurse has not recorded that the home can meet the need.');
    const p = plansReady(r);
    if (p.missing.length) must.push(`First care plans still to write: ${p.missing.map((x) => care.areas[x].toLowerCase()).join(', ')}.`);
    const a = agreementOf(w);
    if (!a) should.push('There is no agreement.'); else if (!signedFor(a)) should.push('The agreement is not signed.');
    for (const doc of missing(w).filter((x) => care.documents[x]?.before_moving_in)) should.push(`Still to come: ${care.documents[doc].title}.`);
    const consent = one("SELECT decision FROM v_care_consent_current WHERE resident_id = ? AND subject = 'care_and_treatment'", r.id);
    if (!consent) should.push('No decision is recorded on care and support.'); else if (consent.decision !== 'given') must.push('Consent to care and support is not given.');
    return { must, should };
  }

  const funding = (f) => (opt(f.funding) ? key(Object.fromEntries(pack.pipelines.admissions.details_schema.properties.funding.enum.map((x) => [x, 1])), f.funding, 'how it is paid for') : null);
  const office_details = (f) => ({ source: opt(f.source), funding: funding(f), nursing_contribution: f.nursing_contribution === 'on' || undefined, stay_kind: opt(f.stay_kind), need: opt(f.need), room_asset_id: opt(f.room_asset_id) });

  function newPerson(tx, user, f) {
    const name = need(f.name, 'The person\'s name');
    const unit = b.homeUnit();
    if (!unit) throw new Refused('This home is not set up yet: see docs/ROLLOUT.md.');
    const id = newId('cli');
    let slug = slugify(name);
    for (let n = 2; one('SELECT 1 FROM clients WHERE slug = ?', slug); n++) slug = `${slugify(name).slice(0, 52)}-${n}`;
    tx.insert('clients', { id, client_kind: 'person', slug, name, folder_name: `${slug}_${id.slice(-6).toLowerCase()}`, relationship: 'customer', lifecycle_stage: 'prospect', owner_user_id: user.id, metadata_json: '{}' });
    const per = tx.insert('people', { id: newId('per'), full_name: name, phone: null, email: null, care_flag: 'vulnerable' }).id;
    tx.insert('contacts', { id: newId('con'), client_id: id, person_id: per, role_title: 'Resident', subscriber_type: 'individual', is_primary: 1 });
    const res = tx.insert('residents', { id: newId('res'), client_id: id, person_id: per, preferred_name: opt(f.preferred_name), date_of_birth: dateOf(f.date_of_birth, 'Date of birth', { future: false }) }).id;
    tx.insert('client_units', { client_id: id, org_unit_id: unit.id, from_date: localDate(tx.ms) });
    return { id: res, client_id: id, person_id: per };
  }

  // Everyone the home could ask to sign, and why some may not. An attorney must have shown the document.
  function signers(r) {
    const rows = [{ person_id: r.person_id, name: r.full_name, capacity: 'the resident' }];
    for (const a of all(`SELECT a.*, p.full_name FROM resident_authorities a JOIN people p ON p.id = a.person_id WHERE a.resident_id = ? AND a.to_date IS NULL AND a.kind IN ('lpa_finance', 'deputy_finance') ORDER BY p.full_name`, r.id)) {
      rows.push({ person_id: a.person_id, name: a.full_name, capacity: care.authorities[a.kind].toLowerCase(), no: a.evidence_check_id ? null : 'Nobody has seen the document for this authority yet.' });
    }
    return rows;
  }

  return {
    STAGES, newPerson, admission, readiness, decision, preAssessment, agreementOf, signedFor, missing, plansReady, signers,

    enquiry(user, f) {
      needChange(user, 'admissions');
      const planned = dateOf(f.planned_for, 'The planned day', { future: true });
      const again = opt(f.resident_id) ? admissionPerson(user, f.resident_id) : null;
      return inTx(user, (tx) => {
        const r = again ?? newPerson(tx, user, f);
        if (again) {
          tx.update('residents', again.id, { status: 'prospective' }, { version: again.version });
          tx.update('clients', again.client_id, { lifecycle_stage: 'prospect' }, { version: one('SELECT version FROM clients WHERE id = ?', again.client_id).version });
        }
        b.shareWith(tx, user, r, {});
        if (opt(f.contact_name)) {
          const per = b.personFor(tx, { name: f.contact_name, email: f.contact_email, phone: f.contact_phone });
          if (!one('SELECT 1 FROM contacts WHERE client_id = ? AND person_id = ? AND ended_at IS NULL', r.client_id, per)) tx.insert('contacts', { id: newId('con'), client_id: r.client_id, person_id: per, role_title: need(f.contact_relation, 'Who they are to the person'), subscriber_type: 'individual', is_primary: 0 });
        }
        const w = { id: newId('wki'), pipeline: 'admissions' };
        tx.insert('work_items', { id: w.id, client_id: r.client_id, org_unit_id: b.homeUnit().id, item_type: 'deal', pipeline: 'admissions', stage: 'enquiry', title: `Admission: ${again?.full_name ?? opt(f.name)}`, value_minor: money(f.weekly_fee, 'The weekly fee'), due_at: planned ? iso(b.localTime(planned, '11:00')) : null, assigned_to: user.id });
        tx.insert('work_item_team', { id: newId('wtm'), work_item_id: w.id, user_id: user.id, role: 'admissions lead', is_lead: 1, from_date: localDate(tx.ms) });
        saveDetails(tx, w, { ...office_details(f), documents_needed: Object.keys(care.documents) });
        return w.id;
      }).result;
    },
    updateAdmission(user, id, f) {
      const { w, d } = office(user, id);
      const planned = dateOf(f.planned_for, 'The planned day', { future: true });
      if (opt(f.room_asset_id)) b.room(f.room_asset_id);
      inTx(user, (tx) => saveDetails(tx, w, { ...d, ...office_details(f) }, { value_minor: money(f.weekly_fee, 'The weekly fee'), due_at: planned ? iso(b.localTime(planned, '11:00')) : null }, version(f.version)));
    },
    // The steps the office moves by hand. The nurse's steps move it themselves.
    advance(user, id, f) {
      const { w, r } = office(user, id);
      const to = opt(f.stage);
      if (to === 'show_round' && w.stage === 'enquiry') { /* a visit is arranged */ }
      else if (to === 'assessment' && ['enquiry', 'show_round'].includes(w.stage)) { /* ready for the nurse */ }
      else if (to === 'signed' && w.stage === 'pack') { if (!signedFor(agreementOf(w))) throw new Refused('The agreement is not signed yet.'); }
      else throw new Refused('It cannot move there from here.');
      inTx(user, (tx) => {
        setStage(tx, w, to);
        if (to === 'assessment') b.taskFor(tx, w.client_id, 'nurse', `Assess before moving in: ${r.full_name}`, 3);
      });
    },

    // ---------- the nurse's part ----------
    assessNeed(user, id, f) {
      const { w, r } = clinical(user, id);
      if (at(w, 'signed')) throw new Refused('The agreement is already signed. Record a change in the care plan instead.');
      const areas = Object.fromEntries(Object.keys(care.areas).map((k) => [k, opt(f[`area_${k}`])]).filter(([, v]) => v));
      const gaps = care.first_plans.filter((k) => !areas[k]);
      if (gaps.length) throw new Refused(`Write something for: ${gaps.map((k) => care.areas[k].toLowerCase()).join(', ')}.`);
      const old = preAssessment(r, w);
      const done = b.when(f, { back: 30 });
      return inTx(user, (tx) => {
        const aid = tx.insert('assessments', { id: newId('asm'), resident_id: r.id, work_item_id: w.id, tool: 'pre_admission', answers_json: JSON.stringify({ place: opt(f.place), with: opt(f.with), areas }), assessed_by: user.id, assessed_at: iso(done),
          ...(old ? { corrects: old.id, correction_reason: need(f.reason, 'Why it is being changed') } : {}) }).id;
        const fields = {};
        if ('allergies' in f && opt(f.allergies) && opt(f.allergies) !== r.allergies) fields.allergies = opt(f.allergies);
        if (Object.keys(fields).length) tx.update('residents', r.id, fields, { version: r.version });
        if (!at(w, 'decision')) setStage(tx, w, 'decision');
        b.taskDone(tx, user, w.client_id, 'Assess before moving in');
        return aid;
      }).result;
    },
    decideNeed(user, id, f) {
      const { w, r } = clinical(user, id);
      if (!preAssessment(r, w)) throw new Refused('Record the assessment first.');
      const result = { yes: 'pass', no: 'fail' }[f.can_meet];
      if (!result) throw new Refused('Choose whether the home can meet the need.');
      const note = need(f.note, 'The reason');
      if (at(w, 'signed') && result === 'pass') throw new Refused('That is already recorded.');
      return inTx(user, (tx) => {
        const chk = b.recordCheck(tx, user, { kind: 'needs_decision', client_id: w.client_id, work_item_id: w.id, result, details: { note, conditions: opt(f.conditions) } });
        setStage(tx, w, result === 'pass' ? (at(w, 'pack') ? w.stage : 'pack') : 'decision');
        b.taskFor(tx, w.client_id, 'manager', `${result === 'pass' ? 'Prepare the admission pack' : 'The home cannot meet the need: tell the family'}: ${r.full_name}`, 1);
        return chk;
      }).result;
    },
    // The assessment, turned into the first care plans: the nurse reads and edits each area, then approves them together.
    firstPlans(user, id, f) {
      const { w, r } = clinical(user, id);
      if (decision(w)?.result !== 'pass') throw new Refused('Record first that the home can meet the need.');
      const areas = Object.keys(care.areas).filter((k) => opt(f[`plan_${k}`]));
      if (!areas.length) throw new Refused('Write at least one plan.');
      return inTx(user, (tx) => areas.filter((area) => one('SELECT body_md FROM v_care_plan_current WHERE resident_id = ? AND area = ?', r.id, area)?.body_md !== opt(f[`plan_${area}`])).map((area) => plans.writeVersion(tx, user, r, { area, body: opt(f[`plan_${area}`]), summary: plans.plan(r.id, area) ? 'Changed before moving in' : 'First plan, from the assessment before moving in', approve: true }))).result.length;
    },

    // ---------- documents ----------
    // A letter that asks for the papers still to come. The list is worked out here, never taken from the draft.
    chaseLetter(user, id, f) {
      const { w, r } = office(user, id);
      const list_ = missing(w);
      if (!list_.length) throw new Refused('No papers are missing.');
      const k = opt(f.contact_id) ? one('SELECT p.full_name FROM contacts k JOIN people p ON p.id = k.person_id WHERE k.id = ? AND k.client_id = ? AND k.ended_at IS NULL', f.contact_id, w.client_id) : null;
      if (opt(f.contact_id) && !k) throw new Refused('Choose someone from this resident\'s family and contacts.');
      const due = dateOf(need(f.due_date, 'The date to send it by'), 'The date', { future: true });
      const doc = saveDocument(w.client_id, { folder: 'admission', name: `${localDate(clock())}_papers-still-to-come.html`, content: docs.fill('chase', { home, resident: r.full_name, to: k?.full_name ?? 'Sir or Madam', message: need(f.message, 'The message'), documents_md: list(list_.map((d) => care.documents[d].title)), today: day(localDate(clock())), staff: user.name }) });
      return inTx(user, (tx) => {
        const file = doc.index(tx);
        tx.insert('tasks', { id: newId('tsk'), client_id: w.client_id, work_item_id: w.id, title: `Send the letter about missing papers: ${r.full_name}`, due_at: iso(b.localTime(due, '17:00')), assigned_to: user.id });
        return file;
      }).result;
    },
    documentIn(user, id, f) {
      needChange(user, 'admissions'); const { w, d } = open(admission(user, id, { write: true }));
      const doc = key(care.documents, f.document, 'the document');
      if (!d.documents_needed.includes(doc)) throw new Refused('That document is not on the list for this admission.');
      const file = opt(f.file_id);
      if (file && !one("SELECT 1 FROM files WHERE id = ? AND client_id = ? AND status = 'present'", file, w.client_id)) throw new Refused('Choose a file from this person\'s folder.');
      if (!missing(w).includes(doc)) throw new Refused('That document is already in.');
      return inTx(user, (tx) => b.recordCheck(tx, user, { kind: 'admission_document', client_id: w.client_id, work_item_id: w.id, evidence_file_id: file, details: { document: doc, ...(opt(f.note) ? { note: opt(f.note) } : {}) } })).result;
    },
    documentNotNeeded(user, id, f) {
      const { w, d } = office(user, id);
      const doc = key(care.documents, f.document, 'the document');
      if (!d.documents_needed.includes(doc)) throw new Refused('That document is not on the list.');
      if (care.documents[doc].before_moving_in) throw new Refused(`${care.documents[doc].title} is always needed.`);
      inTx(user, (tx) => saveDetails(tx, w, { ...d, documents_needed: d.documents_needed.filter((x) => x !== doc), not_needed: { ...d.not_needed, [doc]: need(f.reason, 'Why it is not needed') } }));
    },

    // ---------- the pack and the agreement ----------
    preparePack(user, id, f) {
      const { w, r, d } = office(user, id);
      needChange(user, 'agreements');
      if (decision(w)?.result !== 'pass') throw new Refused('A nurse has not recorded that the home can meet the need.');
      const fee = money(need(f.weekly_fee, 'The weekly fee'), 'The weekly fee');
      if (!fee) throw new Refused('The weekly fee cannot be nothing.');
      const start = dateOf(need(f.start_date, 'The start date'), 'The start date', { future: true });
      const who = signers(r).find((x) => x.person_id === opt(f.signer_person_id));
      if (!who) throw new Refused('Choose who signs: the resident, or an attorney or deputy for property and money.');
      if (who.no) throw new Refused(who.no);
      const old = agreementOf(w);
      if (signedFor(old)) throw new Refused('The agreement is already signed.');
      if (old && one("SELECT 1 FROM signature_requests WHERE work_item_id = ? AND status = 'waiting'", old.id)) throw new Refused('The last agreement is still out for signing. Cancel that request first.');
      const fund = funding(f) ?? d.funding ?? 'Not known yet';
      const room = one('SELECT room FROM v_care_rooms WHERE room_asset_id = ?', d.room_asset_id ?? null)?.room ?? 'to be agreed';
      const common = { home, resident: r.full_name, date_of_birth: day(r.date_of_birth), today: day(localDate(clock())), staff: user.name, planned_for: day(start), room };
      const need_ = missing(w); const ready = readiness(w, r);
      const files = [
        ['agreement', 'Resident agreement', { ...common, stay_kind: d.stay_kind ?? 'permanent', start_date: day(start), weekly_fee: pounds(fee), funding: fund, nursing_contribution: d.nursing_contribution || f.nursing_contribution === 'on' ? 'Yes' : 'No', signer: who.name, signer_capacity: who.capacity }],
        ['consents', 'Consent form', { ...common, consents_md: `| Consent | Yes or no |\n| --- | --- |\n${Object.values(care.consents).map((x) => `| ${x} |  |`).join('\n')}` }],
        ['checklist', 'Checklist', { ...common, documents_md: list(Object.entries(care.documents).filter(([k]) => d.documents_needed.includes(k)).map(([k, x]) => `${x.title}: ${need_.includes(k) ? 'still to come' : 'in'}`)), todo_md: list([...ready.must, ...ready.should].filter((x) => !/^Still to come|agreement/.test(x))) }],
        ['welcome', 'Welcome letter', common],
      ].map(([t, title, fields]) => ({ t, title, doc: saveDocument(w.client_id, { folder: 'agreements', name: `${localDate(clock())}_${t}.html`, content: docs.fill(t, fields) }) }));
      return inTx(user, (tx) => {
        const ids = Object.fromEntries(files.map((x) => [x.t, x.doc.index(tx)]));
        let a = old;
        const det = { funding: fund, nursing_contribution: d.nursing_contribution || f.nursing_contribution === 'on' || undefined, start_date: start, admission_id: w.id };
        if (!a) {
          a = { id: newId('wki'), pipeline: 'agreements' };
          tx.insert('work_items', { id: a.id, client_id: w.client_id, org_unit_id: b.homeUnit().id, item_type: 'agreement', pipeline: 'agreements', stage: 'draft', title: `Agreement: ${r.full_name}`, value_minor: fee, assigned_to: user.id });
          tx.insert('work_item_team', { id: newId('wtm'), work_item_id: a.id, user_id: user.id, role: 'admissions lead', is_lead: 1, from_date: localDate(tx.ms) });
        }
        saveDetails(tx, a, det, { value_minor: fee, stage: 'signing' });
        const sig = b.requestSignature(tx, user, { client_id: w.client_id, work_item_id: a.id, file_id: ids.agreement, title: 'Resident agreement', signer_person_id: who.person_id, signer_capacity: who.capacity, method: 'paper' });
        saveDetails(tx, w, { ...d, funding: fund }, { value_minor: fee, due_at: iso(b.localTime(start, '11:00')) });
        b.taskDone(tx, user, w.client_id, 'Prepare the admission pack');
        return { agreement: a.id, signature: sig, files: ids };
      }).result;
    },

    // ---------- moving in: one step, all of it or none of it ----------
    moveIn(user, id, f) {
      const { w, r, d } = office(user, id);
      needChange(user, 'residents'); needChange(user, 'agreements');
      const ready = readiness(w, r);
      if (ready.must.length) throw new Refused(ready.must.join(' '));
      const without = opt(f.without_reason);
      if (ready.should.length && !without) throw new Refused(`${ready.should.join(' ')} To go ahead anyway, say why.`);
      const when = b.when(f, { back: 3 });
      const stay = ['permanent', 'respite', 'trial'].includes(f.stay_kind ?? d.stay_kind) ? f.stay_kind ?? d.stay_kind : 'permanent';
      const roomId = opt(f.room_asset_id) ?? d.room_asset_id;
      const named = opt(f.named_staff) ? one("SELECT u.id FROM users u WHERE u.id = ? AND u.status = 'active' AND u.role IN ('nurse', 'senior', 'manager')", f.named_staff)?.id : null;
      if (opt(f.named_staff) && !named) throw new Refused('Choose a nurse or senior carer as the named member of staff.');
      return inTx(user, (tx) => {
        const room = b.placeIn(tx, user, r, roomId, when, stay);
        tx.update('residents', r.id, { status: 'resident' }, { version: one('SELECT version FROM residents WHERE id = ?', r.id).version });
        tx.update('clients', r.client_id, { lifecycle_stage: 'active', ...(named ? { owner_user_id: named } : {}) }, { version: one('SELECT version FROM clients WHERE id = ?', r.client_id).version });
        const a = agreementOf(w);
        if (a && signedFor(a)) setStage(tx, a, 'in_force');
        saveDetails(tx, w, { ...d, room_asset_id: roomId, moved_in_without: without ? `${ready.should.join(' ')} Reason: ${without}` : undefined }, { stage: 'moved_in', outcome: 'won', closed_at: tx.at }, version(f.version));
        b.entry(tx, user, r, { kind: 'movement', at: when, text: `${r.preferred_name} moved into ${room.room}.`, data: { event: 'moved_in', to: room.room, stay_kind: stay } });
        b.taskDone(tx, user, r.client_id, 'Prepare the admission pack', 'Assess before moving in');
        b.recordCheck(tx, user, { kind: 'care_started', client_id: r.client_id, person_id: r.person_id, done_at: iso(when), details: { admission_id: w.id } });
        if (!a || !signedFor(a)) b.taskFor(tx, r.client_id, 'manager', `Get the agreement signed: ${r.full_name}`, 7);
        return r.id;
      }).result;
    },
    decline(user, id, f) {
      const { w, r } = office(user, id);
      const reason = need(f.reason, 'The reason');
      inTx(user, (tx) => {
        tx.update('work_items', w.id, { outcome: f.whose === 'home' ? 'cancelled' : 'lost', closed_at: tx.at, lost_reason: reason }, { version: version(f.version) });
        const a = agreementOf(w);
        if (a) tx.update('work_items', a.id, { outcome: 'cancelled', closed_at: tx.at, lost_reason: 'The admission did not go ahead' }, { version: a.version });
        for (const s of all("SELECT id, version FROM signature_requests WHERE client_id = ? AND status = 'waiting'", w.client_id)) tx.update('signature_requests', s.id, { status: 'cancelled', closed_at: tx.at, close_note: 'The admission did not go ahead' }, { version: s.version });
        tx.update('clients', r.client_id, { lifecycle_stage: 'churned' }, { version: one('SELECT version FROM clients WHERE id = ?', r.client_id).version });
        b.taskDone(tx, user, r.client_id, 'Prepare the admission pack', 'Assess before moving in', 'The home cannot meet the need');
        const before = one('SELECT 1 FROM stays WHERE resident_id = ?', r.id);
        if (before) tx.update('residents', r.id, { status: 'discharged' }, { version: one('SELECT version FROM residents WHERE id = ?', r.id).version });
        b.shareWith(tx, user, r, { nurses: before ? 'read' : 'none' });
      });
    },

    // ---------- agreements ----------
    agreement(user, id, { write = false } = {}) {
      needSee(user, 'agreements');
      const a = one("SELECT * FROM work_items WHERE id = ? AND pipeline = 'agreements'", id);
      if (!a) throw new NotFound();
      access.client(user, a.client_id, { write });
      const v = one('SELECT * FROM v_care_residents WHERE client_id = ?', a.client_id);
      return { a, r: { id: v.resident_id, ...v }, d: JSON.parse(a.details_json) };
    },
    // Signing, for an agreement: Paul's own functions, after the agreements right has been asked for.
    confirmSigned(user, sigId, f) {
      needChange(user, 'agreements');
      const s = access.signature(user, sigId, { write: true });
      b.actions.confirmSigned(user, sigId, f);
      const { d } = this.agreement(user, s.work_item_id);
      const w = d.admission_id && one("SELECT id, stage FROM work_items WHERE id = ? AND closed_at IS NULL", d.admission_id);
      if (w?.stage === 'pack' && user.mayChange('admissions')) this.advance(user, w.id, { stage: 'signed' });
    },
    closeSigning(user, sigId, f) { needChange(user, 'agreements'); b.actions.closeSignature(user, sigId, f); },
    sendToService(user, id, f) {
      needChange(user, 'agreements');
      const { a, r } = this.agreement(user, id, { write: true });
      if (a.closed_at || signedFor(a)) throw new Refused('This agreement is already signed or ended.');
      const who = signers(r).find((x) => x.person_id === opt(f.signer_person_id));
      if (!who) throw new Refused('Choose who signs.');
      if (who.no) throw new Refused(who.no);
      inTx(user, (tx) => {
        for (const s of all("SELECT id, version, method FROM signature_requests WHERE work_item_id = ? AND status = 'waiting'", a.id)) {
          if (s.method === 'service') throw new Refused('It is already with the signing service.');
          tx.update('signature_requests', s.id, { status: 'cancelled', closed_at: tx.at, close_note: 'Sent through the signing service instead' }, { version: s.version });
        }
        b.requestSignature(tx, user, { client_id: a.client_id, work_item_id: a.id, file_id: opt(f.file_id), title: 'Resident agreement', signer_person_id: who.person_id, signer_capacity: who.capacity, method: 'service' });
      });
    },
    // A new fee is a new agreement that replaces the old one when it is signed. The old one stays as it was.
    changeFee(user, id, f) {
      needChange(user, 'agreements');
      const { a, r, d } = this.agreement(user, id, { write: true });
      if (a.stage !== 'in_force') throw new Refused('Only an agreement in force can be changed.');
      if (one("SELECT 1 FROM work_items WHERE client_id = ? AND pipeline = 'agreements' AND closed_at IS NULL AND details_json ->> 'replaces_id' = ?", a.client_id, a.id)) throw new Refused('A change is already waiting to be signed.');
      const fee = money(need(f.weekly_fee, 'The new weekly fee'), 'The weekly fee');
      if (!fee || fee === a.value_minor) throw new Refused('Give a different weekly fee.');
      const start = dateOf(need(f.start_date, 'The day it starts'), 'The day it starts', { future: true });
      const reason = need(f.reason, 'The reason, as the family will read it');
      const who = signers(r).find((x) => x.person_id === opt(f.signer_person_id));
      if (!who) throw new Refused('Choose who signs.');
      if (who.no) throw new Refused(who.no);
      const doc = saveDocument(a.client_id, { folder: 'agreements', name: `${localDate(clock())}_fee-change.html`, content: docs.fill('fee-change', { home, resident: r.full_name, old_fee: pounds(a.value_minor), weekly_fee: pounds(fee), start_date: day(start), reason, signer: who.name, signer_capacity: who.capacity }) });
      return inTx(user, (tx) => {
        const n = { id: newId('wki'), pipeline: 'agreements' };
        tx.insert('work_items', { id: n.id, client_id: a.client_id, org_unit_id: b.homeUnit().id, item_type: 'agreement', pipeline: 'agreements', stage: 'signing', title: `Agreement: ${r.full_name}`, value_minor: fee, assigned_to: user.id });
        tx.insert('work_item_team', { id: newId('wtm'), work_item_id: n.id, user_id: user.id, role: 'finance', is_lead: 1, from_date: localDate(tx.ms) });
        saveDetails(tx, n, { funding: d.funding, nursing_contribution: d.nursing_contribution, start_date: start, replaces_id: a.id, reason });
        const sig = b.requestSignature(tx, user, { client_id: a.client_id, work_item_id: n.id, file_id: doc.index(tx), title: 'Change to the weekly fee', signer_person_id: who.person_id, signer_capacity: who.capacity, method: 'paper' });
        b.taskDone(tx, user, a.client_id, 'Look at the weekly fee');
        return { agreement: n.id, signature: sig };
      }).result;
    },
    startAgreement(user, id, f) {
      needChange(user, 'agreements');
      const { a, r, d } = this.agreement(user, id, { write: true });
      if (a.stage !== 'signing') throw new Refused('This agreement is not waiting to start.');
      if (!signedFor(a)) throw new Refused('It is not signed yet.');
      if (r.status !== 'resident' && r.status !== 'in_hospital') throw new Refused('It starts when the resident moves in.');
      inTx(user, (tx) => {
        const old = d.replaces_id && one('SELECT * FROM work_items WHERE id = ?', d.replaces_id);
        if (old && !old.closed_at) saveDetails(tx, old, { ...JSON.parse(old.details_json), end_date: d.start_date }, { stage: 'ended', outcome: 'resolved', closed_at: tx.at });
        tx.update('work_items', a.id, { stage: 'in_force' }, { version: version(f.version) });
        b.taskDone(tx, user, a.client_id, 'Get the agreement signed');
      });
    },
    endAgreement(user, id, f) {
      needChange(user, 'agreements');
      const { a, d } = this.agreement(user, id, { write: true });
      if (a.closed_at) throw new Refused('This agreement has already ended.');
      const end = dateOf(need(f.end_date, 'The last day'), 'The last day');
      inTx(user, (tx) => { saveDetails(tx, a, { ...d, end_date: end, reason: opt(f.reason) ?? d.reason }, { stage: 'ended', outcome: 'resolved', closed_at: tx.at }, version(f.version)); b.taskDone(tx, user, a.client_id, 'Close the agreement', 'Look at the weekly fee', 'Get the agreement signed'); });
    },
  };

  function admissionPerson(user, residentId) {
    const v = one('SELECT * FROM v_care_residents WHERE resident_id = ?', residentId);
    if (!v) throw new NotFound();
    access.client(user, v.client_id, { write: true });
    if (!['discharged', 'prospective'].includes(v.status) || one("SELECT 1 FROM work_items WHERE client_id = ? AND pipeline = 'admissions' AND closed_at IS NULL", v.client_id)) throw new Refused('That person is already here, or already has an admission.');
    return { id: v.resident_id, ...v };
  }
}

// Paul's general work screens and AI actions may not move, change, close or start these: each step has its own rules here.
export const guards = ({ Refused }) => {
  const no = (what) => (user, w) => { if (['admissions', 'agreements'].includes(typeof w === 'string' ? w : w.pipeline)) throw new Refused(`${what} on the ${(typeof w === 'string' ? w : w.pipeline) === 'admissions' ? 'Admissions' : 'Agreements'} page, which checks what each step needs.`); };
  return { moveStage: no('Move this'), closeWork: no('Close this'), changeWork: no('Change this'), createWork: (user, c, key) => no('Start this')(user, key) };
};

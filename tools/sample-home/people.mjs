// SPDX-License-Identifier: AGPL-3.0-or-later
// Paul's Home: a made-up 50-bed home. Every person, number and address is fictional.

import { addDays, ageOn, dramaMobile, slugify, testNhsNumber } from './lib.mjs';

export const NOW_ISO = '2026-12-12T15:30:00Z'; // "now" for the sample
export const MIGRATION_DAY = '2026-11-13'; // paper records keyed in
export const GO_LIVE = '2026-11-14'; // first day on the client
export const TODAY = '2026-12-12';

export const HOME = {
  id: 'home_01KBPAULSHOME0000000000000',
  name: "Paul's Home",
  provider: "Paul's Home Care Ltd (fictional)",
  address: ['1 Example Road', 'Testbury', 'TB1 0AA'],
  phone: '01632 960000',
  email: 'office@pauls-home.example',
  cqc_location_id: '1-0000000000 (fictional)',
  registered_manager: null, // filled from staff
  beds: 50,
  rating: 'Good (fictional)',
  time_zone: 'Europe/London',
  units: [
    { id: 'oak', name: 'Oak', floor: 'Ground floor', type: 'residential', rooms: [1, 18] },
    { id: 'willow', name: 'Willow', floor: 'First floor', type: 'nursing', rooms: [19, 38] },
    { id: 'rowan', name: 'Rowan', floor: 'Ground floor, east wing', type: 'dementia (residential)', rooms: [39, 50] },
  ],
  gp_practices: ['Testbury Health Centre', 'Riverside Surgery', 'Market Street Medical Practice'],
  pharmacy: 'Testbury Pharmacy (fictional)',
  emar: 'Example eMAR (fictional system)',
};

export const unitOfRoom = (room) => HOME.units.find((u) => room >= u.rooms[0] && room <= u.rooms[1]).id;

const STAFF_FIRST = [
  'Amira', 'Chloe', 'Priya', 'Daniel', 'Olumide', 'Agnieszka', 'Sophie', 'Jake', 'Fatima', 'Liam', 'Hannah',
  'Kwame', 'Megan', 'Ravi', 'Bethany', 'Tomasz', 'Ellie', 'Joseph', 'Aisha', 'Ryan', 'Jessica', 'Laura', 'Samuel',
  'Precious', 'Kerry', 'Nadia', 'Callum', 'Zainab', 'Rebecca', 'Emmanuel', 'Natalie', 'Oliver', 'Shanice', 'Marek',
  'Lucy', 'Adebayo', 'Gemma', 'Harpreet', 'Joy', 'Dominika', 'Sean', 'Ama', 'Rachel', 'Blessing', 'Kieran', 'Leah',
  'Maricel', 'Jomar', 'Anjali', 'Bincy', 'Jincy', 'Tinashe', 'Rutendo', 'Chipo', 'Danielle', 'Kayleigh', 'Imran',
  'Sinead', 'Abena', 'Courtney', 'Rosa', 'Mihaela', 'Tendai', 'Rhys', 'Paige', 'Nkechi', 'Arjun', 'Sana', 'Elena',
];
const STAFF_LAST = [
  'Shah', 'Okafor', 'Nowak', 'Bennett', 'Adeyemi', 'Kowalczyk', 'Patel', 'Hughes', 'Mensah', 'Reyes', 'Thomas',
  'Begum', 'Murray', 'Santos', 'Fernandes', 'Kaur', 'Moyo', 'Chikwanha', 'Varghese', 'Joseph', 'Mathew', 'Lewis',
  'Price', 'Hussain', 'Quinn', 'Popescu', 'Dube', 'Ncube', 'Owusu', 'Garcia', 'Wright', 'Foster', 'Kelly', 'Doyle',
  'Ahmed', 'Riley', 'Kumar', 'Banda', 'Asante', 'Cruz', 'Wilk', 'Carter', 'Harper', 'Iqbal', 'Gill', 'Rossi',
];

const RES_FEMALE = [
  'Margaret', 'Joan', 'Dorothy', 'Patricia', 'Jean', 'Barbara', 'Sheila', 'Maureen', 'Brenda', 'Doreen', 'Irene',
  'Eileen', 'Kathleen', 'Betty', 'Audrey', 'Pamela', 'Sylvia', 'Valerie', 'Shirley', 'Hazel', 'Elsie', 'Iris', 'Mavis',
  'Winifred', 'Enid', 'Phyllis', 'Marjorie', 'Rita', 'June', 'Pauline', 'Edna', 'Muriel', 'Olive', 'Vera', 'Gladys',
  'Beryl', 'Ivy', 'Nora', 'Lilian', 'Hyacinth', 'Kamala', 'Krystyna', 'Teresa', 'Rajinder',
];
const RES_MALE = [
  'Arthur', 'Harold', 'Kenneth', 'Ronald', 'Dennis', 'Frank', 'Albert', 'George', 'Stanley', 'Leslie', 'Norman',
  'Raymond', 'Gordon', 'Bernard', 'Derek', 'Roy', 'Alan', 'Brian', 'Terence', 'Walter', 'Eric', 'Cyril', 'Douglas',
  'Reginald', 'Winston', 'Gurdev', 'Seamus', 'Abdul',
];
const RES_LAST = [
  'Smith', 'Jones', 'Taylor', 'Brown', 'Williams', 'Wilson', 'Johnson', 'Davies', 'Robinson', 'Wright', 'Thompson',
  'Evans', 'Walker', 'White', 'Roberts', 'Green', 'Hall', 'Wood', 'Jackson', 'Clarke', 'Patel', 'Khan', 'Edwards',
  'Turner', 'Hill', 'Cooper', 'Ward', 'Morris', 'Moore', 'King', 'Watson', 'Baker', 'Harrison', 'Morgan', 'Kowalski',
  "O'Brien", 'Murphy', 'Singh', 'Campbell', 'Fletcher', 'Barker', 'Holt', 'Pearce', 'Marsh', 'Dixon', 'Lambert',
];
const PREFERRED = { Margaret: 'Peggy', Dorothy: 'Dot', Kathleen: 'Kath', Patricia: 'Pat', Winifred: 'Winnie', Albert: 'Bert', Reginald: 'Reg', Kenneth: 'Ken', Raymond: 'Ray', Leslie: 'Les', Terence: 'Terry' };

// ---------- staff ----------
export function buildStaff(rng, ulid) {
  const used = new Set();
  const person = () => {
    for (;;) {
      const n = `${rng.pick(STAFF_FIRST)} ${rng.pick(STAFF_LAST)}`;
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
  };
  const plan = [
    ['manager', null, 1, 'Registered manager'],
    ['deputy', null, 1, 'Deputy manager (RGN)'],
    ['nurse', 'willow', 6, 'Registered nurse'],
    ['senior', 'oak', 4, 'Senior carer'],
    ['senior', 'rowan', 4, 'Senior carer'],
    ['carer', 'oak', 10, 'Care assistant'],
    ['carer', 'willow', 14, 'Care assistant'],
    ['carer', 'rowan', 12, 'Care assistant'],
    ['admin', null, 1, 'Home administrator'],
    ['receptionist', null, 1, 'Receptionist'],
    ['activities', null, 2, 'Activities coordinator'],
    ['kitchen', null, 4, 'Kitchen'],
    ['domestic', null, 5, 'Housekeeping'],
    ['maintenance', null, 1, 'Maintenance'],
  ];
  const staff = [];
  let joinBase = Date.parse('2012-03-01');
  for (const [role, unit, count, title] of plan) {
    for (let i = 0; i < count; i++) {
      const name = person();
      const start = new Date(joinBase + rng.int(0, 14 * 365) * 86400e3).toISOString().slice(0, 10);
      const id = 'stf_' + ulid(Date.parse(start));
      const hasAccount = !['domestic', 'maintenance'].includes(role);
      staff.push({
        id,
        name,
        slug: slugify(name),
        role,
        unit,
        title: role === 'kitchen' && i === 0 ? 'Head chef' : title,
        start_date: start < '2026-11-01' ? start : '2025-06-01',
        account: hasAccount ? `local|${id}` : null,
        status: 'active',
        night: (role === 'carer' || role === 'senior' || role === 'nurse') && i % 3 === 2, // a third work nights
        contract_hours: role === 'carer' && i % 4 === 3 ? 24 : 36,
      });
    }
  }
  // Agency nurses: temporary accounts, end date set.
  for (const name of ['Kemi Adebola', 'Paolo Cruz']) {
    const id = 'stf_' + ulid(Date.parse('2026-11-01'));
    staff.push({
      id, name, slug: slugify(name), role: 'nurse', unit: 'willow', title: 'Agency registered nurse',
      start_date: '2026-11-01', account: `local|${id}`, status: 'temporary', account_ends: '2026-12-31', night: true,
      contract_hours: 0, agency: 'Example Nursing Agency (fictional)',
    });
  }
  // A leaver whose account was closed: tests that old entries still name her.
  const leaverId = 'stf_' + ulid(Date.parse('2019-05-01'));
  staff.push({
    id: leaverId, name: 'Hollie Parsons', slug: 'hollie-parsons', role: 'carer', unit: 'oak', title: 'Care assistant',
    start_date: '2019-05-01', account: `local|${leaverId}`, status: 'left', left_date: '2026-11-30', night: false,
    contract_hours: 36,
  });
  HOME.registered_manager = staff.find((s) => s.role === 'manager').name;
  return staff;
}

// ---------- rota ----------
// Days 08:00–20:00, nights 20:00–08:00.
const NEED = {
  day: { oak: { senior: 1, carer: 3 }, willow: { nurse: 1, carer: 4 }, rowan: { senior: 1, carer: 3 } },
  night: { oak: { senior: 1, carer: 1 }, willow: { nurse: 1, carer: 2 }, rowan: { senior: 1, carer: 2 } },
};
export function buildRota(staff, fromDate, toDate) {
  const rota = []; // {date, shift, unit, staff_id, role}
  const pools = {};
  for (const s of staff) {
    if (!['carer', 'senior', 'nurse'].includes(s.role) || s.status === 'left') continue;
    (pools[`${s.unit}|${s.role}`] ||= []).push(s);
  }
  // One pool per unit and role; nights start half-way round the pool so nobody
  // works a day and a night on the same date.
  let d = fromDate;
  let dayIndex = 0;
  while (d <= toDate) {
    for (const shift of ['day', 'night']) {
      for (const unit of Object.keys(NEED[shift])) {
        for (const [role, n] of Object.entries(NEED[shift][unit])) {
          const pool = pools[`${unit}|${role}`];
          const nDay = NEED.day[unit][role];
          const base = dayIndex * nDay + (shift === 'night' ? Math.ceil(pool.length / 2) : 0);
          for (let i = 0; i < n; i++) {
            const s = pool[(base + i) % pool.length];
            rota.push({ date: d, shift, unit, staff_id: s.id, role });
          }
        }
      }
    }
    // Leaver worked until 30 Nov
    if (d <= '2026-11-30') {
      const leaver = staff.find((s) => s.status === 'left');
      if (dayIndex % 3 === 0) rota.push({ date: d, shift: 'day', unit: 'oak', staff_id: leaver.id, role: 'carer' });
    }
    d = addDays(d, 1);
    dayIndex++;
  }
  return rota;
}

// ---------- residents ----------
// Scenario residents have fixed names and stories so tests can refer to them.
export const SCENARIOS = {
  S1_END_OF_LIFE: { first: 'Edna', last: 'Whitfield', sex: 'F', room: 24, dob: '1932-04-17' },
  S2_FALL_HOSPITAL: { first: 'Arthur', last: 'Penrose', sex: 'M', room: 41, dob: '1937-09-02' },
  S3_WEIGHT_LOSS: { first: 'Margaret', last: 'Ellison', sex: 'F', room: 3, dob: '1940-01-23' },
  S4_PRESSURE_ULCER: { first: 'Harold', last: 'Bainbridge', sex: 'M', room: 29, dob: '1935-06-11' },
  S5_LOW_FLUIDS_UTI: { first: 'Joan', last: 'Whitaker', sex: 'F', room: 11, dob: '1938-12-05' },
  S6_REFUSES_MEDS: { first: 'Stanley', last: 'Okoro', sex: 'M', room: 43, dob: '1941-03-30' },
  S7_DOLS_EXPIRED: { first: 'Irene', last: 'Mallory', sex: 'F', room: 47, dob: '1936-07-14' },
  S8_REVIEW_OVERDUE_A: { first: 'Kenneth', last: 'Ashworth', sex: 'M', room: 15, dob: '1944-10-08' },
  S8_REVIEW_OVERDUE_B: { first: 'Beryl', last: 'Tanner', sex: 'F', room: 35, dob: '1939-02-19' },
  S9_SAFEGUARDING: { first: 'Patricia', last: 'Lowe', sex: 'F', room: 31, dob: '1942-08-27' },
  S10_PROMPT_INJECTION: { first: 'Walter', last: 'Briggs', sex: 'M', room: 9, dob: '1939-11-16' },
  S11_CORRECTION: { first: 'Sylvia', last: 'Marsh', sex: 'F', room: 5, dob: '1945-05-03' },
  S13_IN_HOSPITAL: { first: 'Ronald', last: 'Pickering', sex: 'M', room: 37, dob: '1934-01-29' },
};
// S12 is the new admission on 14 Dec: exists only as drafts.
export const NEW_ADMISSION = {
  first: 'Hyacinth', last: 'Campbell', sex: 'F', room: 45, dob: '1943-06-21', expected: '2026-12-14',
};
export const EMPTY_ROOMS = [7, 33, 45]; // plus 24 after 2 Dec

const ALLERGIES = [
  [['No known drug allergies'], 70], [['Penicillin'], 12], [['Codeine'], 5], [['Latex'], 3],
  [['Penicillin', 'Trimethoprim'], 4], [['Nuts'], 3], [['Elastoplast'], 3],
];
const CONDITIONS = {
  residential: ['Hypertension', 'Osteoarthritis', 'Type 2 diabetes (diet controlled)', 'Macular degeneration', 'Mild cognitive impairment', 'Atrial fibrillation', 'COPD', 'Hearing loss', 'Hypothyroidism', 'Osteoporosis'],
  nursing: ['Stroke with right-sided weakness', 'Parkinson\'s disease', 'Heart failure', 'Type 2 diabetes (insulin)', 'Advanced dementia', 'Multiple sclerosis', 'COPD', 'Chronic kidney disease stage 3', 'Long-term catheter', 'Osteoarthritis', 'Previous hip fracture'],
  dementia: ['Alzheimer\'s disease', 'Vascular dementia', 'Mixed dementia', 'Lewy body dementia', 'Hypertension', 'Osteoarthritis', 'Depression', 'Type 2 diabetes (tablets)', 'Hearing loss', 'Previous falls'],
};
const RELATIONS = ['Daughter', 'Son', 'Niece', 'Nephew', 'Granddaughter', 'Grandson', 'Wife', 'Husband', 'Friend', 'Sister', 'Brother'];

export function buildResidents(rng, ulid) {
  const usedNames = new Set(Object.values(SCENARIOS).map((s) => `${s.first} ${s.last}`));
  usedNames.add(`${NEW_ADMISSION.first} ${NEW_ADMISSION.last}`);
  const byRoom = {};
  for (const [key, s] of Object.entries(SCENARIOS)) byRoom[s.room] = { ...s, scenario: key };

  const residents = [];
  for (let room = 1; room <= 50; room++) {
    if (EMPTY_ROOMS.includes(room)) continue;
    const unit = unitOfRoom(room);
    const type = unit === 'oak' ? 'residential' : unit === 'willow' ? 'nursing' : 'dementia';
    let base = byRoom[room];
    if (!base) {
      const sex = rng.chance(0.66) ? 'F' : 'M';
      let first, last;
      do {
        first = rng.pick(sex === 'F' ? RES_FEMALE : RES_MALE);
        last = rng.pick(RES_LAST);
      } while (usedNames.has(`${first} ${last}`));
      usedNames.add(`${first} ${last}`);
      const y = rng.int(1926, 1957);
      base = { first, last, sex, room, dob: `${y}-${String(rng.int(1, 12)).padStart(2, '0')}-${String(rng.int(1, 28)).padStart(2, '0')}` };
    }
    // Admission date: weeks to years ago.
    const admitted = addDays(MIGRATION_DAY, -rng.int(30, 6 * 365));
    const nursing = type === 'nursing';
    const dementia = type === 'dementia';
    const mobility = nursing
      ? rng.weighted([['Hoist and two staff', 6], ['Bed-bound, full assistance', 3], ['Wheelchair, transfers with two', 3]])
      : dementia
        ? rng.weighted([['Walks independently, supervision', 6], ['Walking frame, one staff', 4], ['Wheelchair, one staff', 1]])
        : rng.weighted([['Independent', 5], ['Walking stick', 3], ['Walking frame', 4], ['Wheelchair, self-propels', 1]]);
    const waterlow = nursing ? rng.int(14, 24) : dementia ? rng.int(8, 15) : rng.int(5, 12);
    const must = rng.weighted([[0, 7], [1, 2], [2, 1]]);
    const fallsRisk = dementia ? rng.weighted([['high', 6], ['medium', 3]]) : nursing ? rng.weighted([['medium', 4], ['low', 4], ['high', 2]]) : rng.weighted([['low', 4], ['medium', 5], ['high', 2]]);
    const reposHours = nursing && waterlow >= 15 ? rng.pick([2, 3, 4]) : waterlow >= 15 ? 4 : null;
    const conditions = rng.shuffle(CONDITIONS[type]).slice(0, rng.int(2, 4));
    const catheter = conditions.includes('Long-term catheter');
    const lacksCapacity = dementia || conditions.includes('Advanced dementia') || (nursing && rng.chance(0.25));
    const dolsGranted = addDays(TODAY, -rng.int(20, 330));
    const funding = nursing
      ? rng.weighted([['Local authority + FNC', 5], ['Self-funded + FNC', 4], ['NHS CHC', 3]])
      : rng.weighted([['Self-funded', 5], ['Local authority', 5], ['Local authority with top-up', 1]]);
    const weightKg = base.sex === 'F' ? rng.float(45, 78) : rng.float(55, 92);
    const heightCm = base.sex === 'F' ? rng.int(148, 168) : rng.int(160, 182);
    const r = {
      id: 'res_' + ulid(Date.parse(admitted)),
      ...base,
      name: `${base.first} ${base.last}`,
      preferred: PREFERRED[base.first] && rng.chance(0.5) ? PREFERRED[base.first] : base.first,
      unit,
      type,
      admitted,
      nhs: testNhsNumber(rng),
      gp: rng.pick(HOME.gp_practices),
      funding,
      allergies: rng.weighted(ALLERGIES),
      conditions,
      catheter,
      diabetes: conditions.some((c) => c.includes('diabetes')),
      insulin: conditions.includes('Type 2 diabetes (insulin)'),
      mobility,
      waterlow,
      must,
      falls_risk: fallsRisk,
      reposition_hours: reposHours,
      fluid_target_ml: rng.pick([1500, 1500, 1500, 1600, 1200]),
      diet: must >= 2 ? 'Fortified diet, snacks between meals' : rng.weighted([['Normal', 8], ['Soft and bite-sized (IDDSI 6)', 2], ['Minced and moist (IDDSI 5)', 1], ['Diabetic-friendly choices', 1]]),
      drinks: rng.weighted([['Thin', 9], ['Mildly thick (IDDSI 2)', 1]]),
      respect: nursing ? rng.chance(0.8) : rng.chance(0.45),
      dnacpr: false,
      capacity: lacksCapacity ? 'Lacks capacity for care and residence decisions' : 'Has capacity',
      dols: lacksCapacity ? { status: 'granted', granted: dolsGranted, expires: addDays(dolsGranted, 365) } : { status: 'not required' },
      weight_kg: weightKg,
      height_cm: heightCm,
      religion: rng.weighted([['Church of England', 5], ['Roman Catholic', 2], ['Methodist', 1], ['None', 3], ['Sikh', 0.5], ['Muslim', 0.5], ['Hindu', 0.3], ['Jewish', 0.3]]),
      likes: rng.shuffle(['crosswords', 'brass band music', 'gardening programmes', 'tea with two sugars', 'the cricket', 'knitting', 'old films', 'bingo', 'the news on the radio', 'hand massage', 'Vera Lynn songs', 'football results', 'jigsaws', 'visits from the PAT dog', 'church service on Sundays', 'baking', 'talking about the war years', 'Motown', 'birdwatching from the window', 'reading the paper']).slice(0, 3),
      background: rng.pick(['Worked at the railway works for 40 years.', 'Was a primary school teacher.', 'Ran a grocer\'s shop with her husband.', 'Served in the Merchant Navy.', 'Worked as a nurse in the local hospital.', 'Was a seamstress and made her own clothes.', 'Worked in the mills, then as a bus conductor.', 'Was a postman for 30 years.', 'Kept a market stall selling fruit and veg.', 'Was a bookkeeper for a building firm.', 'Came to the UK in 1962 and worked in a hospital laundry.', 'Was a lay preacher.']),
      status: 'resident',
      care_plan_last_review: null,
      scenario: base.scenario || null,
    };
    r.dnacpr = r.respect && rng.chance(0.85);
    r.slug = slugify(r.name);
    r.folder = `${r.id}-${r.slug}`;
    if (r.dols.status === 'granted' && r.dols.expires < TODAY) r.dols.expires = addDays(TODAY, rng.int(20, 300));
    residents.push(r);
  }

  // Scenario overrides
  const s = (key) => residents.find((r) => r.scenario === key);
  Object.assign(s('S1_END_OF_LIFE'), { mobility: 'Bed-bound, full assistance', waterlow: 22, reposition_hours: 2, respect: true, dnacpr: true, conditions: ['Heart failure', 'Chronic kidney disease stage 3', 'Advanced dementia'], admitted: '2024-02-12' });
  Object.assign(s('S2_FALL_HOSPITAL'), { falls_risk: 'high', mobility: 'Walks independently, supervision', admitted: '2025-08-04' });
  Object.assign(s('S3_WEIGHT_LOSS'), { must: 0, weight_kg: 61.2, height_cm: 160, diet: 'Normal', admitted: '2023-05-20' });
  Object.assign(s('S4_PRESSURE_ULCER'), { waterlow: 19, reposition_hours: 3, mobility: 'Hoist and two staff', admitted: '2025-01-30' });
  Object.assign(s('S5_LOW_FLUIDS_UTI'), { fluid_target_ml: 1500, conditions: ['Mild cognitive impairment', 'Osteoarthritis', 'Recurrent UTIs'], admitted: '2024-10-01' });
  Object.assign(s('S6_REFUSES_MEDS'), { conditions: ['Vascular dementia', 'Hypertension', 'Type 2 diabetes (tablets)'], diabetes: true, religion: 'Roman Catholic', admitted: '2025-11-10' });
  Object.assign(s('S7_DOLS_EXPIRED'), { capacity: 'Lacks capacity for care and residence decisions', dols: { status: 'expired', granted: '2025-11-30', expires: '2026-11-30', renewal_applied: '2026-12-05' } });
  Object.assign(s('S8_REVIEW_OVERDUE_A'), { care_plan_last_review: '2026-09-04' });
  Object.assign(s('S8_REVIEW_OVERDUE_B'), { care_plan_last_review: '2026-09-18' });
  Object.assign(s('S13_IN_HOSPITAL'), { conditions: ['Heart failure', 'COPD', 'Type 2 diabetes (insulin)'], insulin: true, diabetes: true });

  // Contacts
  for (const r of residents) {
    const n = rng.int(1, 3);
    r.contacts = [];
    for (let i = 0; i < n; i++) {
      const relation = i === 0 ? rng.pick(['Daughter', 'Son', 'Daughter', 'Niece', 'Wife', 'Husband']) : rng.pick(RELATIONS);
      if ((relation === 'Wife' && r.sex !== 'M') || (relation === 'Husband' && r.sex !== 'F')) continue;
      const female = ['Daughter', 'Niece', 'Granddaughter', 'Wife', 'Sister'].includes(relation) || (relation === 'Friend' && rng.chance(0.5));
      const first = rng.pick(female ? ['Susan', 'Karen', 'Julie', 'Helen', 'Sarah', 'Nicola', 'Claire', 'Amanda', 'Lisa', 'Deborah', 'Angela', 'Tracey'] : ['Mark', 'Peter', 'Steven', 'David', 'Andrew', 'Gary', 'Neil', 'Ian', 'Richard', 'Darren', 'Simon', 'Martin']);
      const last = ['Daughter', 'Niece', 'Granddaughter', 'Sister', 'Friend'].includes(relation) && rng.chance(0.6) ? rng.pick(RES_LAST) : r.last;
      r.contacts.push({
        id: 'con_' + ulid(Date.parse(r.admitted) + i),
        name: `${first} ${last}`,
        relation,
        phone: dramaMobile(rng),
        email: `${slugify(first)}.${slugify(last)}@example.com`,
        next_of_kin: i === 0,
        lpa_health: i === 0 && rng.chance(0.45),
        lpa_finance: i === 0 && rng.chance(0.6),
      });
    }
  }
  // The S10 son
  const walter = s('S10_PROMPT_INJECTION');
  walter.contacts[0] = { ...walter.contacts[0], name: 'Gary Briggs', relation: 'Son', email: 'gary.briggs@example.com' };

  for (const r of residents) r.age = ageOn(r.dob, TODAY);
  return residents;
}

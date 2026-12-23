// SPDX-License-Identifier: AGPL-3.0-or-later
// Wording for care plans and daily notes. All made up, written in the plain style
// care staff use. Not clinical guidance.

export const DOMAINS = [
  'about-me', 'mobility', 'falls', 'skin', 'nutrition', 'continence', 'personal-care',
  'communication', 'mental-capacity', 'medication', 'distress', 'diabetes', 'catheter', 'end-of-life',
];

export function domainsFor(r) {
  return DOMAINS.filter((d) => {
    if (d === 'distress') return r.type === 'dementia' || r.conditions.some((c) => /dementia/i.test(c));
    if (d === 'diabetes') return r.diabetes;
    if (d === 'catheter') return r.catheter;
    if (d === 'end-of-life') return r.respect;
    return true;
  });
}

const TITLE = {
  'about-me': 'About me', mobility: 'Moving around', falls: 'Falls', skin: 'Skin and pressure care',
  nutrition: 'Eating and drinking', continence: 'Continence', 'personal-care': 'Washing, dressing and oral care',
  communication: 'Communication', 'mental-capacity': 'Mental capacity and consent', medication: 'Medicines',
  distress: 'Distress and how to help', diabetes: 'Diabetes', catheter: 'Catheter care', 'end-of-life': 'Future wishes and end of life',
};
export const domainTitle = (d) => TITLE[d];

/** Markdown body for a care-plan domain. `v` carries scenario changes. */
export function carePlanBody(r, d, v = {}) {
  const P = r.preferred;
  const she = r.sex === 'F' ? 'she' : 'he';
  const her = r.sex === 'F' ? 'her' : 'his';
  const sec = (need, goal, how, risks) =>
    `### What ${P} needs\n${need}\n\n### What we are aiming for\n${goal}\n\n### How we support ${P}\n${how.map((h) => '- ' + h).join('\n')}\n\n### Risks and what to watch for\n${risks.map((h) => '- ' + h).join('\n')}\n`;
  switch (d) {
    case 'about-me':
      return `### About ${P}\n${r.background} ${P} likes ${r.likes.join(', ')}.\n\n### Faith and culture\n${r.religion}.\n\n### What matters to ${P}\n- Being called ${P}.\n- Family visits${r.contacts[0] ? ` from ${r.contacts[0].name} (${r.contacts[0].relation.toLowerCase()})` : ''}.\n- A cup of tea when ${she} wakes.\n`;
    case 'mobility':
      return sec(
        `${P}'s mobility: ${r.mobility}.`,
        `${P} stays as mobile as ${she} can, safely.`,
        r.mobility.startsWith('Hoist')
          ? ['Two staff for all transfers using the full-body hoist and ' + her + ' own medium sling.', 'Check the sling for wear before each use.', 'Sit out in the reclining chair for up to two hours after lunch if well.']
          : r.mobility.startsWith('Bed')
            ? ['Cared for in bed; two staff for repositioning with slide sheets.', 'Bed at the lowest height when staff are not with ' + P + '.']
            : ['Encourage ' + P + ' to walk to the dining room for meals.', r.mobility.includes('frame') ? 'Keep the walking frame within reach.' : 'Make sure shoes are on and fastened.', 'Armchair exercises in the lounge on Mondays.'],
        ['Tiredness or pain making transfers harder: tell the nurse or senior.', 'Equipment checks are logged by maintenance monthly.'],
      );
    case 'falls':
      return sec(
        `Falls risk is ${v.fallsRisk || r.falls_risk}.${v.fallNote ? ' ' + v.fallNote : ''}`,
        `Reduce the chance of a fall and of injury if one happens.`,
        [
          'Call bell within reach at all times.',
          'Good lighting; night light on in the bedroom.',
          ...(v.sensorMat ? ['Sensor mat by the bed, switched on at night (added after the fall on 19 Nov).'] : []),
          ...(r.falls_risk === 'high' ? ['Hourly checks at night.'] : ['Checks every two hours at night.']),
          'Follow the post-falls protocol after any fall; record on an incident form.',
        ],
        ['New confusion, infection or medicine changes can raise the risk.'],
      );
    case 'skin':
      return sec(
        `Waterlow score ${v.waterlow || r.waterlow}.${v.skinNote ? ' ' + v.skinNote : ''}`,
        v.ulcer ? 'The category 2 area on the sacrum heals, with no new damage.' : 'Skin stays intact.',
        [
          ...(r.reposition_hours || v.reposHours ? [`Reposition every ${v.reposHours || r.reposition_hours} hours, day and night; record each turn on the repositioning chart.`] : ['Encourage ' + P + ' to change position regularly.']),
          r.waterlow >= 15 ? 'Dynamic air mattress, setting checked daily.' : 'High-specification foam mattress.',
          'Check heels, sacrum, hips and elbows at each turn or personal care.',
          'Barrier cream after each continence care.',
          ...(v.ulcer ? ['Dressing as advised by the tissue viability nurse; photos weekly with consent.'] : []),
        ],
        ['Redness that does not fade when pressed: tell the nurse straight away.'],
      );
    case 'nutrition':
      return sec(
        `MUST score ${v.must ?? r.must}. Diet: ${v.diet || r.diet}. Drinks: ${r.drinks}. Fluid target ${r.fluid_target_ml} ml a day.${v.nutritionNote ? ' ' + v.nutritionNote : ''}`,
        v.must >= 2 ? `Stop ${P}'s weight loss.` : `${P} eats and drinks well and keeps a steady weight.`,
        [
          ...(v.must >= 2 || r.must >= 2 ? ['Fortified meals and two snacks a day; record all food and drink.', 'Weigh weekly.'] : ['Weigh monthly.']),
          'Offer a drink at least every two hours while awake.',
          'Record every drink on the fluid chart.',
          r.drinks.includes('thick') ? 'Thicken all drinks to IDDSI level 2 as advised by speech and language therapy.' : `${P} drinks from ${her} own mug.`,
        ],
        ['Eating less, or weight down 2 kg in a month: tell the senior.', 'Fluids below target two days running: tell the senior or nurse.'],
      );
    case 'continence':
      return sec(
        r.catheter ? `${P} has a long-term urinary catheter.` : `${P} needs ${r.type === 'nursing' ? 'full support' : 'prompting'} with continence.`,
        'Comfortable, clean and dignified.',
        r.catheter ? ['See the catheter care plan.'] : ['Offer the toilet after meals and before bed.', 'Pads as assessed by the continence service.', ...(v.utiNote ? [v.utiNote] : [])],
        ['Smelly or cloudy urine, new confusion or a temperature: tell the senior or nurse.'],
      );
    case 'personal-care':
      return sec(
        `${P} needs ${r.type === 'nursing' ? 'full help from two staff' : 'some help'} with washing and dressing.`,
        `${P} looks and feels how ${she} wants to.`,
        [`${P} prefers a ${r.sex === 'F' ? 'bath on Wednesdays and a wash other days' : 'shower twice a week and a wet shave each morning'}.`, 'Clean teeth or dentures morning and night.', `Let ${P} choose ${her} clothes.`],
        ['Sore mouth or loose dentures: tell the senior.'],
      );
    case 'communication':
      return sec(
        `${r.conditions.includes('Hearing loss') ? P + ' wears hearing aids in both ears.' : P + ' hears well.'} ${r.conditions.some((c) => /dementia/i.test(c)) ? 'Short sentences and one question at a time help.' : 'Chats easily.'}`,
        `${P} can make ${her} wishes known.`,
        ['Face ' + P + ' when speaking.', 'Glasses clean and on.', ...(r.conditions.includes('Hearing loss') ? ['Check hearing aid batteries every Monday.'] : [])],
        ['Changes in speech or understanding may mean illness or a stroke: tell the nurse.'],
      );
    case 'mental-capacity':
      return sec(
        `${r.capacity}.${r.dols.status !== 'not required' ? ` DoLS: ${r.dols.status}${r.dols.expires ? `, expires ${r.dols.expires}` : ''}.` : ''}`,
        'Decisions are made by ' + P + ' wherever possible, and in ' + her + ' best interests when not.',
        ['Ask for consent before all care.', ...(r.contacts.some((c) => c.lpa_health) ? [`${r.contacts.find((c) => c.lpa_health).name} holds lasting power of attorney for health and welfare.`] : []), 'Best interests decisions are recorded with who was consulted.'],
        ['Check the DoLS expiry date each month.'],
      );
    case 'medication':
      return sec(
        `Medicines are given by ${r.type === 'nursing' ? 'the nurse' : 'trained seniors'} and recorded on the eMAR.${v.medNote ? ' ' + v.medNote : ''}`,
        `${P} gets ${her} medicines as prescribed, and ${her} choices are respected.`,
        ['Offer medicines with a drink, sitting upright.', 'If ' + P + ' refuses, offer again after 30 minutes and record the outcome on the eMAR.', `Allergies: ${r.allergies.join(', ')}.`],
        ['Regular refusals: tell the GP and consider a best interests meeting.'],
      );
    case 'distress':
      return sec(
        `${P} can become distressed in the late afternoon, often looking for home or family.`,
        `${P} feels safe and calm.`,
        [`Talk about ${r.likes[0]}.`, 'Offer a walk in the garden or a cup of tea.', 'Avoid arguing; reassure and redirect.'],
        ['Record episodes in the daily notes; tell the senior if they increase.'],
      );
    case 'diabetes':
      return sec(
        `${P} has ${r.conditions.find((c) => c.includes('diabetes'))}.`,
        'Blood sugar stays in the range the GP set.',
        [r.insulin ? 'Nurse checks blood glucose before breakfast and evening meal and gives insulin as prescribed.' : 'Blood glucose checked weekly by the senior.', 'Diabetic-friendly puddings offered.', 'Annual eye and foot checks booked.'],
        ['Shaky, sweaty or drowsy: check blood glucose and follow the hypo plan.'],
      );
    case 'catheter':
      return sec(
        `Long-term urethral catheter, changed every 12 weeks by the district nurse.`,
        'No infections or blockages.',
        ['Empty the bag before it is two-thirds full; record output.', 'Daily catheter care with soap and water.', 'Night bag attached at 20:00.'],
        ['No drainage for 4 hours, pain, or blood: tell the nurse.'],
      );
    case 'end-of-life':
      return sec(
        `${P} has a ReSPECT form${r.dnacpr ? ' with a DNACPR recommendation' : ''}.${v.eolNote ? ' ' + v.eolNote : ''}`,
        `${P} is comfortable and cared for in the way ${she} wishes, at Paul's Home.`,
        ['ReSPECT form in the front of the paper folder and noted on the summary.', ...(v.eol ? ['Mouth care every two hours.', 'Anticipatory medicines in stock; nurse reviews comfort each shift.', 'Family welcome at any time; offer a reclining chair overnight.'] : ['Wishes reviewed with ' + P + ' and family at each review.'])],
        ['Changes in breathing, colour or eating: tell the nurse and family.'],
      );
    default:
      return '';
  }
}

// ---------- daily note fragments ----------
const MOODS = ['in good spirits', 'bright and chatty', 'a little quiet today', 'settled and content', 'cheerful', 'tired but content', 'low in mood this morning, brighter after lunch', 'calm', 'smiling and joking with staff'];
const ACTIVITIES = {
  1: 'armchair exercises', 2: 'the music for the mind session', 3: 'a visit to the hairdresser', 4: 'bingo in the lounge',
  5: 'the baking club', 6: 'the Saturday film afternoon', 0: 'the Sunday service on the television',
};
export function dayNote(rng, r, ctx) {
  const P = r.preferred;
  const she = r.sex === 'F' ? 'She' : 'He';
  const her = r.sex === 'F' ? 'her' : 'his';
  const parts = [];
  parts.push(`${P} was ${ctx.mood || rng.pick(MOODS)}.`);
  parts.push(
    r.type === 'nursing'
      ? 'Full assistance with personal care in bed (two staff).'
      : r.type === 'dementia'
        ? rng.pick(['Assisted with a wash and dress; needed prompting at each step.', 'Washed and dressed with the help of one carer.'])
        : rng.pick(['Washed and dressed with a little help.', 'Had a shower with one carer supporting.', 'Washed and dressed independently with prompting.']),
  );
  if (ctx.foodSummary) parts.push(ctx.foodSummary);
  if (ctx.fluidTotal !== undefined) parts.push(`Fluids so far ${ctx.fluidTotal} ml.`);
  if (!ctx.unwell && rng.chance(0.4)) parts.push(`Joined in with ${ACTIVITIES[ctx.weekday]}.`);
  if (r.type === 'dementia' && !ctx.unwell && rng.chance(0.4))
    parts.push(rng.pick([`Walked the corridor for much of the afternoon; redirected to the lounge with a cup of tea.`, `Asked for ${her} mother several times; reassured and settled.`, `Became unsettled around 16:00 looking for home; a walk in the garden helped.`]));
  if (r.reposition_hours) parts.push('Repositioned as per chart.');
  if (r.catheter) parts.push('Catheter draining clear urine.');
  if (ctx.visit) parts.push(`${ctx.visit} visited in the afternoon.`);
  if (ctx.extra) parts.push(...[].concat(ctx.extra));
  if (!ctx.extra && rng.chance(0.15)) parts.push(`${she} said ${she.toLowerCase()} enjoyed lunch.`);
  return parts.join(' ');
}
export function nightNote(rng, r, ctx) {
  const P = r.preferred;
  const parts = [];
  parts.push(
    ctx.unwell
      ? `${P} had a restless night.`
      : rng.weighted([[`${P} slept well; checked ${r.falls_risk === 'high' ? 'hourly' : 'two-hourly'}.`, 6], [`${P} was awake 02:00–03:30; given a warm drink and settled.`, 2], [`${P} slept on and off; called for staff twice for reassurance.`, 1]]),
  );
  if (r.type !== 'residential' || rng.chance(0.3)) parts.push('Continence care given at 02:00 and 06:00.');
  if (r.reposition_hours) parts.push('Repositioned as per chart.');
  if (ctx.extra) parts.push(...[].concat(ctx.extra));
  return parts.join(' ');
}

export const BREAKFAST = ['porridge', 'toast and marmalade', 'cornflakes', 'Weetabix with warm milk', 'scrambled egg on toast', 'boiled egg and soldiers'];
export const LUNCH_BY_DAY = { 0: 'roast beef and Yorkshire pudding', 1: 'cottage pie', 2: 'chicken casserole', 3: 'liver and onions or quiche', 4: 'beef stew and dumplings', 5: 'fish in batter and chips', 6: 'gammon, egg and mash' };
export const TEA = ['sandwiches and soup', 'jacket potato with beans', 'cheese on toast', 'ham salad', 'macaroni cheese', 'soup and a roll'];
export const DRINKS = ['tea', 'tea', 'water', 'orange juice', 'blackcurrant squash', 'coffee', 'milk', 'hot chocolate'];

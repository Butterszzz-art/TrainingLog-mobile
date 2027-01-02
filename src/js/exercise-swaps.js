/* Exercise swaps: which lifts can stand in for another, best match first.
 *
 * Ranks a curated catalogue by how closely each lift trains the same muscle
 * regions (regionalVolume.js credits), then by whether it is hardest at the
 * same point of the movement (stretched / middle / squeezed), and leaves out
 * lifts the person has no equipment for. Used by the log's Replace Exercise,
 * the program audits (program-audit-core.js) and the free audit page.
 *
 *   ExerciseSwaps.rank('Bench Press', { gear: 'home', limit: 6 })
 *     → [{ name, match (0–1), position, samePosition }]
 *
 * Fixed rules, no network. The equipment choice is kept on this device.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const api = factory(() => (node ? require('../../regionalVolume.js') : root.RegionalVolume));
  if (node) module.exports = api;
  if (root) root.ExerciseSwaps = api;
})(typeof window !== 'undefined' ? window : null, function (regional) {
  'use strict';

  const GEAR = [
    { id: 'gym', label: 'Full gym' },
    { id: 'home', label: 'Dumbbells', has: ['dumbbell', 'bar', 'band', 'body'] },
    { id: 'body', label: 'No weights', has: ['band', 'body'] },
  ];
  const GEAR_KEY = 'equipmentAccess';

  // What each lift needs. 'bar' = pull-up or dip bars; 'body' = nothing.
  const NEEDS = {
    barbell: ['Bench Press', 'Incline Barbell Bench Press', 'Decline Bench Press', 'Close-Grip Bench Press', 'Overhead Press',
      'Barbell Row', 'Back Squat', 'Front Squat', 'Romanian Deadlift', 'Deadlift', 'Good Morning', 'Barbell Hip Thrust', 'Barbell Curl',
      'Preacher Curl', 'Skull Crusher', 'Barbell Shrug', 'Reverse Curl'],
    machine: ['Machine Chest Press', 'Incline Machine Press', 'Pec Deck', 'Machine Shoulder Press', 'Reverse Pec Deck', 'Chest Supported Row',
      'Leg Press', 'Hack Squat', 'Leg Extension', 'Seated Leg Curl', 'Lying Leg Curl', 'Hip Thrust', 'Hip Abduction Machine', 'Hip Adduction Machine',
      'Standing Calf Raise', 'Leg Press Calf Raise', 'Seated Calf Raise', 'Back Extension'],
    cable: ['Cable Fly', 'Low to High Cable Fly', 'High to Low Cable Fly', 'Cable Lateral Raise', 'Face Pull', 'Lat Pulldown', 'Straight Arm Pulldown',
      'Seated Cable Row', 'Bayesian Curl', 'Cable Curl', 'Overhead Cable Triceps Extension', 'Triceps Pushdown', 'Cable Hip Abduction',
      'Cable Crunch', 'Pallof Press', 'Cable Woodchop'],
    dumbbell: ['Dumbbell Bench Press', 'Incline Dumbbell Press', 'Decline Dumbbell Press', 'Dumbbell Fly', 'Incline Dumbbell Fly', 'Dumbbell Shoulder Press',
      'Arnold Press', 'Dumbbell Lateral Raise', 'Dumbbell Reverse Fly', 'Dumbbell Pullover', 'Dumbbell Row', 'Dumbbell Curl', 'Incline Dumbbell Curl',
      'Concentration Curl', 'Hammer Curl', 'Dumbbell Overhead Triceps Extension', 'Dumbbell Skull Crusher', 'Goblet Squat', 'Bulgarian Split Squat',
      'Dumbbell Lunge', 'Dumbbell Romanian Deadlift', 'Dumbbell Hip Thrust', 'Dumbbell Seated Calf Raise', 'Dumbbell Shrug', 'Dumbbell Side Bend', 'Wrist Curl'],
    bar: ['Pull Up', 'Chin Up', 'Chest Dip', 'Inverted Row', 'Hanging Leg Raise'],
    band: ['Band Lateral Raise', 'Band Pull Apart', 'Band Lat Pulldown', 'Band Row', 'Band Curl', 'Band Hammer Curl', 'Band Overhead Triceps Extension',
      'Band Triceps Pushdown', 'Band Hip Abduction'],
    body: ['Push Up', 'Diamond Push Up', 'Pike Push Up', 'Split Squat', 'Sissy Squat', 'Reverse Nordic Curl', 'Nordic Curl', 'Single Leg Deadlift',
      'Glute Bridge', 'Single Leg Calf Raise', 'Bent Knee Calf Raise', 'Copenhagen Plank', 'Reverse Crunch', 'Side Plank'],
  };
  const CATALOGUE = Object.keys(NEEDS).flatMap(need => NEEDS[need].map(name => ({ name, need })));

  const key = v => String(v || '').trim().toLowerCase();
  const INDEX = new Map(CATALOGUE.map(x => [key(x.name), x]));

  // Where in the movement a lift is hardest. First match wins.
  const POSITIONS = [
    ['short', /leg extension|lying leg curl|hip thrust|glute bridge|pushdown|kickback|concentration|spider|face pull|pull apart|shrug|abduct|back extension|(dumbbell|band) (lateral raise|reverse fly)|inverted row/],
    ['stretch', /incline .*curl|bayesian|overhead .*(extension|triceps)|romanian|\brdl\b|stiff leg|good morning|single leg deadlift|seated leg curl|nordic|sissy|split squat|lunge|squat|leg press|hack|pullover|fly\b|flye|pec deck|dip|preacher|calf|bench press|chest press|(incline|decline) .*press|push up/],
  ];
  const POSITION_LABEL = { stretch: 'hardest in the stretch', mid: 'hardest mid-way', short: 'hardest in the squeeze' };

  function positionOf(name) {
    const n = key(name).replace(/-/g, ' ');
    const hit = POSITIONS.find(([, re]) => re.test(n));
    return hit ? hit[0] : 'mid';
  }

  /** Whether a catalogue lift can be done with this equipment. Unknown lifts pass only for a full gym. */
  function fits(name, gear) {
    const g = GEAR.find(x => x.id === gear);
    if (!g || !g.has) return true;
    const item = INDEX.get(key(name));
    return !!item && g.has.includes(item.need);
  }

  /** 1 = trains exactly the same regions as much, 0 = nothing in common. */
  function overlap(a, b) {
    let shared = 0;
    let all = 0;
    new Set([...Object.keys(a), ...Object.keys(b)]).forEach(id => {
      shared += Math.min(a[id] || 0, b[id] || 0);
      all += Math.max(a[id] || 0, b[id] || 0);
    });
    return all ? shared / all : 0;
  }

  function rank(name, opts) {
    const o = opts || {};
    const R = regional();
    const mine = R.getExerciseRegions(name, o.muscle).regions;
    if (!Object.keys(mine).length) return [];
    const lead = Object.keys(mine).filter(id => mine[id] === Math.max(...Object.values(mine)));
    const position = positionOf(name);
    // In a full gym, bands and bodyweight are the fallback, not the first pick.
    const light = x => (['band', 'body'].includes(x.need) ? 0.1 : 0);
    const full = !(GEAR.find(g => g.id === o.gear) || {}).has;
    const skip = new Set([key(name), ...(o.exclude || []).map(key)]);
    return CATALOGUE
      .filter(x => !skip.has(key(x.name)) && fits(x.name, o.gear))
      .map(x => {
        const theirs = R.getExerciseRegions(x.name).regions;
        const pos = positionOf(x.name);
        const match = overlap(mine, theirs);
        return { name: x.name, match, position: pos, samePosition: pos === position, score: match + (pos === position ? 0.15 : 0) - (full ? light(x) : 0), lead: lead.some(id => (theirs[id] || 0) >= 0.7) };
      })
      // It has to train what the lift is mainly for, not just share helpers.
      .filter(x => x.lead && x.match >= 0.4)
      .sort((a, b) => b.score - a.score)
      .slice(0, o.limit || 6)
      .map(({ name: n, match, position: p, samePosition }) => ({ name: n, match, position: p, samePosition }));
  }

  function getGear() {
    try { const g = localStorage.getItem(GEAR_KEY); return GEAR.some(x => x.id === g) ? g : 'gym'; } catch (_e) { return 'gym'; }
  }
  function setGear(id) {
    if (!GEAR.some(x => x.id === id)) return;
    try { localStorage.setItem(GEAR_KEY, id); } catch (_e) { /* private mode */ }
  }

  return { GEAR, CATALOGUE, POSITION_LABEL, rank, fits, positionOf, getGear, setGear };
});

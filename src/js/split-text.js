/* Split text: reads a training split someone typed or pasted into days and
 * exercises with set counts, for the free check page (split-check.html).
 *
 *   SplitText.parse('Push\nBench Press 4x8\n3 sets of dips')
 *     → { days: [{ name, exercises: [{ name, sets }] }], assumed: [names without a set count] }
 *
 * Takes the ways people write it: "Bench 4x8", "4 x 8-10 Bench", "Bench: 4
 * sets of 8", "Bench 3x8, Row 3x8" on one line, bullets, numbering, and
 * weights, RIR or rest after the sets. A line without a set count is a day
 * name if it reads like one ("Upper A", "Day 2: Legs"), else an exercise
 * counted as 3 sets. Warm-up lines are left out.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const api = factory();
  if (node) module.exports = api;
  if (root) root.SplitText = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEFAULT_SETS = 3;
  const MAX_DAYS = 14;
  const MAX_ROWS = 200;
  const MAX_CHARS = 20000;

  const DAY_WORDS = new Set(('day days workout session week push pull leg legs lower upper body full fullbody torso limbs arm arms chest back shoulder shoulders delts glutes glute quads quad '
    + 'hams hamstrings hamstring calves abs core biceps triceps posterior anterior chain heavy light strength hypertrophy power volume focus '
    + 'monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun and a b c d e one two three four five six seven').split(' '));
  const REST = /^(rest|off|rest day|day off|cardio)\b/i;

  const SETS_REPS = /(\d{1,2})\s*[x×*]\s*\d{1,3}(?:\s*(?:-|–|to)\s*\d{1,3})?\+?(?:\s*reps?)?/i;
  const SETS_WORD = /(\d{1,2})(?:\s*-\s*\d{1,2})?\s*(?:hard |working |work )?sets?\b(?:\s*(?:of|x|×)?\s*\d{1,3}(?:\s*(?:-|–|to)\s*\d{1,3})?(?:\s*reps?)?)?/i;
  const SETS_AMRAP = /(\d{1,2})\s*[x×*]\s*(?:amrap|failure|max)\b/i;

  function words(text) {
    return text.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  }

  function isDayName(text) {
    const w = words(text);
    return w.length > 0 && w.every(x => DAY_WORDS.has(x));
  }

  function tidyName(text) {
    return text
      .replace(/\([^)]*\)/g, ' ')
      .replace(/@.*$/, ' ')
      .replace(/\b(?:rir|rpe)\s*\d.*$/i, ' ')
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|kgs|lb|lbs|%|s|sec|secs|min|mins)(?=\s|$).*$/i, ' ')
      .replace(/^[\s\-–—:,.;|/]+|[\s\-–—:,.;|/]+$/g, '')
      .replace(/^of\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  }

  function readRow(text) {
    const hit = text.match(SETS_REPS) || text.match(SETS_AMRAP) || text.match(SETS_WORD);
    if (!hit) return { name: tidyName(text), sets: null };
    // The name is on whichever side of the sets has one: "Bench 4x8 80kg", "4x8 Bench".
    const before = tidyName(text.slice(0, hit.index));
    const after = tidyName(text.slice(hit.index + hit[0].length));
    return { name: /[a-z]{2}/i.test(before) ? before : after, sets: Math.min(20, Math.max(1, Number(hit[1]))) };
  }

  const hasSets = t => SETS_REPS.test(t) || SETS_WORD.test(t) || SETS_AMRAP.test(t);

  function parse(input) {
    const days = [];
    const assumed = [];
    let day = null;
    let rows = 0;
    const open = name => { day = { name: name.slice(0, 40), exercises: [] }; days.push(day); };

    String(input || '').slice(0, MAX_CHARS).split(/\r?\n/).forEach(raw => {
      let line = raw.replace(/^[\s>#*•·●▪◦–—-]+/, '').replace(/^\d{1,2}[.)]\s+/, '').replace(/\*\*|__/g, '').replace(/\t+/g, ' ').trim();
      if (!line || REST.test(line) || /^warm.?up/i.test(line)) return;

      // "Day 1: Push" and "Push: Bench 3x8, Row 3x8"
      const colon = line.indexOf(':');
      if (colon > 0 && isDayName(line.slice(0, colon))) {
        const rest = line.slice(colon + 1).trim();
        if (REST.test(rest)) return;
        if (!rest || (!hasSets(rest) && isDayName(rest))) { open(line.replace(/:\s*$/, '')); return; }
        open(line.slice(0, colon).trim());
        line = rest;
      } else if (!hasSets(line) && (isDayName(line) || /^day\s*\d+\b/i.test(line) || /:$/.test(line))) {
        open(line.replace(/:\s*$/, ''));
        return;
      }

      const parts = line.split(/\s*(?:[,;+]|\s\/\s)\s*(?=[^,;+]*[a-z]{3})/i);
      const several = parts.length > 1 && parts.filter(hasSets).length > 1;
      (several ? parts : [line]).forEach(part => {
        const row = readRow(part);
        if (!/[a-z]{2}/i.test(row.name) || rows >= MAX_ROWS) return;
        if (!day) open('Day 1');
        if (row.sets === null) assumed.push(row.name);
        day.exercises.push({ name: row.name, sets: row.sets === null ? DEFAULT_SETS : row.sets });
        rows += 1;
      });
    });

    return { days: days.filter(d => d.exercises.length).slice(0, MAX_DAYS), assumed };
  }

  return { parse, DEFAULT_SETS };
});

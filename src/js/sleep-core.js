/* =============================================================
   SLEEP — core (pure, tested: tests/sleepCore.test.js)
   What the Sleep tab's log form fills in for you:
   - usualTimes: your usual bedtime and wake time, from recent nights
   - recentNights: the last week, with which nights are logged
   - streak: nights logged in a row
   A night is stored under the day you woke up (local YYYY-MM-DD).
   ============================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SleepCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const DAY_MINS = 24 * 60;
  const DEFAULT_TIMES = { bedtime: '22:30', wakeTime: '06:30' };
  const USUAL_NIGHTS = 14;    // how far back "usual" looks, in logged nights
  const MIN_SAME_KIND = 3;    // weekend/weekday nights needed to use only those

  function dateKey(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function toDate(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(key, n) {
    const d = toDate(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  }

  function toMins(time) {
    const m = /^(\d{1,2}):(\d{2})/.exec(time || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  function toTime(mins) {
    const m = ((Math.round(mins) % DAY_MINS) + DAY_MINS) % DAY_MINS;
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }

  // Moves a time, wrapping past midnight.
  function shiftTime(time, delta) {
    const mins = toMins(time);
    return mins == null ? time : toTime(mins + delta);
  }

  function durationHours(bedtime, wakeTime) {
    let mins = toMins(wakeTime) - toMins(bedtime);
    if (mins <= 0) mins += DAY_MINS;
    return mins / 60;
  }

  function median(nums) {
    const s = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // Median time to the nearest 5 minutes. Bedtimes are counted from noon,
  // so 23:30 and 00:30 average to midnight and not to midday.
  function usualTime(times, origin) {
    const offsets = times.map(t => (toMins(t) - origin + DAY_MINS) % DAY_MINS);
    return toTime(Math.round(median(offsets) / 5) * 5 + origin);
  }

  const isWeekend = key => [0, 6].includes(toDate(key).getDay());

  // Bedtime and wake time to start the form with for `date`. Weekend
  // mornings use weekend nights (and weekdays weekday ones) once there are
  // enough of them.
  function usualTimes(log, date) {
    const nights = (Array.isArray(log) ? log : [])
      .filter(e => e && e.date && e.date !== date && toMins(e.bedtime) != null && toMins(e.wakeTime) != null)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, USUAL_NIGHTS);
    if (!nights.length) return { ...DEFAULT_TIMES };
    const same = nights.filter(e => isWeekend(e.date) === isWeekend(date));
    const use = same.length >= MIN_SAME_KIND ? same : nights;
    return {
      bedtime: usualTime(use.map(e => e.bedtime), 12 * 60),
      wakeTime: usualTime(use.map(e => e.wakeTime), 0),
    };
  }

  // The last `days` nights, oldest first: [{ date, logged }]
  function recentNights(log, today, days = 7) {
    const have = new Set((log || []).map(e => e && e.date));
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = addDays(today, -i);
      out.push({ date, logged: have.has(date) });
    }
    return out;
  }

  // Nights in a row up to today. A night not logged yet today doesn't
  // break the streak.
  function streak(log, today) {
    const have = new Set((log || []).map(e => e && e.date));
    let date = have.has(today) ? today : addDays(today, -1);
    let n = 0;
    while (have.has(date)) { n++; date = addDays(date, -1); }
    return n;
  }

  return { DEFAULT_TIMES, dateKey, addDays, shiftTime, durationHours, usualTimes, recentNights, streak };
});

const Core = require('../src/js/sleep-core');

const night = (date, bedtime, wakeTime) => ({ date, bedtime, wakeTime });

describe('usualTimes', () => {
  test('starts from the defaults with nothing logged', () => {
    expect(Core.usualTimes([], '2026-12-22')).toEqual({ bedtime: '22:30', wakeTime: '06:30' });
    expect(Core.usualTimes(null, '2026-12-22')).toEqual({ bedtime: '22:30', wakeTime: '06:30' });
  });

  test('handles bedtimes either side of midnight', () => {
    const log = [night('2026-12-21', '23:30', '07:00'), night('2026-12-18', '00:30', '07:20')];
    expect(Core.usualTimes(log, '2026-12-22')).toEqual({ bedtime: '00:00', wakeTime: '07:10' });
  });

  test('one late night does not move it', () => {
    const log = [night('2026-12-21', '03:00', '11:00'), night('2026-12-18', '22:45', '06:45'), night('2026-12-17', '22:45', '06:45')];
    expect(Core.usualTimes(log, '2026-12-22')).toEqual({ bedtime: '22:45', wakeTime: '06:45' });
  });

  test('weekend mornings use weekend nights once there are three', () => {
    const weekdays = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map(d => night(d, '22:00', '06:00'));
    const weekends = ['2026-12-12', '2026-12-13', '2026-12-19'].map(d => night(d, '00:30', '09:00'));
    expect(Core.usualTimes([...weekdays, ...weekends], '2026-12-20')).toEqual({ bedtime: '00:30', wakeTime: '09:00' });
    expect(Core.usualTimes([...weekdays, ...weekends], '2026-12-21')).toEqual({ bedtime: '22:00', wakeTime: '06:00' });
    expect(Core.usualTimes([...weekdays, ...weekends.slice(0, 2)], '2026-12-20').wakeTime).toBe('06:00');
  });

  test('ignores the night being filled in and entries without times', () => {
    const log = [night('2026-12-22', '04:00', '12:00'), { date: '2026-12-21', duration: 7 }, night('2026-12-20', '23:00', '07:00')];
    expect(Core.usualTimes(log, '2026-12-22')).toEqual({ bedtime: '23:00', wakeTime: '07:00' });
  });
});

test('shiftTime wraps past midnight', () => {
  expect(Core.shiftTime('23:50', 15)).toBe('00:05');
  expect(Core.shiftTime('00:05', -15)).toBe('23:50');
  expect(Core.shiftTime('', 15)).toBe('');
});

test('durationHours crosses midnight', () => {
  expect(Core.durationHours('22:30', '06:30')).toBe(8);
  expect(Core.durationHours('01:00', '08:15')).toBe(7.25);
});

test('recentNights marks the missed ones', () => {
  const nights = Core.recentNights([{ date: '2026-12-31' }], '2027-01-01', 3);
  expect(nights).toEqual([
    { date: '2026-12-30', logged: false },
    { date: '2026-12-31', logged: true },
    { date: '2027-01-01', logged: false },
  ]);
});

test('streak is not broken by a night not logged yet today', () => {
  const log = [{ date: '2026-12-21' }, { date: '2026-12-20' }, { date: '2026-12-18' }];
  expect(Core.streak(log, '2026-12-22')).toBe(2);
  expect(Core.streak([{ date: '2026-12-22' }, ...log], '2026-12-22')).toBe(3);
  expect(Core.streak(log, '2026-12-23')).toBe(0);
});

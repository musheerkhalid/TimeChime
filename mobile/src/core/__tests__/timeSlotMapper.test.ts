import {
  formatClockDisplay,
  formatDurationCompact,
  formatNextOccurrenceLabel,
  formatTimeOfDay,
  nearestQuarterSlot,
  toCanonicalSlotKey,
  toSlotKey,
} from '../timeSlotMapper';

describe('timeSlotMapper', () => {
  test('toSlotKey pads hours and minutes', () => {
    expect(toSlotKey(9, 0)).toBe('0900');
    expect(toSlotKey(0, 15)).toBe('0015');
    expect(toSlotKey(23, 45)).toBe('2345');
  });

  test('toCanonicalSlotKey folds 12h slots for English voices and preserves 24h for Hindi voices', () => {
    expect(toCanonicalSlotKey('af_heart', 9, 0)).toBe('0900');
    expect(toCanonicalSlotKey('af_heart', 12, 30)).toBe('0030');
    expect(toCanonicalSlotKey('bm_george', 15, 0)).toBe('0300');
    expect(toCanonicalSlotKey('am_eric', 23, 45)).toBe('1145');

    expect(toCanonicalSlotKey('hf_alpha', 9, 0)).toBe('0900');
    expect(toCanonicalSlotKey('hf_alpha', 12, 30)).toBe('1230');
    expect(toCanonicalSlotKey('hm_omega', 15, 0)).toBe('1500');
    expect(toCanonicalSlotKey('hm_omega', 23, 45)).toBe('2345');
  });

  test('nearestQuarterSlot snaps wall-clock times to nearest 15-minute boundary', () => {
    expect(nearestQuarterSlot(new Date(2026, 0, 1, 9, 7, 0))).toEqual({ hour: 9, minute: 0 });
    expect(nearestQuarterSlot(new Date(2026, 0, 1, 9, 8, 0))).toEqual({ hour: 9, minute: 15 });
    expect(nearestQuarterSlot(new Date(2026, 0, 1, 23, 55, 0))).toEqual({ hour: 0, minute: 0 });
  });

  test('formatTimeOfDay and formatClockDisplay support 12h and 24h formats', () => {
    expect(formatTimeOfDay({ hour: 0, minute: 15 }, '12h')).toBe('12:15 AM');
    expect(formatTimeOfDay({ hour: 15, minute: 30 }, '12h')).toBe('03:30 PM');
    expect(formatTimeOfDay({ hour: 15, minute: 30 }, '24h')).toBe('15:30');

    const dt = new Date(2026, 0, 1, 14, 5, 9);
    expect(formatClockDisplay(dt, '12h', true)).toBe('02:05:09 PM');
    expect(formatClockDisplay(dt, '24h', false)).toBe('14:05');
  });

  test('formatDurationCompact formats minutes, hours, and days cleanly', () => {
    expect(formatDurationCompact(0)).toBe('1 min');
    expect(formatDurationCompact(15 * 60_000)).toBe('15 min');
    expect(formatDurationCompact(60 * 60_000)).toBe('1h');
    expect(formatDurationCompact(135 * 60_000)).toBe('2h 15m');
    expect(formatDurationCompact(24 * 60 * 60_000)).toBe('1d');
    expect(formatDurationCompact((34 * 60 + 21) * 60_000)).toBe('1d 10h');
  });

  test('formatNextOccurrenceLabel formats same-day, tomorrow, and multi-day occurrences', () => {
    // Saturday, Dec 5, 2026 at 22:39:00
    const saturdayNight = new Date(2026, 11, 5, 22, 39, 0);

    // Same day (Saturday 22:45)
    expect(
      formatNextOccurrenceLabel(new Date(2026, 11, 5, 22, 45, 0), saturdayNight, '12h')
    ).toBe('10:45 PM (in 6 min)');

    // Tomorrow (Sunday 09:00)
    expect(
      formatNextOccurrenceLabel(new Date(2026, 11, 6, 9, 0, 0), saturdayNight, '12h')
    ).toBe('Tomorrow, 09:00 AM (in 10h 21m)');

    // Multi-day (Monday 09:00) in 12h and 24h, plus without countdown
    const mondayMorning = new Date(2026, 11, 7, 9, 0, 0);
    expect(formatNextOccurrenceLabel(mondayMorning, saturdayNight, '12h')).toBe(
      'Mon, 09:00 AM (in 1d 10h)'
    );
    expect(formatNextOccurrenceLabel(mondayMorning, saturdayNight, '24h')).toBe(
      'Mon, 09:00 (in 1d 10h)'
    );
    expect(
      formatNextOccurrenceLabel(mondayMorning, saturdayNight, '12h', {
        includeCountdown: false,
      })
    ).toBe('Mon, 09:00 AM');
  });
});

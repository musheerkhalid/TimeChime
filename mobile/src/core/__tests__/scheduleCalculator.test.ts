import {
  calculateNextOccurrence,
  calculateUpcomingOccurrences,
  evaluateSchedule,
  isInActiveWindow,
} from '../scheduleCalculator';
import {
  DEFAULT_SETTINGS,
  type ActiveWindowRule,
  type DayOfWeek,
  type TimeChimeSettings,
} from '../types';

const WEEKDAYS = new Set<DayOfWeek>([1, 2, 3, 4, 5]); // Mon-Fri

function makeSettings(overrides: Partial<TimeChimeSettings> = {}): TimeChimeSettings {
  return {
    ...DEFAULT_SETTINGS,
    activeWindow: { ...DEFAULT_SETTINGS.activeWindow },
    activeDays: [...DEFAULT_SETTINGS.activeDays],
    ...overrides,
  };
}

describe('scheduleCalculator', () => {
  test('isInActiveWindow enforces inclusive start and exclusive end for daytime windows', () => {
    const window: ActiveWindowRule = {
      start: { hour: 9, minute: 0 },
      end: { hour: 17, minute: 0 },
      allDay: false,
    };

    // Monday 2026-11-02
    expect(isInActiveWindow(new Date(2026, 10, 2, 9, 0, 0), window, WEEKDAYS)).toBe(true);
    expect(isInActiveWindow(new Date(2026, 10, 2, 16, 59, 59), window, WEEKDAYS)).toBe(true);
    expect(isInActiveWindow(new Date(2026, 10, 2, 17, 0, 0), window, WEEKDAYS)).toBe(false);
    expect(isInActiveWindow(new Date(2026, 10, 2, 8, 59, 59), window, WEEKDAYS)).toBe(false);
    // Saturday 2026-11-07
    expect(isInActiveWindow(new Date(2026, 10, 7, 10, 0, 0), window, WEEKDAYS)).toBe(false);
  });

  test('isInActiveWindow anchors overnight windows to the starting weekday', () => {
    const window: ActiveWindowRule = {
      start: { hour: 22, minute: 0 },
      end: { hour: 4, minute: 0 },
      allDay: false,
    };

    // Friday 2026-11-06 22:30 -> active
    expect(isInActiveWindow(new Date(2026, 10, 6, 22, 30, 0), window, WEEKDAYS)).toBe(true);
    // Saturday 2026-11-07 02:15 -> anchored to Friday -> active even though Saturday is off
    expect(isInActiveWindow(new Date(2026, 10, 7, 2, 15, 0), window, WEEKDAYS)).toBe(true);
    // Saturday 2026-11-07 04:00 -> exclusive end -> inactive
    expect(isInActiveWindow(new Date(2026, 10, 7, 4, 0, 0), window, WEEKDAYS)).toBe(false);
    // Sunday 2026-11-08 02:00 -> anchored to Saturday (disabled) -> inactive
    expect(isInActiveWindow(new Date(2026, 10, 8, 2, 0, 0), window, WEEKDAYS)).toBe(false);
  });

  test('isInActiveWindow supports 24-hour allDay windows per active day', () => {
    const window: ActiveWindowRule = {
      start: { hour: 9, minute: 0 },
      end: { hour: 18, minute: 0 },
      allDay: true,
    };

    expect(isInActiveWindow(new Date(2026, 10, 2, 0, 0, 0), window, WEEKDAYS)).toBe(true);
    expect(isInActiveWindow(new Date(2026, 10, 2, 23, 59, 0), window, WEEKDAYS)).toBe(true);
    expect(isInActiveWindow(new Date(2026, 10, 7, 12, 0, 0), window, WEEKDAYS)).toBe(false);
  });

  test('calculateNextOccurrence aligns to 15, 30, and 60 minute wall-clock boundaries', () => {
    const window: ActiveWindowRule = {
      start: { hour: 9, minute: 0 },
      end: { hour: 17, minute: 0 },
      allDay: false,
    };
    const current = new Date(2026, 10, 2, 9, 7, 23, 250);

    const next15 = calculateNextOccurrence(current, 15, window, WEEKDAYS);
    expect(next15?.getHours()).toBe(9);
    expect(next15?.getMinutes()).toBe(15);
    expect(next15?.getSeconds()).toBe(0);
    expect(next15?.getMilliseconds()).toBe(0);

    const next30 = calculateNextOccurrence(current, 30, window, WEEKDAYS);
    expect(next30?.getHours()).toBe(9);
    expect(next30?.getMinutes()).toBe(30);

    const next60 = calculateNextOccurrence(current, 60, window, WEEKDAYS);
    expect(next60?.getHours()).toBe(10);
    expect(next60?.getMinutes()).toBe(0);
  });

  test('calculateNextOccurrence advances past exact boundary and crosses weekend', () => {
    const window: ActiveWindowRule = {
      start: { hour: 9, minute: 0 },
      end: { hour: 17, minute: 0 },
      allDay: false,
    };

    // Exactly on 09:15:00.000 -> next is 09:30:00
    const onBoundary = new Date(2026, 10, 2, 9, 15, 0, 0);
    const next = calculateNextOccurrence(onBoundary, 15, window, WEEKDAYS);
    expect(next?.getHours()).toBe(9);
    expect(next?.getMinutes()).toBe(30);

    // Friday 16:50 -> next weekday slot is Monday 09:00
    const fridayEnd = new Date(2026, 10, 6, 16, 50, 0, 0);
    const mondayStart = calculateNextOccurrence(fridayEnd, 15, window, WEEKDAYS);
    expect(mondayStart?.getDay()).toBe(1);
    expect(mondayStart?.getDate()).toBe(9);
    expect(mondayStart?.getHours()).toBe(9);
    expect(mondayStart?.getMinutes()).toBe(0);
  });

  test('evaluateSchedule respects 20-second tolerance and duplicate suppression', () => {
    const settings = makeSettings({
      activeWindow: {
        start: { hour: 9, minute: 0 },
        end: { hour: 17, minute: 0 },
        allDay: false,
      },
    });

    const within = new Date(2026, 10, 2, 10, 15, 5, 0);
    const resWithin = evaluateSchedule(within, settings, null);
    expect(resWithin.shouldTriggerNow).toBe(true);
    expect(resWithin.statusDescription).toBe('Triggering announcement');

    // Same slot already announced
    const slotBoundaryMs = new Date(2026, 10, 2, 10, 15, 0, 0).getTime();
    const resDuplicate = evaluateSchedule(within, settings, slotBoundaryMs);
    expect(resDuplicate.shouldTriggerNow).toBe(false);
    expect(resDuplicate.statusDescription).toBe('Slot already announced');

    // Past 20s tolerance
    const late = new Date(2026, 10, 2, 10, 15, 25, 0);
    const resLate = evaluateSchedule(late, settings, null);
    expect(resLate.shouldTriggerNow).toBe(false);
    expect(resLate.statusDescription).toBe('Awaiting next boundary');
  });

  test('evaluateSchedule suppresses triggers when disabled or paused', () => {
    const t = new Date(2026, 10, 2, 10, 0, 2, 0);

    const disabledRes = evaluateSchedule(t, makeSettings({ enabled: false }), null);
    expect(disabledRes.shouldTriggerNow).toBe(false);
    expect(disabledRes.nextOccurrence).toBeNull();
    expect(disabledRes.statusDescription).toBe('Disabled');

    const pausedRes = evaluateSchedule(t, makeSettings({ paused: true }), null);
    expect(pausedRes.shouldTriggerNow).toBe(false);
    expect(pausedRes.nextOccurrence).toBeNull();
    expect(pausedRes.statusDescription).toBe('Paused');
  });

  test('calculateUpcomingOccurrences returns strictly increasing valid occurrences up to count', () => {
    const settings = makeSettings({
      frequencyMinutes: 30,
      activeWindow: {
        start: { hour: 9, minute: 0 },
        end: { hour: 18, minute: 0 },
        allDay: false,
      },
    });

    const now = new Date(2026, 10, 2, 8, 50, 0, 0);
    const upcoming = calculateUpcomingOccurrences(now, settings, 48);

    expect(upcoming).toHaveLength(48);
    expect(upcoming[0].getHours()).toBe(9);
    expect(upcoming[0].getMinutes()).toBe(0);

    for (let i = 1; i < upcoming.length; i++) {
      expect(upcoming[i].getTime()).toBeGreaterThan(upcoming[i - 1].getTime());
    }

    expect(calculateUpcomingOccurrences(now, makeSettings({ paused: true }), 48)).toHaveLength(0);
    expect(calculateUpcomingOccurrences(now, makeSettings({ activeDays: [] }), 48)).toHaveLength(0);
  });
});

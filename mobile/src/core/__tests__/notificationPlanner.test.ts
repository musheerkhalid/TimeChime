import {
  collectUniqueCanonicalSlots,
  MAX_OS_NOTIFICATION_SLOTS,
  planNotificationSchedule,
} from '../scheduleCalculator';
import { DEFAULT_SETTINGS, type DayOfWeek, type TimeChimeSettings } from '../types';

const ALL_DAYS: DayOfWeek[] = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS: DayOfWeek[] = [1, 2, 3, 4, 5];

function makeSettings(overrides: Partial<TimeChimeSettings> = {}): TimeChimeSettings {
  return {
    ...DEFAULT_SETTINGS,
    activeWindow: { ...DEFAULT_SETTINGS.activeWindow },
    activeDays: [...DEFAULT_SETTINGS.activeDays],
    ...overrides,
  };
}

describe('notificationPlanner', () => {
  test('consolidates 7-day schedules into daily repeating triggers', () => {
    const now = new Date(2026, 10, 2, 8, 0, 0);
    // All 7 days, all-day, hourly => 24 slots/day * 7 days consolidated to 24 daily triggers
    const settings = makeSettings({
      frequencyMinutes: 60,
      activeWindow: { start: { hour: 0, minute: 0 }, end: { hour: 0, minute: 0 }, allDay: true },
      activeDays: ALL_DAYS,
    });

    const plan = planNotificationSchedule(now, settings);
    expect(plan.mode).toBe('repeating');
    expect(plan.totalRepeatingNeeded).toBe(24);
    expect(plan.triggers).toHaveLength(24);
    expect(plan.triggers.every((t) => t.kind === 'daily')).toBe(true);
  });

  test('uses weekly triggers when only selected weekdays are active', () => {
    const now = new Date(2026, 10, 2, 8, 0, 0);
    // Mon-Fri, 09:00..18:00 (9 hours), hourly => 9 slots * 5 days = 45 weekly triggers <= 60
    const settings = makeSettings({
      frequencyMinutes: 60,
      activeWindow: { start: { hour: 9, minute: 0 }, end: { hour: 18, minute: 0 }, allDay: false },
      activeDays: WEEKDAYS,
    });

    const plan = planNotificationSchedule(now, settings);
    expect(plan.mode).toBe('repeating');
    expect(plan.totalRepeatingNeeded).toBe(45);
    expect(plan.triggers).toHaveLength(45);
    expect(plan.triggers.every((t) => t.kind === 'weekly')).toBe(true);
  });

  test('preserves overnight start-day anchoring in weekly repeating triggers', () => {
    const now = new Date(2026, 10, 6, 20, 0, 0);
    // Only Friday (5) enabled, 22:00 -> 02:00, hourly => Fri 22:00, Fri 23:00, Sat (6) 00:00, Sat (6) 01:00
    const settings = makeSettings({
      frequencyMinutes: 60,
      activeWindow: { start: { hour: 22, minute: 0 }, end: { hour: 2, minute: 0 }, allDay: false },
      activeDays: [5],
    });

    const plan = planNotificationSchedule(now, settings);
    expect(plan.mode).toBe('repeating');
    expect(plan.totalRepeatingNeeded).toBe(4);
    expect(plan.triggers).toEqual([
      { kind: 'weekly', weekday: 6, hour: 0, minute: 0 },
      { kind: 'weekly', weekday: 6, hour: 1, minute: 0 },
      { kind: 'weekly', weekday: 5, hour: 22, minute: 0 },
      { kind: 'weekly', weekday: 5, hour: 23, minute: 0 },
    ]);
  });

  test('respects exact 60-trigger boundary: <= 60 repeating, 61+ rolling', () => {
    const now = new Date(2026, 10, 2, 8, 0, 0);

    // 15 hours (08:00..23:00) * 4 days (Mon-Thu) = 60 triggers -> repeating
    const exactly60 = makeSettings({
      frequencyMinutes: 60,
      activeWindow: { start: { hour: 8, minute: 0 }, end: { hour: 23, minute: 0 }, allDay: false },
      activeDays: [1, 2, 3, 4],
    });
    const plan60 = planNotificationSchedule(now, exactly60, MAX_OS_NOTIFICATION_SLOTS);
    expect(plan60.mode).toBe('repeating');
    expect(plan60.totalRepeatingNeeded).toBe(60);

    // 15 hours * 5 days (Mon-Fri) = 75 triggers -> rolling (60 one-shot occurrences)
    const over60 = makeSettings({
      frequencyMinutes: 60,
      activeWindow: { start: { hour: 8, minute: 0 }, end: { hour: 23, minute: 0 }, allDay: false },
      activeDays: WEEKDAYS,
    });
    const planOver = planNotificationSchedule(now, over60, MAX_OS_NOTIFICATION_SLOTS);
    expect(planOver.mode).toBe('rolling');
    expect(planOver.totalRepeatingNeeded).toBe(75);
    expect(planOver.occurrences).toHaveLength(60);

    // Mon-Fri 09:00..18:00 every 15 min => 36 * 5 = 180 -> rolling
    const quarterHourly = makeSettings({
      frequencyMinutes: 15,
      activeWindow: { start: { hour: 9, minute: 0 }, end: { hour: 18, minute: 0 }, allDay: false },
      activeDays: WEEKDAYS,
    });
    const planQuarter = planNotificationSchedule(now, quarterHourly, MAX_OS_NOTIFICATION_SLOTS);
    expect(planQuarter.mode).toBe('rolling');
    expect(planQuarter.totalRepeatingNeeded).toBe(180);
    expect(planQuarter.occurrences).toHaveLength(60);
  });

  test('returns disabled or paused when inactive', () => {
    const now = new Date(2026, 10, 2, 8, 0, 0);
    expect(planNotificationSchedule(now, makeSettings({ enabled: false })).mode).toBe('disabled');
    expect(planNotificationSchedule(now, makeSettings({ paused: true })).mode).toBe('paused');
    expect(planNotificationSchedule(now, makeSettings({ activeDays: [] })).mode).toBe('disabled');
  });

  test('collectUniqueCanonicalSlots folds English 12h slots and keeps Hindi 24h slots', () => {
    // 09:00..18:00 hourly => 9..17 => English folds 13..17 to 01..05
    const engSlots = collectUniqueCanonicalSlots(
      makeSettings({
        selectedVoiceId: 'af_heart',
        frequencyMinutes: 60,
        activeWindow: { start: { hour: 9, minute: 0 }, end: { hour: 18, minute: 0 }, allDay: false },
      })
    );
    expect(engSlots).toEqual(['0000', '0100', '0200', '0300', '0400', '0500', '0900', '1000', '1100']);

    const hiSlots = collectUniqueCanonicalSlots(
      makeSettings({
        selectedVoiceId: 'hf_alpha',
        frequencyMinutes: 60,
        activeWindow: { start: { hour: 9, minute: 0 }, end: { hour: 18, minute: 0 }, allDay: false },
      })
    );
    expect(hiSlots).toEqual(['0900', '1000', '1100', '1200', '1300', '1400', '1500', '1600', '1700']);
  });
});

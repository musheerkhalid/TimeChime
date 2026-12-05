import { toCanonicalSlotKey } from './timeSlotMapper';
import type {
  ActiveWindowRule,
  DayOfWeek,
  ScheduleEvaluation,
  TimeChimeSettings,
  TimeOfDay,
} from './types';

export const DEFAULT_DELAY_TOLERANCE_SECONDS = 20;
export const MAX_OS_NOTIFICATION_SLOTS = 60;

export type RepeatingTriggerSpec =
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekly'; weekday: DayOfWeek; hour: number; minute: number };

export type NotificationPlan =
  | {
      mode: 'disabled' | 'paused';
      triggers: [];
      occurrences: [];
      totalRepeatingNeeded: 0;
    }
  | {
      mode: 'repeating';
      triggers: RepeatingTriggerSpec[];
      occurrences: [];
      totalRepeatingNeeded: number;
    }
  | {
      mode: 'rolling';
      triggers: [];
      occurrences: Date[];
      totalRepeatingNeeded: number;
    };

function toSecondsOfDay(time: TimeOfDay): number {
  return time.hour * 3600 + time.minute * 60;
}

function dateSecondsOfDay(date: Date): number {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

/**
 * Pure function determining if a given wall-clock instant is within the active scheduling window.
 * Supports daytime windows, all-day windows, and overnight windows spanning midnight.
 * Overnight windows use start-day anchoring (e.g. Friday 22:00 to 04:00 is active until 03:59 Saturday if Friday is enabled).
 */
export function isInActiveWindow(
  instant: Date,
  window: ActiveWindowRule,
  activeDays: ReadonlySet<DayOfWeek>
): boolean {
  const currentDay = instant.getDay() as DayOfWeek;

  if (window.allDay) {
    return activeDays.has(currentDay);
  }

  const startSec = toSecondsOfDay(window.start);
  const endSec = toSecondsOfDay(window.end);
  const currentSec = dateSecondsOfDay(instant);

  if (startSec < endSec) {
    // Standard daytime window [start, end)
    return currentSec >= startSec && currentSec < endSec && activeDays.has(currentDay);
  }

  if (startSec > endSec) {
    // Overnight window spanning midnight (e.g. 22:00 to 06:00)
    if (currentSec >= startSec) {
      return activeDays.has(currentDay);
    }
    if (currentSec < endSec) {
      const previousDay = ((currentDay + 6) % 7) as DayOfWeek;
      return activeDays.has(previousDay);
    }
    return false;
  }

  // start == end when allDay is false -> empty window
  return false;
}

/**
 * Computes the next scheduled boundary alignment (e.g. :00, :15, :30, :45) that falls within an active window.
 * Searches forward up to 8 days across weekdays and window boundaries.
 */
export function calculateNextOccurrence(
  currentWallClock: Date,
  intervalMinutes: number,
  window: ActiveWindowRule,
  activeDays: ReadonlySet<DayOfWeek>
): Date | null {
  if (intervalMinutes <= 0 || activeDays.size === 0) {
    return null;
  }

  const totalSeconds = currentWallClock.getMinutes() * 60 + currentWallClock.getSeconds();
  const intervalSec = intervalMinutes * 60;
  const remainderSec = totalSeconds % intervalSec;

  const candidate = new Date(currentWallClock.getTime());
  if (
    remainderSec === 0 &&
    currentWallClock.getSeconds() === 0 &&
    currentWallClock.getMilliseconds() === 0
  ) {
    candidate.setMinutes(candidate.getMinutes() + intervalMinutes, 0, 0);
  } else {
    const addSec = intervalSec - remainderSec;
    candidate.setSeconds(candidate.getSeconds() + addSec, 0);
  }

  const searchLimitMs = currentWallClock.getTime() + 8 * 24 * 60 * 60 * 1000;
  while (candidate.getTime() <= searchLimitMs) {
    if (isInActiveWindow(candidate, window, activeDays)) {
      return new Date(candidate.getTime());
    }
    candidate.setMinutes(candidate.getMinutes() + intervalMinutes, 0, 0);
  }

  return null;
}

/**
 * Computes up to `count` upcoming scheduled chimes for local OS notification scheduling.
 */
export function calculateUpcomingOccurrences(
  currentWallClock: Date,
  settings: TimeChimeSettings,
  count: number = 48
): Date[] {
  if (!settings.enabled || settings.paused || settings.frequencyMinutes <= 0 || count <= 0) {
    return [];
  }

  const activeDays = new Set<DayOfWeek>(settings.activeDays);
  if (activeDays.size === 0) {
    return [];
  }

  const results: Date[] = [];
  let cursor = new Date(currentWallClock.getTime());

  for (let i = 0; i < count; i++) {
    const next = calculateNextOccurrence(
      cursor,
      settings.frequencyMinutes,
      settings.activeWindow,
      activeDays
    );
    if (!next) {
      break;
    }
    results.push(next);
    cursor = next;
  }

  return results;
}

/**
 * Plans whether the active schedule fits inside `maxSlots` repeating OS notification triggers
 * (e.g. iOS 64-notification limit -> <= 60 triggers run indefinitely without reopening the app),
 * or whether it must fall back to a rolling queue of `maxSlots` one-shot triggers.
 * Supports daily consolidation when all 7 weekdays share a slot and overnight start-day anchoring.
 */
export function planNotificationSchedule(
  now: Date,
  settings: TimeChimeSettings,
  maxSlots: number = MAX_OS_NOTIFICATION_SLOTS
): NotificationPlan {
  if (!settings.enabled) {
    return { mode: 'disabled', triggers: [], occurrences: [], totalRepeatingNeeded: 0 };
  }
  if (settings.paused) {
    return { mode: 'paused', triggers: [], occurrences: [], totalRepeatingNeeded: 0 };
  }

  const activeDays = new Set<DayOfWeek>(settings.activeDays);
  if (activeDays.size === 0 || settings.frequencyMinutes <= 0) {
    return { mode: 'disabled', triggers: [], occurrences: [], totalRepeatingNeeded: 0 };
  }

  const triggers: RepeatingTriggerSpec[] = [];

  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += settings.frequencyMinutes) {
      const activeForSlot: DayOfWeek[] = [];

      // Nov 1, 2026 is Sunday (0), so Nov (1 + d) has getDay() === d
      for (let d = 0; d < 7; d++) {
        const refDate = new Date(2026, 10, 1 + d, h, m, 0, 0);
        if (isInActiveWindow(refDate, settings.activeWindow, activeDays)) {
          activeForSlot.push(d as DayOfWeek);
        }
      }

      if (activeForSlot.length === 7) {
        triggers.push({ kind: 'daily', hour: h, minute: m });
      } else {
        for (const weekday of activeForSlot) {
          triggers.push({ kind: 'weekly', weekday, hour: h, minute: m });
        }
      }
    }
  }

  const totalRepeatingNeeded = triggers.length;
  if (totalRepeatingNeeded === 0) {
    return { mode: 'disabled', triggers: [], occurrences: [], totalRepeatingNeeded: 0 };
  }

  if (totalRepeatingNeeded <= maxSlots) {
    return {
      mode: 'repeating',
      triggers,
      occurrences: [],
      totalRepeatingNeeded,
    };
  }

  return {
    mode: 'rolling',
    triggers: [],
    occurrences: calculateUpcomingOccurrences(now, settings, maxSlots),
    totalRepeatingNeeded,
  };
}

/**
 * Returns the sorted unique canonical voice clip slot keys (e.g. ['0900', '1000', ...])
 * required by the user's currently active schedule.
 */
export function collectUniqueCanonicalSlots(settings: TimeChimeSettings): string[] {
  const activeDays = new Set<DayOfWeek>(settings.activeDays);
  if (activeDays.size === 0 || settings.frequencyMinutes <= 0) {
    return [];
  }

  const slots = new Set<string>();
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += settings.frequencyMinutes) {
      let slotActive = false;
      for (let d = 0; d < 7; d++) {
        const refDate = new Date(2026, 10, 1 + d, h, m, 0, 0);
        if (isInActiveWindow(refDate, settings.activeWindow, activeDays)) {
          slotActive = true;
          break;
        }
      }
      if (slotActive) {
        slots.add(toCanonicalSlotKey(settings.selectedVoiceId, h, m));
      }
    }
  }

  return Array.from(slots).sort();
}

/**
 * Evaluates whether an announcement should be triggered right now at the given wall clock instant.
 * Respects the 20-second delay tolerance window and suppresses duplicates for the same slot.
 */
export function evaluateSchedule(
  currentWallClock: Date,
  settings: TimeChimeSettings,
  lastAnnouncedMs: number | null = null,
  delayToleranceSeconds: number = DEFAULT_DELAY_TOLERANCE_SECONDS
): ScheduleEvaluation {
  const minuteSec = currentWallClock.getMinutes() * 60 + currentWallClock.getSeconds();
  const intervalSec = settings.frequencyMinutes * 60;
  const secondsPastBoundary = minuteSec % intervalSec;

  const currentSlotBoundary = new Date(
    currentWallClock.getTime() - secondsPastBoundary * 1000 - currentWallClock.getMilliseconds()
  );

  if (!settings.enabled) {
    return {
      nextOccurrence: null,
      isCurrentlyInActiveWindow: false,
      shouldTriggerNow: false,
      currentSlotBoundary,
      statusDescription: 'Disabled',
    };
  }

  if (settings.paused) {
    return {
      nextOccurrence: null,
      isCurrentlyInActiveWindow: false,
      shouldTriggerNow: false,
      currentSlotBoundary,
      statusDescription: 'Paused',
    };
  }

  const activeDays = new Set<DayOfWeek>(settings.activeDays);
  const isActiveNow = isInActiveWindow(currentWallClock, settings.activeWindow, activeDays);

  let shouldTriggerNow = false;
  let statusDescription = isActiveNow ? 'Active' : 'Outside active window';

  if (isActiveNow) {
    const withinTolerance = secondsPastBoundary <= delayToleranceSeconds;
    const alreadyAnnounced =
      lastAnnouncedMs !== null &&
      Math.abs(currentSlotBoundary.getTime() - lastAnnouncedMs) / 1000 <
        settings.frequencyMinutes * 30;

    if (withinTolerance && !alreadyAnnounced) {
      shouldTriggerNow = true;
      statusDescription = 'Triggering announcement';
    } else if (!withinTolerance) {
      statusDescription = 'Awaiting next boundary';
    } else {
      statusDescription = 'Slot already announced';
    }
  }

  const nextOccurrence = calculateNextOccurrence(
    currentWallClock,
    settings.frequencyMinutes,
    settings.activeWindow,
    activeDays
  );

  return {
    nextOccurrence,
    isCurrentlyInActiveWindow: isActiveNow,
    shouldTriggerNow,
    currentSlotBoundary,
    statusDescription,
  };
}

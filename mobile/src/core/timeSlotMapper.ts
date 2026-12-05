import type { TimeFormat, TimeOfDay } from './types';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function toSlotKey(hour: number, minute: number): string {
  const normalizedHour = ((hour % 24) + 24) % 24;
  const normalizedMinute = ((minute % 60) + 60) % 60;
  return `${pad2(normalizedHour)}${pad2(normalizedMinute)}`;
}

/**
 * Returns the canonical clip slot key bundled in mobile/assets/voices:
 * - English voices reuse 48 unique 12-hour slots (0000..1145)
 * - Hindi voices keep all 96 24-hour slots (0000..2345) due to time-of-day phrasing
 */
export function toCanonicalSlotKey(voiceId: string, hour: number, minute: number): string {
  const isHindi = voiceId.toLowerCase().startsWith('h');
  const h = isHindi ? ((hour % 24) + 24) % 24 : ((hour % 12) + 12) % 12;
  return toSlotKey(h, minute);
}

/**
 * Snaps any wall-clock Date to the nearest 15-minute slot (:00, :15, :30, :45).
 */
export function nearestQuarterSlot(date: Date): TimeOfDay {
  const totalMinutes = date.getHours() * 60 + date.getMinutes() + Math.round(date.getSeconds() / 60);
  const snapped = Math.round(totalMinutes / 15) * 15;
  const wrapped = ((snapped % 1440) + 1440) % 1440;
  return {
    hour: Math.floor(wrapped / 60),
    minute: wrapped % 60,
  };
}

export function formatTimeOfDay(time: TimeOfDay, timeFormat: TimeFormat = '24h'): string {
  if (timeFormat === '12h') {
    const period = time.hour >= 12 ? 'PM' : 'AM';
    const hour12 = time.hour % 12 === 0 ? 12 : time.hour % 12;
    return `${pad2(hour12)}:${pad2(time.minute)} ${period}`;
  }
  return `${pad2(time.hour)}:${pad2(time.minute)}`;
}

export function formatClockDisplay(
  date: Date,
  timeFormat: TimeFormat = '12h',
  includeSeconds: boolean = true
): string {
  const hours = date.getHours();
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());

  if (timeFormat === '12h') {
    const period = hours >= 12 ? 'PM' : 'AM';
    const hour12 = pad2(hours % 12 === 0 ? 12 : hours % 12);
    return includeSeconds ? `${hour12}:${minutes}:${seconds} ${period}` : `${hour12}:${minutes} ${period}`;
  }

  const hour24 = pad2(hours);
  return includeSeconds ? `${hour24}:${minutes}:${seconds}` : `${hour24}:${minutes}`;
}

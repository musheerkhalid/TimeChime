import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_SETTINGS,
  type DayOfWeek,
  type FrequencyMinutes,
  type ThemeMode,
  type TimeChimeSettings,
  type TimeFormat,
  type TimeOfDay,
} from '../core/types';
import { VOICE_CATALOG } from '../core/voices';

const STORAGE_KEY = 'timechime_settings_v1';

const VALID_VOICE_IDS = new Set(VOICE_CATALOG.map((v) => v.id));

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizeTimeOfDay(raw: unknown, fallback: TimeOfDay): TimeOfDay {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Record<string, unknown>;
  return {
    hour: clampInt(obj.hour, 0, 23, fallback.hour),
    minute: clampInt(obj.minute, 0, 59, fallback.minute),
  };
}

function sanitizeActiveDays(raw: unknown, fallback: DayOfWeek[]): DayOfWeek[] {
  if (!Array.isArray(raw)) return [...fallback];
  const valid = new Set<DayOfWeek>();
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6) {
      valid.add(item as DayOfWeek);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

function sanitizeFrequency(raw: unknown, fallback: FrequencyMinutes): FrequencyMinutes {
  if (raw === 15 || raw === 30 || raw === 60) return raw;
  return fallback;
}

function sanitizeTheme(raw: unknown, fallback: ThemeMode): ThemeMode {
  if (raw === 'system' || raw === 'dark' || raw === 'light') return raw;
  return fallback;
}

function sanitizeTimeFormat(raw: unknown, fallback: TimeFormat): TimeFormat {
  if (raw === '12h' || raw === '24h') return raw;
  return fallback;
}

function sanitizeSettings(raw: unknown): TimeChimeSettings {
  if (!raw || typeof raw !== 'object') {
    return cloneDefaultSettings();
  }

  const obj = raw as Record<string, unknown>;
  const rawWindow =
    obj.activeWindow && typeof obj.activeWindow === 'object'
      ? (obj.activeWindow as Record<string, unknown>)
      : {};

  const voiceId =
    typeof obj.selectedVoiceId === 'string' && VALID_VOICE_IDS.has(obj.selectedVoiceId)
      ? obj.selectedVoiceId
      : DEFAULT_SETTINGS.selectedVoiceId;

  const speechRate =
    typeof obj.speechRate === 'number' && Number.isFinite(obj.speechRate)
      ? Math.round(Math.max(0.5, Math.min(2.0, obj.speechRate)) * 10) / 10
      : DEFAULT_SETTINGS.speechRate;

  return {
    schemaVersion: 1,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_SETTINGS.enabled,
    paused: typeof obj.paused === 'boolean' ? obj.paused : DEFAULT_SETTINGS.paused,
    frequencyMinutes: sanitizeFrequency(obj.frequencyMinutes, DEFAULT_SETTINGS.frequencyMinutes),
    activeWindow: {
      start: sanitizeTimeOfDay(rawWindow.start, DEFAULT_SETTINGS.activeWindow.start),
      end: sanitizeTimeOfDay(rawWindow.end, DEFAULT_SETTINGS.activeWindow.end),
      allDay:
        typeof rawWindow.allDay === 'boolean'
          ? rawWindow.allDay
          : DEFAULT_SETTINGS.activeWindow.allDay,
    },
    activeDays: sanitizeActiveDays(obj.activeDays, DEFAULT_SETTINGS.activeDays),
    selectedVoiceId: voiceId,
    timeFormat: sanitizeTimeFormat(obj.timeFormat, DEFAULT_SETTINGS.timeFormat),
    voiceVolumePercent: clampInt(
      obj.voiceVolumePercent,
      0,
      100,
      DEFAULT_SETTINGS.voiceVolumePercent
    ),
    speechRate,
    bellEnabled:
      typeof obj.bellEnabled === 'boolean' ? obj.bellEnabled : DEFAULT_SETTINGS.bellEnabled,
    notificationsEnabled:
      typeof obj.notificationsEnabled === 'boolean'
        ? obj.notificationsEnabled
        : DEFAULT_SETTINGS.notificationsEnabled,
    theme: sanitizeTheme(obj.theme, DEFAULT_SETTINGS.theme),
  };
}

export function cloneDefaultSettings(): TimeChimeSettings {
  return {
    ...DEFAULT_SETTINGS,
    activeWindow: {
      start: { ...DEFAULT_SETTINGS.activeWindow.start },
      end: { ...DEFAULT_SETTINGS.activeWindow.end },
      allDay: DEFAULT_SETTINGS.activeWindow.allDay,
    },
    activeDays: [...DEFAULT_SETTINGS.activeDays],
  };
}

export async function loadSettings(): Promise<TimeChimeSettings> {
  try {
    const json = await AsyncStorage.getItem(STORAGE_KEY);
    if (!json) {
      return cloneDefaultSettings();
    }
    const parsed: unknown = JSON.parse(json);
    return sanitizeSettings(parsed);
  } catch {
    return cloneDefaultSettings();
  }
}

export async function saveSettings(settings: TimeChimeSettings): Promise<void> {
  const sanitized = sanitizeSettings(settings);
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
}

export async function resetSettings(): Promise<TimeChimeSettings> {
  const defaults = cloneDefaultSettings();
  await saveSettings(defaults);
  return defaults;
}

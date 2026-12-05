export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday .. 6 = Saturday

export type FrequencyMinutes = 15 | 30 | 60;

export type ThemeMode = 'system' | 'dark' | 'light';

export type TimeFormat = '12h' | '24h';

export interface TimeOfDay {
  hour: number;   // 0..23
  minute: number; // 0..59
}

export interface ActiveWindowRule {
  start: TimeOfDay;
  end: TimeOfDay;
  allDay: boolean;
}

export interface TimeChimeSettings {
  schemaVersion: number;
  enabled: boolean;
  paused: boolean;
  frequencyMinutes: FrequencyMinutes;
  activeWindow: ActiveWindowRule;
  activeDays: DayOfWeek[];
  selectedVoiceId: string;
  timeFormat: TimeFormat;
  voiceVolumePercent: number; // 0..100
  speechRate: number;         // 0.5..2.0
  bellEnabled: boolean;
  notificationsEnabled: boolean;
  theme: ThemeMode;
}

export interface VoiceProfile {
  id: string;
  displayName: string;
  gender: 'Female' | 'Male';
  locale: 'en-US' | 'en-GB' | 'hi-IN';
  regionTag: 'US' | 'GB' | 'IN';
  accent: string;
  description: string;
  engine: string;
  licenseRecord: string;
  sampleText: string;
}

export interface ScheduleEvaluation {
  nextOccurrence: Date | null;
  isCurrentlyInActiveWindow: boolean;
  shouldTriggerNow: boolean;
  currentSlotBoundary: Date;
  statusDescription: string;
}

export const DEFAULT_SETTINGS: TimeChimeSettings = {
  schemaVersion: 1,
  enabled: true,
  paused: false,
  frequencyMinutes: 15,
  activeWindow: {
    start: { hour: 9, minute: 0 },
    end: { hour: 18, minute: 0 },
    allDay: false,
  },
  activeDays: [1, 2, 3, 4, 5],
  selectedVoiceId: 'af_heart',
  timeFormat: '12h',
  voiceVolumePercent: 80,
  speechRate: 1.0,
  bellEnabled: false,
  notificationsEnabled: true,
  theme: 'system',
};

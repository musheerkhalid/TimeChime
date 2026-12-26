import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { isAndroidAlarmAvailable } from '../../modules/time-chime-native';
import { TimePickerModal } from '../components/TimePickerModal';
import { formatAnnouncement } from '../core/announcementFormatter';
import { evaluateSchedule } from '../core/scheduleCalculator';
import {
  formatClockDisplay,
  formatNextOccurrenceLabel,
  formatTimeOfDay,
  nearestQuarterSlot,
  toCanonicalSlotKey,
} from '../core/timeSlotMapper';
import {
  DEFAULT_SETTINGS,
  type DayOfWeek,
  type FrequencyMinutes,
  type ThemeMode,
  type TimeChimeSettings,
  type TimeOfDay,
  type VoiceProfile,
} from '../core/types';
import { VOICE_CATALOG, getVoiceById, getVoiceLanguage } from '../core/voices';
import { playChime, playPreview, stopPlayback } from '../services/audioService';
import {
  configureForegroundNotificationHandler,
  getNotificationPermissionStatus,
  markForegroundChimePlayed,
  openBatteryOptimizationSettingsForAndroid,
  openExactAlarmPermissionSettings,
  requestNotificationPermissions,
  rescheduleBackgroundChimes,
  triggerAndroidTestAlarm,
  type NotificationScheduleSummary,
} from '../services/notificationScheduler';
import {
  cloneDefaultSettings,
  loadSettings,
  resetSettings,
  saveSettings,
} from '../services/settingsStorage';
import { useThemeColors } from '../theme/colors';

const FREQUENCIES: { value: FrequencyMinutes; label: string }[] = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '60 min' },
];

const WEEKDAYS: { day: DayOfWeek; short: string; full: string }[] = [
  { day: 1, short: 'M', full: 'Monday' },
  { day: 2, short: 'T', full: 'Tuesday' },
  { day: 3, short: 'W', full: 'Wednesday' },
  { day: 4, short: 'T', full: 'Thursday' },
  { day: 5, short: 'F', full: 'Friday' },
  { day: 6, short: 'S', full: 'Saturday' },
  { day: 0, short: 'S', full: 'Sunday' },
];

const GENDER_FILTERS = ['All', 'Female', 'Male'] as const;
const LOCALE_FILTERS = ['All', 'US', 'GB', 'IN'] as const;
const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: 'phone-portrait-outline' | 'moon-outline' | 'sunny-outline' }[] = [
  { mode: 'system', label: 'Auto', icon: 'phone-portrait-outline' },
  { mode: 'dark', label: 'Dark', icon: 'moon-outline' },
  { mode: 'light', label: 'Light', icon: 'sunny-outline' },
];

export function HomeScreen() {
  const [settings, setSettings] = useState<TimeChimeSettings>(() => cloneDefaultSettings());
  const [isLoaded, setIsLoaded] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const [searchQuery, setSearchQuery] = useState('');
  const [genderFilter, setGenderFilter] = useState<(typeof GENDER_FILTERS)[number]>('All');
  const [localeFilter, setLocaleFilter] = useState<(typeof LOCALE_FILTERS)[number]>('All');

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState('Loading settings...');
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [scheduleSummary, setScheduleSummary] = useState<NotificationScheduleSummary>({
    mode: 'disabled',
    scheduledCount: 0,
    permissionGranted: false,
    exactAlarmPermissionGranted: false,
    ignoringBatteryOptimizations: false,
    stagedFileCount: 0,
    nextScheduledAt: null,
    lastAlarmFiredMs: null,
    lastAlarmStatus: null,
    lastAlarmError: null,
    usingNativeAudioParity: false,
  });

  const [pickerTarget, setPickerTarget] = useState<'start' | 'end' | null>(null);
  const [isRefreshingSchedule, setIsRefreshingSchedule] = useState(false);

  const lastAnnouncedMsRef = useRef<number | null>(null);
  const settingsRef = useRef<TimeChimeSettings>(settings);
  const lastScheduleKeyRef = useRef<string>('');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  settingsRef.current = settings;

  const { colors, resolvedTheme } = useThemeColors(settings.theme);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncBackgroundSchedule = useCallback(
    async (
      targetSettings: TimeChimeSettings,
      options?: { force?: boolean }
    ): Promise<NotificationScheduleSummary | null> => {
      try {
        const summary = await rescheduleBackgroundChimes(targetSettings, new Date(), {
          force: options?.force,
          onBackgroundStagingComplete: (stagedCount) => {
            if (mountedRef.current) {
              setScheduleSummary((prev) => ({ ...prev, stagedFileCount: stagedCount }));
            }
          },
        });
        if (mountedRef.current) {
          setPermissionGranted(summary.permissionGranted);
          setScheduleSummary(summary);
        }
        return summary;
      } catch {
        if (mountedRef.current) {
          setSaveStatus('Background schedule sync failed — foreground chimes remain active.');
        }
        return null;
      }
    },
    []
  );

  // Initial load of persisted settings and permissions
  useEffect(() => {
    let active = true;
    configureForegroundNotificationHandler();

    (async () => {
      const [loaded, hasPermission] = await Promise.all([
        loadSettings(),
        getNotificationPermissionStatus(),
      ]);
      if (!active) return;

      setSettings(loaded);
      setPermissionGranted(hasPermission);
      setIsLoaded(true);
      setSaveStatus('Settings automatically saved on device.');

      const summary = await syncBackgroundSchedule(loaded);
      if (active && summary) {
        lastScheduleKeyRef.current = buildScheduleKey(loaded);
      }
    })();

    return () => {
      active = false;
      stopPlayback();
    };
  }, [syncBackgroundSchedule]);

  // 1-second foreground clock & scheduler loop
  useEffect(() => {
    if (!isLoaded) return;

    const timer = setInterval(() => {
      const current = new Date();
      setNow(current);

      const currentSettings = settingsRef.current;
      const evalResult = evaluateSchedule(current, currentSettings, lastAnnouncedMsRef.current);

      if (evalResult.shouldTriggerNow) {
        const boundaryMs = evalResult.currentSlotBoundary.getTime();
        lastAnnouncedMsRef.current = boundaryMs;
        void markForegroundChimePlayed(boundaryMs);
        const slot = toCanonicalSlotKey(
          currentSettings.selectedVoiceId,
          evalResult.currentSlotBoundary.getHours(),
          evalResult.currentSlotBoundary.getMinutes()
        );
        setPlayingId('__chime__');
        void playChime({
          voiceId: currentSettings.selectedVoiceId,
          slotKey: slot,
          volumePercent: currentSettings.voiceVolumePercent,
          speechRate: currentSettings.speechRate,
          bellEnabled: currentSettings.bellEnabled,
        }).finally(() => {
          setPlayingId((prev) => (prev === '__chime__' ? null : prev));
        });
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [isLoaded]);

  // Refresh scheduled background notifications whenever app returns to foreground
  useEffect(() => {
    if (!isLoaded) return;

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setNow(new Date());
        void syncBackgroundSchedule(settingsRef.current);
      }
    });

    return () => subscription.remove();
  }, [isLoaded, syncBackgroundSchedule]);

  // Debounced auto-save & conditional background notification rescheduling
  useEffect(() => {
    if (!isLoaded) return;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
    }

    const scheduleKey = buildScheduleKey(settings);
    const scheduleChanged = scheduleKey !== lastScheduleKeyRef.current;

    saveTimerRef.current = setTimeout(() => {
      void (async () => {
        try {
          await saveSettings(settings);
          if (scheduleChanged) {
            setSaveStatus('Updating schedule...');
            const summary = await syncBackgroundSchedule(settings);
            if (summary) {
              lastScheduleKeyRef.current = scheduleKey;
              setSaveStatus(`Schedule updated (${formatClockDisplay(new Date(), '24h', true)})`);
            }
          } else {
            setSaveStatus(`Settings saved (${formatClockDisplay(new Date(), '24h', true)})`);
          }
        } catch {
          setSaveStatus('Failed to save settings.');
        }
      })();
    }, 300);

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, [settings, isLoaded, syncBackgroundSchedule]);

  const updateSettings = useCallback(
    (updater: (prev: TimeChimeSettings) => TimeChimeSettings) => {
      setSettings((prev) => updater(prev));
    },
    []
  );

  const selectedVoice = useMemo(
    () => getVoiceById(settings.selectedVoiceId) ?? VOICE_CATALOG[0],
    [settings.selectedVoiceId]
  );

  const evaluation = useMemo(
    () => evaluateSchedule(now, settings, lastAnnouncedMsRef.current),
    [now, settings]
  );

  const statusBadge = useMemo(() => {
    if (!settings.enabled) {
      return {
        label: 'DISABLED',
        bg: colors.dangerSubtle,
        fg: colors.danger,
      };
    }
    if (settings.paused) {
      return {
        label: 'PAUSED',
        bg: colors.warningSubtle,
        fg: colors.warning,
      };
    }
    return {
      label: 'ACTIVE',
      bg: colors.successSubtle,
      fg: colors.success,
    };
  }, [settings.enabled, settings.paused, colors]);

  const nextChimeInfo = useMemo(() => {
    if (!settings.enabled) {
      return {
        headline: 'Announcements are disabled',
        phrase: '(Master switch is off)',
      };
    }
    if (settings.paused) {
      return {
        headline: 'Announcements are paused',
        phrase: '(Paused by user)',
      };
    }
    if (evaluation.nextOccurrence) {
      const target = evaluation.nextOccurrence;
      const lang = getVoiceLanguage(selectedVoice.id);
      const phrase = formatAnnouncement(target, lang);
      return {
        headline: formatNextOccurrenceLabel(target, now, settings.timeFormat, {
          includeCountdown: true,
        }),
        phrase: `"${phrase}"`,
      };
    }
    return {
      headline: 'Outside active window',
      phrase: '(No upcoming chime scheduled)',
    };
  }, [settings.enabled, settings.paused, settings.timeFormat, evaluation.nextOccurrence, now, selectedVoice.id]);

  const isEmptyWindow =
    !settings.activeWindow.allDay &&
    settings.activeWindow.start.hour === settings.activeWindow.end.hour &&
    settings.activeWindow.start.minute === settings.activeWindow.end.minute;

  const todayWeekday = now.getDay() as DayOfWeek;
  const todayWeekdayName =
    WEEKDAYS.find((w) => w.day === todayWeekday)?.full ?? 'Today';
  const isTodayDisabled =
    settings.activeDays.length > 0 && !settings.activeDays.includes(todayWeekday);

  const filteredVoices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return VOICE_CATALOG.filter((voice) => {
      if (
        query &&
        !voice.displayName.toLowerCase().includes(query) &&
        !voice.locale.toLowerCase().includes(query) &&
        !voice.accent.toLowerCase().includes(query)
      ) {
        return false;
      }
      if (genderFilter !== 'All' && voice.gender !== genderFilter) {
        return false;
      }
      if (localeFilter !== 'All' && voice.regionTag !== localeFilter) {
        return false;
      }
      return true;
    });
  }, [searchQuery, genderFilter, localeFilter]);

  const backgroundModeLabel = useMemo(() => {
    if (!settings.notificationsEnabled || !settings.enabled || scheduleSummary.mode === 'disabled') {
      return 'Disabled';
    }
    if (settings.paused || scheduleSummary.mode === 'paused') {
      return 'Paused';
    }
    switch (scheduleSummary.mode) {
      case 'android-exact-alarm':
        return scheduleSummary.exactAlarmPermissionGranted
          ? 'Exact Alarm active'
          : 'Delayed (inexact) — allow Exact Alarms';
      case 'repeating':
        return `Repeating indefinitely (${scheduleSummary.scheduledCount} triggers)`;
      case 'rolling':
        return `Rolling queue (${scheduleSummary.scheduledCount} queued · auto-refresh)`;
      default:
        return `${scheduleSummary.scheduledCount} queued`;
    }
  }, [settings.notificationsEnabled, settings.enabled, settings.paused, scheduleSummary]);

  const showAndroidExactAlarmPrompt =
    Platform.OS === 'android' &&
    isAndroidAlarmAvailable() &&
    settings.enabled &&
    !settings.paused &&
    settings.notificationsEnabled &&
    !scheduleSummary.exactAlarmPermissionGranted;

  const showAndroidBatteryPrompt =
    Platform.OS === 'android' &&
    isAndroidAlarmAvailable() &&
    settings.enabled &&
    !settings.paused &&
    settings.notificationsEnabled &&
    !scheduleSummary.ignoringBatteryOptimizations;

  const showAndroidTestAlarmButton =
    Platform.OS === 'android' &&
    isAndroidAlarmAvailable() &&
    settings.enabled &&
    !settings.paused &&
    settings.notificationsEnabled;

  const isWeekendOff =
    !settings.activeDays.includes(6) && !settings.activeDays.includes(0);

  const handleToggleDay = (day: DayOfWeek) => {
    updateSettings((prev) => {
      const exists = prev.activeDays.includes(day);
      const nextDays = exists
        ? prev.activeDays.filter((d) => d !== day)
        : [...prev.activeDays, day].sort((a, b) => a - b);
      return { ...prev, activeDays: nextDays };
    });
  };

  const handleSelectWeekdaysOnly = () => {
    updateSettings((prev) => ({
      ...prev,
      activeDays: [1, 2, 3, 4, 5],
    }));
  };

  const handleSelectAllDays = () => {
    updateSettings((prev) => ({
      ...prev,
      activeDays: [0, 1, 2, 3, 4, 5, 6],
    }));
  };

  const handleToggleWeekendOff = () => {
    updateSettings((prev) => {
      if (isWeekendOff) {
        const set = new Set<DayOfWeek>([...prev.activeDays, 0, 6]);
        return { ...prev, activeDays: Array.from(set).sort((a, b) => a - b) };
      }
      return {
        ...prev,
        activeDays: prev.activeDays.filter((d) => d !== 0 && d !== 6),
      };
    });
  };

  const handleChimeNow = () => {
    if (playingId === '__chime__') {
      stopPlayback();
      setPlayingId(null);
      return;
    }

    const snapped = nearestQuarterSlot(new Date());
    const slotKey = toCanonicalSlotKey(settings.selectedVoiceId, snapped.hour, snapped.minute);
    setPlayingId('__chime__');
    void playChime({
      voiceId: settings.selectedVoiceId,
      slotKey,
      volumePercent: settings.voiceVolumePercent,
      speechRate: settings.speechRate,
      bellEnabled: settings.bellEnabled,
    }).finally(() => {
      setPlayingId((prev) => (prev === '__chime__' ? null : prev));
    });
  };

  const handlePreviewVoice = (voice: VoiceProfile) => {
    if (playingId === voice.id) {
      stopPlayback();
      setPlayingId(null);
      return;
    }

    updateSettings((prev) => ({ ...prev, selectedVoiceId: voice.id }));
    setPlayingId(voice.id);
    void playPreview(voice.id, settings).finally(() => {
      setPlayingId((prev) => (prev === voice.id ? null : prev));
    });
  };

  const handleEnableNotifications = async () => {
    const granted = await requestNotificationPermissions();
    setPermissionGranted(granted);
    if (granted) {
      updateSettings((prev) => ({ ...prev, notificationsEnabled: true }));
      await syncBackgroundSchedule({ ...settings, notificationsEnabled: true });
    } else {
      Alert.alert(
        'Notifications Disabled',
        'Enable notifications for Time Chime in your device Settings to receive chimes when the app is closed or backgrounded.'
      );
    }
  };

  const handleTestAlarm10s = async () => {
    try {
      const res = await triggerAndroidTestAlarm(settings, 10);
      if (!res?.scheduled) {
        Alert.alert('Test Alarm Unavailable', 'Could not schedule a test alarm on this device.');
        return;
      }
      const caveat = res.exactAlarmAllowed
        ? 'Lock your screen or switch apps — the chime should play in ~10 seconds.'
        : 'Exact Alarms permission is currently disabled, so the system may delay this test alarm until you allow Exact Alarms.';
      Alert.alert('10-Second Test Alarm Armed', caveat);
    } catch {
      Alert.alert('Test Alarm Error', 'Failed to schedule the 10-second test alarm.');
    }
  };

  const handleRefreshSchedule = async () => {
    if (isRefreshingSchedule || !isLoaded) return;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const latestSettings = settingsRef.current;
    setIsRefreshingSchedule(true);
    setNow(new Date());
    setSaveStatus('Refreshing schedule...');

    try {
      await saveSettings(latestSettings);
      const summary = await syncBackgroundSchedule(latestSettings, { force: true });
      if (summary) {
        lastScheduleKeyRef.current = buildScheduleKey(latestSettings);
        if (summary.nextScheduledAt) {
          const nextLabel = formatNextOccurrenceLabel(
            summary.nextScheduledAt,
            new Date(),
            latestSettings.timeFormat,
            { includeCountdown: false }
          );
          setSaveStatus(`Schedule refreshed · Next: ${nextLabel}`);
        } else if (summary.mode === 'disabled') {
          setSaveStatus('Schedule refreshed · Background chimes disabled');
        } else if (summary.mode === 'paused') {
          setSaveStatus('Schedule refreshed · Announcements paused');
        } else {
          setSaveStatus('Schedule refreshed · Outside active window');
        }
      }
    } catch {
      setSaveStatus('Failed to refresh schedule.');
    } finally {
      if (mountedRef.current) {
        setIsRefreshingSchedule(false);
      }
    }
  };

  const handleResetDefaults = () => {
    Alert.alert(
      'Reset Defaults',
      'Restore all schedule, voice, and audio settings to their defaults?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            stopPlayback();
            setPlayingId(null);
            void (async () => {
              const defaults = await resetSettings();
              setSettings(defaults);
              lastScheduleKeyRef.current = buildScheduleKey(defaults);
              await syncBackgroundSchedule(defaults);
              setSaveStatus('Defaults restored.');
            })();
          },
        },
      ]
    );
  };

  const handleConfirmTimePicker = (picked: TimeOfDay) => {
    setNow(new Date());
    if (pickerTarget === 'start') {
      updateSettings((prev) => ({
        ...prev,
        activeWindow: { ...prev.activeWindow, start: picked },
      }));
    } else if (pickerTarget === 'end') {
      updateSettings((prev) => ({
        ...prev,
        activeWindow: { ...prev.activeWindow, end: picked },
      }));
    }
    setPickerTarget(null);
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.windowBackground }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <StatusBar style={resolvedTheme === 'dark' ? 'light' : 'dark'} />
      {/* HEADER */}
      <View
        style={[
          styles.header,
          { backgroundColor: colors.headerBackground, borderBottomColor: colors.border },
        ]}
      >
        <View style={styles.brandRow}>
          <View style={[styles.brandIcon, { backgroundColor: colors.accent }]}>
            <Ionicons name="notifications" size={20} color={colors.accentForeground} />
          </View>
          <View style={styles.brandTextWrap}>
            <View style={styles.titleBadgeRow}>
              <Text style={[styles.appTitle, { color: colors.textPrimary }]}>Time Chime</Text>
              <View style={[styles.statusBadge, { backgroundColor: statusBadge.bg }]}>
                <Text style={[styles.statusBadgeText, { color: statusBadge.fg }]}>
                  {statusBadge.label}
                </Text>
              </View>
            </View>
            <Text style={[styles.subtitle, { color: colors.textMuted }]}>
              Offline Spoken Clock Announcements
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.themeGroup,
            { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
          ]}
        >
          {THEME_OPTIONS.map((opt) => {
            const active = settings.theme === opt.mode;
            return (
              <Pressable
                key={opt.mode}
                onPress={() => updateSettings((prev) => ({ ...prev, theme: opt.mode }))}
                style={[
                  styles.themeBtn,
                  active && { backgroundColor: colors.accent },
                ]}
                accessibilityLabel={`Theme ${opt.label}`}
              >
                <Ionicons
                  name={opt.icon}
                  size={14}
                  color={active ? colors.accentForeground : colors.textSecondary}
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* HERO NEXT CHIME CARD */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.accentSubtle,
              borderColor: colors.accent,
              borderWidth: 1.5,
            },
          ]}
        >
          <View style={styles.heroTopRow}>
            <View style={styles.heroLabelRow}>
              <Ionicons name="time-outline" size={16} color={colors.accent} />
              <Text style={[styles.heroOverline, { color: colors.accent }]}>
                NEXT ANNOUNCEMENT
              </Text>
            </View>
            <Text style={[styles.clockText, { color: colors.textPrimary }]}>
              {formatClockDisplay(now, settings.timeFormat, true)}
            </Text>
          </View>

          <Text style={[styles.heroTime, { color: colors.textPrimary }]}>
            {nextChimeInfo.headline}
          </Text>

          <View
            style={[
              styles.spokenPill,
              { backgroundColor: colors.windowBackground, borderColor: colors.border },
            ]}
          >
            <Ionicons name="volume-high-outline" size={15} color={colors.textSecondary} />
            <Text
              style={[styles.spokenText, { color: colors.textPrimary }]}
              numberOfLines={2}
            >
              {nextChimeInfo.phrase}
            </Text>
          </View>

          <View style={styles.heroActionsRow}>
            <View style={styles.masterSwitchWrap}>
              <Switch
                value={settings.enabled}
                onValueChange={(val) =>
                  updateSettings((prev) => ({ ...prev, enabled: val }))
                }
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
              <Text style={[styles.masterLabel, { color: colors.textPrimary }]}>
                Master Chime
              </Text>
            </View>

            <View style={styles.heroBtnsWrap}>
              <Pressable
                onPress={() =>
                  updateSettings((prev) => ({ ...prev, paused: !prev.paused }))
                }
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                ]}
              >
                <Ionicons
                  name={settings.paused ? 'play' : 'pause'}
                  size={13}
                  color={colors.textPrimary}
                />
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                  {settings.paused ? 'Resume' : 'Pause'}
                </Text>
              </Pressable>

              <Pressable
                onPress={handleChimeNow}
                style={[styles.primaryBtn, { backgroundColor: colors.accent }]}
              >
                <Ionicons
                  name={playingId === '__chime__' ? 'stop' : 'play'}
                  size={13}
                  color={colors.accentForeground}
                />
                <Text style={[styles.primaryBtnText, { color: colors.accentForeground }]}>
                  {playingId === '__chime__' ? 'Stop' : 'Chime Now'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>

        {showAndroidExactAlarmPrompt && (
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.warningSubtle,
                borderColor: colors.warning,
              },
            ]}
          >
            <View style={styles.bannerHeaderRow}>
              <Ionicons name="warning-outline" size={18} color={colors.warning} />
              <Text style={[styles.bannerTitle, { color: colors.warning }]}>
                Allow Exact Alarms for On-Time Chimes
              </Text>
            </View>
            <Text style={[styles.bannerBody, { color: colors.textPrimary }]}>
              Your device blocks on-time background chimes until "Alarms & reminders" permission is
              enabled for Time Chime. Without it, chimes can be delayed by 10–15+ minutes.
            </Text>
            <Pressable
              onPress={() => void openExactAlarmPermissionSettings()}
              style={[
                styles.bgActionBtn,
                { backgroundColor: colors.warning, borderColor: colors.warning },
              ]}
            >
              <Ionicons name="alarm-outline" size={14} color="#FFFFFF" />
              <Text style={[styles.bgActionText, { color: '#FFFFFF' }]}>
                Open Alarms & Reminders Permission
              </Text>
            </Pressable>
          </View>
        )}

        {/* 1. SCHEDULE & INTERVAL */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            1. Schedule & Interval
          </Text>

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            Announcement Frequency
          </Text>
          <View style={styles.segmentedRow}>
            {FREQUENCIES.map((freq) => {
              const selected = settings.frequencyMinutes === freq.value;
              return (
                <Pressable
                  key={freq.value}
                  onPress={() =>
                    updateSettings((prev) => ({
                      ...prev,
                      frequencyMinutes: freq.value,
                    }))
                  }
                  style={[
                    styles.segmentedBtn,
                    {
                      backgroundColor: selected
                        ? colors.accent
                        : colors.surfaceBackground,
                      borderColor: selected ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentedText,
                      {
                        color: selected
                          ? colors.accentForeground
                          : colors.textPrimary,
                      },
                    ]}
                  >
                    {freq.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 16 }]}>
            Daily Active Window
          </Text>
          <View style={styles.windowRow}>
            <Pressable
              disabled={settings.activeWindow.allDay}
              onPress={() => setPickerTarget('start')}
              style={[
                styles.timeBtn,
                {
                  backgroundColor: colors.inputBackground,
                  borderColor: colors.inputBorder,
                  opacity: settings.activeWindow.allDay ? 0.5 : 1,
                },
              ]}
            >
              <Text style={[styles.timeBtnHint, { color: colors.textMuted }]}>Start</Text>
              <Text style={[styles.timeBtnVal, { color: colors.textPrimary }]}>
                {formatTimeOfDay(settings.activeWindow.start, settings.timeFormat)}
              </Text>
            </Pressable>

            <Pressable
              disabled={settings.activeWindow.allDay}
              onPress={() => setPickerTarget('end')}
              style={[
                styles.timeBtn,
                {
                  backgroundColor: colors.inputBackground,
                  borderColor: colors.inputBorder,
                  opacity: settings.activeWindow.allDay ? 0.5 : 1,
                },
              ]}
            >
              <Text style={[styles.timeBtnHint, { color: colors.textMuted }]}>End</Text>
              <Text style={[styles.timeBtnVal, { color: colors.textPrimary }]}>
                {formatTimeOfDay(settings.activeWindow.end, settings.timeFormat)}
              </Text>
            </Pressable>
          </View>

          <View style={styles.inlineToggleRow}>
            <Text style={[styles.toggleText, { color: colors.textPrimary }]}>
              24 Hours / All Day
            </Text>
            <Switch
              value={settings.activeWindow.allDay}
              onValueChange={(val) =>
                updateSettings((prev) => ({
                  ...prev,
                  activeWindow: { ...prev.activeWindow, allDay: val },
                }))
              }
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View
            style={[
              styles.helperNote,
              { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.helperNoteText, { color: colors.textMuted }]}>
              Start is inclusive, End is exclusive. Overnight windows (e.g. 22:00–06:00) span
              midnight and anchor to the starting weekday.
            </Text>
          </View>

          {isEmptyWindow && (
            <View
              style={[
                styles.helperNote,
                { backgroundColor: colors.warningSubtle, borderColor: colors.warning },
              ]}
            >
              <Text style={[styles.helperNoteText, { color: colors.warning }]}>
                Start and End times are identical — pick a different End time or turn on 24 Hours
                / All Day.
              </Text>
            </View>
          )}

          <View style={styles.weekdayHeaderRow}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
              Active Weekdays
            </Text>
            <View style={styles.presetBtnsRow}>
              <Pressable
                onPress={handleSelectWeekdaysOnly}
                style={[
                  styles.smallPillBtn,
                  { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.smallPillText, { color: colors.textPrimary }]}>
                  Mon–Fri
                </Text>
              </Pressable>
              <Pressable
                onPress={handleSelectAllDays}
                style={[
                  styles.smallPillBtn,
                  { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.smallPillText, { color: colors.textPrimary }]}>
                  All Days
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.weekdayChipsRow}>
            {WEEKDAYS.map(({ day, short, full }) => {
              const active = settings.activeDays.includes(day);
              return (
                <Pressable
                  key={day}
                  onPress={() => handleToggleDay(day)}
                  accessibilityLabel={full}
                  style={[
                    styles.dayChip,
                    {
                      backgroundColor: active ? colors.accent : colors.surfaceBackground,
                      borderColor: active ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayChipText,
                      { color: active ? colors.accentForeground : colors.textPrimary },
                    ]}
                  >
                    {short}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {settings.activeDays.length === 0 ? (
            <View
              style={[
                styles.helperNote,
                { backgroundColor: colors.warningSubtle, borderColor: colors.warning },
              ]}
            >
              <Text style={[styles.helperNoteText, { color: colors.warning }]}>
                No active weekdays selected — pick at least one day to enable chimes.
              </Text>
            </View>
          ) : (
            isTodayDisabled && (
              <View
                style={[
                  styles.helperNote,
                  { backgroundColor: colors.warningSubtle, borderColor: colors.warning },
                ]}
              >
                <Text style={[styles.helperNoteText, { color: colors.warning }]}>
                  Today ({todayWeekdayName}) is off in Active Weekdays — enable it above or tap All
                  Days to hear chimes today.
                </Text>
              </View>
            )
          )}

          <View style={styles.inlineToggleRow}>
            <Text style={[styles.toggleText, { color: colors.textSecondary }]}>
              Weekend Off shortcut
            </Text>
            <Switch
              value={isWeekendOff}
              onValueChange={handleToggleWeekendOff}
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* 2. OFFLINE VOICE LIBRARY */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
              2. Offline Voice Library
            </Text>
            <View style={[styles.tagPill, { backgroundColor: colors.tagBackground }]}>
              <Text style={[styles.tagPillText, { color: colors.tagForeground }]}>
                8 Kokoro-82M Voices
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.searchBox,
              { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder },
            ]}
          >
            <Ionicons name="search" size={16} color={colors.textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search voices (English, Hindi, British)..."
              placeholderTextColor={colors.textMuted}
              style={[styles.searchInput, { color: colors.textPrimary }]}
            />
          </View>

          <View style={styles.filterGroupRow}>
            <View style={styles.filterChipsRow}>
              {GENDER_FILTERS.map((g) => {
                const active = genderFilter === g;
                return (
                  <Pressable
                    key={g}
                    onPress={() => setGenderFilter(g)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? colors.accent : colors.surfaceBackground,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: active ? colors.accentForeground : colors.textSecondary },
                      ]}
                    >
                      {g}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.filterChipsRow}>
              {LOCALE_FILTERS.map((loc) => {
                const active = localeFilter === loc;
                return (
                  <Pressable
                    key={loc}
                    onPress={() => setLocaleFilter(loc)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? colors.accent : colors.surfaceBackground,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: active ? colors.accentForeground : colors.textSecondary },
                      ]}
                    >
                      {loc}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.voiceList}>
            {filteredVoices.length === 0 ? (
              <Text style={[styles.emptyVoicesText, { color: colors.textMuted }]}>
                No voices match your filters.
              </Text>
            ) : (
              filteredVoices.map((voice) => {
                const selected = voice.id === settings.selectedVoiceId;
                const isPlaying = playingId === voice.id;
                return (
                  <Pressable
                    key={voice.id}
                    onPress={() =>
                      updateSettings((prev) => ({ ...prev, selectedVoiceId: voice.id }))
                    }
                    style={[
                      styles.voiceRow,
                      {
                        backgroundColor: selected
                          ? colors.accentSubtle
                          : colors.surfaceBackground,
                        borderColor: selected ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.radioOuter,
                        { borderColor: selected ? colors.accent : colors.textMuted },
                      ]}
                    >
                      {selected && (
                        <View
                          style={[styles.radioInner, { backgroundColor: colors.accent }]}
                        />
                      )}
                    </View>

                    <View style={styles.voiceInfo}>
                      <Text style={[styles.voiceName, { color: colors.textPrimary }]}>
                        {voice.displayName}
                      </Text>
                      <View style={styles.voiceMetaRow}>
                        <View
                          style={[styles.miniTag, { backgroundColor: colors.tagBackground }]}
                        >
                          <Text style={[styles.miniTagText, { color: colors.tagForeground }]}>
                            {voice.locale}
                          </Text>
                        </View>
                        <View
                          style={[styles.miniTag, { backgroundColor: colors.tagBackground }]}
                        >
                          <Text style={[styles.miniTagText, { color: colors.tagForeground }]}>
                            {voice.gender}
                          </Text>
                        </View>
                        <Text
                          style={[styles.voiceSample, { color: colors.textMuted }]}
                          numberOfLines={1}
                        >
                          {voice.sampleText}
                        </Text>
                      </View>
                    </View>

                    <Pressable
                      onPress={() => handlePreviewVoice(voice)}
                      style={[
                        styles.previewBtn,
                        {
                          backgroundColor: isPlaying
                            ? colors.danger
                            : colors.accent,
                        },
                      ]}
                    >
                      <Ionicons
                        name={isPlaying ? 'stop' : 'play'}
                        size={12}
                        color={colors.accentForeground}
                      />
                      <Text
                        style={[
                          styles.previewBtnText,
                          { color: colors.accentForeground },
                        ]}
                      >
                        {isPlaying ? 'Stop' : 'Play'}
                      </Text>
                    </Pressable>
                  </Pressable>
                );
              })
            )}
          </View>
        </View>

        {/* 3. AUDIO & PREFERENCES */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            3. Audio & Preferences
          </Text>

          <View style={styles.sliderBlock}>
            <View style={styles.sliderHeader}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
                Foreground Speech Volume
              </Text>
              <Text style={[styles.sliderVal, { color: colors.textPrimary }]}>
                {settings.voiceVolumePercent}%
              </Text>
            </View>
            <Slider
              minimumValue={0}
              maximumValue={100}
              step={1}
              value={settings.voiceVolumePercent}
              onValueChange={(val) =>
                updateSettings((prev) => ({
                  ...prev,
                  voiceVolumePercent: Math.round(val),
                }))
              }
              minimumTrackTintColor={colors.accent}
              maximumTrackTintColor={colors.sliderTrack}
              thumbTintColor={colors.accent}
            />
          </View>

          <View style={styles.sliderBlock}>
            <View style={styles.sliderHeader}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginBottom: 0 }]}>
                Speech Rate
              </Text>
              <Text style={[styles.sliderVal, { color: colors.textPrimary }]}>
                {settings.speechRate.toFixed(1)}x
              </Text>
            </View>
            <Slider
              minimumValue={0.5}
              maximumValue={2.0}
              step={0.1}
              value={settings.speechRate}
              onValueChange={(val) =>
                updateSettings((prev) => ({
                  ...prev,
                  speechRate: Math.round(val * 10) / 10,
                }))
              }
              minimumTrackTintColor={colors.accent}
              maximumTrackTintColor={colors.sliderTrack}
              thumbTintColor={colors.accent}
            />
          </View>

          <View style={styles.inlineToggleRow}>
            <Text style={[styles.toggleText, { color: colors.textPrimary }]}>
              Gentle pre-roll bell before speaking
            </Text>
            <Switch
              value={settings.bellEnabled}
              onValueChange={(val) =>
                updateSettings((prev) => ({ ...prev, bellEnabled: val }))
              }
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.inlineToggleRow}>
            <Text style={[styles.toggleText, { color: colors.textPrimary }]}>
              Use 12-Hour AM/PM display
            </Text>
            <Switch
              value={settings.timeFormat === '12h'}
              onValueChange={(val) =>
                updateSettings((prev) => ({
                  ...prev,
                  timeFormat: val ? '12h' : '24h',
                }))
              }
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor="#FFFFFF"
            />
          </View>

          {/* BACKGROUND CHIMES STATUS BOX */}
          <View
            style={[
              styles.bgBox,
              { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
            ]}
          >
            <View style={styles.bgHeaderRow}>
              <View style={styles.bgTitleRow}>
                <Ionicons name="notifications-outline" size={16} color={colors.accent} />
                <Text style={[styles.bgTitle, { color: colors.textPrimary }]}>
                  Background Chimes
                </Text>
              </View>
              <Switch
                value={settings.notificationsEnabled}
                onValueChange={(val) =>
                  updateSettings((prev) => ({ ...prev, notificationsEnabled: val }))
                }
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View style={styles.bgStatusRow}>
              <View
                style={[
                  styles.statusBadge,
                  {
                    backgroundColor:
                      scheduleSummary.mode === 'android-exact-alarm'
                        ? scheduleSummary.exactAlarmPermissionGranted
                          ? colors.successSubtle
                          : colors.warningSubtle
                        : permissionGranted
                        ? colors.successSubtle
                        : colors.warningSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.statusBadgeText,
                    {
                      color:
                        scheduleSummary.mode === 'android-exact-alarm'
                          ? scheduleSummary.exactAlarmPermissionGranted
                            ? colors.success
                            : colors.warning
                          : permissionGranted
                          ? colors.success
                          : colors.warning,
                    },
                  ]}
                >
                  {scheduleSummary.mode === 'android-exact-alarm'
                    ? scheduleSummary.exactAlarmPermissionGranted
                      ? 'EXACT ALARM ACTIVE'
                      : 'EXACT ALARM NEEDED'
                    : permissionGranted
                    ? 'NOTIFICATIONS ALLOWED'
                    : 'PERMISSION NEEDED'}
                </Text>
              </View>
              <Text style={[styles.bgCountText, { color: colors.textSecondary }]}>
                {backgroundModeLabel}
              </Text>
            </View>

            {showAndroidExactAlarmPrompt && (
              <Pressable
                onPress={() => void openExactAlarmPermissionSettings()}
                style={[
                  styles.bgActionBtn,
                  {
                    backgroundColor: colors.warningSubtle,
                    borderColor: colors.warning,
                  },
                ]}
              >
                <Ionicons name="alarm-outline" size={14} color={colors.warning} />
                <Text style={[styles.bgActionText, { color: colors.warning }]}>
                  Allow Exact Alarms
                </Text>
              </Pressable>
            )}

            {!permissionGranted && (
              <Pressable
                onPress={() => void handleEnableNotifications()}
                style={[
                  styles.bgActionBtn,
                  {
                    backgroundColor: colors.accent,
                    borderColor: colors.accent,
                  },
                ]}
              >
                <Ionicons
                  name="notifications-outline"
                  size={14}
                  color={colors.accentForeground}
                />
                <Text style={[styles.bgActionText, { color: colors.accentForeground }]}>
                  Enable Notifications
                </Text>
              </Pressable>
            )}

            {showAndroidBatteryPrompt && (
              <Pressable
                onPress={() => void openBatteryOptimizationSettingsForAndroid()}
                style={[
                  styles.bgActionBtn,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons name="battery-charging-outline" size={14} color={colors.textPrimary} />
                <Text style={[styles.bgActionText, { color: colors.textPrimary }]}>
                  Set Battery to Unrestricted
                </Text>
              </Pressable>
            )}

            <View style={styles.bgButtonsGrid}>
              <Pressable
                onPress={() => void handleRefreshSchedule()}
                disabled={isRefreshingSchedule || !isLoaded}
                style={[
                  styles.bgActionBtn,
                  styles.bgHalfBtn,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: colors.border,
                    opacity: isRefreshingSchedule || !isLoaded ? 0.65 : 1,
                  },
                ]}
              >
                {isRefreshingSchedule ? (
                  <ActivityIndicator size="small" color={colors.textPrimary} />
                ) : (
                  <Ionicons name="refresh-outline" size={14} color={colors.textPrimary} />
                )}
                <Text style={[styles.bgActionText, { color: colors.textPrimary }]}>
                  {isRefreshingSchedule ? 'Refreshing...' : 'Refresh Schedule'}
                </Text>
              </Pressable>

              {showAndroidTestAlarmButton && (
                <Pressable
                  onPress={() => void handleTestAlarm10s()}
                  style={[
                    styles.bgActionBtn,
                    styles.bgHalfBtn,
                    {
                      backgroundColor: colors.accentSubtle,
                      borderColor: colors.accent,
                    },
                  ]}
                >
                  <Ionicons name="flash-outline" size={14} color={colors.accent} />
                  <Text style={[styles.bgActionText, { color: colors.accent }]}>
                    Test Alarm (10s)
                  </Text>
                </Pressable>
              )}
            </View>

            {scheduleSummary.mode === 'android-exact-alarm' && (
              <View
                style={[
                  styles.diagBox,
                  { backgroundColor: colors.windowBackground, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.diagText, { color: colors.textSecondary }]}>
                  Next alarm:{' '}
                  {scheduleSummary.nextScheduledAt
                    ? formatNextOccurrenceLabel(
                        scheduleSummary.nextScheduledAt,
                        now,
                        settings.timeFormat,
                        { includeCountdown: false }
                      )
                    : 'None'}{' '}
                  · {scheduleSummary.stagedFileCount} audio clips staged · Battery:{' '}
                  {scheduleSummary.ignoringBatteryOptimizations ? 'Unrestricted' : 'Optimized'}
                </Text>
                {scheduleSummary.lastAlarmFiredMs !== null && (
                  <Text style={[styles.diagText, { color: colors.textMuted }]}>
                    Last alarm:{' '}
                    {formatClockDisplay(
                      new Date(scheduleSummary.lastAlarmFiredMs),
                      settings.timeFormat,
                      true
                    )}{' '}
                    ({scheduleSummary.lastAlarmStatus ?? 'ok'}
                    {scheduleSummary.lastAlarmError ? ` — ${scheduleSummary.lastAlarmError}` : ''})
                  </Text>
                )}
              </View>
            )}

            {(scheduleSummary.mode === 'repeating' || scheduleSummary.mode === 'rolling') &&
              scheduleSummary.nextScheduledAt && (
                <View
                  style={[
                    styles.diagBox,
                    { backgroundColor: colors.windowBackground, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.diagText, { color: colors.textSecondary }]}>
                    Next scheduled:{' '}
                    {formatNextOccurrenceLabel(
                      scheduleSummary.nextScheduledAt,
                      now,
                      settings.timeFormat,
                      { includeCountdown: false }
                    )}
                  </Text>
                </View>
              )}

            <Text style={[styles.bgNote, { color: colors.textMuted }]}>
              {scheduleSummary.usingNativeAudioParity
                ? 'Background chimes play the selected voice with your configured pre-roll bell, speech rate, and relative volume.'
                : 'Preview mode uses default notification audio in the background. Install a full app build for custom voice, bell, speed, volume, and exact-alarm playback.'}
            </Text>
          </View>
        </View>

        {/* FOOTER */}
        <View style={styles.footer}>
          <View style={styles.saveStatusRow}>
            <Ionicons name="checkmark-circle" size={14} color={colors.success} />
            <Text style={[styles.saveStatusText, { color: colors.textSecondary }]}>
              {saveStatus}
            </Text>
          </View>
          <Pressable
            onPress={handleResetDefaults}
            style={[
              styles.secondaryBtn,
              { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
            ]}
          >
            <Ionicons name="refresh-outline" size={14} color={colors.textSecondary} />
            <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>
              Reset Defaults
            </Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => undefined)}
          style={styles.privacyLink}
        >
          <Text style={[styles.privacyLinkText, { color: colors.textSecondary }]}>
            Privacy Policy
          </Text>
        </Pressable>
      </ScrollView>

      <TimePickerModal
        visible={pickerTarget !== null}
        title={pickerTarget === 'start' ? 'Select Start Time' : 'Select End Time'}
        initialTime={
          pickerTarget === 'end'
            ? settings.activeWindow.end
            : settings.activeWindow.start
        }
        timeFormat={settings.timeFormat}
        colors={colors}
        onCancel={() => setPickerTarget(null)}
        onConfirm={handleConfirmTimePicker}
      />
    </SafeAreaView>
  );
}

const PRIVACY_POLICY_URL =
  'https://github.com/musheerkhalid/TimeChime/blob/main/mobile/PRIVACY.md';

function buildScheduleKey(s: TimeChimeSettings): string {
  return JSON.stringify({
    enabled: s.enabled,
    paused: s.paused,
    notificationsEnabled: s.notificationsEnabled,
    frequencyMinutes: s.frequencyMinutes,
    activeWindow: s.activeWindow,
    activeDays: s.activeDays,
    selectedVoiceId: s.selectedVoiceId,
    voiceVolumePercent: s.voiceVolumePercent,
    speechRate: s.speechRate,
    bellEnabled: s.bellEnabled,
    timeFormat: s.timeFormat,
  });
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  brandIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTextWrap: {
    flex: 1,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  appTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 11,
    marginTop: 1,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  themeGroup: {
    flexDirection: 'row',
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  themeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 28,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  heroOverline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  clockText: {
    fontSize: 13,
    fontWeight: '600',
  },
  heroTime: {
    fontSize: 22,
    fontWeight: '700',
    marginTop: 6,
    marginBottom: 10,
  },
  spokenPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  spokenText: {
    flex: 1,
    fontSize: 13,
    fontStyle: 'italic',
  },
  heroActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    gap: 10,
  },
  masterSwitchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  masterLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  heroBtnsWrap: {
    flexDirection: 'row',
    gap: 8,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    gap: 8,
  },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  tagPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 8,
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentedBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  segmentedText: {
    fontSize: 13,
    fontWeight: '700',
  },
  windowRow: {
    flexDirection: 'row',
    gap: 10,
  },
  timeBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  timeBtnHint: {
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  timeBtnVal: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 2,
  },
  inlineToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
  },
  toggleText: {
    fontSize: 13,
    fontWeight: '500',
    flex: 1,
    paddingRight: 8,
  },
  helperNote: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
  },
  helperNoteText: {
    fontSize: 11,
    lineHeight: 16,
  },
  weekdayHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
    marginBottom: 10,
  },
  presetBtnsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  smallPillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  smallPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  weekdayChipsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  dayChip: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayChipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  filterGroupRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 10,
  },
  filterChipsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  voiceList: {
    marginTop: 12,
    gap: 8,
  },
  emptyVoicesText: {
    textAlign: 'center',
    paddingVertical: 16,
    fontSize: 13,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  voiceInfo: {
    flex: 1,
    gap: 4,
  },
  voiceName: {
    fontSize: 14,
    fontWeight: '700',
  },
  voiceMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  miniTagText: {
    fontSize: 10,
    fontWeight: '600',
  },
  voiceSample: {
    flex: 1,
    fontSize: 11,
    fontStyle: 'italic',
  },
  previewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 6,
  },
  previewBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sliderBlock: {
    marginBottom: 10,
  },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  sliderVal: {
    fontSize: 13,
    fontWeight: '700',
  },
  bgBox: {
    marginTop: 16,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  bgHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bgTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bgTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  bgStatusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  bgCountText: {
    fontSize: 12,
  },
  bgActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  bgActionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  bgButtonsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  bgHalfBtn: {
    flex: 1,
  },
  diagBox: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 3,
  },
  diagText: {
    fontSize: 11,
    lineHeight: 15,
  },
  bannerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  bannerTitle: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  bannerBody: {
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },
  bgNote: {
    fontSize: 11,
    lineHeight: 16,
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    paddingTop: 4,
  },
  saveStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  saveStatusText: {
    fontSize: 12,
  },
  privacyLink: {
    alignSelf: 'center',
    paddingVertical: 8,
  },
  privacyLinkText: {
    fontSize: 12,
    textDecorationLine: 'underline',
  },
});

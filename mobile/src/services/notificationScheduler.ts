import { Asset } from 'expo-asset';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import {
  cancelAndroidAlarmChain,
  canScheduleExactAlarms,
  clearAndroidStagedAudio,
  clearIosActiveSounds,
  isAndroidAlarmAvailable,
  isIosSoundRendererAvailable,
  openExactAlarmSettings,
  renderIosActiveSound,
  scheduleAndroidAlarmChain,
  stageAndroidAudioFile,
} from '../../modules/time-chime-native';
import { BELL_ASSET, getVoiceClipAsset } from '../assets/voiceAssetMap';
import { formatAnnouncement } from '../core/announcementFormatter';
import {
  calculateNextOccurrence,
  collectUniqueCanonicalSlots,
  MAX_OS_NOTIFICATION_SLOTS,
  planNotificationSchedule,
} from '../core/scheduleCalculator';
import { toCanonicalSlotKey } from '../core/timeSlotMapper';
import type { DayOfWeek, TimeChimeSettings } from '../core/types';
import { getVoiceLanguage } from '../core/voices';
import { syncBackgroundRefreshTask } from './backgroundRefreshTask';

const FALLBACK_ANDROID_CHANNEL_ID = 'tc_fallback_chime';

let handlerConfigured = false;
let lastAndroidStageKey = '';
let lastIosRenderKey = '';

export interface NotificationScheduleSummary {
  mode: 'disabled' | 'paused' | 'android-exact-alarm' | 'repeating' | 'rolling';
  scheduledCount: number;
  permissionGranted: boolean;
  exactAlarmPermissionGranted: boolean;
  nextScheduledAt: Date | null;
  usingNativeAudioParity: boolean;
}

export function configureForegroundNotificationHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async () => {
      const isForeground = AppState.currentState === 'active';
      if (isForeground) {
        // Suppress duplicate OS banner/sound while foreground scheduler plays full-control audio
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }

      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      };
    },
  });
}

export async function getNotificationPermissionStatus(): Promise<boolean> {
  try {
    const perms = await Notifications.getPermissionsAsync();
    return (
      perms.granted ||
      perms.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
      perms.ios?.status === Notifications.IosAuthorizationStatus.AUTHORIZED
    );
  } catch {
    return false;
  }
}

export async function requestNotificationPermissions(): Promise<boolean> {
  try {
    const existing = await getNotificationPermissionStatus();
    if (existing) return true;

    const requested = await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowSound: true,
        allowBadge: false,
      },
    });
    return (
      requested.granted ||
      requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
      requested.ios?.status === Notifications.IosAuthorizationStatus.AUTHORIZED
    );
  } catch {
    return false;
  }
}

export async function openExactAlarmPermissionSettings(): Promise<boolean> {
  return openExactAlarmSettings();
}

export async function cancelAllScheduledChimes(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // Ignore on unsupported platforms
  }
}

async function resolveAssetUri(assetModule: number): Promise<string | null> {
  try {
    const asset = Asset.fromModule(assetModule);
    if (!asset.localUri) {
      await asset.downloadAsync();
    }
    return asset.localUri ?? asset.uri ?? null;
  } catch {
    return null;
  }
}

async function cleanupStaleAndroidChannels(activeVoiceId: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const channels = await Notifications.getNotificationChannelsAsync();
    if (!channels) return;
    const activePrefix = `tc_${activeVoiceId}_`;
    for (const channel of channels) {
      if (channel.id.startsWith('tc_') && !channel.id.startsWith(activePrefix)) {
        await Notifications.deleteNotificationChannelAsync(channel.id);
      }
    }
  } catch {
    // Ignore channel cleanup errors
  }
}

async function ensureFallbackAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(FALLBACK_ANDROID_CHANNEL_ID, {
      name: 'Time Chime Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 80],
      enableLights: false,
      enableVibrate: true,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.NOTIFICATION,
        contentType: Notifications.AndroidAudioContentType.SPEECH,
      },
    });
  } catch {
    // Ignore
  }
}

async function stageAndroidNativeAudio(
  settings: TimeChimeSettings,
  slots: string[]
): Promise<void> {
  const stageKey = `${settings.selectedVoiceId}:${settings.bellEnabled}:${slots.join(',')}`;
  if (stageKey === lastAndroidStageKey) {
    return;
  }

  try {
    await clearAndroidStagedAudio();
  } catch {
    return;
  }

  let allStaged = true;

  if (settings.bellEnabled) {
    try {
      const bellUri = await resolveAssetUri(BELL_ASSET);
      if (!bellUri) {
        allStaged = false;
      } else {
        await stageAndroidAudioFile(bellUri, 'tc_bell.wav');
      }
    } catch {
      allStaged = false;
    }
  }

  for (const slotKey of slots) {
    const mod = getVoiceClipAsset(settings.selectedVoiceId, slotKey);
    if (!mod) {
      allStaged = false;
      continue;
    }
    try {
      const uri = await resolveAssetUri(mod);
      if (!uri) {
        allStaged = false;
        continue;
      }
      await stageAndroidAudioFile(uri, `tc_${slotKey}.wav`);
    } catch {
      allStaged = false;
    }
  }

  if (allStaged) {
    lastAndroidStageKey = stageKey;
  }
}

async function prepareIosActiveSounds(
  settings: TimeChimeSettings,
  slots: string[]
): Promise<boolean> {
  if (!isIosSoundRendererAvailable()) return false;

  const renderKey = JSON.stringify({
    voiceId: settings.selectedVoiceId,
    vol: settings.voiceVolumePercent,
    rate: settings.speechRate,
    bell: settings.bellEnabled,
    slots,
  });

  if (renderKey === lastIosRenderKey) {
    return true;
  }

  await clearIosActiveSounds();

  const bellUri = settings.bellEnabled ? await resolveAssetUri(BELL_ASSET) : null;

  for (const slotKey of slots) {
    const mod = getVoiceClipAsset(settings.selectedVoiceId, slotKey);
    if (!mod) continue;
    const voiceUri = await resolveAssetUri(mod);
    if (!voiceUri) continue;

    await renderIosActiveSound(
      voiceUri,
      bellUri,
      `tc_active_${slotKey}.wav`,
      settings.voiceVolumePercent,
      settings.speechRate,
      settings.bellEnabled
    );
  }

  lastIosRenderKey = renderKey;
  return true;
}

export async function rescheduleBackgroundChimes(
  settings: TimeChimeSettings,
  now: Date = new Date()
): Promise<NotificationScheduleSummary> {
  configureForegroundNotificationHandler();

  const permissionGranted = await getNotificationPermissionStatus();
  const activeDaysSet = new Set<DayOfWeek>(settings.activeDays);

  // 1. Native Android AlarmManager path (1-at-a-time chaining + MediaPlayer parity)
  if (Platform.OS === 'android' && isAndroidAlarmAvailable()) {
    await cancelAllScheduledChimes();
    await syncBackgroundRefreshTask(false);

    const exactAllowed = await canScheduleExactAlarms();

    if (!settings.enabled || !settings.notificationsEnabled || settings.activeDays.length === 0) {
      await cancelAndroidAlarmChain();
      return {
        mode: 'disabled',
        scheduledCount: 0,
        permissionGranted,
        exactAlarmPermissionGranted: exactAllowed,
        nextScheduledAt: null,
        usingNativeAudioParity: true,
      };
    }

    if (settings.paused) {
      await cancelAndroidAlarmChain();
      return {
        mode: 'paused',
        scheduledCount: 0,
        permissionGranted,
        exactAlarmPermissionGranted: exactAllowed,
        nextScheduledAt: null,
        usingNativeAudioParity: true,
      };
    }

    const neededSlots = collectUniqueCanonicalSlots(settings);
    await stageAndroidNativeAudio(settings, neededSlots);

    const nativeConfig = {
      enabled: settings.enabled,
      paused: settings.paused,
      notificationsEnabled: settings.notificationsEnabled,
      frequencyMinutes: settings.frequencyMinutes,
      windowStartHour: settings.activeWindow.start.hour,
      windowStartMinute: settings.activeWindow.start.minute,
      windowEndHour: settings.activeWindow.end.hour,
      windowEndMinute: settings.activeWindow.end.minute,
      allDay: settings.activeWindow.allDay,
      activeDays: settings.activeDays,
      voiceId: settings.selectedVoiceId,
      voiceVolumePercent: settings.voiceVolumePercent,
      speechRate: settings.speechRate,
      bellEnabled: settings.bellEnabled,
    };

    const res = await scheduleAndroidAlarmChain(JSON.stringify(nativeConfig));
    const nextTrigger = res?.nextTriggerMs
      ? new Date(res.nextTriggerMs)
      : calculateNextOccurrence(
          now,
          settings.frequencyMinutes,
          settings.activeWindow,
          activeDaysSet
        );

    return {
      mode: 'android-exact-alarm',
      scheduledCount: res?.scheduled ? 1 : 0,
      permissionGranted,
      exactAlarmPermissionGranted: res?.exactAlarmAllowed ?? exactAllowed,
      nextScheduledAt: nextTrigger,
      usingNativeAudioParity: true,
    };
  }

  // 2. iOS (Dynamic Library/Sounds + Hybrid Repeating/Rolling) & Android Expo Go fallback
  await cancelAllScheduledChimes();

  if (!settings.enabled || !settings.notificationsEnabled) {
    await syncBackgroundRefreshTask(false);
    return {
      mode: 'disabled',
      scheduledCount: 0,
      permissionGranted,
      exactAlarmPermissionGranted: false,
      nextScheduledAt: null,
      usingNativeAudioParity: isIosSoundRendererAvailable(),
    };
  }

  if (settings.paused) {
    await syncBackgroundRefreshTask(false);
    return {
      mode: 'paused',
      scheduledCount: 0,
      permissionGranted,
      exactAlarmPermissionGranted: false,
      nextScheduledAt: null,
      usingNativeAudioParity: isIosSoundRendererAvailable(),
    };
  }

  if (!permissionGranted) {
    await syncBackgroundRefreshTask(false);
    return {
      mode: 'disabled',
      scheduledCount: 0,
      permissionGranted: false,
      exactAlarmPermissionGranted: false,
      nextScheduledAt: null,
      usingNativeAudioParity: isIosSoundRendererAvailable(),
    };
  }

  const plan = planNotificationSchedule(now, settings, MAX_OS_NOTIFICATION_SLOTS);
  if (plan.mode === 'disabled' || plan.mode === 'paused') {
    await syncBackgroundRefreshTask(false);
    return {
      mode: plan.mode,
      scheduledCount: 0,
      permissionGranted,
      exactAlarmPermissionGranted: false,
      nextScheduledAt: null,
      usingNativeAudioParity: isIosSoundRendererAvailable(),
    };
  }

  const neededSlots = collectUniqueCanonicalSlots(settings);
  let iosSoundsReady = false;
  if (Platform.OS === 'ios') {
    iosSoundsReady = await prepareIosActiveSounds(settings, neededSlots);
  } else {
    await cleanupStaleAndroidChannels(settings.selectedVoiceId);
    await ensureFallbackAndroidChannel();
  }

  const language = getVoiceLanguage(settings.selectedVoiceId);
  let scheduledCount = 0;

  if (plan.mode === 'repeating') {
    await syncBackgroundRefreshTask(false);

    for (const triggerSpec of plan.triggers) {
      const canonicalSlot = toCanonicalSlotKey(
        settings.selectedVoiceId,
        triggerSpec.hour,
        triggerSpec.minute
      );
      const refDate = new Date(
        2026,
        10,
        1 + (triggerSpec.kind === 'weekly' ? triggerSpec.weekday : 0),
        triggerSpec.hour,
        triggerSpec.minute,
        0,
        0
      );
      const spokenBody = formatAnnouncement(refDate, language);
      const soundName =
        Platform.OS === 'ios' && iosSoundsReady ? `tc_active_${canonicalSlot}.wav` : 'default';

      const trigger: Notifications.SchedulableNotificationTriggerInput =
        Platform.OS === 'ios'
          ? triggerSpec.kind === 'daily'
            ? {
                type: Notifications.SchedulableTriggerInputTypes.CALENDAR,
                hour: triggerSpec.hour,
                minute: triggerSpec.minute,
                repeats: true,
              }
            : {
                type: Notifications.SchedulableTriggerInputTypes.CALENDAR,
                weekday: triggerSpec.weekday + 1,
                hour: triggerSpec.hour,
                minute: triggerSpec.minute,
                repeats: true,
              }
          : triggerSpec.kind === 'daily'
          ? {
              type: Notifications.SchedulableTriggerInputTypes.DAILY,
              hour: triggerSpec.hour,
              minute: triggerSpec.minute,
              channelId: FALLBACK_ANDROID_CHANNEL_ID,
            }
          : {
              type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
              weekday: triggerSpec.weekday + 1,
              hour: triggerSpec.hour,
              minute: triggerSpec.minute,
              channelId: FALLBACK_ANDROID_CHANNEL_ID,
            };

      try {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: 'Time Chime',
            body: spokenBody,
            sound: soundName,
            data: {
              voiceId: settings.selectedVoiceId,
              slotKey: canonicalSlot,
              repeating: true,
            },
          },
          trigger,
        });
        scheduledCount += 1;
      } catch {
        break;
      }
    }

    return {
      mode: 'repeating',
      scheduledCount,
      permissionGranted,
      exactAlarmPermissionGranted: false,
      nextScheduledAt: calculateNextOccurrence(
        now,
        settings.frequencyMinutes,
        settings.activeWindow,
        activeDaysSet
      ),
      usingNativeAudioParity: iosSoundsReady,
    };
  }

  // Rolling queue (<= 60 occurrences + background replenishment task)
  for (const occurrence of plan.occurrences) {
    const canonicalSlot = toCanonicalSlotKey(
      settings.selectedVoiceId,
      occurrence.getHours(),
      occurrence.getMinutes()
    );
    const spokenBody = formatAnnouncement(occurrence, language);
    const soundName =
      Platform.OS === 'ios' && iosSoundsReady ? `tc_active_${canonicalSlot}.wav` : 'default';

    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Time Chime',
          body: spokenBody,
          sound: soundName,
          data: {
            voiceId: settings.selectedVoiceId,
            slotKey: canonicalSlot,
            scheduledMs: occurrence.getTime(),
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: occurrence,
          channelId: Platform.OS === 'android' ? FALLBACK_ANDROID_CHANNEL_ID : undefined,
        },
      });
      scheduledCount += 1;
    } catch {
      break;
    }
  }

  await syncBackgroundRefreshTask(true);

  return {
    mode: 'rolling',
    scheduledCount,
    permissionGranted,
    exactAlarmPermissionGranted: false,
    nextScheduledAt: plan.occurrences.length > 0 ? plan.occurrences[0] : null,
    usingNativeAudioParity: iosSoundsReady,
  };
}

import { Asset } from 'expo-asset';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import {
  cancelAndroidAlarmChain,
  canScheduleExactAlarms,
  getAndroidDiagnostics,
  getAndroidStagedState,
  clearIosActiveSounds,
  isAndroidAlarmAvailable,
  isIosSoundRendererAvailable,
  markAndroidSlotPlayed,
  openBatteryOptimizationSettings,
  openExactAlarmSettings,
  pruneAndroidStagedAudio,
  renderIosActiveSound,
  scheduleAndroidAlarmChain,
  scheduleTestAndroidAlarm,
  setAndroidStagedMarker,
  stageAndroidAudioFile,
  type AndroidAlarmScheduleResult,
} from '../../modules/time-chime-native';
import { BELL_ASSET, getVoiceClipAsset } from '../assets/voiceAssetMap';
import { formatAnnouncement } from '../core/announcementFormatter';
import { MAX_OS_NOTIFICATION_SLOTS, calculateNextOccurrence, collectUniqueCanonicalSlots, planNotificationSchedule } from '../core/scheduleCalculator';
import { nearestQuarterSlot, toCanonicalSlotKey } from '../core/timeSlotMapper';
import type { DayOfWeek, TimeChimeSettings } from '../core/types';
import { getVoiceLanguage } from '../core/voices';
import { syncBackgroundRefreshTask } from './backgroundRefreshTask';

const FALLBACK_ANDROID_CHANNEL_ID = 'tc_fallback_chime';

let handlerConfigured = false;
let lastIosRenderKey = '';
let androidStageGeneration = 0;

export interface RescheduleOptions {
  force?: boolean;
  onBackgroundStagingComplete?: (stagedFileCount: number) => void;
}

let activeSyncPromise: Promise<NotificationScheduleSummary> | null = null;
let queuedSync: {
  settings: TimeChimeSettings;
  now: Date;
  force: boolean;
  onBackgroundStagingComplete?: (stagedFileCount: number) => void;
  waiters: Array<{
    resolve: (summary: NotificationScheduleSummary) => void;
    reject: (err: unknown) => void;
  }>;
} | null = null;

export interface NotificationScheduleSummary {
  mode: 'disabled' | 'paused' | 'android-exact-alarm' | 'repeating' | 'rolling';
  scheduledCount: number;
  permissionGranted: boolean;
  exactAlarmPermissionGranted: boolean;
  ignoringBatteryOptimizations: boolean;
  stagedFileCount: number;
  nextScheduledAt: Date | null;
  lastAlarmFiredMs: number | null;
  lastAlarmStatus: string | null;
  lastAlarmError: string | null;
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

export async function openBatteryOptimizationSettingsForAndroid(): Promise<boolean> {
  return openBatteryOptimizationSettings();
}

export async function markForegroundChimePlayed(slotBoundaryMs: number): Promise<void> {
  if (Platform.OS === 'android' && isAndroidAlarmAvailable()) {
    await markAndroidSlotPlayed(slotBoundaryMs);
  }
}

export async function triggerAndroidTestAlarm(
  settings: TimeChimeSettings,
  delaySeconds: number = 10
): Promise<AndroidAlarmScheduleResult | null> {
  if (Platform.OS !== 'android' || !isAndroidAlarmAvailable()) {
    return null;
  }

  // Persist current settings & force reschedule before firing the test alarm
  await rescheduleBackgroundChimes(settings, new Date(), { force: true });

  const clampedDelay = Math.max(3, Math.min(120, Math.round(delaySeconds)));
  const snapped = nearestQuarterSlot(new Date(Date.now() + clampedDelay * 1000));
  const testSlotKey = toCanonicalSlotKey(settings.selectedVoiceId, snapped.hour, snapped.minute);
  await Promise.all([
    settings.bellEnabled ? stageBellIfNeeded() : Promise.resolve(false),
    stageSingleSlot(settings.selectedVoiceId, testSlotKey),
  ]);

  return scheduleTestAndroidAlarm(delaySeconds);
}

export async function cancelAllScheduledChimes(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // Ignore on unsupported platforms
  }
}

async function resolveAssetUri(assetModule: number, timeoutMs: number = 4000): Promise<string | null> {
  try {
    const asset = Asset.fromModule(assetModule);
    if (!asset.localUri) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          asset.downloadAsync(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } catch {
        // Fall back to asset.uri (file:///android_res/ or raw asset name)
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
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

async function stageSingleSlot(voiceId: string, slotKey: string): Promise<boolean> {
  const mod = getVoiceClipAsset(voiceId, slotKey);
  if (!mod) return false;
  try {
    const uri = await resolveAssetUri(mod);
    if (!uri) return false;
    await stageAndroidAudioFile(uri, `tc_${slotKey}.wav`);
    return true;
  } catch {
    return false;
  }
}

async function stageBellIfNeeded(): Promise<boolean> {
  try {
    const bellUri = await resolveAssetUri(BELL_ASSET);
    if (!bellUri) return false;
    await stageAndroidAudioFile(bellUri, 'tc_bell.wav');
    return true;
  } catch {
    return false;
  }
}

async function prepareIosActiveSounds(
  settings: TimeChimeSettings,
  slots: string[],
  force: boolean = false
): Promise<boolean> {
  if (!isIosSoundRendererAvailable()) return false;

  const renderKey = JSON.stringify({
    voiceId: settings.selectedVoiceId,
    vol: settings.voiceVolumePercent,
    rate: settings.speechRate,
    bell: settings.bellEnabled,
    slots,
  });

  if (!force && renderKey === lastIosRenderKey) {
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

async function stageRemainingAndroidSlots(
  generation: number,
  voiceId: string,
  neededSlots: string[],
  nextSlotKey: string | null,
  sameVoice: boolean,
  existingSet: ReadonlySet<string>,
  expectedFiles: string[],
  stageMarker: string,
  initialStagedOk: boolean,
  onComplete?: (stagedFileCount: number) => void
): Promise<void> {
  try {
    let allStaged = initialStagedOk;
    for (const slotKey of neededSlots) {
      if (generation !== androidStageGeneration) return;
      if (slotKey === nextSlotKey) continue;
      const filename = `tc_${slotKey}.wav`;
      if (sameVoice && existingSet.has(filename)) continue;
      if (!(await stageSingleSlot(voiceId, slotKey))) {
        allStaged = false;
      }
    }
    if (generation !== androidStageGeneration) return;
    await pruneAndroidStagedAudio(expectedFiles);
    if (generation !== androidStageGeneration) return;
    if (allStaged) {
      await setAndroidStagedMarker(stageMarker);
    }
    if (generation !== androidStageGeneration) return;
    const finalStaged = await getAndroidStagedState();
    if (generation !== androidStageGeneration) return;
    onComplete?.(finalStaged.fileCount);
  } catch {
    // Background clip staging is best-effort; native playback also resolves bundled raw resources
  }
}

export async function rescheduleBackgroundChimes(
  settings: TimeChimeSettings,
  now: Date = new Date(),
  options: RescheduleOptions = {}
): Promise<NotificationScheduleSummary> {
  if (!activeSyncPromise) {
    activeSyncPromise = rescheduleBackgroundChimesInternal(settings, now, options).finally(() => {
      activeSyncPromise = null;
      if (queuedSync) {
        const next = queuedSync;
        queuedSync = null;
        void rescheduleBackgroundChimes(next.settings, next.now, {
          force: next.force,
          onBackgroundStagingComplete: next.onBackgroundStagingComplete,
        }).then(
          (res) => next.waiters.forEach((w) => w.resolve(res)),
          (err) => next.waiters.forEach((w) => w.reject(err))
        );
      }
    });
    return activeSyncPromise;
  }

  return new Promise<NotificationScheduleSummary>((resolve, reject) => {
    if (!queuedSync) {
      queuedSync = {
        settings,
        now,
        force: Boolean(options.force),
        onBackgroundStagingComplete: options.onBackgroundStagingComplete,
        waiters: [{ resolve, reject }],
      };
    } else {
      queuedSync.settings = settings;
      queuedSync.now = now;
      queuedSync.force = queuedSync.force || Boolean(options.force);
      queuedSync.onBackgroundStagingComplete =
        options.onBackgroundStagingComplete ?? queuedSync.onBackgroundStagingComplete;
      queuedSync.waiters.push({ resolve, reject });
    }
  });
}

async function rescheduleBackgroundChimesInternal(
  settings: TimeChimeSettings,
  now: Date,
  options: RescheduleOptions
): Promise<NotificationScheduleSummary> {
  configureForegroundNotificationHandler();

  const permissionGranted = await getNotificationPermissionStatus();
  const activeDaysSet = new Set<DayOfWeek>(settings.activeDays);

  // 1. Native Android AlarmManager path (1-at-a-time chaining + MediaPlayer parity)
  if (Platform.OS === 'android' && isAndroidAlarmAvailable()) {
    androidStageGeneration += 1;
    const generation = androidStageGeneration;

    await cancelAllScheduledChimes();
    await syncBackgroundRefreshTask(false);

    const [exactAllowed, initialDiag, initialStaged] = await Promise.all([
      canScheduleExactAlarms(),
      getAndroidDiagnostics(),
      getAndroidStagedState(),
    ]);

    if (!settings.enabled || !settings.notificationsEnabled || settings.activeDays.length === 0) {
      await cancelAndroidAlarmChain();
      return {
        mode: 'disabled',
        scheduledCount: 0,
        permissionGranted,
        exactAlarmPermissionGranted: exactAllowed,
        ignoringBatteryOptimizations: initialDiag.ignoringBatteryOptimizations,
        stagedFileCount: initialStaged.fileCount,
        nextScheduledAt: null,
        lastAlarmFiredMs: initialDiag.lastFiredMs,
        lastAlarmStatus: initialDiag.lastStatus,
        lastAlarmError: initialDiag.lastError,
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
        ignoringBatteryOptimizations: initialDiag.ignoringBatteryOptimizations,
        stagedFileCount: initialStaged.fileCount,
        nextScheduledAt: null,
        lastAlarmFiredMs: initialDiag.lastFiredMs,
        lastAlarmStatus: initialDiag.lastStatus,
        lastAlarmError: initialDiag.lastError,
        usingNativeAudioParity: true,
      };
    }

    const neededSlots = collectUniqueCanonicalSlots(settings);
    const nextOcc = calculateNextOccurrence(
      now,
      settings.frequencyMinutes,
      settings.activeWindow,
      activeDaysSet
    );
    const nextSlotKey = nextOcc
      ? toCanonicalSlotKey(settings.selectedVoiceId, nextOcc.getHours(), nextOcc.getMinutes())
      : (neededSlots[0] ?? null);

    const expectedFiles = [
      ...(settings.bellEnabled ? ['tc_bell.wav'] : []),
      ...neededSlots.map((s) => `tc_${s}.wav`),
    ];
    const stageMarker = `${settings.selectedVoiceId}:${settings.bellEnabled}:${neededSlots.join(',')}`;
    const existingSet = new Set(initialStaged.files);
    const sameVoice = initialStaged.marker?.startsWith(`${settings.selectedVoiceId}:`) ?? false;
    const alreadyCompletelyStaged =
      initialStaged.marker === stageMarker && expectedFiles.every((f) => existingSet.has(f));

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
      timeFormat: settings.timeFormat,
    };

    const forceRefresh = Boolean(options.force);
    const skipStaging = !forceRefresh && alreadyCompletelyStaged;

    if (skipStaging) {
      const res = await scheduleAndroidAlarmChain(JSON.stringify(nativeConfig));
      const diag = await getAndroidDiagnostics();
      const nextTrigger = res?.nextTriggerMs ? new Date(res.nextTriggerMs) : nextOcc;
      return {
        mode: 'android-exact-alarm',
        scheduledCount: res?.scheduled ? 1 : 0,
        permissionGranted,
        exactAlarmPermissionGranted: res?.exactAlarmAllowed ?? exactAllowed,
        ignoringBatteryOptimizations: diag.ignoringBatteryOptimizations,
        stagedFileCount: initialStaged.fileCount,
        nextScheduledAt: nextTrigger,
        lastAlarmFiredMs: diag.lastFiredMs,
        lastAlarmStatus: diag.lastStatus,
        lastAlarmError: diag.lastError,
        usingNativeAudioParity: true,
      };
    }

    // Stage bell + next upcoming slot first so we can arm the alarm immediately
    let initialStagedOk = true;
    if (settings.bellEnabled && !existingSet.has('tc_bell.wav')) {
      if (!(await stageBellIfNeeded())) {
        initialStagedOk = false;
      }
    }

    if (nextSlotKey) {
      const nextFilename = `tc_${nextSlotKey}.wav`;
      if (!sameVoice || !existingSet.has(nextFilename)) {
        if (!(await stageSingleSlot(settings.selectedVoiceId, nextSlotKey))) {
          initialStagedOk = false;
        }
      }
    }

    // Arm the alarm immediately once the next slot is ready
    const res = await scheduleAndroidAlarmChain(JSON.stringify(nativeConfig));

    // Stage remaining clips asynchronously without blocking schedule refresh
    void stageRemainingAndroidSlots(
      generation,
      settings.selectedVoiceId,
      neededSlots,
      nextSlotKey,
      sameVoice,
      existingSet,
      expectedFiles,
      stageMarker,
      initialStagedOk,
      options.onBackgroundStagingComplete
    );

    const [finalDiag, finalStaged] = await Promise.all([
      getAndroidDiagnostics(),
      getAndroidStagedState(),
    ]);
    const nextTrigger = res?.nextTriggerMs ? new Date(res.nextTriggerMs) : nextOcc;

    return {
      mode: 'android-exact-alarm',
      scheduledCount: res?.scheduled ? 1 : 0,
      permissionGranted,
      exactAlarmPermissionGranted: res?.exactAlarmAllowed ?? exactAllowed,
      ignoringBatteryOptimizations: finalDiag.ignoringBatteryOptimizations,
      stagedFileCount: finalStaged.fileCount,
      nextScheduledAt: nextTrigger,
      lastAlarmFiredMs: finalDiag.lastFiredMs,
      lastAlarmStatus: finalDiag.lastStatus,
      lastAlarmError: finalDiag.lastError,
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
      ignoringBatteryOptimizations: false,
      stagedFileCount: 0,
      nextScheduledAt: null,
      lastAlarmFiredMs: null,
      lastAlarmStatus: null,
      lastAlarmError: null,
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
      ignoringBatteryOptimizations: false,
      stagedFileCount: 0,
      nextScheduledAt: null,
      lastAlarmFiredMs: null,
      lastAlarmStatus: null,
      lastAlarmError: null,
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
      ignoringBatteryOptimizations: false,
      stagedFileCount: 0,
      nextScheduledAt: null,
      lastAlarmFiredMs: null,
      lastAlarmStatus: null,
      lastAlarmError: null,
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
      ignoringBatteryOptimizations: false,
      stagedFileCount: 0,
      nextScheduledAt: null,
      lastAlarmFiredMs: null,
      lastAlarmStatus: null,
      lastAlarmError: null,
      usingNativeAudioParity: isIosSoundRendererAvailable(),
    };
  }

  const neededSlots = collectUniqueCanonicalSlots(settings);
  let iosSoundsReady = false;
  if (Platform.OS === 'ios') {
    iosSoundsReady = await prepareIosActiveSounds(settings, neededSlots, Boolean(options.force));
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
      ignoringBatteryOptimizations: false,
      stagedFileCount: iosSoundsReady ? neededSlots.length : 0,
      nextScheduledAt: calculateNextOccurrence(
        now,
        settings.frequencyMinutes,
        settings.activeWindow,
        activeDaysSet
      ),
      lastAlarmFiredMs: null,
      lastAlarmStatus: null,
      lastAlarmError: null,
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
    ignoringBatteryOptimizations: false,
    stagedFileCount: iosSoundsReady ? neededSlots.length : 0,
    nextScheduledAt: plan.occurrences.length > 0 ? plan.occurrences[0] : null,
    lastAlarmFiredMs: null,
    lastAlarmStatus: null,
    lastAlarmError: null,
    usingNativeAudioParity: iosSoundsReady,
  };
}

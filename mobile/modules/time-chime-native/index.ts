import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export interface AndroidAlarmScheduleResult {
  scheduled: boolean;
  nextTriggerMs: number | null;
  exactAlarmAllowed: boolean;
}

export interface AndroidStagedState {
  marker: string | null;
  fileCount: number;
  files: string[];
}

export interface AndroidDiagnostics {
  nextTriggerMs: number | null;
  lastFiredMs: number | null;
  lastStatus: string | null;
  lastError: string | null;
  ignoringBatteryOptimizations: boolean;
}

interface TimeChimeNativeModuleInterface {
  clearIosActiveSounds(): Promise<number>;
  renderIosActiveSound(
    voiceAssetUri: string,
    bellAssetUri: string | null,
    outputFilename: string,
    volumePercent: number,
    speechRate: number,
    bellEnabled: boolean
  ): Promise<string>;
  canScheduleExactAlarms(): Promise<boolean>;
  openExactAlarmSettings(): Promise<boolean>;
  isIgnoringBatteryOptimizations(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  markSlotPlayed(slotBoundaryMs: number): Promise<void>;
  getAndroidStagedState(): Promise<AndroidStagedState>;
  setAndroidStagedMarker(marker: string): Promise<void>;
  pruneAndroidStagedAudio(keepFilenames: string[]): Promise<number>;
  clearAndroidStagedAudio(): Promise<number>;
  stageAndroidAudioFile(sourceUri: string, targetFilename: string): Promise<string>;
  scheduleAndroidAlarmChain(configJson: string): Promise<AndroidAlarmScheduleResult>;
  scheduleTestAndroidAlarm(delaySeconds: number): Promise<AndroidAlarmScheduleResult>;
  cancelAndroidAlarmChain(): Promise<void>;
  getAndroidDiagnostics(): Promise<AndroidDiagnostics>;
}

const NativeTimeChime =
  requireOptionalNativeModule<TimeChimeNativeModuleInterface>('TimeChimeNative');

export function isNativeModuleAvailable(): boolean {
  return NativeTimeChime !== null;
}

export function isIosSoundRendererAvailable(): boolean {
  return Platform.OS === 'ios' && NativeTimeChime !== null;
}

export function isAndroidAlarmAvailable(): boolean {
  return Platform.OS === 'android' && NativeTimeChime !== null;
}

export async function clearIosActiveSounds(): Promise<number> {
  if (!NativeTimeChime || Platform.OS !== 'ios') return 0;
  return NativeTimeChime.clearIosActiveSounds();
}

export async function renderIosActiveSound(
  voiceAssetUri: string,
  bellAssetUri: string | null,
  outputFilename: string,
  volumePercent: number,
  speechRate: number,
  bellEnabled: boolean
): Promise<string | null> {
  if (!NativeTimeChime || Platform.OS !== 'ios') return null;
  return NativeTimeChime.renderIosActiveSound(
    voiceAssetUri,
    bellAssetUri,
    outputFilename,
    volumePercent,
    speechRate,
    bellEnabled
  );
}

export async function canScheduleExactAlarms(): Promise<boolean> {
  if (!NativeTimeChime || Platform.OS !== 'android') return false;
  return NativeTimeChime.canScheduleExactAlarms();
}

export async function openExactAlarmSettings(): Promise<boolean> {
  if (!NativeTimeChime || Platform.OS !== 'android') return false;
  return NativeTimeChime.openExactAlarmSettings();
}

export async function isIgnoringBatteryOptimizations(): Promise<boolean> {
  if (!NativeTimeChime || Platform.OS !== 'android') return false;
  return NativeTimeChime.isIgnoringBatteryOptimizations();
}

export async function openBatteryOptimizationSettings(): Promise<boolean> {
  if (!NativeTimeChime || Platform.OS !== 'android') return false;
  return NativeTimeChime.openBatteryOptimizationSettings();
}

export async function markAndroidSlotPlayed(slotBoundaryMs: number): Promise<void> {
  if (!NativeTimeChime || Platform.OS !== 'android') return;
  await NativeTimeChime.markSlotPlayed(slotBoundaryMs);
}

export async function getAndroidStagedState(): Promise<AndroidStagedState> {
  if (!NativeTimeChime || Platform.OS !== 'android') {
    return { marker: null, fileCount: 0, files: [] };
  }
  return NativeTimeChime.getAndroidStagedState();
}

export async function setAndroidStagedMarker(marker: string): Promise<void> {
  if (!NativeTimeChime || Platform.OS !== 'android') return;
  await NativeTimeChime.setAndroidStagedMarker(marker);
}

export async function pruneAndroidStagedAudio(keepFilenames: string[]): Promise<number> {
  if (!NativeTimeChime || Platform.OS !== 'android') return 0;
  return NativeTimeChime.pruneAndroidStagedAudio(keepFilenames);
}

export async function clearAndroidStagedAudio(): Promise<number> {
  if (!NativeTimeChime || Platform.OS !== 'android') return 0;
  return NativeTimeChime.clearAndroidStagedAudio();
}

export async function stageAndroidAudioFile(
  sourceUri: string,
  targetFilename: string
): Promise<string | null> {
  if (!NativeTimeChime || Platform.OS !== 'android') return null;
  return NativeTimeChime.stageAndroidAudioFile(sourceUri, targetFilename);
}

export async function scheduleAndroidAlarmChain(
  configJson: string
): Promise<AndroidAlarmScheduleResult | null> {
  if (!NativeTimeChime || Platform.OS !== 'android') return null;
  return NativeTimeChime.scheduleAndroidAlarmChain(configJson);
}

export async function scheduleTestAndroidAlarm(
  delaySeconds: number = 10
): Promise<AndroidAlarmScheduleResult | null> {
  if (!NativeTimeChime || Platform.OS !== 'android') return null;
  return NativeTimeChime.scheduleTestAndroidAlarm(delaySeconds);
}

export async function cancelAndroidAlarmChain(): Promise<void> {
  if (!NativeTimeChime || Platform.OS !== 'android') return;
  await NativeTimeChime.cancelAndroidAlarmChain();
}

export async function getAndroidDiagnostics(): Promise<AndroidDiagnostics> {
  if (!NativeTimeChime || Platform.OS !== 'android') {
    return {
      nextTriggerMs: null,
      lastFiredMs: null,
      lastStatus: null,
      lastError: null,
      ignoringBatteryOptimizations: false,
    };
  }
  return NativeTimeChime.getAndroidDiagnostics();
}

import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export interface AndroidAlarmScheduleResult {
  scheduled: boolean;
  nextTriggerMs: number | null;
  exactAlarmAllowed: boolean;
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
  clearAndroidStagedAudio(): Promise<number>;
  stageAndroidAudioFile(sourceUri: string, targetFilename: string): Promise<string>;
  scheduleAndroidAlarmChain(configJson: string): Promise<AndroidAlarmScheduleResult>;
  cancelAndroidAlarmChain(): Promise<void>;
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

export async function cancelAndroidAlarmChain(): Promise<void> {
  if (!NativeTimeChime || Platform.OS !== 'android') return;
  await NativeTimeChime.cancelAndroidAlarmChain();
}

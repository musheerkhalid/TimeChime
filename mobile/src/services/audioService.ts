import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { BELL_ASSET, getVoiceClipAsset, type VoiceAssetModule } from '../assets/voiceAssetMap';
import { toCanonicalSlotKey } from '../core/timeSlotMapper';
import type { TimeChimeSettings } from '../core/types';

export interface PlayChimeOptions {
  voiceId: string;
  slotKey: string;
  volumePercent: number;
  speechRate: number;
  bellEnabled: boolean;
}

let audioModeConfigured = false;
let activePlayer: AudioPlayer | null = null;
let activeCancel: (() => void) | null = null;
let playbackGeneration = 0;

async function ensureAudioMode(): Promise<void> {
  if (audioModeConfigured) return;
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      interruptionMode: 'duckOthers',
      allowsRecording: false,
      shouldRouteThroughEarpiece: false,
    });
    audioModeConfigured = true;
  } catch {
    // Ignore audio mode configuration errors on unsupported platforms (e.g. web preview)
  }
}

function cleanupPlayer(player: AudioPlayer | null): void {
  if (!player) return;
  try {
    player.pause();
  } catch {
    // Ignore pause errors if already unloaded
  }
  try {
    player.remove();
  } catch {
    // Ignore release errors
  }
}

function playSingleAsset(
  source: VoiceAssetModule,
  volumePercent: number,
  playbackRate: number,
  generation: number
): Promise<boolean> {
  return new Promise((resolve) => {
    if (generation !== playbackGeneration) {
      resolve(false);
      return;
    }

    const player = createAudioPlayer(source, { updateInterval: 100 });
    activePlayer = player;

    const clampedVolume = Math.max(0, Math.min(1, volumePercent / 100));
    const clampedRate = Math.max(0.5, Math.min(2.0, playbackRate));

    player.volume = clampedVolume;
    player.shouldCorrectPitch = true;
    if (Math.abs(clampedRate - 1.0) > 0.01) {
      player.setPlaybackRate(clampedRate, 'high');
    }

    let settled = false;
    let subscription: { remove: () => void } | null = null;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      if (safetyTimer) clearTimeout(safetyTimer);
      try {
        subscription?.remove();
      } catch {
        // Ignore
      }
      if (activePlayer === player) {
        activePlayer = null;
      }
      if (activeCancel === cancel) {
        activeCancel = null;
      }
      cleanupPlayer(player);
      resolve(completed);
    };

    const cancel = () => finish(false);
    activeCancel = cancel;

    subscription = player.addListener('playbackStatusUpdate', (status) => {
      if (generation !== playbackGeneration) {
        finish(false);
        return;
      }
      if (status.error || status.didJustFinish) {
        finish(!status.error);
      }
    });

    // Safety timeout in case OS interruption suppresses didJustFinish
    safetyTimer = setTimeout(() => finish(false), 15000);

    try {
      player.play();
    } catch {
      finish(false);
    }
  });
}

function waitMs(ms: number, generation: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (generation !== playbackGeneration) {
      resolve(false);
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (activeCancel === cancel) {
        activeCancel = null;
      }
      resolve(completed);
    };

    const cancel = () => finish(false);
    activeCancel = cancel;
    timer = setTimeout(() => finish(generation === playbackGeneration), ms);
  });
}

export function stopPlayback(): void {
  playbackGeneration += 1;
  if (activeCancel) {
    activeCancel();
    activeCancel = null;
  }
  if (activePlayer) {
    cleanupPlayer(activePlayer);
    activePlayer = null;
  }
}

export async function playChime(options: PlayChimeOptions): Promise<boolean> {
  stopPlayback();
  const generation = playbackGeneration;

  await ensureAudioMode();
  if (generation !== playbackGeneration) {
    return false;
  }

  const parsedHour = Number.parseInt(options.slotKey.slice(0, 2), 10);
  const parsedMinute = Number.parseInt(options.slotKey.slice(2, 4), 10);
  const canonicalSlot =
    Number.isFinite(parsedHour) && Number.isFinite(parsedMinute)
      ? toCanonicalSlotKey(options.voiceId, parsedHour, parsedMinute)
      : options.slotKey;

  const voiceAsset = getVoiceClipAsset(options.voiceId, canonicalSlot);
  if (!voiceAsset) {
    return false;
  }

  if (options.bellEnabled) {
    const bellDone = await playSingleAsset(BELL_ASSET, options.volumePercent, 1.0, generation);
    if (!bellDone || generation !== playbackGeneration) {
      return false;
    }
    const waited = await waitMs(250, generation);
    if (!waited || generation !== playbackGeneration) {
      return false;
    }
  }

  return playSingleAsset(voiceAsset, options.volumePercent, options.speechRate, generation);
}

export async function playPreview(voiceId: string, settings: TimeChimeSettings): Promise<boolean> {
  return playChime({
    voiceId,
    slotKey: '1015',
    volumePercent: settings.voiceVolumePercent,
    speechRate: settings.speechRate,
    bellEnabled: settings.bellEnabled,
  });
}

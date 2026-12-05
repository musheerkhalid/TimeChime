import {
  applyVolumeAndSpeed,
  combineBellAndVoice,
  encodeWavPcm16Mono,
  parseWavPcm16,
  renderChimeWav,
} from '../audioPcmProcessor';

function makeSineWav(sampleRate: number, frameCount: number, amplitude: number = 10000): Uint8Array {
  const samples = new Int16Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    samples[i] = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  }
  return encodeWavPcm16Mono(samples, sampleRate);
}

describe('audioPcmProcessor', () => {
  test('applyVolumeAndSpeed scales amplitude at 50% and mutes at 0%', () => {
    const sampleRate = 16000;
    const raw = makeSineWav(sampleRate, 1600, 12000);

    const halfVol = parseWavPcm16(applyVolumeAndSpeed(raw, 1.0, 50));
    const orig = parseWavPcm16(raw);
    expect(halfVol.sampleRate).toBe(sampleRate);
    expect(halfVol.samples.length).toBe(orig.samples.length);
    for (let i = 0; i < orig.samples.length; i++) {
      expect(Math.abs(halfVol.samples[i] - Math.round(orig.samples[i] * 0.5))).toBeLessThanOrEqual(1);
    }

    const muted = parseWavPcm16(applyVolumeAndSpeed(raw, 1.0, 0));
    for (let i = 0; i < muted.samples.length; i++) {
      expect(muted.samples[i]).toBe(0);
    }
  });

  test('applyVolumeAndSpeed halves duration at 2.0x and doubles duration at 0.5x', () => {
    const sampleRate = 16000;
    const frameCount = 1600;
    const raw = makeSineWav(sampleRate, frameCount);

    const fast = parseWavPcm16(applyVolumeAndSpeed(raw, 2.0, 100));
    expect(fast.sampleRate).toBe(sampleRate);
    expect(fast.samples.length).toBe(frameCount / 2);

    const slow = parseWavPcm16(applyVolumeAndSpeed(raw, 0.5, 100));
    expect(slow.sampleRate).toBe(sampleRate);
    expect(slow.samples.length).toBe(frameCount * 2);
  });

  test('applyVolumeAndSpeed returns original buffer on 100% volume and 1.0x speed fast path', () => {
    const raw = makeSineWav(16000, 800);
    const out = applyVolumeAndSpeed(raw, 1.0, 100);
    expect(out).toBe(raw);
  });

  test('combineBellAndVoice inserts 250ms silence between bell (1.0x) and resampled voice', () => {
    const sampleRate = 16000;
    const bellFrames = 800; // 50ms
    const voiceFrames = 1600; // 100ms
    const bell = makeSineWav(sampleRate, bellFrames, 8000);
    const voice = makeSineWav(sampleRate, voiceFrames, 10000);

    const combinedBytes = combineBellAndVoice(bell, voice, 2.0, 50, 250);
    const parsed = parseWavPcm16(combinedBytes);

    const expectedSilence = 4000; // 16000 * 0.25
    const expectedVoiceFrames = voiceFrames / 2;
    expect(parsed.sampleRate).toBe(sampleRate);
    expect(parsed.channels).toBe(1);
    expect(parsed.samples.length).toBe(bellFrames + expectedSilence + expectedVoiceFrames);

    // Silence gap must be all zeros
    for (let i = bellFrames; i < bellFrames + expectedSilence; i++) {
      expect(parsed.samples[i]).toBe(0);
    }
  });

  test('renderChimeWav enforces maxDurationSeconds cap for iOS UNNotificationSound', () => {
    const sampleRate = 16000;
    const bell = makeSineWav(sampleRate, 16000); // 1s
    const longVoice = makeSineWav(sampleRate, 16000 * 20); // 20s at 1.0x -> 40s at 0.5x

    const rendered = renderChimeWav({
      voiceWavBytes: longVoice,
      bellWavBytes: bell,
      speed: 0.5,
      volumePercent: 90,
      bellEnabled: true,
      maxDurationSeconds: 30,
    });

    const parsed = parseWavPcm16(rendered);
    expect(parsed.samples.length).toBe(sampleRate * 30);
  });
});

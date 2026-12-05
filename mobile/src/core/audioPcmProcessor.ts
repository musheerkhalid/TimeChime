export interface ParsedWavPcm16 {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  samples: Int16Array;
}

export interface RenderChimeWavOptions {
  voiceWavBytes: Uint8Array;
  bellWavBytes?: Uint8Array | null;
  speed: number;
  volumePercent: number;
  bellEnabled: boolean;
  silenceMs?: number;
  maxDurationSeconds?: number;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    bytes[offset + i] = text.charCodeAt(i);
  }
}

function clampInt16(value: number): number {
  const rounded = Math.round(value);
  if (rounded < -32768) return -32768;
  if (rounded > 32767) return 32767;
  return rounded;
}

export function parseWavPcm16(wavBytes: Uint8Array): ParsedWavPcm16 {
  if (wavBytes.length < 44) {
    throw new Error('Invalid WAV buffer: shorter than 44 bytes');
  }

  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const riff = readAscii(wavBytes, 0, 4);
  const wave = readAscii(wavBytes, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`Invalid WAV header: ${riff}/${wave}`);
  }

  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= wavBytes.length) {
    const chunkId = readAscii(wavBytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(chunkDataStart, true);
      channels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, wavBytes.length - chunkDataStart);
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || channels > 2 || dataOffset < 0) {
    throw new Error(
      `Unsupported PCM WAV format (format=${audioFormat}, bits=${bitsPerSample}, ch=${channels})`
    );
  }

  const numValues = Math.floor(dataSize / 2);
  const samples = new Int16Array(numValues);
  for (let i = 0; i < numValues; i++) {
    samples[i] = view.getInt16(dataOffset + i * 2, true);
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    samples,
  };
}

export function encodeWavPcm16Mono(samples: Int16Array, sampleRate: number): Uint8Array {
  return encodeWavPcm16(samples, sampleRate, 1);
}

export function encodeWavPcm16(
  samples: Int16Array,
  sampleRate: number,
  channels: number = 1
): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);

  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(out, 36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }

  return out;
}

function processSamples(
  samples: Int16Array,
  channels: number,
  speed: number,
  volumePercent: number
): Int16Array {
  const clampedVolume = Math.max(0, Math.min(100, volumePercent));
  const gain = clampedVolume / 100;
  const clampedSpeed = Math.max(0.5, Math.min(2.0, speed));

  const inputFrames = Math.floor(samples.length / channels);
  if (inputFrames <= 0) {
    return new Int16Array(0);
  }

  const outputFrames = Math.max(1, Math.round(inputFrames / clampedSpeed));
  const out = new Int16Array(outputFrames * channels);

  for (let j = 0; j < outputFrames; j++) {
    const pos = j * clampedSpeed;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, inputFrames - 1);
    const frac = pos - i0;

    for (let c = 0; c < channels; c++) {
      const s0 = samples[i0 * channels + c];
      const s1 = samples[i1 * channels + c];
      const interpolated = s0 + frac * (s1 - s0);
      out[j * channels + c] = clampInt16(interpolated * gain);
    }
  }

  return out;
}

function toMonoSamples(samples: Int16Array, channels: number): Int16Array {
  if (channels === 1) return samples;
  const frames = Math.floor(samples.length / channels);
  const mono = new Int16Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      sum += samples[i * channels + c];
    }
    mono[i] = clampInt16(sum / channels);
  }
  return mono;
}

function resampleMonoRate(samples: Int16Array, srcRate: number, dstRate: number): Int16Array {
  if (srcRate === dstRate || samples.length === 0) return samples;
  const ratio = srcRate / dstRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Int16Array(outLength);

  for (let j = 0; j < outLength; j++) {
    const pos = j * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const frac = pos - i0;
    out[j] = clampInt16(samples[i0] + frac * (samples[i1] - samples[i0]));
  }
  return out;
}

export function applyVolumeAndSpeed(
  wavBytes: Uint8Array,
  speed: number,
  volumePercent: number
): Uint8Array {
  if (!wavBytes || wavBytes.length < 44) {
    return wavBytes ?? new Uint8Array(0);
  }

  if (volumePercent === 100 && Math.abs(speed - 1.0) < 0.01) {
    return wavBytes;
  }

  const parsed = parseWavPcm16(wavBytes);
  const processed = processSamples(parsed.samples, parsed.channels, speed, volumePercent);
  return encodeWavPcm16(processed, parsed.sampleRate, parsed.channels);
}

export function combineBellAndVoice(
  bellWavBytes: Uint8Array,
  voiceWavBytes: Uint8Array,
  speed: number,
  volumePercent: number,
  silenceMs: number = 250
): Uint8Array {
  const bellParsed = parseWavPcm16(bellWavBytes);
  const voiceParsed = parseWavPcm16(voiceWavBytes);

  const targetRate = voiceParsed.sampleRate;

  const bellMono = resampleMonoRate(
    toMonoSamples(bellParsed.samples, bellParsed.channels),
    bellParsed.sampleRate,
    targetRate
  );
  const scaledBell = processSamples(bellMono, 1, 1.0, volumePercent);

  const silenceFrames = Math.max(0, Math.round((targetRate * silenceMs) / 1000));

  const voiceMono = toMonoSamples(voiceParsed.samples, voiceParsed.channels);
  const scaledVoice = processSamples(voiceMono, 1, speed, volumePercent);

  const combined = new Int16Array(scaledBell.length + silenceFrames + scaledVoice.length);
  combined.set(scaledBell, 0);
  // Silence frames remain 0
  combined.set(scaledVoice, scaledBell.length + silenceFrames);

  return encodeWavPcm16Mono(combined, targetRate);
}

export function renderChimeWav(options: RenderChimeWavOptions): Uint8Array {
  const maxDurationSeconds = options.maxDurationSeconds ?? 30;
  const silenceMs = options.silenceMs ?? 250;

  let rendered: Uint8Array;
  if (options.bellEnabled && options.bellWavBytes) {
    rendered = combineBellAndVoice(
      options.bellWavBytes,
      options.voiceWavBytes,
      options.speed,
      options.volumePercent,
      silenceMs
    );
  } else {
    rendered = applyVolumeAndSpeed(options.voiceWavBytes, options.speed, options.volumePercent);
  }

  // Enforce max duration (e.g. <= 30s for iOS UNNotificationSound)
  const parsed = parseWavPcm16(rendered);
  const maxFrames = Math.floor(parsed.sampleRate * maxDurationSeconds);
  const currentFrames = Math.floor(parsed.samples.length / parsed.channels);

  if (currentFrames > maxFrames && maxFrames > 0) {
    const trimmed = parsed.samples.slice(0, maxFrames * parsed.channels);
    return encodeWavPcm16(trimmed, parsed.sampleRate, parsed.channels);
  }

  return rendered;
}

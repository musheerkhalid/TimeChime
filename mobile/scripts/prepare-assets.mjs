import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MOBILE_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(MOBILE_ROOT, '..');
const SOURCE_VOICES_DIR = path.join(REPO_ROOT, 'assets', 'voices');
const OUTPUT_VOICES_DIR = path.join(MOBILE_ROOT, 'assets', 'voices');
const GENERATED_ASSETS_DIR = path.join(MOBILE_ROOT, 'src', 'assets');

const TARGET_SAMPLE_RATE = 16000;

const ENGLISH_VOICES = [
  'af_heart',
  'af_bella',
  'bf_emma',
  'am_michael',
  'am_eric',
  'bm_george',
];

const HINDI_VOICES = ['hf_alpha', 'hm_omega'];

function buildSlotKeys(hours) {
  const keys = [];
  for (const h of hours) {
    for (const m of [0, 15, 30, 45]) {
      keys.push(`${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}`);
    }
  }
  return keys;
}

const SLOTS_12H = buildSlotKeys(Array.from({ length: 12 }, (_, i) => i));
const SLOTS_24H = buildSlotKeys(Array.from({ length: 24 }, (_, i) => i));

function parseWavPcm16(buffer) {
  if (buffer.length < 44) {
    throw new Error('Invalid WAV buffer: too short');
  }
  const riff = buffer.toString('ascii', 0, 4);
  const wave = buffer.toString('ascii', 8, 12);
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

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ') {
      audioFormat = buffer.readUInt16LE(chunkDataStart);
      channels = buffer.readUInt16LE(chunkDataStart + 2);
      sampleRate = buffer.readUInt32LE(chunkDataStart + 4);
      bitsPerSample = buffer.readUInt16LE(chunkDataStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, buffer.length - chunkDataStart);
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || channels !== 1 || dataOffset < 0) {
    throw new Error(
      `Unsupported WAV format (format=${audioFormat}, bits=${bitsPerSample}, ch=${channels})`
    );
  }

  const numSamples = Math.floor(dataSize / 2);
  const samples = new Int16Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    samples[i] = buffer.readInt16LE(dataOffset + i * 2);
  }

  return { sampleRate, samples };
}

function resampleLinear(samples, srcRate, dstRate) {
  if (srcRate === dstRate) {
    return samples;
  }
  const ratio = srcRate / dstRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Int16Array(outLength);

  for (let j = 0; j < outLength; j++) {
    const pos = j * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const frac = pos - i0;
    const interpolated = samples[i0] + frac * (samples[i1] - samples[i0]);
    out[j] = Math.max(-32768, Math.min(32767, Math.round(interpolated)));
  }

  return out;
}

function encodeWavPcm16Mono(samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i++) {
    buffer.writeInt16LE(samples[i], 44 + i * 2);
  }

  return buffer;
}

function generateBellSamples(sampleRate) {
  const duration = 0.85;
  const numSamples = Math.floor(sampleRate * duration);
  const samples = new Int16Array(numSamples);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1.0, t / 0.006);
    const decay1 = Math.exp(-4.0 * t);
    const decay2 = Math.exp(-6.5 * t);
    const decay3 = Math.exp(-9.0 * t);

    const wave =
      0.6 * Math.sin(2 * Math.PI * 880.0 * t) * decay1 +
      0.3 * Math.sin(2 * Math.PI * 1760.0 * t) * decay2 +
      0.1 * Math.sin(2 * Math.PI * 2640.0 * t) * decay3;

    const val = attack * wave * 32767 * 0.7;
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(val)));
  }

  return samples;
}

function main() {
  if (!fs.existsSync(SOURCE_VOICES_DIR)) {
    throw new Error(`Source voices directory not found: ${SOURCE_VOICES_DIR}`);
  }

  fs.mkdirSync(OUTPUT_VOICES_DIR, { recursive: true });
  fs.mkdirSync(GENERATED_ASSETS_DIR, { recursive: true });

  // Remove stale tc_*.wav files if re-running
  for (const existing of fs.readdirSync(OUTPUT_VOICES_DIR)) {
    if (existing.startsWith('tc_') && existing.endsWith('.wav')) {
      fs.unlinkSync(path.join(OUTPUT_VOICES_DIR, existing));
    }
  }

  const voiceEntries = [];
  let totalBytes = 0;
  let totalClips = 0;

  const voiceSpecs = [
    ...ENGLISH_VOICES.map((id) => ({ id, slots: SLOTS_12H })),
    ...HINDI_VOICES.map((id) => ({ id, slots: SLOTS_24H })),
  ];

  for (const { id: voiceId, slots } of voiceSpecs) {
    const slotMap = {};
    for (const slotKey of slots) {
      const srcPath = path.join(SOURCE_VOICES_DIR, voiceId, `${slotKey}.wav`);
      if (!fs.existsSync(srcPath)) {
        throw new Error(`Missing source clip: ${srcPath}`);
      }

      const raw = fs.readFileSync(srcPath);
      const { sampleRate, samples } = parseWavPcm16(raw);
      const resampled = resampleLinear(samples, sampleRate, TARGET_SAMPLE_RATE);
      const outBuffer = encodeWavPcm16Mono(resampled, TARGET_SAMPLE_RATE);

      const outFilename = `tc_${voiceId}_${slotKey}.wav`;
      const outPath = path.join(OUTPUT_VOICES_DIR, outFilename);
      fs.writeFileSync(outPath, outBuffer);

      totalBytes += outBuffer.length;
      totalClips += 1;

      slotMap[slotKey] = outFilename;
    }
    voiceEntries.push({ voiceId, slotMap });
  }

  // Synthesize harmonized bell WAV
  const bellSamples = generateBellSamples(TARGET_SAMPLE_RATE);
  const bellBuffer = encodeWavPcm16Mono(bellSamples, TARGET_SAMPLE_RATE);
  const bellFilename = 'tc_bell.wav';
  fs.writeFileSync(path.join(OUTPUT_VOICES_DIR, bellFilename), bellBuffer);
  totalBytes += bellBuffer.length;

  // Copy app icon assets
  const sourceIcon = path.join(REPO_ROOT, 'assets', 'app_icon.png');
  if (fs.existsSync(sourceIcon)) {
    for (const targetName of ['icon.png', 'adaptive-icon.png', 'splash-icon.png', 'favicon.png']) {
      fs.copyFileSync(sourceIcon, path.join(MOBILE_ROOT, 'assets', targetName));
    }
  }

  // Remove legacy notificationSounds.json if present (assets are no longer duplicated in res/raw or Xcode resources)
  const soundsJsonPath = path.join(GENERATED_ASSETS_DIR, 'notificationSounds.json');
  if (fs.existsSync(soundsJsonPath)) {
    fs.unlinkSync(soundsJsonPath);
  }

  // Generate voiceAssetMap.ts with static require() calls for Metro
  const lines = [
    '// Auto-generated by scripts/prepare-assets.mjs — do not edit manually.',
    '',
    'export type VoiceAssetModule = number;',
    '',
    "export const BELL_ASSET: VoiceAssetModule = require('../../assets/voices/tc_bell.wav');",
    '',
    'export const VOICE_CLIPS: Record<string, Record<string, VoiceAssetModule>> = {',
  ];

  for (const { voiceId, slotMap } of voiceEntries) {
    lines.push(`  ${voiceId}: {`);
    for (const [slotKey, filename] of Object.entries(slotMap)) {
      lines.push(`    '${slotKey}': require('../../assets/voices/${filename}'),`);
    }
    lines.push('  },');
  }

  lines.push('};');
  lines.push('');
  lines.push('export function getVoiceClipAsset(voiceId: string, slotKey: string): VoiceAssetModule | undefined {');
  lines.push('  return VOICE_CLIPS[voiceId]?.[slotKey];');
  lines.push('}');
  lines.push('');
  lines.push('export function getNotificationSoundFilename(voiceId: string, slotKey: string): string {');
  lines.push('  return `tc_${voiceId}_${slotKey}.wav`;');
  lines.push('}');
  lines.push('');

  fs.writeFileSync(path.join(GENERATED_ASSETS_DIR, 'voiceAssetMap.ts'), lines.join('\n'), 'utf8');

  const sizeMb = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `Prepared ${totalClips} voice clips + 1 bell (${totalClips + 1} WAV files, ${sizeMb} MB total at ${TARGET_SAMPLE_RATE} Hz).`
  );
}

main();

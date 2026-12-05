import type { VoiceProfile } from './types';

export const VOICE_CATALOG: VoiceProfile[] = [
  {
    id: 'af_heart',
    displayName: 'Heart (US Expressive)',
    gender: 'Female',
    locale: 'en-US',
    regionTag: 'US',
    accent: 'American',
    description: 'Warm, expressive American female voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: "It's ten fifteen.",
  },
  {
    id: 'af_bella',
    displayName: 'Bella (US Warm)',
    gender: 'Female',
    locale: 'en-US',
    regionTag: 'US',
    accent: 'American',
    description: 'Warm, inviting conversational American female voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: "It's ten fifteen.",
  },
  {
    id: 'bf_emma',
    displayName: 'Emma (British Formal)',
    gender: 'Female',
    locale: 'en-GB',
    regionTag: 'GB',
    accent: 'British',
    description: 'Clear, refined British female voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: "It's ten fifteen.",
  },
  {
    id: 'am_michael',
    displayName: 'Michael (US Rich)',
    gender: 'Male',
    locale: 'en-US',
    regionTag: 'US',
    accent: 'American',
    description: 'Rich, steady American male voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: "It's ten fifteen.",
  },
  {
    id: 'am_eric',
    displayName: 'Eric (US Grounded)',
    gender: 'Male',
    locale: 'en-US',
    regionTag: 'US',
    accent: 'American',
    description: 'Grounded, natural American male voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: "It's ten fifteen.",
  },
  {
    id: 'bm_george',
    displayName: 'George (British Warm)',
    gender: 'Male',
    locale: 'en-GB',
    regionTag: 'GB',
    accent: 'British',
    description: 'Warm, articulate British male voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: "It's ten fifteen.",
  },
  {
    id: 'hf_alpha',
    displayName: 'Alpha (Hindi Expressive)',
    gender: 'Female',
    locale: 'hi-IN',
    regionTag: 'IN',
    accent: 'Indian',
    description: 'Expressive Devanagari Hindi female voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: 'अभी सुबह के सवा दस बजे हैं।',
  },
  {
    id: 'hm_omega',
    displayName: 'Omega (Hindi Natural)',
    gender: 'Male',
    locale: 'hi-IN',
    regionTag: 'IN',
    accent: 'Indian',
    description: 'Natural Devanagari Hindi male voice',
    engine: 'Kokoro-82M Neural',
    licenseRecord: 'Apache-2.0',
    sampleText: 'अभी सुबह के सवा दस बजे हैं।',
  },
];

export function getVoiceById(voiceId: string): VoiceProfile | undefined {
  return VOICE_CATALOG.find((v) => v.id === voiceId);
}

export function getVoiceLanguage(voiceIdOrLocale: string): 'en' | 'hi' {
  const normalized = voiceIdOrLocale.toLowerCase();
  if (normalized.startsWith('hi') || normalized.startsWith('hf_') || normalized.startsWith('hm_')) {
    return 'hi';
  }
  return 'en';
}

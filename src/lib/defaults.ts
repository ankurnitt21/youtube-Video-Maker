import type { ChannelConfig, Episode, Pillar, StudioWorkspace } from '../types/studio';

export const PILOT_PRESETS = {
  market_report_6_4_2: {
    label: 'Market Report 6 / 4 / 2 (Recommended)',
    mix: { personalFinance: 6, business: 4, scams: 2, economicHistory: 0 },
    description: '50% Personal Finance anchor, 30% Business Docs co-anchor, 20% SEBI/Digital Scams. Economic History moves to Phase 2.',
  },
  playbook_4_4_3_1: {
    label: 'Original Playbook 4 / 4 / 3 / 1',
    mix: { personalFinance: 4, business: 4, scams: 3, economicHistory: 1 },
    description: 'Original 12-video pilot allocation including 1 Economic History episode.',
  },
  custom: {
    label: 'Custom Allocation',
    mix: { personalFinance: 4, business: 4, scams: 2, economicHistory: 2 },
    description: 'Set your own 12-video pilot counts across the four pillars.',
  },
} as const;

export const PILLARS: Pillar[] = [
  'Personal Finance & Money Stories',
  'Business Documentaries',
  'Scam Protection',
  'Economic History',
];

export const DEFAULT_CONFIG: ChannelConfig = {
  channelName: 'Hindi/Hinglish Documentary Studio',
  channelPromise:
    'Stories that explain how money is earned, managed, multiplied, misplaced and lost in everyday Indian life, businesses and consumer systems.',
  audience: 'India-first Hindi/Hinglish viewers (primarily mobile, 63%+)',
  pilotPreset: 'market_report_6_4_2',
  pilotMix: {
    personalFinance: 6,
    business: 4,
    scams: 2,
    economicHistory: 0,
  },
  ttsEngine: 'sarvam',
  audioFormat: 'wav',
  speakingWpm: 140,
  targetMinMinutes: 14,
  targetMaxMinutes: 18,
  imageDensityMode: 'beat_driven',
  softImageMin: 35,
  softImageMax: 55,
  enableRecurringHost: true,
  hostName: 'Guide Narrator (C01)',
  hostDescription:
    'Approachable, calm Indian storyteller in smart-casual attire (muted navy overshirt, crisp white tee, clean round spectacles) acting as a curious guide — never a credentialed financial/legal advisor.',
  seriesTags: ['Asli Hisaab', 'Brand Paradox', 'Money Trail'],
  midjourneyParams: '--ar 16:9 --v 6.1 --style raw',
  defaultFrameRate: 25,
  enforceSurveyOfIndiaMaps: true,
  enforcePublicSourceSheet: true,
  enforceUnlisted24hCheck: true,
  enforceInauthenticContentRule: true,
  allowAiSyntheticDisclosureReview: true,
  enforceEverydayHinglish: true,
};

export const DEFAULT_WORKSPACE: StudioWorkspace = {
  schemaVersion: 2,
  config: DEFAULT_CONFIG,
  episodes: [],
  activeEpisodeId: null,
};

export function createNewEpisode(input: {
  episodeNumber: number;
  title: string;
  pillar: Pillar;
  targetAudienceProblem?: string;
  geography?: string;
  dateRangeCutoff?: string;
  entityScope?: string;
  constraints?: string;
}): Episode {
  const now = new Date().toISOString();
  return {
    id: `ep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    episodeNumber: input.episodeNumber,
    title: input.title.trim(),
    pillar: input.pillar,
    targetAudienceProblem:
      input.targetAudienceProblem?.trim() ||
      'Explain the underlying financial or business mechanism clearly for everyday Indian viewers.',
    geography: input.geography?.trim() || 'India',
    dateRangeCutoff: input.dateRangeCutoff?.trim() || '',
    entityScope: input.entityScope?.trim() || '',
    constraints: input.constraints?.trim() || '',
    createdAt: now,
    updatedAt: now,
    sources: [],
  };
}

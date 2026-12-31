export type Pillar =
  | 'Business Documentaries'
  | 'Personal Finance & Money Stories'
  | 'Scam Protection'
  | 'Economic History';

export type PilotPreset = 'market_report_6_4_2' | 'playbook_4_4_3_1' | 'custom';
export type TtsEngine = 'sarvam' | 'human' | 'elevenlabs';
export type AudioFormat = 'wav' | 'mp3';
export type ImageDensityMode = 'beat_driven' | 'soft_target';

export type ClaimType =
  | 'fact'
  | 'calculation'
  | 'allegation'
  | 'interpretation'
  | 'illustrative_assumption';

export type ClaimStatus =
  | 'verified'
  | 'partly_verified'
  | 'disputed'
  | 'unsupported'
  | 'outdated'
  | 'not_checked';

export type ResearchReleaseDecision =
  | 'READY FOR SCRIPT'
  | 'READY WITH QUALIFICATIONS'
  | 'NOT READY';

export type AuditStatus = 'PASS' | 'FAIL' | 'NOT VERIFIABLE' | 'NOT APPLICABLE';
export type AuditSeverity = 'Critical' | 'Major' | 'Minor';
export type FinalReleaseDecision =
  | 'PRODUCTION-READY HANDOFF'
  | 'READY WITH LIMITATIONS'
  | 'NOT READY';

export type StudioView =
  | 'overview'
  | 'intake'
  | 'stage01'
  | 'stage02'
  | 'stage03'
  | 'stage04'
  | 'stage05'
  | 'stage06'
  | 'playbook'
  | 'settings';

export interface PilotMix {
  personalFinance: number;
  business: number;
  scams: number;
  economicHistory: number;
}

export interface ChannelConfig {
  channelName: string;
  channelPromise: string;
  audience: string;
  pilotPreset: PilotPreset;
  pilotMix: PilotMix;
  ttsEngine: TtsEngine;
  audioFormat: AudioFormat;
  speakingWpm: number;
  targetMinMinutes: number;
  targetMaxMinutes: number;
  imageDensityMode: ImageDensityMode;
  softImageMin: number;
  softImageMax: number;
  enableRecurringHost: boolean;
  hostName: string;
  hostDescription: string;
  seriesTags: string[];
  midjourneyParams: string;
  defaultFrameRate: number;
  enforceSurveyOfIndiaMaps: boolean;
  enforcePublicSourceSheet: boolean;
  enforceUnlisted24hCheck: boolean;
  enforceInauthenticContentRule: boolean;
  allowAiSyntheticDisclosureReview: boolean;
  enforceEverydayHinglish: boolean;
}

export interface ResearchSource {
  id: string;
  title: string;
  fileName: string;
  fileType: 'md' | 'txt' | 'csv' | 'json' | 'html' | 'pdf' | 'paste';
  sizeBytes: number;
  textContent: string;
  pdfBase64?: string;
  role: string;
  dateVersion: string;
  reviewStatus: 'read' | 'partial' | 'unreadable';
  limitations: string;
  addedAt: string;
}

export interface ClaimItem {
  id: string;
  proposition: string;
  type: ClaimType;
  sourceTitle: string;
  publisher: string;
  sourceRef: string;
  sourceClass: 'primary' | 'secondary' | 'tertiary' | 'illustrative';
  evidenceLocation: string;
  publicationDate: string;
  periodDescribed: string;
  entityScope: string;
  geography: string;
  unitDenominator: string;
  status: ClaimStatus;
  confidence: 'high' | 'medium' | 'low';
  confidenceReason: string;
  intendedBeat: string;
  requiredQualification: string;
}

export interface CalculationItem {
  id: string;
  title: string;
  formula: string;
  inputs: string;
  sourceRef: string;
  assumptions: string;
  result: string;
  scopePeriodUnit: string;
  isIllustrative: boolean;
}

export interface GapConflictItem {
  id: string;
  kind: 'gap' | 'contradiction' | 'uncertainty';
  item: string;
  whyItMatters: string;
  resolutionMethod: string;
  canProceed: boolean;
  requiredQualification: string;
}

export interface StoryBlueprint {
  centralQuestion: string;
  viewerPromise: string;
  freshAngle: string;
  noveltyEvidence: string;
  humanEntryPoint: string;
  protagonistStatus: 'real' | 'composite' | 'fictional' | 'system_only';
  goalStakesObstacle: string;
  mechanismExplained: string;
  evidenceTrailClaimIds: string[];
  turningPoints: string[];
  payoff: string;
  viewerTakeaway: string;
  risks: string;
  narrativeArchitecture: string;
}

export interface Stage01Data {
  generatedAt: string;
  inputInventoryNotes: string;
  noveltyAssessment: string;
  researchDossierSummary: string;
  claims: ClaimItem[];
  calculations: CalculationItem[];
  gapsAndConflicts: GapConflictItem[];
  prohibitedClaims: string[];
  storyBlueprint: StoryBlueprint;
  sourceRegister: Array<{
    title: string;
    publisher: string;
    dateOrPeriod: string;
    reference: string;
    sourceClass: string;
    supportedClaimIds: string[];
  }>;
  releaseDecision: ResearchReleaseDecision;
  releaseRationale: string;
  overrideNotReady?: boolean;
}

export interface ScriptBeat {
  beatId: string;
  narration: string;
  claimIds: string[];
  emotionalBeat: string;
  visualNeed: string;
  graphicCallout: string;
}

export interface ScriptScene {
  sceneId: string;
  title: string;
  purpose: string;
  viewerQuestion: string;
  storytellingMode?:
    | 'mystery'
    | 'investigation'
    | 'visual_demo'
    | 'comparison'
    | 'human_dilemma'
    | 'business_challenge'
    | 'payoff';
  scopeLabel?: 'standalone' | 'consolidated' | 'mixed_labeled' | 'not_applicable';
  transition: string;
  beats: ScriptBeat[];
}

export interface PronunciationEntry {
  term: string;
  pronunciation: string;
  notes: string;
}

export interface Stage02Data {
  generatedAt: string;
  scriptVersion: string;
  isLocked: boolean;
  lockedAt?: string;
  recurringThread?: string;
  retentionPassNotes?: string[];
  storyEngine: {
    centralQuestion: string;
    viewerPromise: string;
    protagonistProblem: string;
    stakesObstacle: string;
    mechanism: string;
    complication: string;
    payoff: string;
  };
  scenes: ScriptScene[];
  pronunciationDictionary: PronunciationEntry[];
  changeLog: Array<{ version: string; date: string; note: string }>;
}

export interface CharacterProfile {
  id: string;
  name: string;
  role: string;
  status: 'narrator' | 'real' | 'composite' | 'fictional';
  ageAppearance: string;
  appearance: string;
  clothingAccessories: string;
  palette: string;
  personalityExpressionRange: string;
  canonicalDescription: string;
  immutableFeatures: string;
  referencePrompt: string;
  referenceFilePath?: string;
  midjourneyRefNote?: string;
  usedInScenes: string[];
}

export interface LocationPropRef {
  id: string;
  kind: 'location' | 'prop';
  name: string;
  canonicalDescription: string;
  continuityNotes: string;
  referencePrompt: string;
  referenceFilePath?: string;
  usedInScenes: string[];
}

export interface ImagePromptItem {
  imageId: string;
  sceneId: string;
  beatId: string;
  shotTitle: string;
  visualForm: 'scene' | 'closeup' | 'establishing' | 'comparison' | 'diagram' | 'map' | 'evidence_recreation' | 'metaphor';
  exactNarrationAnchor: string;
  referenceIds: string[];
  referenceFilePaths?: string[];
  multiCharacterNote?: string;
  subjectActionEmotion: string;
  settingContext: string;
  shotAngleCompositionDepth: string;
  lightingPaletteMood: string;
  overlayNeed: string;
  negativeInstructions: string;
  copyReadyPrompt: string;
  isReferenceOnly?: boolean;
  isPilotTest?: boolean;
  reuseLocations?: string;
}

export interface Stage03Data {
  generatedAt: string;
  sourceScriptVersion: string;
  styleBible: {
    lineAndShape: string;
    palette: string;
    lightingAndTexture: string;
    cameraGrammar: string;
    diagramAndTypography: string;
    prohibitedDrift: string;
  };
  characters: CharacterProfile[];
  locationsAndProps: LocationPropRef[];
  imagePrompts: ImagePromptItem[];
  continuityNotes: string;
}

export interface PlacementRow {
  order: number;
  sceneId: string;
  beatId: string;
  imageId: string;
  audioFilename: string;
  startAnchor: string;
  endAnchor: string;
  provisionalDurationSec: number;
  visualAction: string;
  movement: string;
  transition: string;
  overlayId: string;
  overlayContent: string;
  notes: string;
}

export interface SceneAudioDelivery {
  sceneId: string;
  audioFilename: string;
  voiceIdentity: string;
  pace: string;
  toneAndEmotion: string;
  emphasisAndPauses: string;
  pronunciationNotes: string;
}

export interface GraphicOverlaySpec {
  graphicId: string;
  sceneId: string;
  exactText: string;
  claimOrSourceId: string;
  unitDateDenominator: string;
  position: string;
  durationNote: string;
  animation: string;
}

export interface Stage04Data {
  generatedAt: string;
  sourceScriptVersion: string;
  placementRows: PlacementRow[];
  audioDeliveries: SceneAudioDelivery[];
  overlays: GraphicOverlaySpec[];
  davinciConfig: {
    resolution: string;
    aspectRatio: string;
    frameRate: string;
    audioSpec: string;
    colorSpace: string;
    tracks: Array<{ track: string; purpose: string }>;
    exportSettings: string;
  };
  subtitleInstructions: string;
  rightsChecklist: Array<{ assetType: string; requirement: string; checked: boolean }>;
  audioConformInstructions: string;
}

export interface ThumbnailConcept {
  id: string;
  conceptName: string;
  curiosityAngle: string;
  mainSubject: string;
  secondarySubject: string;
  composition: string;
  backgroundContrast: string;
  editorAddedText: string;
  complementaryTitle: string;
  safeAreaNote: string;
  mobileReadabilityNote: string;
  imagePrompt: string;
  negativePrompt: string;
}

export interface Stage05Data {
  generatedAt: string;
  sourceScriptVersion: string;
  thumbnailConcepts: ThumbnailConcept[];
  titleOptions: Array<{ title: string; angle: string; recommended: boolean }>;
  description: string;
  chapters: Array<{ provisionalLabel: string; sceneId: string; title: string }>;
  tagsAndKeywords: string[];
  pinnedComment: string;
  endScreenRecommendation: string;
  complianceNotes: string;
  publishingChecklist: Array<{ item: string; checked: boolean }>;
}

export interface AuditCheckResult {
  id: string;
  gate: string;
  name: string;
  method: 'programmatic' | 'ai_review';
  status: AuditStatus;
  severity: AuditSeverity;
  detail: string;
  targetStage?: StudioView;
}

export interface AiAuditFinding {
  gate: string;
  severity: AuditSeverity;
  status: AuditStatus;
  issue: string;
  recommendation: string;
  targetStage?: StudioView;
}

export interface Stage06Data {
  lastAiAuditAt?: string;
  aiAuditSummary?: string;
  aiFindings: AiAuditFinding[];
}

export interface Episode {
  id: string;
  episodeNumber: number;
  title: string;
  pillar: Pillar;
  targetAudienceProblem: string;
  geography: string;
  dateRangeCutoff: string;
  entityScope: string;
  constraints: string;
  createdAt: string;
  updatedAt: string;
  sources: ResearchSource[];
  stage01?: Stage01Data;
  stage02?: Stage02Data;
  stage03?: Stage03Data;
  stage04?: Stage04Data;
  stage05?: Stage05Data;
  stage06?: Stage06Data;
}

export interface StudioWorkspace {
  schemaVersion: number;
  config: ChannelConfig;
  episodes: Episode[];
  activeEpisodeId: string | null;
}

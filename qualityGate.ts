import { loadStagePrompt } from './promptLoader.ts';

export type QualityGateSeverity = 'blocker' | 'minor';

export interface QualityGateFailure {
  check: string;
  severity: QualityGateSeverity;
  beatId: string;
  quote: string;
  fix: string;
}

export interface QualityGateReport {
  checkedAt: string;
  rounds: number;
  needsReview: boolean;
  blockers: number;
  minors: number;
  failed: QualityGateFailure[];
}

export type RunStructuredJsonFn = <T>(params: {
  systemInstruction: string;
  input:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'document'; mime_type: string; data: string }
      >;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium' | 'high';
}) => Promise<T>;

interface ClaimInput {
  id: string;
  proposition?: string;
  status?: string;
  requiredQualification?: string;
  entityScope?: string;
  periodDescribed?: string;
}

interface BeatInput {
  beatId: string;
  narration: string;
  claimIds?: string[];
  graphicCallout?: string;
  [key: string]: unknown;
}

interface SceneInput {
  sceneId: string;
  beats: BeatInput[];
  [key: string]: unknown;
}

interface Stage01Input {
  claims: ClaimInput[];
  prohibitedClaims?: string[];
  storyBlueprint?: {
    viewerPromise?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface Stage02Input {
  scriptVersion?: string;
  isLocked?: boolean;
  lockedAt?: string;
  storyEngine?: {
    viewerPromise?: string;
    [key: string]: unknown;
  };
  scenes: SceneInput[];
  changeLog?: Array<{ version: string; date: string; note: string }>;
  qualityReport?: QualityGateReport;
  [key: string]: unknown;
}

interface ConfigInput {
  enforceEverydayHinglish?: boolean;
  [key: string]: unknown;
}

interface CheckResult {
  pass: boolean;
  beatId: string;
  quote: string;
  fix: string;
}

interface FixPatch {
  beatId: string;
  narration: string;
  claimIds: string[];
  graphicCallout?: string;
}

const BLOCKER_CHECKS = ['hook', 'promise', 'facts', 'payoff'] as const;
const MINOR_CHECKS = [
  'viewer_connect',
  'early_answer',
  'scene_pull',
  'turn',
  'late_reveal',
  'thread',
  'no_filler',
  'spoken_language',
  'callback',
  'single_cta',
] as const;

const BLOCKER_SET = new Set<string>(BLOCKER_CHECKS);
const ALL_CHECKS = [...BLOCKER_CHECKS, ...MINOR_CHECKS] as const;

const NON_SPOKEN_LEAK_RE = /\[|\]|https?:\/\/|\(sfx|\(cut|\(b-roll|\(camera/i;
const JARGON_DECIMAL_RE =
  /\b(COGS|EBITDA|PBT|PAT|CCC|DSO|DIO|DPO|ROCE|ROE|CAGR|CapEx|OpEx|YoY|QoQ|GMV|bps)\b|\d+\.\d+\s*%|÷|formula/i;
const BANNED_INTRO_RE =
  /\b(doston|namaskar|aaj hum baat karenge|welcome back)\b|दोस्तों|नमस्कार|आज हम बात करेंगे/i;

const MAX_FIX_ROUNDS = 2;
const MAX_ACCEPTABLE_MINORS = 2;

function buildJudgeSchema(): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const check of ALL_CHECKS) {
    properties[check] = {
      type: 'object',
      properties: {
        pass: { type: 'boolean' },
        beatId: { type: 'string' },
        quote: { type: 'string' },
        fix: { type: 'string' },
      },
      required: ['pass', 'beatId', 'quote', 'fix'],
    };
  }
  return {
    type: 'object',
    properties,
    required: [...ALL_CHECKS],
  };
}

const FIXER_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    patches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          beatId: { type: 'string' },
          narration: { type: 'string' },
          claimIds: { type: 'array', items: { type: 'string' } },
          graphicCallout: { type: 'string' },
        },
        required: ['beatId', 'narration', 'claimIds'],
      },
    },
  },
  required: ['patches'],
};

function cloneStage02<T extends Stage02Input>(stage02: T): T {
  return {
    ...stage02,
    scenes: (stage02.scenes || []).map((scene) => ({
      ...scene,
      beats: (scene.beats || []).map((beat) => ({
        ...beat,
        claimIds: Array.isArray(beat.claimIds) ? [...beat.claimIds] : [],
      })),
    })),
    changeLog: Array.isArray(stage02.changeLog)
      ? stage02.changeLog.map((entry) => ({ ...entry }))
      : [],
  };
}

function serializeScriptForPrompt(stage02: Stage02Input) {
  return (stage02.scenes || []).map((scene) => ({
    sceneId: scene.sceneId,
    beats: (scene.beats || []).map((beat) => ({
      beatId: beat.beatId,
      narration: String(beat.narration || ''),
      claimIds: Array.isArray(beat.claimIds) ? beat.claimIds : [],
      graphicCallout: String(beat.graphicCallout || ''),
    })),
  }));
}

function serializeClaimsForPrompt(stage01: Stage01Input) {
  return (stage01.claims || []).map((c) => ({
    id: c.id,
    proposition: String(c.proposition || ''),
    status: String(c.status || ''),
    qualification: String(c.requiredQualification || ''),
    entityScope: String(c.entityScope || ''),
    periodDescribed: String(c.periodDescribed || ''),
  }));
}

function isBetterScore(
  cand: { blockers: number; minors: number },
  best: { blockers: number; minors: number }
): boolean {
  if (cand.blockers !== best.blockers) {
    return cand.blockers < best.blockers;
  }
  return cand.minors < best.minors;
}

function bumpDraftVersion(current: string): string {
  const match = current.match(/v(\d+)\.(\d+)/i);
  const major = match ? Number(match[1]) : 1;
  const minor = match ? Number(match[2]) : 0;
  return `SCRIPT_v${major}.${minor + 1}_DRAFT`;
}

function runDeterministicChecks(
  stage01: Stage01Input,
  stage02: Stage02Input,
  enforceEverydayHinglish: boolean
): QualityGateFailure[] {
  const failures: QualityGateFailure[] = [];
  const claimMap = new Map<string, ClaimInput>();
  for (const c of stage01.claims || []) {
    if (c?.id) claimMap.set(String(c.id), c);
  }

  const allBeats = (stage02.scenes || []).flatMap((s) => s.beats || []);

  // 1. Hook check: banned intro phrases in S01_B01
  const hookBeat = allBeats.find((b) => b.beatId === 'S01_B01') || allBeats[0];
  if (hookBeat) {
    const hookText = String(hookBeat.narration || '');
    const introMatch = hookText.match(BANNED_INTRO_RE);
    if (introMatch) {
      failures.push({
        check: 'hook',
        severity: 'blocker',
        beatId: hookBeat.beatId,
        quote: introMatch[0],
        fix: `Remove banned greeting/intro phrase "${introMatch[0]}" and open directly with a contradiction, loss, surprise, or direct question.`,
      });
    }
  }

  for (const beat of allBeats) {
    const narration = String(beat.narration || '');
    const claimIds = Array.isArray(beat.claimIds) ? beat.claimIds : [];

    // 2. Facts check: unknown, unsupported, or outdated claimIds
    const badClaims: string[] = [];
    for (const rawCid of claimIds) {
      const cid = String(rawCid || '').trim();
      if (!cid) continue;
      const claim = claimMap.get(cid);
      if (!claim) {
        badClaims.push(`${cid} (unknown)`);
      } else if (claim.status === 'unsupported' || claim.status === 'outdated') {
        badClaims.push(`${cid} (${claim.status})`);
      }
    }
    if (badClaims.length > 0) {
      failures.push({
        check: 'facts',
        severity: 'blocker',
        beatId: beat.beatId,
        quote: badClaims.join(', '),
        fix: `Remove or replace invalid/unsupported/outdated claim reference(s) (${badClaims.join(', ')}) using only verified or partly_verified ledger claims.`,
      });
    }

    // 3. Spoken language check: non-spoken leaks
    const leakMatch = narration.match(NON_SPOKEN_LEAK_RE);
    if (leakMatch) {
      failures.push({
        check: 'spoken_language',
        severity: 'minor',
        beatId: beat.beatId,
        quote: leakMatch[0],
        fix: `Remove non-spoken markup/direction/URL "${leakMatch[0]}" from narration; keep visual or editor cues strictly in graphicCallout.`,
      });
    }

    // 4. Spoken language check: jargon / formulas / decimal percentages (when Everyday Hinglish is enabled)
    if (enforceEverydayHinglish) {
      const jargonMatch = narration.match(JARGON_DECIMAL_RE);
      if (jargonMatch) {
        failures.push({
          check: 'spoken_language',
          severity: 'minor',
          beatId: beat.beatId,
          quote: jargonMatch[0],
          fix: `Replace "${jargonMatch[0]}" in spoken narration with simple everyday Hindi/Hinglish mental math and move the exact figure/formula to graphicCallout.`,
        });
      }
    }
  }

  return failures;
}

function dedupeFailures(items: QualityGateFailure[]): QualityGateFailure[] {
  const seen = new Set<string>();
  const out: QualityGateFailure[] = [];
  for (const item of items) {
    const key = `${item.check}|${item.beatId}|${item.quote.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function scoreFailures(failed: QualityGateFailure[]): {
  blockers: number;
  minors: number;
  needsReview: boolean;
} {
  const blockers = failed.filter((f) => f.severity === 'blocker').length;
  const minors = failed.filter((f) => f.severity === 'minor').length;
  return {
    blockers,
    minors,
    needsReview: blockers > 0 || minors > MAX_ACCEPTABLE_MINORS,
  };
}

function hasScriptChanged(original: Stage02Input, updated: Stage02Input): boolean {
  const origBeats = (original.scenes || []).flatMap((s) => s.beats || []);
  const nextBeats = (updated.scenes || []).flatMap((s) => s.beats || []);
  if (origBeats.length !== nextBeats.length) return true;
  for (let i = 0; i < origBeats.length; i++) {
    const a = origBeats[i];
    const b = nextBeats[i];
    if (a.beatId !== b.beatId) return true;
    if (String(a.narration || '') !== String(b.narration || '')) return true;
    if (String(a.graphicCallout || '') !== String(b.graphicCallout || '')) return true;
    const aClaims = Array.isArray(a.claimIds) ? a.claimIds.join('|') : '';
    const bClaims = Array.isArray(b.claimIds) ? b.claimIds.join('|') : '';
    if (aClaims !== bClaims) return true;
  }
  return false;
}

function applyPatches<T extends Stage02Input>(stage02: T, patches: FixPatch[]): { next: T; appliedCount: number } {
  const patchMap = new Map<string, FixPatch>();
  for (const p of patches || []) {
    const beatId = String(p?.beatId || '').trim();
    if (!beatId) continue;
    patchMap.set(beatId, p);
  }
  if (patchMap.size === 0) {
    return { next: stage02, appliedCount: 0 };
  }

  let appliedCount = 0;
  const next = cloneStage02(stage02);
  for (const scene of next.scenes) {
    for (let i = 0; i < scene.beats.length; i++) {
      const beat = scene.beats[i];
      const patch = patchMap.get(beat.beatId);
      if (!patch) continue;
      // Do NOT strip invalid claimIds here — preserve them verbatim so the next round catches hallucinated IDs.
      const nextClaimIds = Array.isArray(patch.claimIds)
        ? patch.claimIds.map((id) => String(id))
        : Array.isArray(beat.claimIds)
          ? [...beat.claimIds]
          : [];
      const nextNarration =
        typeof patch.narration === 'string' && patch.narration.trim().length > 0
          ? patch.narration.trim()
          : beat.narration;
      const nextCallout =
        typeof patch.graphicCallout === 'string' ? patch.graphicCallout : beat.graphicCallout;

      const changed =
        nextNarration !== beat.narration ||
        nextCallout !== beat.graphicCallout ||
        nextClaimIds.join('|') !== (beat.claimIds || []).join('|');

      if (changed) {
        scene.beats[i] = {
          ...beat,
          narration: nextNarration,
          claimIds: nextClaimIds,
          graphicCallout: nextCallout,
        };
        appliedCount++;
      }
    }
  }

  return { next, appliedCount };
}

export async function runQualityGate<T extends Stage02Input>(
  runStructuredJson: RunStructuredJsonFn,
  stage01: Stage01Input,
  stage02: T,
  config?: ConfigInput
): Promise<{ stage02: T; quality: QualityGateReport }> {
  const enforceEverydayHinglish = config?.enforceEverydayHinglish !== false;
  const viewerPromise = String(
    stage01?.storyBlueprint?.viewerPromise || stage02?.storyEngine?.viewerPromise || ''
  );
  const claimsJson = JSON.stringify(serializeClaimsForPrompt(stage01), null, 2);
  const prohibitedClaimsJson = JSON.stringify(stage01?.prohibitedClaims || [], null, 2);
  const judgeSchema = buildJudgeSchema();

  const judge = async (script: T) => {
    const codeFailures = runDeterministicChecks(stage01, script, enforceEverydayHinglish);
    const { systemInstruction, userPrompt } = await loadStagePrompt(
      'stage_02_script/step_03_quality_gate.md',
      {
        VIEWER_PROMISE: viewerPromise,
        ENFORCE_EVERYDAY_HINGLISH: String(enforceEverydayHinglish),
        PROHIBITED_CLAIMS_JSON: prohibitedClaimsJson,
        CLAIMS_JSON: claimsJson,
        SCRIPT_JSON: JSON.stringify(serializeScriptForPrompt(script), null, 2),
      },
      {
        ENFORCE_EVERYDAY_HINGLISH: enforceEverydayHinglish,
      }
    );

    const llmResult = await runStructuredJson<Record<string, CheckResult>>({
      systemInstruction,
      input: userPrompt,
      schema: judgeSchema,
      thinkingLevel: 'medium',
    });

    const llmFailures: QualityGateFailure[] = [];
    for (const check of ALL_CHECKS) {
      const entry = llmResult?.[check];
      if (!entry || entry.pass !== false) continue;
      llmFailures.push({
        check,
        severity: BLOCKER_SET.has(check) ? 'blocker' : 'minor',
        beatId: String(entry.beatId || '').trim(),
        quote: String(entry.quote || '').trim(),
        fix: String(entry.fix || '').trim(),
      });
    }

    const failed = dedupeFailures([...codeFailures, ...llmFailures]);
    return {
      failed,
      ...scoreFailures(failed),
    };
  };

  const fix = async (script: T, failed: QualityGateFailure[]): Promise<FixPatch[]> => {
    const { systemInstruction, userPrompt } = await loadStagePrompt(
      'stage_02_script/step_04_quality_fix.md',
      {
        VIEWER_PROMISE: viewerPromise,
        ENFORCE_EVERYDAY_HINGLISH: String(enforceEverydayHinglish),
        PROHIBITED_CLAIMS_JSON: prohibitedClaimsJson,
        CLAIMS_JSON: claimsJson,
        FAILED_JSON: JSON.stringify(failed, null, 2),
        SCRIPT_JSON: JSON.stringify(serializeScriptForPrompt(script), null, 2),
      },
      {
        ENFORCE_EVERYDAY_HINGLISH: enforceEverydayHinglish,
      }
    );

    const result = await runStructuredJson<{ patches: FixPatch[] }>({
      systemInstruction,
      input: userPrompt,
      schema: FIXER_SCHEMA,
      thinkingLevel: 'medium',
    });

    return Array.isArray(result?.patches) ? result.patches : [];
  };

  let bestScript = cloneStage02(stage02);
  let bestScore = await judge(bestScript);
  let roundsUsed = 0;

  while (roundsUsed < MAX_FIX_ROUNDS && bestScore.needsReview) {
    roundsUsed++;
    const patches = await fix(bestScript, bestScore.failed);
    const { next: candidateScript, appliedCount } = applyPatches(bestScript, patches);
    if (appliedCount === 0) {
      break;
    }

    const candidateScore = await judge(candidateScript);
    if (isBetterScore(candidateScore, bestScore)) {
      bestScript = candidateScript;
      bestScore = candidateScore;
    } else {
      break;
    }
  }

  const checkedAt = new Date().toISOString();
  const qualityReport: QualityGateReport = {
    checkedAt,
    rounds: roundsUsed,
    needsReview: bestScore.needsReview,
    blockers: bestScore.blockers,
    minors: bestScore.minors,
    failed: bestScore.failed,
  };

  const didChange = hasScriptChanged(stage02, bestScript);
  if (didChange) {
    const nextVersion = bumpDraftVersion(String(stage02.scriptVersion || 'SCRIPT_v1.0_DRAFT'));
    bestScript.scriptVersion = nextVersion;
    bestScript.isLocked = false;
    bestScript.lockedAt = undefined;
    bestScript.changeLog = [
      {
        version: nextVersion,
        date: checkedAt,
        note: `Quality Gate (${roundsUsed} fix round${roundsUsed === 1 ? '' : 's'}): ${bestScore.blockers} blocker(s), ${bestScore.minors} minor(s) remaining (${bestScore.needsReview ? 'Needs Review' : 'Passed'}).`,
      },
      ...(Array.isArray(stage02.changeLog) ? stage02.changeLog : []),
    ];
  } else {
    bestScript.scriptVersion = stage02.scriptVersion;
    bestScript.isLocked = stage02.isLocked;
    bestScript.lockedAt = stage02.lockedAt;
    bestScript.changeLog = Array.isArray(stage02.changeLog) ? stage02.changeLog : [];
  }

  bestScript.qualityReport = qualityReport;
  return { stage02: bestScript, quality: qualityReport };
}

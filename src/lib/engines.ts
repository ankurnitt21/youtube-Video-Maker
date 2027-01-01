import type {
  AuditCheckResult,
  ChannelConfig,
  Episode,
  FinalReleaseDecision,
  SceneMusicCue,
  Stage02Data,
} from '../types/studio';

/**
 * Counts spoken words across Devanagari Hindi and Hinglish/English text,
 * ignoring pure punctuation markers.
 */
export function countSpokenWords(text: string): number {
  if (!text) return 0;
  const cleaned = text
    .replace(/[\u0964\u0965.,!?;:'"()[\]{}\-–—/\\|]+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter((tok) => tok.length > 0).length;
}

export function computeRuntimeSummary(stage02: Stage02Data | undefined, wpm: number) {
  const safeWpm = Math.max(80, Math.min(240, wpm || 140));
  if (!stage02 || !Array.isArray(stage02.scenes)) {
    return {
      totalWords: 0,
      estimatedMinutes: 0,
      rangeMinMinutes: 0,
      rangeMaxMinutes: 0,
      sceneStats: [] as Array<{ sceneId: string; words: number; seconds: number }>,
    };
  }
  const sceneStats = stage02.scenes.map((scene) => {
    const words = scene.beats.reduce((sum, beat) => sum + countSpokenWords(beat.narration), 0);
    return {
      sceneId: scene.sceneId,
      words,
      seconds: Math.round((words / safeWpm) * 60),
    };
  });
  const totalWords = sceneStats.reduce((sum, s) => sum + s.words, 0);
  const estimatedMinutes = totalWords / safeWpm;
  return {
    totalWords,
    estimatedMinutes,
    rangeMinMinutes: totalWords / (safeWpm * 1.08),
    rangeMaxMinutes: totalWords / (safeWpm * 0.92),
    sceneStats,
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export interface DerivedTtsFile {
  sceneId: string;
  sceneTitle: string;
  audioFilename: string;
  spokenText: string;
  elevenLabsV4Text: string;
  v4TagCount: number;
  wordCount: number;
  estimatedSeconds: number;
  beatIds: string[];
}

const CURIOSITY_RE =
  /(?:\?|आखिर|असली सवाल|बड़ा सवाल|पेंच|क्या होगा|कैसे चलती|कैसे बचता|कैसे होता|क्यों ऐसा|लेकिन तभी|मगर क्यों|ज़रा सोचिए)/;
const THOUGHTFUL_RE =
  /(?:ध्यान दीजिए|मतलब|मिला-जुला|असलियत|असली कागज़ात|सोशल मीडिया|गंवा रहा|याद रखिए|साफ़ है|नतीजा|दूसरी तरफ़|सच्चाई)/;
const WARM_RE = /(?:मुस्कुरा|परिवार|घर के|ज़िंदगी|कहानी|दोस्तो|नमस्कार|आखिरकार|धन्यवाद|सुबह|शुरुआत)/;
const EMPHATIC_RE = /(?:चमत्कार|हैरानी|चौंक|बिल्कुल अलग|सबसे बड़ा|हकीकत|बड़ा सच|चौंकाने|ज़बरदस्त|हैरान)/;

function splitHindiSentences(text: string): string[] {
  // Split cleanly on Devanagari danda (।), ?, ! while preserving punctuation
  const parts = text.match(/[^।?!]+[।?!]*/g);
  return parts ? parts.map((p) => p.trim()).filter(Boolean) : [text.trim()];
}

function buildElevenLabsV4BeatText(
  narration: string,
  opts: {
    isFirstSceneFirstBeat: boolean;
    isLastSceneLastBeat: boolean;
    storytellingMode?: string;
    lastTag: string;
  }
): { text: string; tagCount: number; lastTag: string } {
  // Smooth em-dash/en-dash into natural spoken pause dots without changing any spoken word
  const smoothed = narration
    .replace(/\s*[—–]\s*/g, '... ')
    .replace(/\.\.\.\s*\./g, '...')
    .trim();

  const sentences = splitHindiSentences(smoothed);
  let tagCount = 0;
  let lastTag = opts.lastTag;
  const maxTagsForBeat = sentences.length >= 4 ? 2 : 1;

  const taggedSentences = sentences.map((sent, sIdx) => {
    if (tagCount >= maxTagsForBeat) return sent;

    let candidate = '';
    if (opts.isFirstSceneFirstBeat && sIdx === 0) {
      candidate = '[warmly]';
    } else if (opts.isLastSceneLastBeat && sIdx === sentences.length - 1) {
      candidate = '[warmly]';
    } else if (CURIOSITY_RE.test(sent)) {
      candidate = '[curious]';
    } else if (EMPHATIC_RE.test(sent)) {
      candidate = '[dramatic]';
    } else if (THOUGHTFUL_RE.test(sent)) {
      candidate = '[thoughtful]';
    } else if (sIdx === 0 && WARM_RE.test(sent)) {
      candidate = '[warmly]';
    } else if (sIdx === 0 && tagCount === 0) {
      const mode = (opts.storytellingMode || '').toLowerCase();
      if (mode.includes('mystery') || mode.includes('dilemma') || mode.includes('question')) {
        candidate = '[curious]';
      } else if (mode.includes('explain') || mode.includes('compare')) {
        candidate = '[calm]';
      }
    }

    // Avoid repeating the same emotion tag back-to-back
    if (!candidate || candidate === lastTag) return sent;
    lastTag = candidate;
    tagCount++;
    return `${candidate} ${sent}`;
  });

  return {
    text: taggedSentences.join(' '),
    tagCount,
    lastTag,
  };
}

/**
 * Deterministically slices pure spoken narration straight from the locked/draft Master Script
 * so paraphrasing mismatch between Master Script and TTS voiceover scripts is impossible.
 * Also emits an ElevenLabs V4 auto-tagged variant ([warmly], [curious], [thoughtful], etc.)
 * with smooth spoken pauses so users never have to hand-tag every scene.
 */
export function deriveSceneTtsScripts(
  stage02: Stage02Data | undefined,
  config: ChannelConfig
): DerivedTtsFile[] {
  if (!stage02) return [];
  const ext = config.audioFormat === 'mp3' ? 'mp3' : 'wav';
  const safeWpm = Math.max(80, config.speakingWpm || 140);
  const totalScenes = stage02.scenes.length;

  return stage02.scenes.map((scene, sceneIdx) => {
    const validBeats = scene.beats.filter((b) => b.narration.trim().length > 0);
    const spokenText = validBeats.map((b) => b.narration.trim()).join('\n\n');

    let lastTag = '';
    let v4TagCount = 0;
    const v4Beats = validBeats.map((b, beatIdx) => {
      const res = buildElevenLabsV4BeatText(b.narration.trim(), {
        isFirstSceneFirstBeat: sceneIdx === 0 && beatIdx === 0,
        isLastSceneLastBeat: sceneIdx === totalScenes - 1 && beatIdx === validBeats.length - 1,
        storytellingMode: scene.storytellingMode,
        lastTag,
      });
      lastTag = res.lastTag;
      v4TagCount += res.tagCount;
      return res.text;
    });

    const wordCount = countSpokenWords(spokenText);
    return {
      sceneId: scene.sceneId,
      sceneTitle: scene.title,
      audioFilename: `${scene.sceneId}_Narration.${ext}`,
      spokenText,
      elevenLabsV4Text: v4Beats.join('\n\n'),
      v4TagCount,
      wordCount,
      estimatedSeconds: Math.round((wordCount / safeWpm) * 60),
      beatIds: scene.beats.map((b) => b.beatId),
    };
  });
}

const MUSIC_HOOK_RE = /(?:hook|intro|opening|question|mystery|curious|सवाल|कहानी शुरू|शुरुआत|मिथ|myth|puzzle)/i;
const MUSIC_TENSION_RE = /(?:twist|reveal|conflict|problem|scam|risk|loss|catch|hidden|danger|challenge|संकट|नुकसान|पेंच|धोखा|चौंका|सच|गंवा|उल्टा|मोड़)/i;
const MUSIC_DATA_RE = /(?:breakdown|calculation|accounting|math|metric|data|evidence|audit|ledger|table|formula|numbers|हिसाब|गणित|आँकड़|बैलेंस|डेटा|तुलना|स्पष्टीकरण)/i;
const MUSIC_WARM_RE = /(?:ending|conclusion|payoff|takeaway|lesson|human|family|consumer|life|closing|outro|निष्कर्ष|सीख|अंत|परिवार|फ़ायदा|जिंदगी|ज़िंदगी)/i;

/**
 * Deterministically assigns per-scene music usage (USE / MINIMAL / OFF), mood/track slot,
 * and automatic DaVinci Fairlight ducking levels (speaking dB vs pause dB) for any topic.
 */
export function deriveSceneMusicPlan(stage02: Stage02Data | undefined): SceneMusicCue[] {
  if (!stage02 || !Array.isArray(stage02.scenes)) return [];
  const total = stage02.scenes.length;

  return stage02.scenes.map((scene, idx) => {
    const context = `${scene.title || ''} ${scene.purpose || ''} ${scene.storytellingMode || ''}`;
    const isFirst = idx === 0;
    const isLast = idx === total - 1 && total > 1;
    const narrationJoin = scene.beats.map((b) => b.narration).join(' ');
    const heavyNumbersCount = (narrationJoin.match(/(?:\d+|₹|हज़ार|करोड़|लाख|सौ रुपये|प्रतिशत|%)/g) || []).length;
    const isDataHeavy = MUSIC_DATA_RE.test(context) || (heavyNumbersCount >= 8 && !isFirst && !isLast);

    if (isFirst) {
      return {
        sceneId: scene.sceneId,
        sceneTitle: scene.title,
        useMusic: 'USE',
        moodLabel: 'Curious Documentary Pulse',
        trackSlot: 'Track A — Hook / Intro',
        speakingDb: '-26 dB',
        pauseDb: '-17 dB',
        fadeSpec: '0.8s in · 1.5s crossfade out',
        reason: 'Opening hook scene — subtle pulse builds curiosity without competing with voiceover.',
        sfxHint: 'Light subtle accent on main opening question only',
      };
    }

    if (isLast) {
      return {
        sceneId: scene.sceneId,
        sceneTitle: scene.title,
        useMusic: 'USE',
        moodLabel: 'Warm Reflective Resolve',
        trackSlot: 'Track C — Closing / Takeaway',
        speakingDb: '-25 dB',
        pauseDb: '-16 dB',
        fadeSpec: '1.5s in · 3.0s tail fade out',
        reason: 'Ending payoff scene — warm resolve gives viewers a calm, memorable finish.',
        sfxHint: 'None needed (keep clean ending)',
      };
    }

    if (MUSIC_TENSION_RE.test(context)) {
      return {
        sceneId: scene.sceneId,
        sceneTitle: scene.title,
        useMusic: 'USE',
        moodLabel: 'Subtle Tension / Reveal Bed',
        trackSlot: 'Track B — Reveal / Twist',
        speakingDb: '-27 dB',
        pauseDb: '-18 dB',
        fadeSpec: '1.0s fade in · 1.5s fade out',
        reason: 'Turning point, twist, or myth-busting moment — light tension heightens curiosity.',
        sfxHint: 'Soft low thud or paper flip only at the single key reveal',
      };
    }

    if (isDataHeavy) {
      return {
        sceneId: scene.sceneId,
        sceneTitle: scene.title,
        useMusic: 'MINIMAL',
        moodLabel: 'Ultra-Light Ambient Pad (or OFF)',
        trackSlot: 'Optional — Soft Bed',
        speakingDb: '-30 dB',
        pauseDb: '-22 dB',
        fadeSpec: '1.5s fade down into scene',
        reason: 'Number/explanation-heavy scene — lower music to -30 dB (or mute) so ElevenLabs stays razor-clear.',
        sfxHint: 'Subtle soft tick when key number card pops',
      };
    }

    if (MUSIC_WARM_RE.test(context)) {
      return {
        sceneId: scene.sceneId,
        sceneTitle: scene.title,
        useMusic: 'USE',
        moodLabel: 'Warm Everyday Acoustic',
        trackSlot: 'Track C — Human / Relatable',
        speakingDb: '-26 dB',
        pauseDb: '-18 dB',
        fadeSpec: '1.2s in · 1.5s out',
        reason: 'Relatable human/everyday storytelling beat — warm low music supports emotional connection.',
        sfxHint: 'Natural subtle ambient cue if outdoors/store scene',
      };
    }

    if (MUSIC_HOOK_RE.test(context)) {
      return {
        sceneId: scene.sceneId,
        sceneTitle: scene.title,
        useMusic: 'USE',
        moodLabel: 'Curious Documentary Pulse',
        trackSlot: 'Track A — Curiosity Build',
        speakingDb: '-26 dB',
        pauseDb: '-18 dB',
        fadeSpec: '1.0s in · 1.2s out',
        reason: 'Question or mystery framing — gentle pulse keeps viewers leaning forward.',
        sfxHint: 'None needed',
      };
    }

    return {
      sceneId: scene.sceneId,
      sceneTitle: scene.title,
      useMusic: 'OFF',
      moodLabel: 'No Music (Pure Voice Clarity)',
      trackSlot: 'Silent — Voiceover Only',
      speakingDb: 'Mute',
      pauseDb: 'Mute',
      fadeSpec: '1.0s fade out before scene',
      reason: 'Straight narrative/bridge segment — silence creates breathing room and makes the next music cue hit harder.',
      sfxHint: 'Optional soft page turn at transition',
    };
  });
}

function normalizeText(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .trim();
}

function findDuplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dups.add(id);
    seen.add(id);
  }
  return Array.from(dups);
}

export function incrementScriptVersion(current: string, lock: boolean): string {
  const match = current.match(/v(\d+)\.(\d+)/i);
  const major = match ? Number(match[1]) : 1;
  const minor = match ? Number(match[2]) : 0;
  if (lock) {
    const nextLabel = current.includes('LOCKED') ? `v${major}.${minor}` : `v${major}.${minor}`;
    return `SCRIPT_${nextLabel}_LOCKED`;
  }
  return `SCRIPT_v${major}.${minor + 1}_DRAFT`;
}

export interface FullDeterministicAudit {
  checks: AuditCheckResult[];
  counts: {
    sources: number;
    claims: number;
    verifiedClaims: number;
    gapsOrConflicts: number;
    scenes: number;
    beats: number;
    spokenWords: number;
    estMinutes: number;
    characters: number;
    locationsAndProps: number;
    imagePrompts: number;
    placementRows: number;
    thumbnails: number;
    titles: number;
    missingPlacementIds: number;
    unexpectedPlacementIds: number;
    duplicateIds: number;
    brokenRefs: number;
    anchorMismatches: number;
    criticalFails: number;
    majorFails: number;
    minorFails: number;
  };
  releaseDecision: FinalReleaseDecision;
  releaseSummary: string;
}

export function runDeterministicAudit(
  episode: Episode,
  config: ChannelConfig
): FullDeterministicAudit {
  const checks: AuditCheckResult[] = [];
  const runtime = computeRuntimeSummary(episode.stage02, config.speakingWpm);

  // GATE 1: Research Intake & Claim Integrity
  const sources = episode.sources || [];
  checks.push({
    id: 'G1-SRC',
    gate: 'Gate 1 · Research',
    name: 'Source files uploaded & reviewed',
    method: 'programmatic',
    status: sources.length > 0 ? 'PASS' : 'FAIL',
    severity: 'Critical',
    detail:
      sources.length > 0
        ? `${sources.length} source(s) attached (${sources.filter((s) => s.reviewStatus === 'read').length} marked read).`
        : 'No research sources attached yet.',
    targetStage: 'intake',
  });

  const claims = episode.stage01?.claims || [];
  const claimIds = claims.map((c) => c.id);
  const dupClaims = findDuplicates(claimIds);
  const claimSet = new Set(claimIds);
  const verifiedClaims = claims.filter((c) => c.status === 'verified').length;
  const unsupportedClaims = claims.filter((c) => c.status === 'unsupported' || c.status === 'disputed');

  if (!episode.stage01) {
    checks.push({
      id: 'G1-CLM',
      gate: 'Gate 1 · Research',
      name: 'Stage 01 Claim Ledger & Release Decision',
      method: 'programmatic',
      status: 'FAIL',
      severity: 'Critical',
      detail: 'Stage 01 has not been generated yet.',
      targetStage: 'stage01',
    });
  } else {
    checks.push({
      id: 'G1-CLM',
      gate: 'Gate 1 · Research',
      name: 'Unique Claim Ledger IDs',
      method: 'programmatic',
      status: claims.length > 0 && dupClaims.length === 0 ? 'PASS' : 'FAIL',
      severity: 'Critical',
      detail:
        dupClaims.length > 0
          ? `Duplicate claim IDs detected: ${dupClaims.join(', ')}`
          : `${claims.length} unique claim(s) logged (${verifiedClaims} verified, ${unsupportedClaims.length} disputed/unsupported).`,
      targetStage: 'stage01',
    });

    const isNotReady = episode.stage01.releaseDecision === 'NOT READY';
    checks.push({
      id: 'G1-DEC',
      gate: 'Gate 1 · Research',
      name: 'Research Release Gate',
      method: 'programmatic',
      status: isNotReady && !episode.stage01.overrideNotReady ? 'FAIL' : 'PASS',
      severity: isNotReady ? 'Major' : 'Minor',
      detail: isNotReady
        ? episode.stage01.overrideNotReady
          ? 'Stage 01 returned NOT READY but user explicitly overrode the hold.'
          : 'Stage 01 returned NOT READY. Resolve missing evidence before locking script.'
        : `Stage 01 decision: ${episode.stage01.releaseDecision}.`,
      targetStage: 'stage01',
    });
  }

  // GATE 2 & 3: Script Completeness, Runtime, Claim Map, Stage Direction Leaks
  let brokenClaimRefs = 0;
  let dupSceneIds = 0;
  let dupBeatIds = 0;
  let leakyNarrationBeats: string[] = [];

  if (!episode.stage02) {
    checks.push({
      id: 'G3-SCR',
      gate: 'Gate 3 · Script',
      name: 'Master Hindi/Hinglish narration present',
      method: 'programmatic',
      status: 'FAIL',
      severity: 'Critical',
      detail: 'Stage 02 script has not been generated yet.',
      targetStage: 'stage02',
    });
  } else {
    const sceneIds = episode.stage02.scenes.map((s) => s.sceneId);
    const beatIds = episode.stage02.scenes.flatMap((s) => s.beats.map((b) => b.beatId));
    const dupScenes = findDuplicates(sceneIds);
    const dupBeats = findDuplicates(beatIds);
    dupSceneIds = dupScenes.length;
    dupBeatIds = dupBeats.length;

    checks.push({
      id: 'G3-IDS',
      gate: 'Gate 3 · Script',
      name: 'Unique Scene & Beat IDs',
      method: 'programmatic',
      status: dupScenes.length === 0 && dupBeats.length === 0 && beatIds.length > 0 ? 'PASS' : 'FAIL',
      severity: 'Critical',
      detail:
        dupScenes.length > 0 || dupBeats.length > 0
          ? `Duplicate IDs: scenes=[${dupScenes.join(', ')}], beats=[${dupBeats.join(', ')}]`
          : `${sceneIds.length} scenes, ${beatIds.length} beats cleanly indexed.`,
      targetStage: 'stage02',
    });

    const badRefs: string[] = [];
    const unsupportedUsed: string[] = [];
    for (const s of episode.stage02.scenes) {
      for (const b of s.beats) {
        if (/\[|\]|https?:\/\/|\(sfx|\(cut|\(b-roll|\(camera/i.test(b.narration)) {
          leakyNarrationBeats.push(b.beatId);
        }
        for (const cid of b.claimIds || []) {
          if (!claimSet.has(cid)) {
            badRefs.push(`${b.beatId}→${cid}`);
          } else {
            const clm = claims.find((c) => c.id === cid);
            if (clm && (clm.status === 'unsupported' || clm.status === 'outdated')) {
              unsupportedUsed.push(`${b.beatId}→${cid}(${clm.status})`);
            }
          }
        }
      }
    }
    brokenClaimRefs += badRefs.length;

    checks.push({
      id: 'G3-CLM',
      gate: 'Gate 3 · Script',
      name: 'Script-to-Claim ID traceability',
      method: 'programmatic',
      status: badRefs.length === 0 && unsupportedUsed.length === 0 ? 'PASS' : 'FAIL',
      severity: badRefs.length > 0 ? 'Major' : 'Minor',
      detail:
        badRefs.length > 0 || unsupportedUsed.length > 0
          ? `Broken claim refs: [${badRefs.join(', ')}]. Unsupported/outdated cited: [${unsupportedUsed.join(', ')}].`
          : 'All cited claim IDs exist in Stage 01 ledger with usable statuses.',
      targetStage: 'stage02',
    });

    checks.push({
      id: 'G3-PURE',
      gate: 'Gate 3 · Script',
      name: 'Spoken narration clean of cues/URLs/brackets',
      method: 'programmatic',
      status: leakyNarrationBeats.length === 0 ? 'PASS' : 'FAIL',
      severity: 'Minor',
      detail:
        leakyNarrationBeats.length === 0
          ? 'No stage directions, URLs, or brackets detected in spoken text.'
          : `Inspect beats for non-spoken text: ${leakyNarrationBeats.join(', ')}`,
      targetStage: 'stage02',
    });

    // Storytelling flow check: dry financial-report beat openings & missing bridge transitions
    const dryOpeningBeats: string[] = [];
    const missingTransitions: string[] = [];
    const modesUsed = new Set<string>();
    let hasStandalone = false;
    let hasConsolidated = false;
    const unlabeledMixedScenes: string[] = [];

    for (let i = 0; i < episode.stage02.scenes.length; i++) {
      const s = episode.stage02.scenes[i];
      if (s.storytellingMode) modesUsed.add(s.storytellingMode);
      if (i < episode.stage02.scenes.length - 1 && (!s.transition || s.transition.trim().length < 10)) {
        missingTransitions.push(s.sceneId);
      }
      const sceneText = s.beats.map((b) => b.narration).join(' ');
      const sceneCallouts = s.beats.map((b) => b.graphicCallout || '').join(' ');
      const mentionsStandalone = /standalone/i.test(sceneText) || s.scopeLabel === 'standalone';
      const mentionsConsolidated = /consolidated/i.test(sceneText) || s.scopeLabel === 'consolidated';
      if (mentionsStandalone) hasStandalone = true;
      if (mentionsConsolidated) hasConsolidated = true;
      if ((mentionsStandalone || mentionsConsolidated) && !/standalone|consolidated/i.test(sceneCallouts) && !s.scopeLabel) {
        unlabeledMixedScenes.push(s.sceneId);
      }
      for (const b of s.beats) {
        const start = b.narration.trim().slice(0, 65);
        if (/^(fy\s*\d{2,4}|rs\.?\s*\d|₹\s*\d[\d,.]*\s*(crore|cr|lakh)|standalone\s+(cogs|revenue|ebitda|pat))/i.test(start)) {
          dryOpeningBeats.push(b.beatId);
        }
      }
    }

    checks.push({
      id: 'G3-FLOW',
      gate: 'Gate 3 · Story Flow',
      name: 'Human-first openings & bridge transitions',
      method: 'programmatic',
      status: dryOpeningBeats.length === 0 && missingTransitions.length === 0 ? 'PASS' : 'FAIL',
      severity: 'Minor',
      detail:
        dryOpeningBeats.length === 0 && missingTransitions.length === 0
          ? `Varied modes (${modesUsed.size || 1}) · no cold report openings · all bridge transitions filled.`
          : `${dryOpeningBeats.length > 0 ? `Cold financial openings: [${dryOpeningBeats.join(', ')}]. ` : ''}${missingTransitions.length > 0 ? `Weak/missing scene transitions: [${missingTransitions.join(', ')}].` : ''}`,
      targetStage: 'stage02',
    });

    if (hasStandalone && hasConsolidated) {
      checks.push({
        id: 'G3-SCOPE',
        gate: 'Gate 3 · Scope Safety',
        name: 'Standalone vs. Consolidated visually labeled',
        method: 'programmatic',
        status: unlabeledMixedScenes.length === 0 ? 'PASS' : 'FAIL',
        severity: 'Major',
        detail:
          unlabeledMixedScenes.length === 0
            ? 'Script uses both standalone and consolidated figures, and each scene labels its scope clearly for editors.'
            : `Both standalone and consolidated figures appear, but these scenes lack explicit graphicCallout/scopeLabel tags: [${unlabeledMixedScenes.join(', ')}].`,
        targetStage: 'stage02',
      });
    }

    if (config.enforceEverydayHinglish) {
      const jargonRegex =
        /\b(COGS|EBITDA|PBT|PAT|CCC|DSO|DIO|DPO|ROCE|ROE|CAGR|CapEx|OpEx|YoY|QoQ|GMV|bps)\b|\d+\.\d+\s*%|÷|formula/i;
      const jargonHits: string[] = [];
      for (const s of episode.stage02.scenes) {
        for (const b of s.beats) {
          const m = b.narration.match(jargonRegex);
          if (m) jargonHits.push(`${b.beatId}("${m[0]}")`);
        }
      }
      checks.push({
        id: 'G3-JARGON',
        gate: 'Gate 3 · Everyday Tone',
        name: 'No spoken acronyms, formulas, or decimal %',
        method: 'programmatic',
        status: jargonHits.length === 0 ? 'PASS' : 'FAIL',
        severity: 'Minor',
        detail:
          jargonHits.length === 0
            ? 'Spoken narration stays simple for everyday viewers (exact metrics belong in graphicCallout).'
            : `Replace with simple ₹100 / everyday words and move exact figures to graphicCallout: ${jargonHits.join(', ')}`,
        targetStage: 'stage02',
      });
    }

    const inRange =
      runtime.estimatedMinutes >= config.targetMinMinutes * 0.85 &&
      runtime.estimatedMinutes <= config.targetMaxMinutes * 1.15;
    checks.push({
      id: 'G3-RT',
      gate: 'Gate 3 · Script',
      name: 'Calculated runtime vs. channel target',
      method: 'programmatic',
      status: inRange ? 'PASS' : 'FAIL',
      severity: 'Minor',
      detail: `${runtime.totalWords} spoken words ÷ ${config.speakingWpm} WPM = ${runtime.estimatedMinutes.toFixed(1)} min (range ${runtime.rangeMinMinutes.toFixed(1)}–${runtime.rangeMaxMinutes.toFixed(1)} min) vs. target ${config.targetMinMinutes}–${config.targetMaxMinutes} min.`,
      targetStage: 'stage02',
    });

    checks.push({
      id: 'G3-LOCK',
      gate: 'Gate 3 · Script',
      name: 'Master script version locked',
      method: 'programmatic',
      status: episode.stage02.isLocked ? 'PASS' : 'FAIL',
      severity: 'Major',
      detail: episode.stage02.isLocked
        ? `Locked at ${episode.stage02.scriptVersion}.`
        : `Currently unlocked (${episode.stage02.scriptVersion}). Lock narration before final audio/edit handoff.`,
      targetStage: 'stage02',
    });
  }

  // GATE 4 & 5: Visual Bible, Storyboard, Prompt IDs & Exact Anchors
  const prompts = episode.stage03?.imagePrompts || [];
  const mainPrompts = prompts.filter((p) => !p.isReferenceOnly);
  const promptIds = prompts.map((p) => p.imageId);
  const dupPrompts = findDuplicates(promptIds);
  let brokenVisualRefs = 0;
  let promptAnchorMismatches = 0;

  if (!episode.stage03) {
    checks.push({
      id: 'G4-VIS',
      gate: 'Gate 4 · Visuals',
      name: 'Visual Bible & Midjourney prompts',
      method: 'programmatic',
      status: 'FAIL',
      severity: 'Critical',
      detail: 'Stage 03 has not been generated yet.',
      targetStage: 'stage03',
    });
  } else {
    const staleVis =
      Boolean(episode.stage02) &&
      episode.stage03.sourceScriptVersion !== episode.stage02?.scriptVersion;
    checks.push({
      id: 'G4-SYNC',
      gate: 'Gate 4 · Visuals',
      name: 'Visuals synced with current script version',
      method: 'programmatic',
      status: staleVis ? 'FAIL' : 'PASS',
      severity: 'Major',
      detail: staleVis
        ? `Built from ${episode.stage03.sourceScriptVersion}, but script is now ${episode.stage02?.scriptVersion}.`
        : `Matched to ${episode.stage03.sourceScriptVersion}.`,
      targetStage: 'stage03',
    });

    const validRefSet = new Set([
      ...(episode.stage03.characters || []).map((c) => c.id),
      ...(episode.stage03.locationsAndProps || []).map((l) => l.id),
    ]);
    const badVisualRefs: string[] = [];
    const badAnchors: string[] = [];
    const beatTextMap = new Map<string, string>();
    const sceneTextMap = new Map<string, string>();
    for (const s of episode.stage02?.scenes || []) {
      sceneTextMap.set(
        s.sceneId,
        normalizeText(s.beats.map((b) => b.narration).join(' '))
      );
      for (const b of s.beats) {
        beatTextMap.set(b.beatId, normalizeText(b.narration));
      }
    }

    for (const p of prompts) {
      for (const rid of p.referenceIds || []) {
        if (!validRefSet.has(rid)) badVisualRefs.push(`${p.imageId}→${rid}`);
      }
      if (p.exactNarrationAnchor && episode.stage02) {
        const needle = normalizeText(p.exactNarrationAnchor);
        const hay = beatTextMap.get(p.beatId) || sceneTextMap.get(p.sceneId) || '';
        if (needle.length >= 4 && !hay.includes(needle)) {
          badAnchors.push(p.imageId);
        }
      }
    }
    brokenVisualRefs = badVisualRefs.length;
    promptAnchorMismatches = badAnchors.length;

    checks.push({
      id: 'G5-IDS',
      gate: 'Gate 5 · Prompts',
      name: 'Unique Image IDs & valid Reference IDs',
      method: 'programmatic',
      status:
        prompts.length > 0 && dupPrompts.length === 0 && badVisualRefs.length === 0
          ? 'PASS'
          : 'FAIL',
      severity: 'Major',
      detail:
        prompts.length === 0
          ? 'No scene image prompts generated yet.'
          : dupPrompts.length > 0 || badVisualRefs.length > 0
            ? `Duplicates: [${dupPrompts.join(', ')}]. Broken refs: [${badVisualRefs.join(', ')}].`
            : `${mainPrompts.length} main prompt(s) cleanly indexed with valid C/L/P references.`,
      targetStage: 'stage03',
    });

    checks.push({
      id: 'G5-ANC',
      gate: 'Gate 5 · Prompts',
      name: 'Prompt narration anchors verbatim match script',
      method: 'programmatic',
      status: badAnchors.length === 0 && prompts.length > 0 ? 'PASS' : 'FAIL',
      severity: 'Major',
      detail:
        badAnchors.length === 0 && prompts.length > 0
          ? 'Every prompt anchor substring exists verbatim in its scene/beat narration.'
          : badAnchors.length > 0
            ? `${badAnchors.length} prompt anchor(s) do not match locked narration verbatim: ${badAnchors.join(', ')}`
            : 'No prompts available to verify anchors.',
      targetStage: 'stage03',
    });

    if (config.imageDensityMode === 'soft_target') {
      const withinTarget =
        mainPrompts.length >= config.softImageMin &&
        mainPrompts.length <= config.softImageMax;
      checks.push({
        id: 'G4-COV',
        gate: 'Gate 4 · Visuals',
        name: 'Visual count vs. soft target range',
        method: 'programmatic',
        status: withinTarget ? 'PASS' : 'FAIL',
        severity: 'Minor',
        detail: `${mainPrompts.length} main prompts vs. soft planning target ${config.softImageMin}–${config.softImageMax}.`,
        targetStage: 'stage03',
      });
    }

    // Infographic vs. cinematic variety check (avoid animated-PowerPoint feel)
    const INFOGRAPHIC_FORMS = new Set(['diagram', 'comparison', 'evidence_recreation']);
    const infographicPrompts = mainPrompts.filter((p) => INFOGRAPHIC_FORMS.has(p.visualForm));
    const infographicPct =
      mainPrompts.length > 0 ? Math.round((infographicPrompts.length / mainPrompts.length) * 100) : 0;
    const tooManyInfographics = mainPrompts.length >= 4 && infographicPct > 35;
    checks.push({
      id: 'G4-VARIETY',
      gate: 'Gate 4 · Visuals',
      name: 'Cinematic-first balance (≤35% infographics)',
      method: 'programmatic',
      status: mainPrompts.length === 0 ? 'FAIL' : tooManyInfographics ? 'FAIL' : 'PASS',
      severity: 'Minor',
      detail:
        mainPrompts.length === 0
          ? 'No scene prompts to check visual variety.'
          : tooManyInfographics
            ? `${infographicPrompts.length}/${mainPrompts.length} (${infographicPct}%) prompts are diagrams/comparisons/evidence cards. Target ~20–25% (≤35%) so the video feels cinematic, not like slides.`
            : `${mainPrompts.length - infographicPrompts.length} cinematic/story frames vs. ${infographicPrompts.length} infographic frames (${infographicPct}%).`,
      targetStage: 'stage03',
    });

    // Master reference file paths & multi-character layout control
    const charIdSet = new Set((episode.stage03.characters || []).map((c) => c.id));
    const charsMissingRefControl = (episode.stage03.characters || [])
      .filter((c) => !c.referenceFilePath?.trim() || !c.midjourneyRefNote?.trim())
      .map((c) => c.id);
    const multiCharMissingNote = mainPrompts
      .filter((p) => {
        const charCount = (p.referenceIds || []).filter((rid) => charIdSet.has(rid)).length;
        return charCount >= 2 && !p.multiCharacterNote?.trim();
      })
      .map((p) => p.imageId);
    const refControlOk = charsMissingRefControl.length === 0 && multiCharMissingNote.length === 0;
    checks.push({
      id: 'G4-REFS',
      gate: 'Gate 4 · Visuals',
      name: 'Reference sheets & multi-character positioning',
      method: 'programmatic',
      status: refControlOk ? 'PASS' : 'FAIL',
      severity: 'Minor',
      detail: refControlOk
        ? 'Characters define master ref file paths + --cref/--sref notes, and multi-character shots specify layout separation.'
        : [
            charsMissingRefControl.length > 0
              ? `Characters missing ref file/note: [${charsMissingRefControl.join(', ')}]`
              : '',
            multiCharMissingNote.length > 0
              ? `Multi-character shots missing layout note: [${multiCharMissingNote.join(', ')}]`
              : '',
          ]
            .filter(Boolean)
            .join(' · '),
      targetStage: 'stage03',
    });

    // Financially accurate overlay verification (numeric/metric overlays must trace to Claim ID or scope/verify note)
    const NUMERIC_FIN_REGEX = /(?:₹|Rs\.?\s*\d|\d+(?:\.\d+)?\s*%|\b(?:COGS|EBITDA|EBIT|PBT|PAT|OpEx|CapEx|ROCE|ROE|CAGR|crore|lakh)\b)/i;
    const VERIFIED_TAG_REGEX = /(?:CLM-\d+|scope|standalone|consolidated|verify|definition|illustrative)/i;
    const unverifiedOverlays = mainPrompts
      .filter((p) => {
        const ov = (p.overlayNeed || '').trim();
        return ov.length > 0 && NUMERIC_FIN_REGEX.test(ov) && !VERIFIED_TAG_REGEX.test(ov);
      })
      .map((p) => p.imageId);
    checks.push({
      id: 'G4-FINVIS',
      gate: 'Gate 4 · Visuals',
      name: 'Numeric overlays cite Claim ID or scope note',
      method: 'programmatic',
      status: unverifiedOverlays.length === 0 ? 'PASS' : 'FAIL',
      severity: 'Major',
      detail:
        unverifiedOverlays.length === 0
          ? 'All numeric/financial DaVinci overlay specs cite a Claim ID, scope, or verification note.'
          : `${unverifiedOverlays.length} numeric overlay(s) lack a CLM ID, scope, or verify note: [${unverifiedOverlays.join(', ')}]`,
      targetStage: 'stage03',
    });
  }

  // GATE 6, 7, 8: Placement Set Diff, Exact Anchors, TTS Exact Match, DaVinci Audio Convention
  const placements = episode.stage04?.placementRows || [];
  let missingPlacementIds: string[] = [];
  let unexpectedPlacementIds: string[] = [];
  let dupPlacementIds: string[] = [];
  let placementAnchorMismatches: string[] = [];

  if (!episode.stage04) {
    checks.push({
      id: 'G6-PLC',
      gate: 'Gate 6 · Placement',
      name: 'Image Placement Sheet & DaVinci spec',
      method: 'programmatic',
      status: 'FAIL',
      severity: 'Critical',
      detail: 'Stage 04 Production & Editing handoff has not been generated yet.',
      targetStage: 'stage04',
    });
  } else {
    const staleProd =
      Boolean(episode.stage02) &&
      episode.stage04.sourceScriptVersion !== episode.stage02?.scriptVersion;
    checks.push({
      id: 'G6-SYNC',
      gate: 'Gate 6 · Placement',
      name: 'Production handoff synced with current script version',
      method: 'programmatic',
      status: staleProd ? 'FAIL' : 'PASS',
      severity: 'Major',
      detail: staleProd
        ? `Built from ${episode.stage04.sourceScriptVersion}, but script is now ${episode.stage02?.scriptVersion}.`
        : `Matched to ${episode.stage04.sourceScriptVersion}.`,
      targetStage: 'stage04',
    });

    const expectedSet = new Set(mainPrompts.map((p) => p.imageId));
    const placedIds = placements.map((r) => r.imageId);
    const placedSet = new Set(placedIds);
    dupPlacementIds = findDuplicates(placedIds);
    missingPlacementIds = [...expectedSet].filter((id) => !placedSet.has(id));
    unexpectedPlacementIds = [...placedSet].filter((id) => !expectedSet.has(id));

    checks.push({
      id: 'G6-SET',
      gate: 'Gate 6 · Placement',
      name: 'Prompt-to-Placement ID set reconciliation',
      method: 'programmatic',
      status:
        missingPlacementIds.length === 0 &&
        unexpectedPlacementIds.length === 0 &&
        dupPlacementIds.length === 0 &&
        placements.length > 0
          ? 'PASS'
          : 'FAIL',
      severity: 'Critical',
      detail: `Missing: ${missingPlacementIds.length} [${missingPlacementIds.join(', ')}] · Unexpected: ${unexpectedPlacementIds.length} [${unexpectedPlacementIds.join(', ')}] · Duplicates: ${dupPlacementIds.length} [${dupPlacementIds.join(', ')}]`,
      targetStage: 'stage04',
    });

    const sceneTextMap = new Map<string, string>();
    for (const s of episode.stage02?.scenes || []) {
      sceneTextMap.set(
        s.sceneId,
        normalizeText(s.beats.map((b) => b.narration).join(' '))
      );
    }
    for (const row of placements) {
      const hay = sceneTextMap.get(row.sceneId) || '';
      const sA = normalizeText(row.startAnchor || '');
      const eA = normalizeText(row.endAnchor || '');
      if ((sA && !hay.includes(sA)) || (eA && !hay.includes(eA))) {
        placementAnchorMismatches.push(row.imageId);
      }
    }

    checks.push({
      id: 'G6-ANC',
      gate: 'Gate 6 · Placement',
      name: 'Placement start/end anchors match locked narration',
      method: 'programmatic',
      status: placementAnchorMismatches.length === 0 && placements.length > 0 ? 'PASS' : 'FAIL',
      severity: 'Major',
      detail:
        placementAnchorMismatches.length === 0 && placements.length > 0
          ? 'All placement start and end anchors verified inside scene narration.'
          : `${placementAnchorMismatches.length} row(s) failed exact substring match: ${placementAnchorMismatches.join(', ')}`,
      targetStage: 'stage04',
    });

    const derivedTts = deriveSceneTtsScripts(episode.stage02, config);
    const expectedExt = `.${config.audioFormat}`;
    const badFilenames = placements
      .filter((r) => !r.audioFilename.endsWith(expectedExt))
      .map((r) => r.imageId);

    checks.push({
      id: 'G7-TTS',
      gate: 'Gate 7 · Voiceover',
      name: 'TTS scene scripts match Master Script (0% drift)',
      method: 'programmatic',
      status: derivedTts.length > 0 && badFilenames.length === 0 ? 'PASS' : 'FAIL',
      severity: 'Major',
      detail:
        badFilenames.length === 0
          ? `${derivedTts.length} scene script(s) programmatically sliced from Master Script using ${config.ttsEngine.toUpperCase()} (${expectedExt}).`
          : `Placement audio filenames not ending in ${expectedExt}: ${badFilenames.join(', ')}`,
      targetStage: 'stage04',
    });

    checks.push({
      id: 'G8-DV',
      gate: 'Gate 8 · DaVinci',
      name: 'DaVinci project settings & track layout defined',
      method: 'programmatic',
      status:
        Boolean(episode.stage04.davinciConfig?.resolution) &&
        (episode.stage04.davinciConfig?.tracks?.length || 0) >= 3
          ? 'PASS'
          : 'FAIL',
      severity: 'Major',
      detail: `${episode.stage04.davinciConfig?.resolution || 'Missing'} · ${episode.stage04.davinciConfig?.frameRate || ''} · ${episode.stage04.davinciConfig?.tracks?.length || 0} tracks.`,
      targetStage: 'stage04',
    });
  }

  // GATE 9: Publishing & External Pending
  const thumbnails = episode.stage05?.thumbnailConcepts || [];
  const titles = episode.stage05?.titleOptions || [];
  if (!episode.stage05) {
    checks.push({
      id: 'G9-PUB',
      gate: 'Gate 9 · Publishing',
      name: 'YouTube packaging & compliance checklist',
      method: 'programmatic',
      status: 'FAIL',
      severity: 'Major',
      detail: 'Stage 05 publishing package has not been generated yet.',
      targetStage: 'stage05',
    });
  } else {
    const recCount = titles.filter((t) => t.recommended).length;
    checks.push({
      id: 'G9-PKG',
      gate: 'Gate 9 · Publishing',
      name: 'Thumbnails (3+), Titles (5+, 1 pick) & Chapters',
      method: 'programmatic',
      status: thumbnails.length >= 3 && titles.length >= 5 && recCount >= 1 ? 'PASS' : 'FAIL',
      severity: 'Major',
      detail: `${thumbnails.length} thumbnails · ${titles.length} titles (${recCount} recommended) · ${episode.stage05.chapters?.length || 0} provisional chapters.`,
      targetStage: 'stage05',
    });
  }

  checks.push({
    id: 'G9-EXT',
    gate: 'External Assets',
    name: 'Generated images, audio waveforms & final edit QA',
    method: 'programmatic',
    status: 'NOT VERIFIABLE',
    severity: 'Minor',
    detail:
      'External Midjourney images, TTS/human audio files, and rendered DaVinci video are produced outside this text workspace and must be inspected before upload.',
  });

  // Include AI review findings if run
  for (const [idx, f] of (episode.stage06?.aiFindings || []).entries()) {
    checks.push({
      id: `AI-${String(idx + 1).padStart(2, '0')}`,
      gate: f.gate,
      name: f.issue,
      method: 'ai_review',
      status: f.status,
      severity: f.severity,
      detail: f.recommendation,
      targetStage: f.targetStage,
    });
  }

  const criticalFails = checks.filter((c) => c.status === 'FAIL' && c.severity === 'Critical').length;
  const majorFails = checks.filter((c) => c.status === 'FAIL' && c.severity === 'Major').length;
  const minorFails = checks.filter((c) => c.status === 'FAIL' && c.severity === 'Minor').length;

  let releaseDecision: FinalReleaseDecision;
  let releaseSummary: string;
  if (criticalFails > 0 || majorFails > 0) {
    releaseDecision = 'NOT READY';
    releaseSummary = `${criticalFails} critical and ${majorFails} major blocking issue(s) remain open. Resolve them before handoff.`;
  } else if (minorFails > 0) {
    releaseDecision = 'READY WITH LIMITATIONS';
    releaseSummary = `All critical and major gates pass; ${minorFails} minor note(s) and external media generation remain pending.`;
  } else {
    releaseDecision = 'PRODUCTION-READY HANDOFF';
    releaseSummary =
      'All critical, major, and minor programmatic checks pass. External Midjourney images, audio files, and final DaVinci render remain pending.';
  }

  return {
    checks,
    counts: {
      sources: sources.length,
      claims: claims.length,
      verifiedClaims,
      gapsOrConflicts: episode.stage01?.gapsAndConflicts?.length || 0,
      scenes: episode.stage02?.scenes?.length || 0,
      beats: episode.stage02?.scenes?.reduce((sum, s) => sum + s.beats.length, 0) || 0,
      spokenWords: runtime.totalWords,
      estMinutes: runtime.estimatedMinutes,
      characters: episode.stage03?.characters?.length || 0,
      locationsAndProps: episode.stage03?.locationsAndProps?.length || 0,
      imagePrompts: mainPrompts.length,
      placementRows: placements.length,
      thumbnails: thumbnails.length,
      titles: titles.length,
      missingPlacementIds: missingPlacementIds.length,
      unexpectedPlacementIds: unexpectedPlacementIds.length,
      duplicateIds:
        dupClaims.length + dupSceneIds + dupBeatIds + dupPrompts.length + dupPlacementIds.length,
      brokenRefs: brokenClaimRefs + brokenVisualRefs,
      anchorMismatches: promptAnchorMismatches + placementAnchorMismatches.length,
      criticalFails,
      majorFails,
      minorFails,
    },
    releaseDecision,
    releaseSummary,
  };
}

import type { ChannelConfig } from '../types/studio';

export interface PlaybookConflictRow {
  area: string;
  originalDocs: string;
  upgradedRule: string;
  whyItMatters: string;
}

export const CONFLICT_CHANGELOG: PlaybookConflictRow[] = [
  {
    area: '12-Video Pilot Mix',
    originalDocs: 'Docs 01 & Project Instructions: 4 Business / 4 Finance / 3 Scams / 1 History. Market Report: 6 Finance / 4 Business / 2 Scams / 0 History.',
    upgradedRule: 'Configurable in Channel Settings (Preset switcher: 6/4/2 Market Report, 4/4/3/1 Original, or Custom).',
    whyItMatters: 'Eliminates conflicting pillar targets between research and production specs.',
  },
  {
    area: 'Voiceover / TTS Engine',
    originalDocs: 'Docs 02, 04, 06, Addendum: hardcode ElevenLabs. Market Report: warns ElevenLabs breaks Hinglish code-switching; recommends Human VO or Sarvam AI (Bulbul V3).',
    upgradedRule: 'Engine-agnostic TTS spec (Sarvam AI, Human VO, or ElevenLabs) with separate delivery & pronunciation notes.',
    whyItMatters: 'Prevents mispronounced Hindi/English mixes and locks delivery outside spoken words.',
  },
  {
    area: 'Audio File Format',
    originalDocs: 'Doc 04 specifies .mp3 (`S01_Narration.mp3`); Quality Gates Addendum specifies .wav (`S01_Narration.wav`).',
    upgradedRule: 'Single configurable audio extension enforced uniformly across Placement Sheet, TTS index, and DaVinci checks.',
    whyItMatters: 'Prevents broken media relinking in DaVinci Resolve timelines.',
  },
  {
    area: 'Image Count Rule',
    originalDocs: 'Doc 03 & Project Instructions: no fixed quota. Addendum: 40–48 images planning target for 10–12 min.',
    upgradedRule: 'Beat-driven coverage as authority, with optional soft target range tied to configured runtime.',
    whyItMatters: 'Protects narrative pacing while flagging suspiciously thin visual coverage.',
  },
  {
    area: 'Target Runtime',
    originalDocs: 'Addendum: 10–12 min. Market Report: 14–20 min (35–60 scenes).',
    upgradedRule: 'Configurable runtime target synced directly with speaking WPM word-count calculation.',
    whyItMatters: 'Stops scripts from being padded or silently rushed to meet arbitrary lengths.',
  },
  {
    area: 'Recurring 2D Host & Series Identity',
    originalDocs: 'Absent from Docs 01–06; Market Report cites 0.06%–0.09% sub-conversion leak without a named host.',
    upgradedRule: 'Optional Recurring Host (`C01`) + Series Brand Tag wired into Blueprint, Visual Bible, and Publishing.',
    whyItMatters: 'Improves browse-viewer recognition and repeat subscription conversion.',
  },
  {
    area: 'Platform Policy & India Compliance',
    originalDocs: 'Docs 05 mentions synthetic disclosure generically; misses July 2025 inauthentic-content rule, 24h unlisted check, and Survey of India borders.',
    upgradedRule: 'Explicit checklists for July 2025 inauthentic-content rule, 24h Unlisted ad review, public source sheets, and Survey of India maps.',
    whyItMatters: 'Protects monetization eligibility and lowers legal/takedown risk in India.',
  },
  {
    area: 'Quality Gate Self-Audit Reliability',
    originalDocs: 'One LLM chat asked to generate all 6 stages and self-audit PASS marks in a single truncated response.',
    upgradedRule: 'Staged generation + programmatic TypeScript checks for IDs, anchors, runtime math, and TTS diffing + hard stop on NOT READY.',
    whyItMatters: 'Prevents rubber-stamped PASS checklists, paraphrased narration, and orphan prompts.',
  },
];

export interface PlaybookDoc {
  id: string;
  filename: string;
  title: string;
  summary: string;
  content: string;
}

export function buildPlaybookDocs(config: ChannelConfig): PlaybookDoc[] {
  const mix = config.pilotMix;
  const ttsLabel =
    config.ttsEngine === 'sarvam'
      ? 'Sarvam AI (Bulbul V3)'
      : config.ttsEngine === 'human'
        ? 'Human Voiceover'
        : 'ElevenLabs';
  const ext = config.audioFormat;
  const mjParams = config.midjourneyParams;
  const hostLine = config.enableRecurringHost
    ? `Enabled — ${config.hostName}: ${config.hostDescription}`
    : 'Disabled (disembodied narrator)';
  const densityRule =
    config.imageDensityMode === 'beat_driven'
      ? 'Strictly beat-driven (zero arbitrary quota).'
      : `Beat-driven with soft planning target: ${config.softImageMin}–${config.softImageMax} main scene images.`;

  const startPrompt = `# Episode Master Start Prompt (v2.0 — Generic, Conflict-Free)

Start Episode [NUMBER]: [TOPIC]

Use ALL uploaded research files as primary/secondary intake material. Follow Playbook v2.0 (Docs 00–06) completely.

## Active Studio Configuration
- **Channel Promise:** ${config.channelPromise}
- **Pilot Mix (12 videos):** Finance ${mix.personalFinance} / Business ${mix.business} / Scams ${mix.scams} / History ${mix.economicHistory}
- **Target Runtime:** ${config.targetMinMinutes}–${config.targetMaxMinutes} minutes (${Math.round(config.targetMinMinutes * config.speakingWpm)}–${Math.round(config.targetMaxMinutes * config.speakingWpm)} spoken words @ ${config.speakingWpm} WPM)
- **Voiceover Engine & Format:** ${ttsLabel} (\`S01_Narration.${ext}\`)
- **Visual Coverage Mode:** ${densityRule}
- **Midjourney Defaults:** \`${mjParams}\`
- **Recurring 2D Host:** ${hostLine}
- **Series Tags:** ${config.seriesTags.join(', ') || 'None'}
- **Compliance Guards:** ${[
    config.enforceSurveyOfIndiaMaps ? 'Survey of India compliant borders' : '',
    config.enforcePublicSourceSheet ? 'Public source-sheet link in description' : '',
    config.enforceUnlisted24hCheck ? 'Upload Unlisted 24h early for ad review' : '',
    config.enforceInauthenticContentRule ? 'YouTube July 2025 inauthentic-content check' : '',
  ].filter(Boolean).join(' · ') || 'Standard'}

## Execution Rules
1. **Fresh Session:** Do NOT mix facts from prior episodes or earlier drafts.
2. **Stage 01 Gate (Hard Stop):** Synthesize every uploaded file, build Claim Ledger (\`CLM-001\`+), Calculation Register, Conflict/Gap Register, and Story Blueprint. If release decision is \`NOT READY\`, **STOP** and report missing evidence instead of fabricating script facts.
3. **Stage 02 Script Lock:** Write natural Hindi/Hinglish narration (\`S01\`, \`S01_B01\`). Zero cues/URLs/brackets inside spoken narration. Compute word count ÷ ${config.speakingWpm} WPM. Lock as \`SCRIPT_v1.0_LOCKED\`.
4. **Split-Delivery Contract:** If full output exceeds one message, split cleanly into numbered Parts (Part 1: Stage 01–02; Part 2: Stage 03; Part 3: Stage 04–05; Part 4: Stage 06 Audit). Preserve IDs exactly across parts—never silently omit prompts or rows.
5. **Stage 03–05 Traceability:** Every main image ID (\`S01_I01\`) must carry a verbatim narration anchor and appear once in the Placement Sheet and DaVinci timeline. TTS scene scripts must match the locked Master Script **word-for-word**.
6. **Stage 06 Honest Audit:** Report exact counts (claims, scenes, beats, prompts, placements, missing/unexpected/duplicate IDs, anchor mismatches, open Critical/Major/Minor issues). Never mark \`PASS\` without verifying. Do NOT claim Midjourney images, audio files, or video renders exist. Do NOT start another episode.

Episode Pillar: [PILLAR]
Latest FY / Date Cutoff: [OPTIONAL]
Entity Scope (e.g., Standalone vs. Consolidated): [OPTIONAL]
Additional Constraints: [OPTIONAL]`;

  return [
    {
      id: 'start_prompt_v2',
      filename: 'Episode_Master_Start_Prompt_v2.md',
      title: 'Master Start Prompt v2.0',
      summary: 'Generic, conflict-free copy-paste prompt dynamically populated with your active Studio Settings.',
      content: startPrompt,
    },
    {
      id: 'doc00',
      filename: '00_Precedence_and_Config_v2.md',
      title: '00. Precedence & Active Config',
      summary: 'Resolves hierarchy across Project Instructions, Operating Playbook, Quality Addendum, and Market Report.',
      content: `# 00 — Precedence & Channel Configuration (v2.0)

## Authority Order
1. **Uploaded Primary Evidence & Verified User Constraints** (highest factual authority).
2. **Active Channel Configuration** (this document — sets pilot mix, TTS engine, audio extension, WPM, runtime, host, Midjourney defaults).
3. **Playbook v2.0 Specs (Docs 01–06)** — unified standards incorporating the Mandatory Quality Gates Addendum and Market Report guardrails.
4. **Programmatic Audit Verification** — overrides any narrative "PASS" assertion.

## Active Defaults
- Channel: ${config.channelName}
- Promise: ${config.channelPromise}
- Pilot Mix (12 videos): ${mix.personalFinance} Finance / ${mix.business} Business / ${mix.scams} Scams / ${mix.economicHistory} History
- TTS Engine: ${ttsLabel} · Format: \`.${ext}\` · Pace: ${config.speakingWpm} WPM
- Target Runtime: ${config.targetMinMinutes}–${config.targetMaxMinutes} min
- Image Mode: ${densityRule}
- Frame Rate: ${config.defaultFrameRate} fps · 1920×1080 · 48 kHz · Rec.709
- Midjourney Parameters: \`${mjParams}\`
- Recurring Host: ${hostLine}`,
    },
    {
      id: 'doc01',
      filename: '01_Research_and_Story_v2.md',
      title: '01. Research & Story v2.0',
      summary: 'Claim ledger, entity scope, FY cutoff, conflict register, hard-stop NOT READY gate, and recurring host hook.',
      content: `# 01 — Research & Story Specification (v2.0)

## Mandatory Additions Over v1.0
- Explicit **Entity Scope** (Standalone vs. Consolidated) and **Date/FY Cutoff** recorded before drafting.
- **Hard-Stop Gate:** If \`releaseDecision = NOT READY\`, Stage 02 scripting pauses until gaps are resolved or explicitly overridden.
- **Recurring Host Framing:** Define whether ${config.enableRecurringHost ? config.hostName : 'the disembodied narrator'} frames the central question as an approachable guide (never a credentialed advisor).
- **Source Sheet Readiness:** Record clean public source titles/publishers/dates ready for the pinned description Google Doc.

## Required Deliverables
1. Input inventory (title, type, review status, limitations).
2. Topic novelty & differentiation check (no unverified analytics).
3. Claim Ledger (\`CLM-001\`+) with single proposition, type, class, period, scope, unit/denominator, status, and qualification.
4. Calculation Register (formula, inputs, assumptions, illustrative labels).
5. Gap & Contradiction Register.
6. Story Blueprint (question, promise, fresh angle, human entry point, stakes, mechanism, turning points, payoff, risks).
7. Prohibited Claims list & Release Decision.`,
    },
    {
      id: 'doc02',
      filename: '02_Script_Writing_v2.md',
      title: '02. Script Writing v2.0',
      summary: '60/25/15 storytelling balance, hook-before-number, recurring human thread, varied scene modes, scope labels, and strict version lock.',
      content: `# 02 — Script Writing Specification (v2.0)

## Storytelling & Retention Rules (Creative Targets)
- **60 / 25 / 15 Target Balance:** ~60% narrative & visual storytelling, ~25% financial/business explanation, ~15% evidence, statistics & caveats.
- **Middle-Class Simple Language (${config.enforceEverydayHinglish ? 'ON' : 'OFF'}):** Never speak business abbreviations (\`COGS\`, \`EBITDA\`, \`PAT\`, \`CCC\`, \`ROCE\`, \`CAGR\`, \`DSO/DIO/DPO\`, \`YoY\`), formulas, or awkward decimal percentages in narration. Use kitchen-table Indian words and easy **₹100 / monthly bill** math; keep exact figures, ratios, and formulas strictly on screen in \`graphicCallout\`.
- **Human-First, Number-Second:** Never open a beat cold like a financial report. Lead with relatable everyday impact and curiosity ("आगे क्या होगा?") FIRST, then bring in the simple supporting number.
- **Recurring Illustrative Thread:** Keep the story's illustrative protagonist/family/object active across middle scenes (money breakdown, supply chain, product/trade-off, competition, ending) — clearly illustrative, never fake testimony.
- **Vary Scene Storytelling Modes:** Do NOT repeat "myth → stat → explain → caveat" across every scene. Rotate mystery, investigation, visual demonstration, comparison, human dilemma, and business challenge.
- **Strong Bridge Hooks:** Every scene transition answers one question while creating curiosity for the next section.
- **Explicit Scope Labeling:** Whenever standalone and consolidated figures appear in the same episode, tag every scene's scope visually in editor graphics so viewers never confuse denominators.

## Language & Lock Rules
- Conversational Hindi/Hinglish with Devanagari where natural and familiar English terms where commonly spoken.
- **Pure Spoken Words Only:** Zero stage directions, camera cues, sound effects, URLs, or brackets inside beat narration.
- Every factual claim traces via \`claimIds[]\` to Stage 01.
- Runtime calculated programmatically: \`minutes = spokenWords / ${config.speakingWpm} WPM\`. Target: ${config.targetMinMinutes}–${config.targetMaxMinutes} minutes (${Math.round(config.targetMinMinutes * config.speakingWpm)}–${Math.round(config.targetMaxMinutes * config.speakingWpm)} words).
- **Script Lock:** Any edit after locking increments version (\`SCRIPT_v1.0_LOCKED\` → \`SCRIPT_v1.1_DRAFT\`) and flags Stages 03–06 as stale.
- Pronunciation dictionary tailored specifically for **${ttsLabel}**.`,
    },
    {
      id: 'doc03',
      filename: '03_Character_and_Visual_v2.md',
      title: '03. Visual Bible & Prompts v2.0',
      summary: 'Cinematic-first 16:9 Midjourney prompts, master --cref/--sref paths, accurate financial metaphors, 5-prompt pilot test, and verbatim anchors.',
      content: `# 03 — Character & Visual Production (v2.0)

## Rules
- Visual coverage mode: ${densityRule}
- Generate prompts **per scene** to prevent truncation on 40–60 visual episodes.
- **Cinematic-First Variety (Avoid Slide Decks):** Target **~75% cinematic/story visuals** (human scenes, close-ups, establishing shots, environments, visual metaphors) and keep infographic-style frames (\`diagram\`, \`comparison\`, \`evidence_recreation\`) **≤35%** (ideal ~20–25%).
- **Master Reference Files & Multi-Character Control:** Use stable IDs (\`C01\`, \`L01\`, \`P01\`, \`S01_I01\`), assign master reference file paths (\`03_Visual_Bible/C01_REF.png\`), lock recurring faces using Midjourney \`--cref\` / \`--cw\` and palette using \`--sref\`, and include explicit left/right/foreground separation instructions whenever 2+ characters share a frame.
- **Financial & Accounting Visual Accuracy:** Never illustrate misleading accounting flows (e.g., COGS ≠ instant cash handed to a supplier truck; subset expenses like labour/rent ≠ extra deductions outside OpEx). Every numeric/financial \`overlayNeed\` added in DaVinci Resolve must cite a \`CLM-xxx\` ID, scope, or verification note.
- **Verbatim Anchor Requirement:** Every image prompt stores an exact substring copied character-for-character from its beat narration.
- **No Baked-In Text/Documents:** Accurate Hindi text, charts, numbers, and seals are added strictly in DaVinci Resolve.
- **Map Rule:** ${config.enforceSurveyOfIndiaMaps ? 'Any map showing Indian borders MUST follow Survey of India compliant boundaries (prefer verified SVG in DaVinci).' : 'Verify geographic accuracy before publishing.'}
- **Editable Midjourney Defaults & 5-Prompt Pilot Test:** \`${mjParams}\` is a starting default only. Before generating all ~40 images, run a **5-prompt pilot test** (family/human scene, host close-up, financial metaphor, logistics/environment scene, diagram/infographic) to verify your active Midjourney version, style, and \`--cref\`/\`--sref\` consistency.`,
    },
    {
      id: 'doc04',
      filename: '04_Production_and_Editing_v2.md',
      title: '04. Audio, Placement & DaVinci v2.0',
      summary: 'Programmatically sliced TTS scripts (0% drift), unified audio extension, exact anchors, and 1080p DaVinci timeline.',
      content: `# 04 — Production & Editing Specification (v2.0)

## Unified Rules
- **Engine & Format:** ${ttsLabel} using unified filename pattern \`S01_Narration.${ext}\`.
- **Zero-Drift TTS Derivation:** Scene voiceover text is sliced programmatically from the locked Master Script (never rewritten by an LLM). Delivery notes sit separately outside spoken text.
- **Image Placement Sheet:** Every main prompt ID (\`S01_I01\`) must appear once with verbatim \`startAnchor\` and \`endAnchor\`, provisional duration, movement, transition, and overlay spec.
- **DaVinci Resolve Setup:** 1920×1080 (16:9), ${config.defaultFrameRate} fps, 48 kHz audio, Rec.709 SDR. Tracks: V1 Main Art, V2 Cut-outs/Parallax, V3 Charts/Maps/Evidence, V4 Text/Source Labels/Subtitles, A1 Narration, A2 Music, A3 Subtle SFX.`,
    },
    {
      id: 'doc05',
      filename: '05_YouTube_Publishing_v2.md',
      title: '05. Publishing & Compliance v2.0',
      summary: 'Honest packaging, 3+ thumbnails, July 2025 inauthentic-content check, 24h Unlisted upload, and public source sheet.',
      content: `# 05 — YouTube Publishing & Packaging (v2.0)

## Required Outputs
- 3+ distinct thumbnail concepts with copy-ready 16:9 prompts (editor-added Hindi text only; safe areas marked).
- 5–8 accurate title options with 1 recommended pick. No unsupported clickbait.
- Source-linked description (${config.enforcePublicSourceSheet ? 'include public source-sheet URL placeholder' : 'include cited sources'}), educational/illustrative disclaimers, provisional chapters, relevant tags, safe pinned comment, and end-screen placeholder.
- **2025–2026 Compliance Checklist:**
  - Verify original narration + bespoke 2D visuals satisfy YouTube's July 2025 inauthentic-content monetization rule.
  - Review stylized-2D synthetic-content disclosure applicability (stylized flat 2D typically exempt from realistic altered-content labels).
  - ${config.enforceUnlisted24hCheck ? 'Upload Unlisted 24 hours before publish to clear ad-suitability review.' : 'Run standard ad-suitability review prior to publish.'}`,
    },
    {
      id: 'doc06',
      filename: '06_Quality_Gates_v2.md',
      title: '06. Quality Gates & Audit v2.0',
      summary: 'Replaces LLM self-rubber-stamping with deterministic set diffs, anchor checks, TTS diffing, and optional AI review.',
      content: `# 06 — Quality Gates & Independent Validation (v2.0)

## Deterministic Checks (Code-Verified)
1. **Unique IDs:** Claims, Scenes, Beats, Image Prompts, Placement Rows.
2. **Broken References:** \`beat.claimIds\` → \`CLM-xxx\`, \`prompt.referenceIds\` → \`C/L/P\`.
3. **Set Reconciliation:** \`Missing = Prompts − Placement\`, \`Unexpected = Placement − Prompts\`, \`Duplicates\`.
4. **Verbatim Anchors:** Exact normalized substring lookup of every prompt and placement anchor inside locked scene narration.
5. **Zero-Drift TTS:** Programmatic slicing guarantees 0% spoken mismatch vs. Master Script.
6. **Live Runtime Math:** \`spokenWords / ${config.speakingWpm} WPM\` vs. target ${config.targetMinMinutes}–${config.targetMaxMinutes} min.
7. **Script Version Sync:** Flags Stages 03–05 whenever Stage 02 changes.
8. **Stage 03 Visual QA:** Checks cinematic-first balance (\`G4-VARIETY\`, ≤35% infographics), master reference file paths & multi-character layout (\`G4-REFS\`), and Claim ID/scope tags on numeric overlays (\`G4-FINVIS\`).

## Release Criteria
- **NOT READY:** Any Critical or Major failure remains open.
- **READY WITH LIMITATIONS:** Critical & Major pass; Minor notes or ungenerated external assets remain.
- **PRODUCTION-READY HANDOFF:** All programmatic checks pass (external Midjourney/audio/video QA still required before publishing).`,
    },
  ];
}

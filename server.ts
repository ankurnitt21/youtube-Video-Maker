import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import path from 'node:path';
import fs from 'node:fs';
import JSZip from 'jszip';

const PORT = Number(process.env.PORT) || 3000;
const MODEL = 'gemini-helium';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '25mb' }));

function assertApiKey(res: Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run AI stage generation.',
    });
    return false;
  }
  return true;
}

function formatError(err: unknown): { status: number; message: string } {
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : 'Unexpected server error';
  const lower = message.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API authentication failed. Verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API quota or rate limit reached. Wait a moment and retry.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: `Model or endpoint unavailable: ${message}`,
    };
  }
  return { status: 500, message };
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

async function runStructuredJson<T>(params: {
  systemInstruction: string;
  input:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'document'; mime_type: string; data: string }
      >;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<T> {
  const maxAttempts = 2;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: MODEL,
        system_instruction: params.systemInstruction,
        input: params.input,
        store: false,
        generation_config: params.thinkingLevel
          ? { thinking_level: params.thinkingLevel }
          : undefined,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: params.schema,
        },
      });
      const text = interaction.output_text;
      if (!text || !text.trim()) {
        throw new Error('Model returned an empty response.');
      }
      return JSON.parse(stripJsonFences(text)) as T;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('timeout') ||
        msg.includes('json');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  throw lastErr;
}

function buildSourceBlocks(sources: unknown, contextText: string) {
  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'document'; mime_type: string; data: string }
  > = [];

  if (Array.isArray(sources)) {
    for (const s of sources) {
      if (!s || typeof s !== 'object') continue;
      const src = s as Record<string, unknown>;
      const title = String(src.title || src.fileName || 'Untitled Source').slice(0, 200);
      const fileType = String(src.fileType || 'txt');
      if (fileType === 'pdf' && typeof src.pdfBase64 === 'string' && src.pdfBase64.length > 0) {
        blocks.push({
          type: 'text',
          text: `=== UPLOADED PDF SOURCE: ${title} (${String(src.fileName || '')}) ===`,
        });
        blocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: src.pdfBase64,
        });
      } else {
        const textContent = String(src.textContent || '').slice(0, 180_000);
        blocks.push({
          type: 'text',
          text: `=== UPLOADED SOURCE: ${title} (${fileType.toUpperCase()}) ===\n${textContent}\n=== END SOURCE ===`,
        });
      }
    }
  }
  blocks.push({ type: 'text', text: contextText });
  return blocks;
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
});

// STAGE 01: Research & Story
app.post('/api/studio/research', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, sources } = req.body ?? {};
    if (!episode?.title) {
      res.status(400).json({ error: 'Episode title is required.' });
      return;
    }
    if (!Array.isArray(sources) || sources.length === 0) {
      res.status(400).json({ error: 'Upload or paste at least one research source before running Stage 01.' });
      return;
    }

    const systemInstruction = `You are the Research Director and Story Development Director of an India-first Hindi/Hinglish faceless 2D YouTube documentary studio.
Follow strict evidence-led documentary standards:
- Synthesize ONLY from the uploaded research sources provided in the user message. Never fabricate citations, figures, quotes, URLs, interviews, private events, or competitor analytics.
- Assign stable IDs CLM-001, CLM-002, ... for every material claim, single proposition per claim.
- Distinguish facts, calculations, allegations, interpretations, and illustrative assumptions.
- Preserve exact dates, financial periods, currency, standalone/consolidated entity scope, units, and denominators. Never conflate revenue, EBITDA, operating profit, PAT, cash flow, or market value.
- Surface every contradiction, missing figure, or weak source in gapsAndConflicts. Do NOT silently fill gaps with plausible assumptions.
- Recommend releaseDecision = "NOT READY" if core facts required to answer the central question are absent, severely contradicted, or unsupported; "READY WITH QUALIFICATIONS" if usable with disclosed caveats; "READY FOR SCRIPT" only when well-grounded.
- Output strictly valid JSON matching the schema.`;

    const contextText = `
EPISODE BRIEF:
- Title/Topic: ${String(episode.title)}
- Pillar: ${String(episode.pillar)}
- Intended Audience Problem: ${String(episode.targetAudienceProblem || 'Explain the real mechanism clearly for Indian viewers')}
- Geography: ${String(episode.geography || 'India')}
- Date/Period Cutoff: ${String(episode.dateRangeCutoff || 'Verify dates strictly from uploaded sources')}
- Entity Scope: ${String(episode.entityScope || 'Use exact scope disclosed in sources')}
- Constraints: ${String(episode.constraints || 'None')}

CHANNEL CONFIG:
- Channel Promise: ${String(config?.channelPromise || '')}
- Target Runtime: ${Number(config?.targetMinMinutes || 12)}-${Number(config?.targetMaxMinutes || 16)} minutes
- Recurring 2D Host Enabled: ${Boolean(config?.enableRecurringHost)} (${String(config?.hostName || 'Guide')})
- Enforce Public Source Sheet: ${Boolean(config?.enforcePublicSourceSheet)}

Analyze every uploaded source thoroughly and produce the complete Stage 01 Research & Story package (include at least 8-18 precise claims if supported by sources, calculation register, conflict/gap register, story blueprint, source register, and honest release decision).`;

    const schema = {
      type: 'object',
      properties: {
        inputInventoryNotes: { type: 'string' },
        noveltyAssessment: { type: 'string' },
        researchDossierSummary: { type: 'string' },
        claims: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              proposition: { type: 'string' },
              type: {
                type: 'string',
                enum: ['fact', 'calculation', 'allegation', 'interpretation', 'illustrative_assumption'],
              },
              sourceTitle: { type: 'string' },
              publisher: { type: 'string' },
              sourceRef: { type: 'string' },
              sourceClass: { type: 'string', enum: ['primary', 'secondary', 'tertiary', 'illustrative'] },
              evidenceLocation: { type: 'string' },
              publicationDate: { type: 'string' },
              periodDescribed: { type: 'string' },
              entityScope: { type: 'string' },
              geography: { type: 'string' },
              unitDenominator: { type: 'string' },
              status: {
                type: 'string',
                enum: ['verified', 'partly_verified', 'disputed', 'unsupported', 'outdated', 'not_checked'],
              },
              confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
              confidenceReason: { type: 'string' },
              intendedBeat: { type: 'string' },
              requiredQualification: { type: 'string' },
            },
            required: [
              'id',
              'proposition',
              'type',
              'sourceTitle',
              'publisher',
              'sourceRef',
              'sourceClass',
              'evidenceLocation',
              'publicationDate',
              'periodDescribed',
              'entityScope',
              'geography',
              'unitDenominator',
              'status',
              'confidence',
              'confidenceReason',
              'intendedBeat',
              'requiredQualification',
            ],
          },
        },
        calculations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              formula: { type: 'string' },
              inputs: { type: 'string' },
              sourceRef: { type: 'string' },
              assumptions: { type: 'string' },
              result: { type: 'string' },
              scopePeriodUnit: { type: 'string' },
              isIllustrative: { type: 'boolean' },
            },
            required: ['id', 'title', 'formula', 'inputs', 'sourceRef', 'assumptions', 'result', 'scopePeriodUnit', 'isIllustrative'],
          },
        },
        gapsAndConflicts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              kind: { type: 'string', enum: ['gap', 'contradiction', 'uncertainty'] },
              item: { type: 'string' },
              whyItMatters: { type: 'string' },
              resolutionMethod: { type: 'string' },
              canProceed: { type: 'boolean' },
              requiredQualification: { type: 'string' },
            },
            required: ['id', 'kind', 'item', 'whyItMatters', 'resolutionMethod', 'canProceed', 'requiredQualification'],
          },
        },
        prohibitedClaims: { type: 'array', items: { type: 'string' } },
        storyBlueprint: {
          type: 'object',
          properties: {
            centralQuestion: { type: 'string' },
            viewerPromise: { type: 'string' },
            freshAngle: { type: 'string' },
            noveltyEvidence: { type: 'string' },
            humanEntryPoint: { type: 'string' },
            protagonistStatus: { type: 'string', enum: ['real', 'composite', 'fictional', 'system_only'] },
            goalStakesObstacle: { type: 'string' },
            mechanismExplained: { type: 'string' },
            evidenceTrailClaimIds: { type: 'array', items: { type: 'string' } },
            turningPoints: { type: 'array', items: { type: 'string' } },
            payoff: { type: 'string' },
            viewerTakeaway: { type: 'string' },
            risks: { type: 'string' },
            narrativeArchitecture: { type: 'string' },
          },
          required: [
            'centralQuestion',
            'viewerPromise',
            'freshAngle',
            'noveltyEvidence',
            'humanEntryPoint',
            'protagonistStatus',
            'goalStakesObstacle',
            'mechanismExplained',
            'evidenceTrailClaimIds',
            'turningPoints',
            'payoff',
            'viewerTakeaway',
            'risks',
            'narrativeArchitecture',
          ],
        },
        sourceRegister: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              publisher: { type: 'string' },
              dateOrPeriod: { type: 'string' },
              reference: { type: 'string' },
              sourceClass: { type: 'string' },
              supportedClaimIds: { type: 'array', items: { type: 'string' } },
            },
            required: ['title', 'publisher', 'dateOrPeriod', 'reference', 'sourceClass', 'supportedClaimIds'],
          },
        },
        releaseDecision: {
          type: 'string',
          enum: ['READY FOR SCRIPT', 'READY WITH QUALIFICATIONS', 'NOT READY'],
        },
        releaseRationale: { type: 'string' },
      },
      required: [
        'inputInventoryNotes',
        'noveltyAssessment',
        'researchDossierSummary',
        'claims',
        'calculations',
        'gapsAndConflicts',
        'prohibitedClaims',
        'storyBlueprint',
        'sourceRegister',
        'releaseDecision',
        'releaseRationale',
      ],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: buildSourceBlocks(sources, contextText),
      schema,
      thinkingLevel: 'medium',
    });

    res.json({ ...data, generatedAt: new Date().toISOString() });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 02: Script Writing
app.post('/api/studio/script', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, stage01 } = req.body ?? {};
    if (!stage01?.storyBlueprint || !Array.isArray(stage01?.claims)) {
      res.status(400).json({ error: 'Complete Stage 01 Research & Story before generating the script.' });
      return;
    }

    const minMin = Number(config?.targetMinMinutes || 10);
    const maxMin = Number(config?.targetMaxMinutes || 14);
    const wpm = Number(config?.speakingWpm || 140);
    const targetWordsMin = Math.round(minMin * wpm);
    const targetWordsMax = Math.round(maxMin * wpm);

    const everydayRule =
      config?.enforceEverydayHinglish !== false
        ? `
MIDDLE-CLASS EVERYDAY STORYTELLING (STRICT — DEFAULT ON):
- Audience = everyday Indian middle-class family. They want a gripping story and constant curiosity ("आगे क्या होने वाला है?"), NOT a dry textbook or report.
- ZERO JARGON & ZERO ABBREVIATIONS IN SPOKEN NARRATION: NEVER speak unexplained technical or business acronyms (like COGS, EBITDA, PBT, PAT, CCC, DSO, DIO, DPO, ROCE, ROE, CAGR, CapEx, OpEx, YoY, QoQ, bps, B2B, D2C, GMV, etc.) in spoken words! Translate any jargon into simple kitchen-table Hindi/Hinglish.
- SIMPLE MENTAL MATH ONLY (when numbers appear): Do NOT speak formulas, equations, ratios, or awkward decimal percentages like "14.37%" or "6.82%" inside narration. Convert them to easy mental pictures (e.g., "₹100 में से करीब ₹85...", "10 में से 8 लोग...").
- Put exact audited figures, percentages, formulas, and scope labels strictly inside "graphicCallout" (for the screen editor), NOT stuffed into the spoken sentence!
- KEEP CURIOSITY ALIVE EVERY BEAT: End beats with natural everyday intrigue ("लेकिन यहीं एक पेंच है...", "आखिर इसके पीछे असली वजह क्या थी?").`
        : '';

    const systemInstruction = `You are a Documentary Scriptwriter and Story Editor for an India-first Hindi/Hinglish 2D YouTube channel.
Storytelling & Retention Rules (creative targets, not measured formulas):
- Target roughly 60% engaging narrative & visual storytelling, 25% clear concept/mechanism explanations, and 15% evidence, statistics & caveats.
- HUMAN-FIRST, NUMBER-SECOND: Never sound like a dry report. Always create relatable curiosity first (everyday consequence, human question, or relatable unit), THEN bring in the simple supporting fact (with exact proof in graphicCallout).
- RECURRING HUMAN THREAD: Define a clear illustrative thread (e.g., an everyday person, family, worker, or recurring object — explicitly illustrative, never pretending to be real testimony) and weave it through opening, middle explanations, trade-offs, challenge/turning point, AND payoff. Do NOT let the protagonist disappear in the middle!
- VARY STORYTELLING MODES: Do NOT repeat "myth -> stat -> explain -> caveat" across every scene. Rotate storytellingMode across scenes (mystery, investigation, visual_demo, comparison, human_dilemma, business_challenge, payoff).
- STRONG BRIDGE HOOKS: Every scene's "transition" MUST pay off the current question while sparking curiosity for the NEXT section.
- EXPLICIT SCOPE: Set "scopeLabel" per scene (standalone / consolidated / mixed_labeled / not_applicable). Whenever multiple entity/data scopes appear in the same episode, add an explicit scope badge note inside "graphicCallout" so editors display it clearly on screen.
${everydayRule}

Factual & Format Rules:
- Natural, conversational Hindi/Hinglish (Devanagari where natural, familiar everyday words). No textbook Hindi, no AI filler, no repetitive robotic phrasing.
- Inside each beat's "narration": PURE SPOKEN WORDS ONLY. Zero stage directions, camera cues, URLs, brackets, sound cues, or editor notes! Put visual/scope/exact-figure notes strictly in "graphicCallout".
- Every material factual claim must reference an approved claim ID in "claimIds". NEVER invent new facts, quotes, or numbers. Avoid all prohibited claims.
- Structure into 6 to 9 scenes (S01, S02, ...) with 3 to 5 beats each (S01_B01, ...).
- Target spoken word count between ${targetWordsMin} and ${targetWordsMax} words (${minMin}-${maxMin} minutes at ${wpm} WPM).
- Opening hook (S01_B01) must establish a truthful contradiction, stakes, or relatable dilemma early.
- Include a Pronunciation Dictionary tailored for ${String(config?.ttsEngine || 'elevenlabs')}.`;

    const prompt = `
EPISODE: ${String(episode?.title || '')} | Pillar: ${String(episode?.pillar || '')}
CONFIG: TTS Engine=${String(config?.ttsEngine)}, Speaking WPM=${wpm}, Target Runtime=${minMin}-${maxMin} min (${targetWordsMin}-${targetWordsMax} words), Recurring Host=${config?.enableRecurringHost ? String(config.hostName) : 'None (disembodied narrator)'}

APPROVED STORY BLUEPRINT:
${JSON.stringify(stage01.storyBlueprint, null, 2)}

APPROVED CLAIM LEDGER:
${JSON.stringify(stage01.claims, null, 2)}

CALCULATIONS:
${JSON.stringify(stage01.calculations || [], null, 2)}

GAPS & REQUIRED QUALIFICATIONS:
${JSON.stringify(stage01.gapsAndConflicts || [], null, 2)}

PROHIBITED CLAIMS (DO NOT USE):
${JSON.stringify(stage01.prohibitedClaims || [], null, 2)}

Generate the complete, speakable Hindi/Hinglish master narration with scene IDs S01.. and beat IDs S01_B01.. strictly tracing to the approved claims, weaving the recurring illustrative thread across the full episode, varying storytelling modes, and explicitly tagging standalone vs consolidated scope.`;

    const schema = {
      type: 'object',
      properties: {
        recurringThread: { type: 'string' },
        storyEngine: {
          type: 'object',
          properties: {
            centralQuestion: { type: 'string' },
            viewerPromise: { type: 'string' },
            protagonistProblem: { type: 'string' },
            stakesObstacle: { type: 'string' },
            mechanism: { type: 'string' },
            complication: { type: 'string' },
            payoff: { type: 'string' },
          },
          required: ['centralQuestion', 'viewerPromise', 'protagonistProblem', 'stakesObstacle', 'mechanism', 'complication', 'payoff'],
        },
        scenes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneId: { type: 'string' },
              title: { type: 'string' },
              purpose: { type: 'string' },
              viewerQuestion: { type: 'string' },
              storytellingMode: {
                type: 'string',
                enum: ['mystery', 'investigation', 'visual_demo', 'comparison', 'human_dilemma', 'business_challenge', 'payoff'],
              },
              scopeLabel: {
                type: 'string',
                enum: ['standalone', 'consolidated', 'mixed_labeled', 'not_applicable'],
              },
              transition: { type: 'string' },
              beats: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    beatId: { type: 'string' },
                    narration: { type: 'string' },
                    claimIds: { type: 'array', items: { type: 'string' } },
                    emotionalBeat: { type: 'string' },
                    visualNeed: { type: 'string' },
                    graphicCallout: { type: 'string' },
                  },
                  required: ['beatId', 'narration', 'claimIds', 'emotionalBeat', 'visualNeed', 'graphicCallout'],
                },
              },
            },
            required: ['sceneId', 'title', 'purpose', 'viewerQuestion', 'storytellingMode', 'scopeLabel', 'transition', 'beats'],
          },
        },
        pronunciationDictionary: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              term: { type: 'string' },
              pronunciation: { type: 'string' },
              notes: { type: 'string' },
            },
            required: ['term', 'pronunciation', 'notes'],
          },
        },
      },
      required: ['recurringThread', 'storyEngine', 'scenes', 'pronunciationDictionary'],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'medium',
    });

    res.json({
      ...data,
      scriptVersion: 'SCRIPT_v1.0_DRAFT',
      isLocked: false,
      generatedAt: new Date().toISOString(),
      changeLog: [{ version: 'SCRIPT_v1.0_DRAFT', date: new Date().toISOString(), note: 'Initial draft generated with storytelling & retention standards.' }],
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 02B: Storytelling & Retention Polish Pass (preserves ALL verified facts, numbers & claim IDs)
app.post('/api/studio/script-polish', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, stage01, stage02, customFeedback } = req.body ?? {};
    if (!stage02?.scenes || !Array.isArray(stage02.scenes)) {
      res.status(400).json({ error: 'Stage 02 script is required before running a retention pass.' });
      return;
    }

    const everydayPolish =
      config?.enforceEverydayHinglish !== false
        ? `
6. SIMPLE MIDDLE-CLASS LANGUAGE & ZERO JARGON IN SPEECH: Strip ALL unexplained acronyms, formulas, and awkward decimal percentages out of spoken "narration". Replace them with everyday Indian words and simple mental math (e.g., "₹100 में से करीब ₹85..." or "10 में से 8..."), keeping exact figures, formulas, and scope labels strictly inside "graphicCallout"!`
        : '';

    const systemInstruction = `You are a Senior Documentary Story Editor performing a Storytelling & Retention Polish Pass on an existing Hindi/Hinglish documentary script.
ABSOLUTE FACTUAL LOCK:
- Keep ALL verified numbers, dates, figures, units, entity/data scopes, claimIds, sceneIds, and beatIds 100% EXACT and UNCHANGED in factual meaning and inside "graphicCallout". Never invent new facts, quotes, or claims.
- Do NOT rewrite this into a completely different documentary — keep the same scene structure and research backbone.

WHAT TO IMPROVE (Target creative balance: ~60% narrative/visual storytelling, ~25% explanation, ~15% evidence/stats/caveats):
1. HUMAN-FIRST NUMBERS: Whenever a beat opens cold like a dry report, lead with the relatable everyday unit/consequence FIRST, then keep spoken math simple and place exact audited figures inside "graphicCallout".
2. RECURRING ILLUSTRATIVE THREAD: Keep the story's illustrative protagonist, family, worker, or recurring object visibly active across the MIDDLE scenes (core mechanisms, breakdowns, comparisons, trade-offs), not just intro and outro. Always clearly illustrative, never pretending to be real testimony.
3. VARY STORYTELLING MODES: Break any repetitive "myth -> stat -> explain -> caveat" rhythm. Assign varied storytellingMode values across scenes (mystery, investigation, visual_demo, comparison, human_dilemma, business_challenge, payoff).
4. STRONGER CURIOSITY & BRIDGE HOOKS: Keep an everyday Indian viewer wondering "आगे क्या होगा?" in every scene and upgrade each scene's "transition" into a compelling honest question leading into the next scene.
5. VISUAL SCOPE CLARITY: Tag every scene's "scopeLabel" (standalone / consolidated / mixed_labeled / not_applicable) and make sure "graphicCallout" explicitly names scope whenever financial/dataset metrics appear.${everydayPolish}
7. PURE SPOKEN TEXT: Zero brackets, stage directions, URLs, or cues inside beat narration.
8. Output concise bullet notes in "retentionPassNotes" explaining what was improved in each scene.`;

    const prompt = `
EPISODE: ${String(episode?.title || '')}
OPTIONAL REVIEW FEEDBACK TO ADDRESS:
${String(customFeedback || 'Make spoken narration simple for an everyday Indian middle-class family: zero unexplained acronyms, zero formulas or decimal percentages in speech, keep the recurring human thread active in middle scenes, vary storytelling modes, keep curiosity high, and label data scope visually.')}

CLAIM LEDGER (preserve accuracy strictly):
${JSON.stringify((stage01?.claims || []).map((c: Record<string, unknown>) => ({ id: c.id, proposition: c.proposition, scope: c.entityScope, period: c.periodDescribed, qualification: c.requiredQualification })), null, 2)}

CURRENT SCRIPT TO POLISH (keep exact sceneIds, beatIds, claimIds, and all verified numbers intact):
${JSON.stringify(stage02, null, 2)}

Return the polished Stage 02 scenes, updated recurringThread, storyEngine, pronunciationDictionary, and retentionPassNotes.`;

    const schema = {
      type: 'object',
      properties: {
        recurringThread: { type: 'string' },
        retentionPassNotes: { type: 'array', items: { type: 'string' } },
        storyEngine: {
          type: 'object',
          properties: {
            centralQuestion: { type: 'string' },
            viewerPromise: { type: 'string' },
            protagonistProblem: { type: 'string' },
            stakesObstacle: { type: 'string' },
            mechanism: { type: 'string' },
            complication: { type: 'string' },
            payoff: { type: 'string' },
          },
          required: ['centralQuestion', 'viewerPromise', 'protagonistProblem', 'stakesObstacle', 'mechanism', 'complication', 'payoff'],
        },
        scenes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneId: { type: 'string' },
              title: { type: 'string' },
              purpose: { type: 'string' },
              viewerQuestion: { type: 'string' },
              storytellingMode: {
                type: 'string',
                enum: ['mystery', 'investigation', 'visual_demo', 'comparison', 'human_dilemma', 'business_challenge', 'payoff'],
              },
              scopeLabel: {
                type: 'string',
                enum: ['standalone', 'consolidated', 'mixed_labeled', 'not_applicable'],
              },
              transition: { type: 'string' },
              beats: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    beatId: { type: 'string' },
                    narration: { type: 'string' },
                    claimIds: { type: 'array', items: { type: 'string' } },
                    emotionalBeat: { type: 'string' },
                    visualNeed: { type: 'string' },
                    graphicCallout: { type: 'string' },
                  },
                  required: ['beatId', 'narration', 'claimIds', 'emotionalBeat', 'visualNeed', 'graphicCallout'],
                },
              },
            },
            required: ['sceneId', 'title', 'purpose', 'viewerQuestion', 'storytellingMode', 'scopeLabel', 'transition', 'beats'],
          },
        },
        pronunciationDictionary: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              term: { type: 'string' },
              pronunciation: { type: 'string' },
              notes: { type: 'string' },
            },
            required: ['term', 'pronunciation', 'notes'],
          },
        },
      },
      required: ['recurringThread', 'retentionPassNotes', 'storyEngine', 'scenes', 'pronunciationDictionary'],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'medium',
    });

    const prevVer = String(stage02.scriptVersion || 'SCRIPT_v1.0_DRAFT');
    const match = prevVer.match(/v(\d+)\.(\d+)/i);
    const major = match ? Number(match[1]) : 1;
    const minor = match ? Number(match[2]) : 0;
    const nextVer = `SCRIPT_v${major}.${minor + 1}_DRAFT`;

    res.json({
      ...data,
      scriptVersion: nextVer,
      isLocked: false,
      generatedAt: new Date().toISOString(),
      changeLog: [
        {
          version: nextVer,
          date: new Date().toISOString(),
          note: 'Storytelling & Retention Polish Pass applied (human-first numbers, recurring thread, varied modes, bridge hooks, scope labels).',
        },
        ...(Array.isArray(stage02.changeLog) ? stage02.changeLog : []),
      ],
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 03A: Visual Bible, Characters, Locations/Props
app.post('/api/studio/visuals-bible', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, stage02 } = req.body ?? {};
    if (!Array.isArray(stage02?.scenes) || stage02.scenes.length === 0) {
      res.status(400).json({ error: 'Stage 02 scenes are required before creating the Visual Bible.' });
      return;
    }

    const mjParams = String(config?.midjourneyParams || '--ar 16:9 --v 6.1 --style raw');

    const systemInstruction = `You are the Visual Director and Character Designer for a premium 2D illustrated Hindi/Hinglish YouTube documentary channel.
Rules:
- Default aesthetic: 16:9 landscape, premium flat/editorial 2D illustration, controlled clean outlines, expressive natural Indian characters, authentic Indian environments, cinematic restrained lighting, rich controlled color palette. Never photorealistic, never glossy 3D.
- Character IDs: C01, C02... Reference prompts show full-body turnaround/neutral+expression sheet on clean neutral background with NO generated labels or text.
- Master Reference Files: Every character MUST specify referenceFilePath as "03_Visual_Bible/<ID>_REF.png" (e.g., 03_Visual_Bible/C01_REF.png) and midjourneyRefNote explaining how to lock consistency using --cref <URL> --cw 100 (or lower cw for outfit swaps) and --sref <STYLE_REF_URL> so faces stay identical across scenes instead of relying on text repetition alone.
- Location/Prop IDs: L01, L02..., P01, P02... Every location/prop MUST specify referenceFilePath as "03_Visual_Bible/<ID>_REF.png".
- Narrator/Host (if enabled) is a guide, never a pretend credentialed financial/legal advisor. Fictional characters must NEVER be framed as real witnesses.
- Avoid asking Midjourney to render accurate Hindi text, numbers, charts, or official seals/documents—those are added in DaVinci Resolve.
- Include the user's configured Midjourney parameters (${mjParams}) at the end of copy-ready reference prompts, and note in continuityNotes that model version/style parameters should be verified on a 5-prompt pilot test before batching all scene images.`;

    const sceneDigest = stage02.scenes.map((s: Record<string, unknown>) => ({
      sceneId: s.sceneId,
      title: s.title,
      beats: Array.isArray(s.beats)
        ? s.beats.map((b: Record<string, unknown>) => ({
            beatId: b.beatId,
            visualNeed: b.visualNeed,
            excerpt: String(b.narration || '').slice(0, 140),
          }))
        : [],
    }));

    const prompt = `
EPISODE: ${String(episode?.title || '')} | Pillar: ${String(episode?.pillar || '')}
RECURRING HOST: ${config?.enableRecurringHost ? `${String(config.hostName)} — ${String(config.hostDescription)}` : 'No recurring host'}
MAP COMPLIANCE: ${config?.enforceSurveyOfIndiaMaps ? 'Any Indian map MUST specify Survey of India compliant borders (editor-added SVG recommended).' : 'Standard'}
MIDJOURNEY PARAMS (editable starting default — test on 5-image pilot first): ${mjParams}

SCENE DIGEST:
${JSON.stringify(sceneDigest, null, 2)}

Design the cohesive Visual Style Bible, 2-4 essential Characters (only what the story needs), and 3-6 reusable Locations/Props with stable IDs, master reference file paths, --cref/--sref workflow notes, and copy-paste-ready reference sheet prompts.`;

    const schema = {
      type: 'object',
      properties: {
        styleBible: {
          type: 'object',
          properties: {
            lineAndShape: { type: 'string' },
            palette: { type: 'string' },
            lightingAndTexture: { type: 'string' },
            cameraGrammar: { type: 'string' },
            diagramAndTypography: { type: 'string' },
            prohibitedDrift: { type: 'string' },
          },
          required: ['lineAndShape', 'palette', 'lightingAndTexture', 'cameraGrammar', 'diagramAndTypography', 'prohibitedDrift'],
        },
        characters: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              role: { type: 'string' },
              status: { type: 'string', enum: ['narrator', 'real', 'composite', 'fictional'] },
              ageAppearance: { type: 'string' },
              appearance: { type: 'string' },
              clothingAccessories: { type: 'string' },
              palette: { type: 'string' },
              personalityExpressionRange: { type: 'string' },
              canonicalDescription: { type: 'string' },
              immutableFeatures: { type: 'string' },
              referencePrompt: { type: 'string' },
              referenceFilePath: { type: 'string' },
              midjourneyRefNote: { type: 'string' },
              usedInScenes: { type: 'array', items: { type: 'string' } },
            },
            required: [
              'id', 'name', 'role', 'status', 'ageAppearance', 'appearance', 'clothingAccessories',
              'palette', 'personalityExpressionRange', 'canonicalDescription', 'immutableFeatures',
              'referencePrompt', 'referenceFilePath', 'midjourneyRefNote', 'usedInScenes',
            ],
          },
        },
        locationsAndProps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              kind: { type: 'string', enum: ['location', 'prop'] },
              name: { type: 'string' },
              canonicalDescription: { type: 'string' },
              continuityNotes: { type: 'string' },
              referencePrompt: { type: 'string' },
              referenceFilePath: { type: 'string' },
              usedInScenes: { type: 'array', items: { type: 'string' } },
            },
            required: ['id', 'kind', 'name', 'canonicalDescription', 'continuityNotes', 'referencePrompt', 'referenceFilePath', 'usedInScenes'],
          },
        },
        continuityNotes: { type: 'string' },
      },
      required: ['styleBible', 'characters', 'locationsAndProps', 'continuityNotes'],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'low',
    });

    res.json({
      ...data,
      imagePrompts: [],
      sourceScriptVersion: String(stage02.scriptVersion || 'SCRIPT_v1.0_DRAFT'),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 03B: Scene-Batched Midjourney Prompts (prevents truncation on 40-60 visuals!)
app.post('/api/studio/visuals-scene', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, scene, styleBible, characters, locationsAndProps } = req.body ?? {};
    if (!scene?.sceneId || !Array.isArray(scene?.beats)) {
      res.status(400).json({ error: 'Valid scene with beats is required.' });
      return;
    }

    const mjParams = String(config?.midjourneyParams || '--ar 16:9 --v 6.1 --style raw');

    const systemInstruction = `You are a Storyboard Artist and Visual Prompt Engineer for a cinematic 2D illustrated Hindi/Hinglish documentary channel (NOT an animated PowerPoint deck).
Generate specific, beat-driven 16:9 image prompts (compatible with Muse 2.0 / Midjourney) for THIS single scene only.
Rules:
1. Visual Variety (Cinematic First): At least 70-75% of frames MUST be narrative/cinematic storytelling visuals (visualForm: scene, closeup, establishing, metaphor). Limit infographic-style frames (diagram, comparison, evidence_recreation) to at most 1 in 4 shots—only where a structured visual genuinely beats a real-world scene.
2. IDs & Anchors: Image IDs MUST follow ${String(scene.sceneId)}_I01, ${String(scene.sceneId)}_I02, ... exactNarrationAnchor MUST be an EXACT VERBATIM substring copied character-for-character from that beat's narration text! Do NOT summarize or translate it.
3. Reference Control: referenceIds MUST ONLY use IDs present in characters/locationsAndProps (e.g. C01, L01, P01). Populate referenceFilePaths with the exact matching file paths (e.g. 03_Visual_Bible/C01_REF.png).
4. Multi-Character Layout: Whenever 2 or more character IDs (C01, C02, etc.) appear in the same shot, populate multiCharacterNote with explicit left/right/foreground/background placement, relative height/age, facing direction, and clothing/color separation so characters do not merge. Leave empty string "" for solo or zero-character shots.
5. Technical & Financial Accuracy in Visual Metaphors: NEVER depict misleading factual or accounting flows (e.g., if numeric/financial, do not conflate accrual costs with instant cash outflows or double-count subset expenses; if historical/scientific, keep era and mechanism accurate).
6. Overlay Verification: NEVER ask the image model to render accurate text, Hindi lettering, charts, numbers, watermarks, logos, or fake official seals—specify clean blank surfaces for DaVinci Resolve overlays. If overlayNeed mentions any number, percentage, currency figure, or technical metric, you MUST include either a Claim ID tag (e.g. "[CLM-003]") OR an explicit scope/definition/verify note (e.g. "verify scope & definition before render").
7. Prompt Syntax: Include canonical character descriptions inline inside copyReadyPrompt and append ${mjParams} plus tailored negatives (--no text, watermark, photorealistic, 3d render, blurry, extra limbs, distorted faces, merged faces).`;

    const prompt = `
EPISODE: ${String(episode?.title || '')}
STYLE BIBLE: ${JSON.stringify(styleBible || {})}
AVAILABLE CHARACTERS: ${JSON.stringify((characters || []).map((c: Record<string, unknown>) => ({
      id: c.id,
      canonical: c.canonicalDescription,
      palette: c.palette,
      referenceFilePath: c.referenceFilePath || `03_Visual_Bible/${String(c.id)}_REF.png`,
    })))}
AVAILABLE LOCATIONS/PROPS: ${JSON.stringify((locationsAndProps || []).map((l: Record<string, unknown>) => ({
      id: l.id,
      kind: l.kind,
      name: l.name,
      canonical: l.canonicalDescription,
      referenceFilePath: l.referenceFilePath || `03_Visual_Bible/${String(l.id)}_REF.png`,
    })))}

TARGET SCENE: ${String(scene.sceneId)} — ${String(scene.title)}
BEATS (copy exactNarrationAnchor VERBATIM from narration; use claimIds for any numeric overlayNeed tags):
${JSON.stringify(scene.beats, null, 2)}

Produce the complete unique, cinematic-first image prompts for ${String(scene.sceneId)}.`;

    const schema = {
      type: 'object',
      properties: {
        prompts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              imageId: { type: 'string' },
              sceneId: { type: 'string' },
              beatId: { type: 'string' },
              shotTitle: { type: 'string' },
              visualForm: {
                type: 'string',
                enum: ['scene', 'closeup', 'establishing', 'comparison', 'diagram', 'map', 'evidence_recreation', 'metaphor'],
              },
              exactNarrationAnchor: { type: 'string' },
              referenceIds: { type: 'array', items: { type: 'string' } },
              referenceFilePaths: { type: 'array', items: { type: 'string' } },
              multiCharacterNote: { type: 'string' },
              subjectActionEmotion: { type: 'string' },
              settingContext: { type: 'string' },
              shotAngleCompositionDepth: { type: 'string' },
              lightingPaletteMood: { type: 'string' },
              overlayNeed: { type: 'string' },
              negativeInstructions: { type: 'string' },
              copyReadyPrompt: { type: 'string' },
            },
            required: [
              'imageId', 'sceneId', 'beatId', 'shotTitle', 'visualForm', 'exactNarrationAnchor',
              'referenceIds', 'referenceFilePaths', 'multiCharacterNote',
              'subjectActionEmotion', 'settingContext', 'shotAngleCompositionDepth',
              'lightingPaletteMood', 'overlayNeed', 'negativeInstructions', 'copyReadyPrompt',
            ],
          },
        },
      },
      required: ['prompts'],
    };

    const data = await runStructuredJson<{ prompts: unknown[] }>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'low',
    });

    res.json(data);
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 03B (Motion): AI-Selected ~25% Google Veo 3.1 Lite Image-to-Video Animation Plan
app.post('/api/studio/animation', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, stage02, stage03, targetPercent } = req.body ?? {};
    const allPrompts = Array.isArray(stage03?.imagePrompts) ? stage03.imagePrompts : [];
    const mainPrompts = allPrompts.filter((p: Record<string, unknown>) => !p?.isReferenceOnly);

    if (mainPrompts.length === 0) {
      res.status(400).json({ error: 'Generate Stage 03 scene image prompts first.' });
      return;
    }

    const clampedPct = Math.max(10, Math.min(50, Math.round(Number(targetPercent) || 30)));
    const targetCount = Math.max(1, Math.min(mainPrompts.length, Math.round((mainPrompts.length * clampedPct) / 100)));

    const orderedSceneIds: string[] = [];
    const seenSceneIds = new Set<string>();
    for (const s of Array.isArray(stage02?.scenes) ? stage02.scenes : []) {
      const sid = String(s?.sceneId || '').trim();
      if (sid && !seenSceneIds.has(sid)) {
        seenSceneIds.add(sid);
        orderedSceneIds.push(sid);
      }
    }
    for (const p of mainPrompts) {
      const sid = String(p?.sceneId || '').trim();
      if (sid && !seenSceneIds.has(sid)) {
        seenSceneIds.add(sid);
        orderedSceneIds.push(sid);
      }
    }
    const hookSceneId = orderedSceneIds[0] || '';
    const endSceneId = orderedSceneIds.length > 1 ? orderedSceneIds[orderedSceneIds.length - 1] : '';
    const getSection = (sceneId: string): 'hook' | 'middle' | 'end' => {
      if (hookSceneId && sceneId === hookSceneId) return 'hook';
      if (endSceneId && sceneId === endSceneId) return 'end';
      return 'middle';
    };

    const validPromptMap = new Map<string, Record<string, unknown>>();
    for (const p of mainPrompts) {
      if (p?.imageId) validPromptMap.set(String(p.imageId), p as Record<string, unknown>);
    }

    const sectionCounts = { hook: 0, middle: 0, end: 0 };
    for (const p of mainPrompts) {
      sectionCounts[getSection(String(p?.sceneId || ''))] += 1;
    }

    const systemInstruction = `You are a Motion Director for a 2D flat/editorial illustrated Hindi/Hinglish YouTube documentary channel.
Your job is to pick the EXACT BEST ${targetCount} images (~${clampedPct}% of ${mainPrompts.length} total) to animate with Google Veo 3.1 Lite Image-to-Video (1080p), leaving the remaining static images for calm DaVinci Resolve camera motion (slow 100% -> 108% zoom / subtle pan) and clean overlays.

Hybrid Section-Weighted Allocation (100% generic documentary retention strategy):
- Overall video mix target: ~25%–40% animated I2V (default ~30%), ~50%–65% static 2D images + gentle zoom/pan, ~10%–15% data/callout overlays placed on static backgrounds.
- HOOK (first scene / opening ~30–60s): target ~60% to 75% animated — stop the scroll, establish the central conflict/story, and signal high production quality immediately.
- MIDDLE (body scenes): target ~20% to 35% animated (~65%–80% static with slow 100%->108% zoom/pan) — prioritize ONLY 2–3 high-impact emotional turning points, human reaction beats, or key visual metaphors. Leave fact/number/comparison/explanation frames static for maximum vocal and numeric clarity.
- END (final scene / payoff & CTA ~45–90s): target ~40% to 50% animated — re-engage attention for the key takeaway, emotional payoff, and closing line.

Selection Rules:
1. Select EXACTLY ${targetCount} UNIQUE imageIds that already exist in the provided list. NEVER invent new imageIds.
2. Follow the Hook / Middle / End section targets above as closely as the total budget (${targetCount}) allows.
3. AVOID selecting static diagrams, comparison tables, dense text-overlay frames, or evidence cards—those animate far cleaner in DaVinci Resolve on top of static backgrounds.
4. Set videoSection strictly to "hook", "middle", or "end" matching each image's scene.
5. For every selected clip, YOU MUST decide the best Google Veo 3.1 Lite clip duration: strictly ONE of 4, 6, or 8 seconds (no other numbers!):
   - Choose 4 sec for crisp transitions, quick emotional reactions, punchy hook accents, or short narration beats.
   - Choose 6 sec for standard atmospheric scenes, subtle human actions, gentle camera push-ins, or mid-length beats.
   - Choose 8 sec for major establishing/opening shots, key story turning points, breathing pauses, or closing payoff frames.
   - Fill durationReason with one concise sentence explaining why 4s, 6s, or 8s fits that specific shot's pacing.
6. For every selected clip, write a copy-ready, subtle Google Veo 3.1 Lite Image-to-Video prompt (klingPrompt):
   - Explicitly preserve the exact 2D flat/editorial illustration style, dark clean linework, warm matte paper texture, and color palette—NEVER push toward photorealism or 3D CGI.
   - Keep motion calm, natural, and documentary-grade (e.g., slow cinematic push-in, gentle lateral pan, soft blinking, subtle hand gesture, background movement, swaying light/shadows).
   - NEVER ask Veo to generate on-screen Hindi text, numbers, subtitles, logos, background music, or lip-synced speech (voiceover comes separately, and any generated clip audio will be muted in DaVinci).
   - Provide concise negativeMotion (e.g., "no photorealism, no 3D render, no face morphing, no warped hands, no extra limbs, no text, no rapid camera whip, no style drift, no spoken dialogue").`;

    const compactPrompts = mainPrompts.map((p: Record<string, unknown>) => ({
      imageId: p.imageId,
      sceneId: p.sceneId,
      videoSection: getSection(String(p.sceneId || '')),
      beatId: p.beatId,
      shotTitle: p.shotTitle,
      visualForm: p.visualForm,
      anchor: String(p.exactNarrationAnchor || '').slice(0, 140),
      subjectActionEmotion: String(p.subjectActionEmotion || '').slice(0, 160),
      settingContext: String(p.settingContext || '').slice(0, 120),
      overlayNeed: String(p.overlayNeed || '').slice(0, 100),
    }));

    const sceneDigest = Array.isArray(stage02?.scenes)
      ? stage02.scenes.map((s: Record<string, unknown>) => ({
          sceneId: s.sceneId,
          videoSection: getSection(String(s.sceneId || '')),
          title: s.title,
          purpose: s.purpose,
          storytellingMode: s.storytellingMode,
        }))
      : [];

    const prompt = `
EPISODE: ${String(episode?.title || '')} | Pillar: ${String(episode?.pillar || '')}
TARGET ANIMATED CLIPS: ${targetCount} out of ${mainPrompts.length} (${clampedPct}%)
SECTION IMAGE COUNTS: hook=${sectionCounts.hook}, middle=${sectionCounts.middle}, end=${sectionCounts.end}

SCENE CONTEXT:
${JSON.stringify(sceneDigest, null, 2)}

AVAILABLE STAGE 03 IMAGES:
${JSON.stringify(compactPrompts, null, 2)}

Choose the highest-retention ${targetCount} images following the Hook (60-75%), Middle (20-35%), and End (40-50%) hybrid mix, and produce their copy-ready Google Veo 3.1 Lite Image-to-Video prompts.`;

    const schema = {
      type: 'object',
      properties: {
        strategySummary: { type: 'string' },
        clips: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              imageId: { type: 'string' },
              sceneId: { type: 'string' },
              beatId: { type: 'string' },
              shotTitle: { type: 'string' },
              durationSec: { type: 'number', enum: [4, 6, 8] },
              durationReason: { type: 'string' },
              videoSection: { type: 'string', enum: ['hook', 'middle', 'end'] },
              priority: { type: 'string', enum: ['must', 'recommended'] },
              selectionReason: { type: 'string' },
              cameraMovement: { type: 'string' },
              subjectMotion: { type: 'string' },
              negativeMotion: { type: 'string' },
              klingPrompt: { type: 'string' },
            },
            required: [
              'imageId', 'sceneId', 'beatId', 'shotTitle', 'durationSec', 'durationReason', 'videoSection', 'priority',
              'selectionReason', 'cameraMovement', 'subjectMotion', 'negativeMotion', 'klingPrompt',
            ],
          },
        },
      },
      required: ['strategySummary', 'clips'],
    };

    const raw = await runStructuredJson<{
      strategySummary: string;
      clips: Array<Record<string, unknown>>;
    }>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'low',
    });

    // Reconcile against actual Stage 03 image IDs, dedupe, and snap strictly to 4 | 6 | 8 seconds
    const snapVeoDuration = (val: unknown): 4 | 6 | 8 => {
      const n = Number(val) || 6;
      if (n <= 5) return 4;
      if (n <= 7) return 6;
      return 8;
    };
    const seen = new Set<string>();
    const cleanClips = [];
    for (const c of raw.clips || []) {
      const id = String(c.imageId || '').trim();
      const sourceImg = validPromptMap.get(id);
      if (!sourceImg || seen.has(id)) continue;
      seen.add(id);
      cleanClips.push({
        imageId: id,
        sceneId: String(sourceImg.sceneId || c.sceneId || ''),
        beatId: String(sourceImg.beatId || c.beatId || ''),
        shotTitle: String(sourceImg.shotTitle || c.shotTitle || ''),
        durationSec: snapVeoDuration(c.durationSec),
        durationReason: String(c.durationReason || ''),
        videoSection: getSection(String(sourceImg.sceneId || c.sceneId || '')),
        priority: c.priority === 'must' ? 'must' : 'recommended',
        selectionReason: String(c.selectionReason || ''),
        cameraMovement: String(c.cameraMovement || ''),
        subjectMotion: String(c.subjectMotion || ''),
        negativeMotion: String(c.negativeMotion || ''),
        klingPrompt: String(c.klingPrompt || ''),
        enabled: true,
      });
    }

    res.json({
      generatedAt: new Date().toISOString(),
      sourceScriptVersion: String(stage02?.scriptVersion || stage03?.sourceScriptVersion || 'SCRIPT_v1.0_DRAFT'),
      targetPercent: clampedPct,
      strategySummary: String(raw.strategySummary || ''),
      clips: cleanClips.sort((a, b) => a.imageId.localeCompare(b.imageId)),
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 04 (Music): AI-Based Generic Scene Music & Automatic dB Ducking Plan
app.post('/api/studio/music', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, stage02, stage03 } = req.body ?? {};
    const scenes = Array.isArray(stage02?.scenes) ? stage02.scenes : [];
    if (scenes.length === 0) {
      res.status(400).json({ error: 'Generate Stage 02 script scenes first.' });
      return;
    }

    const sceneDigest = scenes.map((s: Record<string, unknown>) => {
      const beats = Array.isArray(s.beats) ? s.beats : [];
      const narrationSample = beats
        .map((b: Record<string, unknown>) => String(b.narration || ''))
        .join(' ')
        .slice(0, 500);
      const callouts = beats
        .map((b: Record<string, unknown>) => String(b.graphicCallout || ''))
        .filter(Boolean)
        .join(' | ')
        .slice(0, 260);
      return {
        sceneId: String(s.sceneId || ''),
        title: String(s.title || ''),
        purpose: String(s.purpose || ''),
        storytellingMode: String(s.storytellingMode || ''),
        durationSec: Number(s.targetDurationSec) || 0,
        narrationSample,
        graphicCallouts: callouts,
      };
    });

    const musicHintsFromStage03 = Array.isArray(stage03?.imagePrompts)
      ? stage03.imagePrompts
          .filter((p: Record<string, unknown>) => !p?.isReferenceOnly)
          .slice(0, 60)
          .map((p: Record<string, unknown>) => `${p.sceneId}:${p.visualForm}`)
          .join(', ')
      : '';

    const systemInstruction = `You are a Documentary Sound Designer & Music Supervisor for an India-first Hindi/Hinglish 2D YouTube channel.
Voiceover (ElevenLabs V4) plays on Track A1 throughout the video. Background music goes on Track A2 and automatically ducks via DaVinci Resolve Fairlight sidechain compression whenever A1 speaks.

Your task is 100% GENERIC — adapt to ANY topic (history, science, business, geopolitics, biography, tech, society, policy).
For EVERY SINGLE sceneId in the input, decide:
1. useMusic: "USE" | "MINIMAL" | "OFF"
   - Use "USE" for hooks, emotional storytelling, human moments, mysteries, major reveals, climaxes, and warm endings (or whenever the scene notes explicitly imply music/mood).
   - Use "MINIMAL" for light conceptual explanations or moderate comparisons needing subtle neutral pacing.
   - Use "OFF" for dense data/numbers/evidence/accounting breakdowns or sharp silence beats where absolute vocal clarity hits harder.
2. trackSlot: Reuse ONLY 2–3 cohesive instrumental track beds across the entire episode (e.g., "Track A — Warm Storytelling Bed", "Track B — Investigative Tension Pulse", "Track C — Reflective Outro") or "NONE" when OFF.
3. musicPrompt: A concise, instrumental-only prompt (no vocals, no lyrics) usable in Suno, Google Lyria, or YouTube Audio Library search (include tempo, instruments, mood, e.g., "Minimal soft acoustic piano and warm felt pad, 76 BPM, subtle documentary underscore, no vocals, no drums"). Empty string "" when OFF.
4. speakingDb: Exact level while ElevenLabs is speaking (e.g. "-25 dB", "-26 dB", "-28 dB", "-30 dB", or "Mute" when OFF).
5. pauseDb: Exact level during natural breaths/pauses (e.g. "-16 dB", "-18 dB", "-20 dB", "-22 dB", or "Mute" when OFF).
6. fadeSpec: Clean transition spec (e.g., "Fade in 1.0s · Out 1.5s" or "Hard cut silence").
7. reason: Short scene-specific reason based strictly on THIS scene's mood, pacing, and data density.
8. sfxHint: Subtle optional SFX/ambience idea (max 8 words, e.g., "soft city ambience" or "single subtle tick on reveal"), or "None".

Also return:
- overallAudioStrategy (1–2 clear sentences for the whole episode)
- duckingPreset (speakingTargetDb, pauseTargetDb, sidechainThresholdDb e.g. "-30 dB", ratio e.g. "4:1", releaseMs e.g. 400).`;

    const prompt = `
EPISODE: ${String(episode?.title || '')} | Pillar: ${String(episode?.pillar || '')}
VISUAL MIX SUMMARY (Stage 03): ${musicHintsFromStage03 || 'Not generated yet'}

SCENES TO SCORE (return EXACTLY one cue per sceneId, in order):
${JSON.stringify(sceneDigest, null, 2)}`;

    const schema = {
      type: 'object',
      properties: {
        overallAudioStrategy: { type: 'string' },
        duckingPreset: {
          type: 'object',
          properties: {
            speakingTargetDb: { type: 'string' },
            pauseTargetDb: { type: 'string' },
            sidechainThresholdDb: { type: 'string' },
            ratio: { type: 'string' },
            releaseMs: { type: 'number' },
          },
          required: ['speakingTargetDb', 'pauseTargetDb', 'sidechainThresholdDb', 'ratio', 'releaseMs'],
        },
        cues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneId: { type: 'string' },
              sceneTitle: { type: 'string' },
              useMusic: { type: 'string', enum: ['USE', 'MINIMAL', 'OFF'] },
              moodLabel: { type: 'string' },
              trackSlot: { type: 'string' },
              musicPrompt: { type: 'string' },
              speakingDb: { type: 'string' },
              pauseDb: { type: 'string' },
              fadeSpec: { type: 'string' },
              reason: { type: 'string' },
              sfxHint: { type: 'string' },
            },
            required: [
              'sceneId', 'sceneTitle', 'useMusic', 'moodLabel', 'trackSlot',
              'musicPrompt', 'speakingDb', 'pauseDb', 'fadeSpec', 'reason', 'sfxHint',
            ],
          },
        },
      },
      required: ['overallAudioStrategy', 'duckingPreset', 'cues'],
    };

    const raw = await runStructuredJson<{
      overallAudioStrategy: string;
      duckingPreset: Record<string, unknown>;
      cues: Array<Record<string, unknown>>;
    }>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'low',
    });

    // Strictly reconcile 1-to-1 against actual Stage 02 sceneIds
    const cueById = new Map<string, Record<string, unknown>>();
    for (const c of raw.cues || []) {
      const id = String(c.sceneId || '').trim();
      if (id && !cueById.has(id)) cueById.set(id, c);
    }

    const cleanCues = scenes.map((s: Record<string, unknown>) => {
      const sid = String(s.sceneId || '');
      const title = String(s.title || sid);
      const found = cueById.get(sid);
      const rawUse = String(found?.useMusic || 'MINIMAL').toUpperCase();
      const useMusic: 'USE' | 'MINIMAL' | 'OFF' =
        rawUse === 'USE' || rawUse === 'OFF' ? rawUse : 'MINIMAL';
      return {
        sceneId: sid,
        sceneTitle: title,
        useMusic,
        moodLabel: String(found?.moodLabel || (useMusic === 'OFF' ? 'Silence (Voiceover Only)' : 'Subtle Underscore')),
        trackSlot: String(found?.trackSlot || (useMusic === 'OFF' ? 'NONE' : 'Track A — Neutral Bed')),
        musicPrompt: useMusic === 'OFF' ? '' : String(found?.musicPrompt || ''),
        speakingDb: useMusic === 'OFF' ? 'Mute' : String(found?.speakingDb || '-28 dB'),
        pauseDb: useMusic === 'OFF' ? 'Mute' : String(found?.pauseDb || '-19 dB'),
        fadeSpec: String(found?.fadeSpec || (useMusic === 'OFF' ? 'Fade out 0.8s' : 'Fade in 1.0s · Out 1.5s')),
        reason: String(found?.reason || 'Auto-balanced for voiceover clarity and scene pacing.'),
        sfxHint: String(found?.sfxHint || 'None'),
      };
    });

    res.json({
      generatedAt: new Date().toISOString(),
      sourceScriptVersion: String(stage02?.scriptVersion || 'SCRIPT_v1.0_DRAFT'),
      sourceEngine: 'ai',
      overallAudioStrategy: String(raw.overallAudioStrategy || ''),
      duckingPreset: {
        speakingTargetDb: String(raw.duckingPreset?.speakingTargetDb || '-26 to -28 dB'),
        pauseTargetDb: String(raw.duckingPreset?.pauseTargetDb || '-16 to -19 dB'),
        sidechainThresholdDb: String(raw.duckingPreset?.sidechainThresholdDb || '-30 dB'),
        ratio: String(raw.duckingPreset?.ratio || '4:1'),
        releaseMs: Math.max(150, Math.min(1200, Math.round(Number(raw.duckingPreset?.releaseMs) || 400))),
      },
      cues: cleanCues,
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 04: Audio Delivery, Placement Sheet, DaVinci Spec
app.post('/api/studio/production', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, stage01, stage02, stage03 } = req.body ?? {};
    if (!Array.isArray(stage02?.scenes) || !Array.isArray(stage03?.imagePrompts) || stage03.imagePrompts.length === 0) {
      res.status(400).json({ error: 'Both Stage 02 Script and Stage 03 Image Prompts are required.' });
      return;
    }

    const audioExt = config?.audioFormat === 'mp3' ? 'mp3' : 'wav';
    const wpm = Number(config?.speakingWpm || 140);
    const fps = Number(config?.defaultFrameRate || 25);

    const systemInstruction = `You are the Production Manager, Audio Director, and DaVinci Resolve Editor for a Hindi/Hinglish 2D YouTube documentary channel.
Rules:
- EVERY single imageId in the supplied imagePrompts list MUST appear EXACTLY ONCE in placementRows (unless marked reference-only). Do NOT invent new image IDs or omit any.
- audioFilename MUST follow "<sceneId>_Narration.${audioExt}".
- startAnchor and endAnchor MUST be exact verbatim phrases copied from the supplied beat narration text.
- Provide practical, calm camera movements (push-in, pull-back, slow pan, parallax, static hold, chart build) and motivated transitions—no random constant whooshes.
- Specify accurate editor-added overlays (text/number/unit/date/denominator/claimId) in overlays[] so zero text is baked into Midjourney art.
- Do NOT write spoken narration scripts here—the app derives scene-wise TTS narration files deterministically straight from the locked master script.`;

    const compactPrompts = stage03.imagePrompts.map((p: Record<string, unknown>) => ({
      imageId: p.imageId,
      sceneId: p.sceneId,
      beatId: p.beatId,
      shotTitle: p.shotTitle,
      anchor: p.exactNarrationAnchor,
      overlayNeed: p.overlayNeed,
    }));

    const compactScenes = stage02.scenes.map((s: Record<string, unknown>) => ({
      sceneId: s.sceneId,
      title: s.title,
      beats: Array.isArray(s.beats)
        ? s.beats.map((b: Record<string, unknown>) => ({
            beatId: b.beatId,
            narration: b.narration,
            claimIds: b.claimIds,
            graphicCallout: b.graphicCallout,
          }))
        : [],
    }));

    const prompt = `
EPISODE: ${String(episode?.title || '')}
AUDIO ENGINE: ${String(config?.ttsEngine || 'sarvam')} | FORMAT: .${audioExt} | WPM: ${wpm} | FPS: ${fps}

IMAGE PROMPTS TO PLACE (place EVERY SINGLE ONE in exact order):
${JSON.stringify(compactPrompts, null, 2)}

LOCKED SCENES & BEATS:
${JSON.stringify(compactScenes, null, 2)}

CLAIMS (for overlay citations):
${JSON.stringify((stage01?.claims || []).map((c: Record<string, unknown>) => ({ id: c.id, unitDenominator: c.unitDenominator, period: c.periodDescribed })), null, 2)}

Generate the complete Image Placement Sheet, Scene Audio Delivery notes (outside speech), Graphics/Overlay specs, DaVinci Resolve setup (1920x1080, ${fps} fps, 48 kHz, Rec.709), subtitle instructions, rights checklist, and audio conform instructions.`;

    const schema = {
      type: 'object',
      properties: {
        placementRows: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              order: { type: 'integer' },
              sceneId: { type: 'string' },
              beatId: { type: 'string' },
              imageId: { type: 'string' },
              audioFilename: { type: 'string' },
              startAnchor: { type: 'string' },
              endAnchor: { type: 'string' },
              provisionalDurationSec: { type: 'number' },
              visualAction: { type: 'string' },
              movement: { type: 'string' },
              transition: { type: 'string' },
              overlayId: { type: 'string' },
              overlayContent: { type: 'string' },
              notes: { type: 'string' },
            },
            required: [
              'order', 'sceneId', 'beatId', 'imageId', 'audioFilename', 'startAnchor', 'endAnchor',
              'provisionalDurationSec', 'visualAction', 'movement', 'transition', 'overlayId',
              'overlayContent', 'notes',
            ],
          },
        },
        audioDeliveries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneId: { type: 'string' },
              audioFilename: { type: 'string' },
              voiceIdentity: { type: 'string' },
              pace: { type: 'string' },
              toneAndEmotion: { type: 'string' },
              emphasisAndPauses: { type: 'string' },
              pronunciationNotes: { type: 'string' },
            },
            required: ['sceneId', 'audioFilename', 'voiceIdentity', 'pace', 'toneAndEmotion', 'emphasisAndPauses', 'pronunciationNotes'],
          },
        },
        overlays: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              graphicId: { type: 'string' },
              sceneId: { type: 'string' },
              exactText: { type: 'string' },
              claimOrSourceId: { type: 'string' },
              unitDateDenominator: { type: 'string' },
              position: { type: 'string' },
              durationNote: { type: 'string' },
              animation: { type: 'string' },
            },
            required: ['graphicId', 'sceneId', 'exactText', 'claimOrSourceId', 'unitDateDenominator', 'position', 'durationNote', 'animation'],
          },
        },
        davinciConfig: {
          type: 'object',
          properties: {
            resolution: { type: 'string' },
            aspectRatio: { type: 'string' },
            frameRate: { type: 'string' },
            audioSpec: { type: 'string' },
            colorSpace: { type: 'string' },
            tracks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  track: { type: 'string' },
                  purpose: { type: 'string' },
                },
                required: ['track', 'purpose'],
              },
            },
            exportSettings: { type: 'string' },
          },
          required: ['resolution', 'aspectRatio', 'frameRate', 'audioSpec', 'colorSpace', 'tracks', 'exportSettings'],
        },
        subtitleInstructions: { type: 'string' },
        rightsChecklist: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              assetType: { type: 'string' },
              requirement: { type: 'string' },
              checked: { type: 'boolean' },
            },
            required: ['assetType', 'requirement', 'checked'],
          },
        },
        audioConformInstructions: { type: 'string' },
      },
      required: [
        'placementRows', 'audioDeliveries', 'overlays', 'davinciConfig',
        'subtitleInstructions', 'rightsChecklist', 'audioConformInstructions',
      ],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'low',
    });

    res.json({
      ...data,
      sourceScriptVersion: String(stage02.scriptVersion || 'SCRIPT_v1.0_DRAFT'),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 05: YouTube Publishing & Packaging
app.post('/api/studio/publishing', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, stage01, stage02 } = req.body ?? {};
    if (!stage02?.scenes || !stage01?.storyBlueprint) {
      res.status(400).json({ error: 'Stage 01 and Stage 02 are required before generating publishing assets.' });
      return;
    }

    const systemInstruction = `You are a YouTube Packaging Strategist and Publishing Editor for an India-first Hindi/Hinglish 2D documentary channel.
Rules:
- Title states the honest question/tension/outcome. Thumbnail adds a complementary visual clue—never duplicate the exact sentence in both.
- Provide at least 3 genuinely distinct thumbnail concepts with copy-ready 16:9 image prompts (no accurate Hindi text baked into image prompts—specify editor-added text separately) and text-safe areas.
- Provide 6 distinct title options and mark exactly 1 recommended=true. Avoid unsupported "secret", "shocking", "exposed", "biggest", or guaranteed-outcome clickbait.
- Never invent fake URLs, fake timestamps, or fake contact details. Mark chapters strictly provisional.
- Include YouTube policy guardrails: July 2025 inauthentic-content check (original commentary + visual craft), stylized 2D synthetic-content disclosure note, Unlisted 24-hour ad-suitability upload check, and India-specific regulatory/defamation notes where relevant.`;

    const prompt = `
EPISODE: ${String(episode?.title || '')} | Pillar: ${String(episode?.pillar || '')}
SERIES TAGS: ${JSON.stringify(config?.seriesTags || [])}
POLICY FLAGS: Unlisted24h=${Boolean(config?.enforceUnlisted24hCheck)}, PublicSourceSheet=${Boolean(config?.enforcePublicSourceSheet)}, InauthenticRule=${Boolean(config?.enforceInauthenticContentRule)}
STORY BLUEPRINT: ${JSON.stringify(stage01.storyBlueprint)}
SOURCE REGISTER: ${JSON.stringify(stage01.sourceRegister || [])}
SCENES: ${JSON.stringify(stage02.scenes.map((s: Record<string, unknown>) => ({ sceneId: s.sceneId, title: s.title })))}
PROHIBITED CLAIMS: ${JSON.stringify(stage01.prohibitedClaims || [])}

Create the complete Stage 05 YouTube Publishing & Packaging handoff.`;

    const schema = {
      type: 'object',
      properties: {
        thumbnailConcepts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              conceptName: { type: 'string' },
              curiosityAngle: { type: 'string' },
              mainSubject: { type: 'string' },
              secondarySubject: { type: 'string' },
              composition: { type: 'string' },
              backgroundContrast: { type: 'string' },
              editorAddedText: { type: 'string' },
              complementaryTitle: { type: 'string' },
              safeAreaNote: { type: 'string' },
              mobileReadabilityNote: { type: 'string' },
              imagePrompt: { type: 'string' },
              negativePrompt: { type: 'string' },
            },
            required: [
              'id', 'conceptName', 'curiosityAngle', 'mainSubject', 'secondarySubject',
              'composition', 'backgroundContrast', 'editorAddedText', 'complementaryTitle',
              'safeAreaNote', 'mobileReadabilityNote', 'imagePrompt', 'negativePrompt',
            ],
          },
        },
        titleOptions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              angle: { type: 'string' },
              recommended: { type: 'boolean' },
            },
            required: ['title', 'angle', 'recommended'],
          },
        },
        description: { type: 'string' },
        chapters: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              provisionalLabel: { type: 'string' },
              sceneId: { type: 'string' },
              title: { type: 'string' },
            },
            required: ['provisionalLabel', 'sceneId', 'title'],
          },
        },
        tagsAndKeywords: { type: 'array', items: { type: 'string' } },
        pinnedComment: { type: 'string' },
        endScreenRecommendation: { type: 'string' },
        complianceNotes: { type: 'string' },
        publishingChecklist: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              item: { type: 'string' },
              checked: { type: 'boolean' },
            },
            required: ['item', 'checked'],
          },
        },
      },
      required: [
        'thumbnailConcepts', 'titleOptions', 'description', 'chapters',
        'tagsAndKeywords', 'pinnedComment', 'endScreenRecommendation',
        'complianceNotes', 'publishingChecklist',
      ],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'low',
    });

    res.json({
      ...data,
      sourceScriptVersion: String(stage02.scriptVersion || 'SCRIPT_v1.0_DRAFT'),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// STAGE 06: Independent AI Editorial Audit (separate stateless call)
app.post('/api/studio/audit', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, deterministicSummary } = req.body ?? {};
    if (!episode?.stage01 || !episode?.stage02) {
      res.status(400).json({ error: 'Stage 01 and Stage 02 are required to run an editorial audit.' });
      return;
    }

    const systemInstruction = `You are an Independent Quality Director auditing a Hindi/Hinglish 2D documentary package.
Be skeptical and evidence-driven. NEVER rubber-stamp PASS.
Inspect:
1. Do script passages overstate or go beyond approved claims, omit required qualifications, or sneak in prohibited claims?
2. Is the Hindi/Hinglish narration natural, free of robotic AI filler, stage directions, or textbook tone?
3. Are visual prompts free of text/logo/chart baking requests and faithful to story tone?
4. Do thumbnail/title options match the actual payoff without sensationalized clickbait?
5. Are legal/regulatory/SEBI/defamation/Survey-of-India/synthetic-content caveats handled honestly?
Flag concrete issues with exact Gate, Severity (Critical/Major/Minor), Status (FAIL/NOT VERIFIABLE/PASS), and actionable remediation.`;

    const payload = {
      title: episode.title,
      pillar: episode.pillar,
      configSummary: {
        ttsEngine: config?.ttsEngine,
        enforceSurveyOfIndiaMaps: config?.enforceSurveyOfIndiaMaps,
        enforcePublicSourceSheet: config?.enforcePublicSourceSheet,
        enforceUnlisted24hCheck: config?.enforceUnlisted24hCheck,
      },
      prohibitedClaims: episode.stage01?.prohibitedClaims || [],
      claims: (episode.stage01?.claims || []).map((c: Record<string, unknown>) => ({
        id: c.id,
        proposition: c.proposition,
        status: c.status,
        qualification: c.requiredQualification,
      })),
      scriptScenes: (episode.stage02?.scenes || []).map((s: Record<string, unknown>) => ({
        sceneId: s.sceneId,
        beats: Array.isArray(s.beats)
          ? s.beats.map((b: Record<string, unknown>) => ({
              beatId: b.beatId,
              claimIds: b.claimIds,
              narration: b.narration,
            }))
          : [],
      })),
      samplePrompts: (episode.stage03?.imagePrompts || []).slice(0, 15).map((p: Record<string, unknown>) => ({
        imageId: p.imageId,
        copyReadyPrompt: p.copyReadyPrompt,
      })),
      publishingTitles: episode.stage05?.titleOptions || [],
      deterministicChecks: deterministicSummary || [],
    };

    const schema = {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              gate: { type: 'string' },
              severity: { type: 'string', enum: ['Critical', 'Major', 'Minor'] },
              status: { type: 'string', enum: ['PASS', 'FAIL', 'NOT VERIFIABLE', 'NOT APPLICABLE'] },
              issue: { type: 'string' },
              recommendation: { type: 'string' },
              targetStage: {
                type: 'string',
                enum: ['stage01', 'stage02', 'stage03', 'stage04', 'stage05'],
              },
            },
            required: ['gate', 'severity', 'status', 'issue', 'recommendation', 'targetStage'],
          },
        },
      },
      required: ['summary', 'findings'],
    };

    const data = await runStructuredJson<{ summary: string; findings: unknown[] }>({
      systemInstruction,
      input: JSON.stringify(payload, null, 2),
      schema,
      thinkingLevel: 'medium',
    });

    res.json({
      lastAiAuditAt: new Date().toISOString(),
      aiAuditSummary: data.summary,
      aiFindings: data.findings,
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// =============================================================================
// KIE.AI SERVER-SIDE MEDIA PROXY (Images, Video/Animation, ElevenLabs V4 TTS)
// Strictly reads process.env.KIE_API_KEY server-side — never exposed to client.
// =============================================================================
const KIE_BASE_URL = 'https://api.kie.ai';

function getKieKey(): string {
  const raw = String(process.env.KIE_API_KEY || '').trim();
  if (!raw || raw === 'xx' || raw === 'MY_KIE_API_KEY') return '';
  return raw;
}

function assertKieKey(res: Response): string | null {
  const key = getKieKey();
  if (!key) {
    res.status(400).json({
      error: 'KIE_API_KEY is not configured. Add KIE_API_KEY in AI Studio Secrets, then retry.',
    });
    return null;
  }
  return key;
}

function sanitizeHttpUrls(raw: unknown, maxCount = 10): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item || '').trim();
    if (!s) continue;
    try {
      const parsed = new URL(s);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        out.push(parsed.toString());
        if (out.length >= maxCount) break;
      }
    } catch {
      // skip invalid URLs
    }
  }
  return out;
}

function extractUrlsFromKieResult(payload: unknown): string[] {
  const urls: string[] = [];
  const pushIfUrl = (v: unknown) => {
    if (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('http://'))) {
      if (!urls.includes(v)) urls.push(v);
    }
  };
  const visit = (obj: unknown) => {
    if (!obj) return;
    if (typeof obj === 'string') {
      const trimmed = obj.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          visit(JSON.parse(trimmed));
          return;
        } catch {
          // not JSON
        }
      }
      pushIfUrl(trimmed);
      return;
    }
    if (Array.isArray(obj)) {
      for (const x of obj) visit(x);
      return;
    }
    if (typeof obj === 'object') {
      const rec = obj as Record<string, unknown>;
      for (const k of ['resultUrls', 'originUrls', 'video_url', 'audio_url', 'image_url', 'url', 'mediaUrl']) {
        if (k in rec) visit(rec[k]);
      }
      if ('resultJson' in rec) visit(rec.resultJson);
      if ('response' in rec) visit(rec.response);
      if ('info' in rec) visit(rec.info);
    }
  };
  visit(payload);
  return urls;
}

async function callKieJson(
  url: string,
  options: { method: 'GET' | 'POST'; apiKey: string; body?: Record<string, unknown> }
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(url, {
    method: options.method,
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { msg: text.slice(0, 300) || `HTTP ${response.status}` };
  }
  return { status: response.status, json };
}

app.get('/api/kie/health', (_req: Request, res: Response) => {
  res.json({ configured: Boolean(getKieKey()) });
});

interface RawKiePricingRecord {
  modelDescription?: string;
  interfaceType?: string;
  provider?: string;
  creditPrice?: string | number;
  creditUnit?: string;
  usdPrice?: string | number;
  falPrice?: string | number;
  discountRate?: string | number;
  anchor?: string;
}

async function fetchKiePricingByKeyword(keyword: string): Promise<RawKiePricingRecord[]> {
  const response = await fetch(`${KIE_BASE_URL}/client/v1/model-pricing/page`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pageNum: 1,
      pageSize: 100,
      modelDescription: keyword,
      interfaceType: '',
    }),
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Pricing API HTTP ${response.status}`);
  }
  const parsed = JSON.parse(text) as {
    code?: number;
    msg?: string;
    data?: { records?: RawKiePricingRecord[]; list?: RawKiePricingRecord[] };
  };
  if (Number(parsed.code) && Number(parsed.code) !== 200) {
    throw new Error(parsed.msg || `Pricing API error (${parsed.code})`);
  }
  return parsed.data?.records || parsed.data?.list || [];
}

app.get('/api/kie/pricing', async (_req: Request, res: Response) => {
  const apiKey = getKieKey();
  res.setHeader('Cache-Control', 'no-store');

  let creditBalance: number | null = null;
  let creditError: string | undefined;
  let pricingError: string | undefined;

  const creditPromise = apiKey
    ? callKieJson(`${KIE_BASE_URL}/api/v1/chat/credit`, { method: 'GET', apiKey })
        .then(({ status, json }) => {
          if (status < 400 && (!Number(json.code) || Number(json.code) === 200)) {
            const val = Number(json.data);
            creditBalance = Number.isFinite(val) ? val : null;
          } else {
            creditError = String(json.msg || json.message || `Credit check HTTP ${status}`);
          }
        })
        .catch((err) => {
          creditError = err instanceof Error ? err.message : 'Credit balance fetch failed.';
        })
    : Promise.resolve();

  const keywords = ['elevenlabs', 'muse', 'veo', 'grok-imagine'];
  let allRecords: RawKiePricingRecord[] = [];
  const pricingPromise = Promise.all(
    keywords.map((kw) => fetchKiePricingByKeyword(kw))
  )
    .then((groups) => {
      const seen = new Set<string>();
      for (const group of groups) {
        for (const r of group) {
          const desc = String(r.modelDescription || '').trim();
          const unit = String(r.creditUnit || '').trim();
          const key = `${desc}|${unit}`;
          if (!desc || seen.has(key)) continue;
          seen.add(key);
          allRecords.push(r);
        }
      }
    })
    .catch((err) => {
      pricingError = err instanceof Error ? err.message : 'Live pricing fetch failed.';
    });

  await Promise.all([creditPromise, pricingPromise]);

  const toCleanRows = (predicate: (descLower: string) => boolean) =>
    allRecords
      .filter((r) => predicate(String(r.modelDescription || '').toLowerCase()))
      .map((r) => ({
        modelDescription: String(r.modelDescription || ''),
        creditPrice: String(r.creditPrice ?? ''),
        creditUnit: String(r.creditUnit || ''),
        usdPrice: String(r.usdPrice ?? ''),
        falPrice: r.falPrice !== undefined && r.falPrice !== null ? String(r.falPrice) : '',
        discountRate:
          r.discountRate !== undefined && r.discountRate !== null ? Number(r.discountRate) : null,
      }));

  const models = [
    {
      id: 'elevenlabs-v4',
      label: 'ElevenLabs V4 (TTS)',
      category: 'Audio / Voiceover',
      endpoint: 'POST /api/v1/jobs/createTask',
      modelKey: 'elevenlabs/text-to-speech-v4',
      requiredParams: ['text (max 10,000 chars)'],
      optionalParams: ['voice', 'stability (0–1)', 'similarity_boost (0–1)'],
      notes: 'Used in Stage 04 Voiceover Scripts (V4 Auto-Tagged or Clean Words).',
      pricingRows: toCleanRows((d) => d.includes('elevenlabs') && d.includes('v4')),
    },
    {
      id: 'muse-image-2.0',
      label: 'Muse Image 2.0',
      category: 'Image Generation',
      endpoint: 'POST /api/v1/jobs/createTask',
      modelKey: 'muse/image-2-0',
      requiredParams: ['prompt'],
      optionalParams: ['aspect_ratio', 'resolution (1K | 2K)', 'output_format (png | webp | jpg)', 'images[] (ref URLs)'],
      notes: 'Used in Stage 03 (Style/Characters/Locations/Scenes) & Stage 05 (Thumbnails). Auto-attaches generated ref URLs.',
      pricingRows: toCleanRows((d) => d.includes('muse image 2.0')),
    },
    {
      id: 'veo-3.1-lite',
      label: 'Google Veo 3.1 Lite',
      category: 'Video / Animation',
      endpoint: 'POST /api/v1/veo/generate',
      modelKey: 'veo3_lite',
      requiredParams: ['prompt', 'aspect_ratio (16:9 | 9:16)'],
      optionalParams: ['imageUrls[] (start/ref frame URLs)'],
      notes: 'Default Stage 03b video engine. Dedicated polling via GET /api/v1/veo/record-info.',
      pricingRows: toCleanRows((d) => d.includes('veo 3.1') && d.includes('lite')),
    },
    {
      id: 'grok-imagine',
      label: 'Grok Imagine (I2V)',
      category: 'Video / Animation',
      endpoint: 'POST /api/v1/jobs/createTask',
      modelKey: 'grok-imagine/image-to-video',
      requiredParams: ['prompt'],
      optionalParams: ['image_urls[]', 'mode (normal | fun | spicy)', 'aspect_ratio', 'resolution (480p | 720p | 1080p)', 'duration (2–10s)', 'nsfw_checker'],
      notes: 'Switchable in AI Model Controller above. Supports image-to-video with custom duration.',
      pricingRows: toCleanRows((d) => d.includes('grok-imagine, image-to-video')),
    },
    {
      id: 'grok-imagine-1.5-preview',
      label: 'Grok Imagine Video 1.5 Preview',
      category: 'Video / Animation',
      endpoint: 'POST /api/v1/jobs/createTask',
      modelKey: 'grok-imagine-video-1-5-preview',
      requiredParams: ['prompt'],
      optionalParams: ['image_urls[]', 'aspect_ratio', 'resolution (480p | 720p | 1080p)', 'duration (2–10s)', 'enable_audio', 'nsfw_checker'],
      notes: 'Switchable in AI Model Controller above. Reference-capable video preview model.',
      pricingRows: toCleanRows((d) => d.includes('grok-imagine-video-1-5-preview')),
    },
    {
      id: 'muse-video-2.0',
      label: 'Muse Video 2.0',
      category: 'Video / Animation',
      endpoint: 'POST /api/v1/jobs/createTask',
      modelKey: 'muse/video-2-0',
      requiredParams: ['prompt (@Image1 auto-prefixed)'],
      optionalParams: ['reference_images[] (NOT image_urls)', 'ratio (16:9 | 9:16 | 1:1)', 'resolution (720p)', 'duration (4–30s)'],
      notes: 'Switchable in AI Model Controller above. Uses reference_images[] with @Image1 anchor.',
      pricingRows: toCleanRows((d) => d.includes('muse video 2.0')),
    },
  ];

  res.json({
    fetchedAt: new Date().toISOString(),
    configured: Boolean(apiKey),
    creditBalance,
    creditError,
    pricingError,
    models,
  });
});

app.post('/api/kie/tts', async (req: Request, res: Response) => {
  const apiKey = assertKieKey(res);
  if (!apiKey) return;
  try {
    const { text, voice, stability, similarity_boost } = req.body ?? {};
    const cleanText = String(text || '').trim();
    const cleanVoice = String(voice || 'ktkP7Nsj67dw2zcplQYt').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Narration text is required.' });
      return;
    }
    if (cleanText.length > 10000) {
      res.status(400).json({ error: 'Text exceeds ElevenLabs V4 10,000-character limit per task.' });
      return;
    }

    const inputPayload = {
      text: cleanText,
      voice: cleanVoice,
      stability: Math.max(0, Math.min(1, Number.isFinite(Number(stability)) ? Number(stability) : 0.42)),
      similarity_boost: Math.max(
        0,
        Math.min(1, Number.isFinite(Number(similarity_boost)) ? Number(similarity_boost) : 0.75)
      ),
    };

    const { status, json } = await callKieJson(`${KIE_BASE_URL}/api/v1/jobs/createTask`, {
      method: 'POST',
      apiKey,
      body: {
        model: 'elevenlabs/text-to-speech-v4',
        input: inputPayload,
      },
    });

    const dataObj = (json.data || {}) as Record<string, unknown>;
    const taskId = String(dataObj.taskId || '');
    if (status >= 400 || (Number(json.code) && Number(json.code) !== 200) || !taskId) {
      res.status(status >= 400 ? status : 502).json({
        error: String(json.msg || json.message || 'Failed to create ElevenLabs V4 task on Kie.ai.'),
      });
      return;
    }
    res.json({ taskId, provider: 'jobs', model: 'elevenlabs/text-to-speech-v4' });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/kie/image', async (req: Request, res: Response) => {
  const apiKey = assertKieKey(res);
  if (!apiKey) return;
  try {
    const { prompt, aspect_ratio, resolution, output_format, images } = req.body ?? {};
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({ error: 'Image prompt is required.' });
      return;
    }
    const safeImages = sanitizeHttpUrls(images, 10);
    const allowedAspect = new Set(['Auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);
    const chosenRatio = allowedAspect.has(String(aspect_ratio)) ? String(aspect_ratio) : '16:9';
    const chosenRes = String(resolution) === '1K' ? '1K' : '2K';
    const chosenFmt = ['png', 'webp', 'jpg'].includes(String(output_format)) ? String(output_format) : 'png';

    const inputPayload: Record<string, unknown> = {
      prompt: cleanPrompt,
      aspect_ratio: chosenRatio,
      resolution: chosenRes,
      output_format: chosenFmt,
    };
    if (safeImages.length > 0) inputPayload.images = safeImages;

    const { status, json } = await callKieJson(`${KIE_BASE_URL}/api/v1/jobs/createTask`, {
      method: 'POST',
      apiKey,
      body: {
        model: 'muse/image-2-0',
        input: inputPayload,
      },
    });

    const dataObj = (json.data || {}) as Record<string, unknown>;
    const taskId = String(dataObj.taskId || '');
    if (status >= 400 || (Number(json.code) && Number(json.code) !== 200) || !taskId) {
      res.status(status >= 400 ? status : 502).json({
        error: String(json.msg || json.message || 'Failed to create Muse Image 2.0 task on Kie.ai.'),
      });
      return;
    }
    res.json({ taskId, provider: 'jobs', model: 'muse/image-2-0' });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/kie/video', async (req: Request, res: Response) => {
  const apiKey = assertKieKey(res);
  if (!apiKey) return;
  try {
    const { activeModel, prompt, duration, imageUrls, presets } = req.body ?? {};
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({ error: 'Video prompt is required.' });
      return;
    }
    const safeUrls = sanitizeHttpUrls(imageUrls, 10);
    const chosenModel = String(activeModel || 'veo-3.1-lite');

    // Google Veo 3.1 Lite uses its dedicated /api/v1/veo/generate endpoint
    if (chosenModel === 'veo-3.1-lite') {
      const ratio = String(presets?.veo?.ratio || '16:9');
      const aspectRatio = ratio === '9:16' ? '9:16' : '16:9';
      const veoBody: Record<string, unknown> = {
        model: 'veo3_lite',
        prompt: cleanPrompt,
        aspect_ratio: aspectRatio,
      };
      if (safeUrls.length > 0) veoBody.imageUrls = safeUrls;

      const { status, json } = await callKieJson(`${KIE_BASE_URL}/api/v1/veo/generate`, {
        method: 'POST',
        apiKey,
        body: veoBody,
      });

      const dataObj = (json.data || {}) as Record<string, unknown>;
      const taskId = String(dataObj.taskId || '');
      if (status >= 400 || (Number(json.code) && Number(json.code) !== 200) || !taskId) {
        res.status(status >= 400 ? status : 502).json({
          error: String(json.msg || json.message || 'Failed to create Google Veo 3.1 Lite task on Kie.ai.'),
        });
        return;
      }
      res.json({ taskId, provider: 'veo', model: 'veo3_lite' });
      return;
    }

    // Other models use unified /api/v1/jobs/createTask
    let kieModel = 'muse/video-2-0';
    let inputPayload: Record<string, unknown> = {};

    if (chosenModel === 'muse-video-2.0') {
      kieModel = 'muse/video-2-0';
      const dur = Math.max(4, Math.min(30, Math.round(Number(duration || presets?.museVideo?.duration || 6))));
      const promptWithRef =
        safeUrls.length > 0 && !cleanPrompt.includes('@Image1')
          ? `Use @Image1 as the exact starting frame and preserve its 2D illustration style. ${cleanPrompt}`
          : cleanPrompt;
      inputPayload = {
        prompt: promptWithRef,
        ratio: String(presets?.museVideo?.ratio || '16:9'),
        resolution: '720p',
        duration: dur,
      };
      if (safeUrls.length > 0) inputPayload.reference_images = safeUrls;
    } else if (chosenModel === 'grok-imagine') {
      kieModel = 'grok-imagine/image-to-video';
      inputPayload = {
        prompt: cleanPrompt,
        mode: String(presets?.grokImagine?.mode || 'normal'),
        aspect_ratio: String(presets?.grokImagine?.aspect_ratio || '16:9'),
        resolution: String(presets?.grokImagine?.resolution || '1080p'),
        duration: Math.max(2, Math.min(10, Math.round(Number(duration || presets?.grokImagine?.duration || 6)))),
        nsfw_checker: Boolean(presets?.grokImagine?.nsfw_checker ?? true),
      };
      if (safeUrls.length > 0) inputPayload.image_urls = safeUrls;
    } else if (chosenModel === 'grok-imagine-1.5-preview') {
      kieModel = 'grok-imagine-video-1-5-preview';
      inputPayload = {
        prompt: cleanPrompt,
        aspect_ratio: String(presets?.grokPreview15?.aspect_ratio || '16:9'),
        resolution: String(presets?.grokPreview15?.resolution || '720p'),
        enable_audio: Boolean(presets?.grokPreview15?.enable_audio ?? false),
        duration: Math.max(2, Math.min(10, Math.round(Number(duration || presets?.grokPreview15?.duration || 8)))),
        nsfw_checker: Boolean(presets?.grokPreview15?.nsfw_checker ?? true),
      };
      if (safeUrls.length > 0) inputPayload.image_urls = safeUrls;
    } else {
      res.status(400).json({ error: `Unsupported video model: ${chosenModel}` });
      return;
    }

    const { status, json } = await callKieJson(`${KIE_BASE_URL}/api/v1/jobs/createTask`, {
      method: 'POST',
      apiKey,
      body: { model: kieModel, input: inputPayload },
    });
    const dataObj = (json.data || {}) as Record<string, unknown>;
    const taskId = String(dataObj.taskId || '');
    if (status >= 400 || (Number(json.code) && Number(json.code) !== 200) || !taskId) {
      res.status(status >= 400 ? status : 502).json({
        error: String(json.msg || json.message || `Failed to create ${kieModel} task on Kie.ai.`),
      });
      return;
    }
    res.json({ taskId, provider: 'jobs', model: kieModel });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

const ASSETS_ROOT = path.resolve(process.cwd(), 'generated_assets');
const ALLOWED_SUBFOLDERS = new Set([
  '03_Visual_Bible',
  '03_Scene_Images',
  '03b_Animation_Clips',
  '04_Voiceover_Audio',
  '05_Thumbnails',
]);

function isSafePathSegment(seg: string): boolean {
  return (
    typeof seg === 'string' &&
    seg.length >= 1 &&
    seg.length <= 160 &&
    !seg.includes('..') &&
    /^[a-zA-Z0-9._-]+$/.test(seg)
  );
}

function resolveSafeAssetPath(
  episodeFolder: string,
  subFolder: string,
  fileName: string
): { fullPath: string; publicPath: string } | null {
  if (
    !isSafePathSegment(episodeFolder) ||
    !ALLOWED_SUBFOLDERS.has(subFolder) ||
    !isSafePathSegment(fileName)
  ) {
    return null;
  }
  const fullPath = path.resolve(ASSETS_ROOT, episodeFolder, subFolder, fileName);
  if (!fullPath.startsWith(ASSETS_ROOT + path.sep)) {
    return null;
  }
  return {
    fullPath,
    publicPath: `/api/assets/${encodeURIComponent(episodeFolder)}/${encodeURIComponent(subFolder)}/${encodeURIComponent(fileName)}`,
  };
}

interface UrlManifestEntry {
  itemId: string;
  kind: 'images' | 'videos' | 'audio';
  fileName: string;
  subFolder: string;
  storagePath: string;
  localPath?: string;
  url: string;
  model?: string;
  savedAt: string;
}

interface EpisodeUrlManifest {
  episodeFolder: string;
  updatedAt: string;
  assets: Record<string, UrlManifestEntry>;
}

function getUrlManifestPath(episodeFolder: string): string | null {
  if (!isSafePathSegment(episodeFolder)) return null;
  const full = path.resolve(ASSETS_ROOT, episodeFolder, 'asset_urls.json');
  if (!full.startsWith(ASSETS_ROOT + path.sep)) return null;
  return full;
}

async function readEpisodeUrlManifest(episodeFolder: string): Promise<EpisodeUrlManifest> {
  const manifestPath = getUrlManifestPath(episodeFolder);
  if (!manifestPath || !fs.existsSync(manifestPath)) {
    return { episodeFolder, updatedAt: new Date().toISOString(), assets: {} };
  }
  try {
    const raw = await fs.promises.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<EpisodeUrlManifest>;
    return {
      episodeFolder,
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
      assets: parsed.assets && typeof parsed.assets === 'object' ? parsed.assets : {},
    };
  } catch {
    return { episodeFolder, updatedAt: new Date().toISOString(), assets: {} };
  }
}

async function writeEpisodeUrlManifest(episodeFolder: string, manifest: EpisodeUrlManifest): Promise<void> {
  const manifestPath = getUrlManifestPath(episodeFolder);
  if (!manifestPath) return;
  await fs.promises.mkdir(path.dirname(manifestPath), { recursive: true });
  const tmpPath = `${manifestPath}.tmp`;
  await fs.promises.writeFile(
    tmpPath,
    JSON.stringify({ ...manifest, episodeFolder, updatedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  await fs.promises.rename(tmpPath, manifestPath);
}

async function upsertEpisodeUrlEntry(entry: UrlManifestEntry, episodeFolder: string): Promise<void> {
  const manifest = await readEpisodeUrlManifest(episodeFolder);
  const key = `${entry.subFolder}/${entry.fileName}`;
  manifest.assets[key] = entry;
  await writeEpisodeUrlManifest(episodeFolder, manifest);
}

function inferSubFolder(
  kind: 'images' | 'videos' | 'audio',
  itemId: string,
  localPath?: string
): string {
  if (typeof localPath === 'string' && localPath.startsWith('/api/assets/')) {
    const parts = localPath.split('/').filter(Boolean);
    if (parts.length >= 5 && ALLOWED_SUBFOLDERS.has(decodeURIComponent(parts[3]))) {
      return decodeURIComponent(parts[3]);
    }
  }
  if (kind === 'videos') return '03b_Animation_Clips';
  if (kind === 'audio') return '04_Voiceover_Audio';
  if (itemId === 'STYLE_REF' || /^(?:C|L|P)\d+$/i.test(itemId)) return '03_Visual_Bible';
  if (itemId.startsWith('THUMB_')) return '05_Thumbnails';
  return '03_Scene_Images';
}

async function syncWorkspaceUrlManifests(workspaceBody: Record<string, unknown>): Promise<void> {
  const episodes = Array.isArray(workspaceBody.episodes) ? workspaceBody.episodes : [];
  for (const epRaw of episodes) {
    if (!epRaw || typeof epRaw !== 'object') continue;
    const ep = epRaw as Record<string, unknown>;
    const epNum = Number(ep.episodeNumber || 1);
    const episodeFolder = `EP${String(Number.isFinite(epNum) ? epNum : 1).padStart(2, '0')}`;
    const existing = await readEpisodeUrlManifest(episodeFolder);
    const nextAssets: Record<string, UrlManifestEntry> = {};

    const genAssets = (ep.generatedAssets || {}) as Record<string, Record<string, Record<string, unknown>>>;
    for (const kind of ['images', 'videos', 'audio'] as const) {
      const bucket = genAssets[kind];
      if (!bucket || typeof bucket !== 'object') continue;
      for (const [itemId, asset] of Object.entries(bucket)) {
        if (!asset || typeof asset !== 'object') continue;
        const url = typeof asset.url === 'string' ? asset.url.trim() : '';
        if (!/^https?:\/\//i.test(url)) continue;
        const localPath = typeof asset.localPath === 'string' ? asset.localPath : undefined;
        const subFolder = inferSubFolder(kind, itemId, localPath);
        const fileName =
          typeof asset.fileName === 'string' && asset.fileName.trim()
            ? asset.fileName.trim()
            : itemId;
        const key = `${subFolder}/${fileName}`;
        nextAssets[key] = {
          itemId,
          kind,
          fileName,
          subFolder,
          storagePath: `generated_assets/${episodeFolder}/${subFolder}/${fileName}`,
          ...(localPath ? { localPath } : {}),
          url,
          model: typeof asset.model === 'string' ? asset.model : undefined,
          savedAt:
            existing.assets[key]?.url === url && existing.assets[key]?.savedAt
              ? existing.assets[key].savedAt
              : String(asset.updatedAt || new Date().toISOString()),
        };
      }
    }

    if (Object.keys(nextAssets).length > 0 || Object.keys(existing.assets).length > 0) {
      await writeEpisodeUrlManifest(episodeFolder, {
        episodeFolder,
        updatedAt: new Date().toISOString(),
        assets: nextAssets,
      });
    }
  }
}

async function isRemoteUrlExpired(rawUrl: string): Promise<{ expired: boolean; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { expired: true, reason: 'Unsupported URL protocol' };
    }
  } catch {
    return { expired: true, reason: 'Invalid URL' };
  }

  // Fast query-param expiry check for presigned CDN URLs
  const sp = parsed.searchParams;
  const expiresSec = Number(sp.get('Expires') || sp.get('X-Oss-Expires') || '');
  if (Number.isFinite(expiresSec) && expiresSec > 1_000_000_000 && expiresSec * 1000 < Date.now() - 5000) {
    return { expired: true, reason: 'Signed link timestamp expired' };
  }
  const amzDate = sp.get('X-Amz-Date');
  const amzExpires = Number(sp.get('X-Amz-Expires') || '');
  if (amzDate && Number.isFinite(amzExpires) && /^\d{8}T\d{6}Z$/.test(amzDate)) {
    const iso = `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`;
    const startMs = Date.parse(iso);
    if (Number.isFinite(startMs) && startMs + amzExpires * 1000 < Date.now() - 5000) {
      return { expired: true, reason: 'Presigned S3 link expired' };
    }
  }

  try {
    let resp = await fetch(parsed.toString(), {
      method: 'HEAD',
      signal: AbortSignal.timeout(6000),
    });
    if (resp.status === 405 || resp.status === 501) {
      resp = await fetch(parsed.toString(), {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(6000),
      });
    }
    if (resp.status === 403 || resp.status === 404 || resp.status === 410 || (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429)) {
      return { expired: true, reason: `HTTP ${resp.status}` };
    }
    return { expired: false };
  } catch {
    // Do not treat offline/transient network timeout as URL expiration
    return { expired: false };
  }
}

async function archiveRemoteMediaToDisk(
  remoteUrl: string,
  episodeFolder: string,
  subFolder: string,
  fileName: string
): Promise<{ localPath: string; fileName: string } | null> {
  const safeTarget = resolveSafeAssetPath(episodeFolder, subFolder, fileName);
  if (!safeTarget) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(remoteUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') return null;
  } catch {
    return null;
  }

  const resp = await fetch(parsedUrl.toString(), { signal: AbortSignal.timeout(60000) });
  if (!resp.ok) {
    throw new Error(`Archive fetch failed (${resp.status})`);
  }
  const arrBuf = await resp.arrayBuffer();
  await fs.promises.mkdir(path.dirname(safeTarget.fullPath), { recursive: true });
  await fs.promises.writeFile(safeTarget.fullPath, Buffer.from(arrBuf));
  const kind: 'images' | 'videos' | 'audio' =
    subFolder === '03b_Animation_Clips'
      ? 'videos'
      : subFolder === '04_Voiceover_Audio'
        ? 'audio'
        : 'images';
  await upsertEpisodeUrlEntry(
    {
      itemId: fileName.split('_')[0] || fileName,
      kind,
      fileName,
      subFolder,
      storagePath: `generated_assets/${episodeFolder}/${subFolder}/${fileName}`,
      localPath: safeTarget.publicPath,
      url: parsedUrl.toString(),
      savedAt: new Date().toISOString(),
    },
    episodeFolder
  );
  return { localPath: safeTarget.publicPath, fileName };
}

async function collectFilesRecursively(dir: string, baseDir: string): Promise<Array<{ rel: string; full: string }>> {
  const results: Array<{ rel: string; full: string }> = [];
  if (!fs.existsSync(dir)) return results;
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.resolve(dir, entry.name);
    if (!full.startsWith(baseDir + path.sep)) continue;
    if (entry.isDirectory()) {
      const nested = await collectFilesRecursively(full, baseDir);
      results.push(...nested);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ rel, full });
    }
  }
  return results;
}

app.get('/api/assets/zip', async (req: Request, res: Response) => {
  try {
    const rawEpisode = String(req.query.episodeFolder || '').trim();
    let targetDir = ASSETS_ROOT;
    let downloadName = 'generated_assets.zip';

    if (rawEpisode) {
      if (!isSafePathSegment(rawEpisode)) {
        res.status(400).json({ error: 'Invalid episodeFolder parameter.' });
        return;
      }
      targetDir = path.resolve(ASSETS_ROOT, rawEpisode);
      if (!targetDir.startsWith(ASSETS_ROOT + path.sep)) {
        res.status(400).json({ error: 'Invalid episode folder path.' });
        return;
      }
      downloadName = `generated_assets_${rawEpisode}.zip`;
    }

    const files = await collectFilesRecursively(targetDir, ASSETS_ROOT);
    if (files.length === 0) {
      res.status(404).json({
        error: rawEpisode
          ? `No saved media files found in generated_assets/${rawEpisode}/ yet.`
          : 'No saved media files found in generated_assets/ yet.',
      });
      return;
    }

    const zip = new JSZip();
    for (const file of files) {
      const buf = await fs.promises.readFile(file.full);
      zip.file(`generated_assets/${file.rel}`, buf);
    }

    const zipBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 3 },
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.send(zipBuffer);
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

const WORKSPACE_DISK_FILE = path.join(ASSETS_ROOT, 'studio_workspace.json');

app.get('/api/workspace', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!fs.existsSync(WORKSPACE_DISK_FILE)) {
      res.json({ exists: false });
      return;
    }
    const raw = await fs.promises.readFile(WORKSPACE_DISK_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.episodes)) {
      res.json({ exists: false });
      return;
    }
    res.json({ exists: true, workspace: parsed });
  } catch (err) {
    console.warn('Warning: failed to read studio_workspace.json:', err);
    res.json({ exists: false });
  }
});

app.post('/api/workspace', async (req: Request, res: Response) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || !Array.isArray(body.episodes) || !body.config) {
      res.status(400).json({ error: 'Valid workspace payload with config and episodes is required.' });
      return;
    }
    await fs.promises.mkdir(ASSETS_ROOT, { recursive: true });
    const tmpFile = `${WORKSPACE_DISK_FILE}.tmp`;
    await fs.promises.writeFile(tmpFile, JSON.stringify(body, null, 2), 'utf8');
    await fs.promises.rename(tmpFile, WORKSPACE_DISK_FILE);
    await syncWorkspaceUrlManifests(body as Record<string, unknown>);
    res.json({ ok: true, filePath: 'generated_assets/studio_workspace.json' });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/assets/verify-urls', async (req: Request, res: Response) => {
  try {
    const rawChecks = Array.isArray(req.body?.checks) ? req.body.checks : [];
    interface CheckInput {
      episodeId?: string;
      episodeFolder: string;
      kind: 'images' | 'videos' | 'audio';
      itemId: string;
      fileName?: string;
      url: string;
    }
    const checks: CheckInput[] = [];
    for (const item of rawChecks) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const episodeFolder = String(rec.episodeFolder || '').trim();
      const itemId = String(rec.itemId || '').trim();
      const url = String(rec.url || '').trim();
      const kind =
        rec.kind === 'videos' || rec.kind === 'audio' ? rec.kind : 'images';
      if (!isSafePathSegment(episodeFolder) || !itemId || !url) continue;
      checks.push({
        episodeId: typeof rec.episodeId === 'string' ? rec.episodeId : undefined,
        episodeFolder,
        kind,
        itemId,
        fileName: typeof rec.fileName === 'string' ? rec.fileName : undefined,
        url,
      });
    }

    const urlCache = new Map<string, { expired: boolean; reason?: string }>();
    const uniqueUrls = Array.from(new Set(checks.map((c) => c.url)));
    for (let i = 0; i < uniqueUrls.length; i += 5) {
      const batch = uniqueUrls.slice(i, i + 5);
      await Promise.all(
        batch.map(async (u) => {
          urlCache.set(u, await isRemoteUrlExpired(u));
        })
      );
    }

    const expired: Array<CheckInput & { reason?: string }> = [];
    const expiredByFolder = new Map<string, Set<string>>();
    for (const c of checks) {
      const status = urlCache.get(c.url);
      if (status?.expired) {
        expired.push({ ...c, reason: status.reason });
        const set = expiredByFolder.get(c.episodeFolder) || new Set<string>();
        set.add(c.url);
        expiredByFolder.set(c.episodeFolder, set);
      }
    }

    // Remove expired URLs from per-episode asset_urls.json on disk
    for (const [epFolder, expiredUrls] of expiredByFolder.entries()) {
      const manifest = await readEpisodeUrlManifest(epFolder);
      let changed = false;
      for (const [key, entry] of Object.entries(manifest.assets)) {
        if (expiredUrls.has(entry.url)) {
          delete manifest.assets[key];
          changed = true;
        }
      }
      if (changed) {
        await writeEpisodeUrlManifest(epFolder, manifest);
      }
    }

    res.json({
      checkedCount: checks.length,
      removedCount: expired.length,
      expired,
    });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.get('/api/assets/:episodeFolder/:subFolder/:fileName', (req: Request, res: Response) => {
  const episodeFolder = String(req.params.episodeFolder || '');
  const subFolder = String(req.params.subFolder || '');
  const fileName = String(req.params.fileName || '');
  const resolved = resolveSafeAssetPath(episodeFolder, subFolder, fileName);
  if (!resolved) {
    res.status(400).json({ error: 'Invalid asset path.' });
    return;
  }
  if (!fs.existsSync(resolved.fullPath)) {
    res.status(404).json({ error: 'Saved asset not found on server.' });
    return;
  }
  if (String(req.query.download || '') === '1') {
    res.download(resolved.fullPath, fileName);
    return;
  }
  res.sendFile(resolved.fullPath);
});

app.post('/api/kie/archive', async (req: Request, res: Response) => {
  try {
    const { url, episodeFolder, subFolder, fileName } = req.body ?? {};
    const saved = await archiveRemoteMediaToDisk(
      String(url || '').trim(),
      String(episodeFolder || '').trim(),
      String(subFolder || '').trim(),
      String(fileName || '').trim()
    );
    if (!saved) {
      res.status(400).json({ error: 'Valid remote URL and safe file path are required.' });
      return;
    }
    res.json(saved);
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.get('/api/kie/status', async (req: Request, res: Response) => {
  const apiKey = assertKieKey(res);
  if (!apiKey) return;
  try {
    const taskId = String(req.query.taskId || '').trim();
    const provider = String(req.query.provider || 'jobs') === 'veo' ? 'veo' : 'jobs';
    const episodeFolder = String(req.query.episodeFolder || '').trim();
    const subFolder = String(req.query.subFolder || '').trim();
    const fileName = String(req.query.fileName || '').trim();
    if (!taskId || !/^[a-zA-Z0-9_-]{3,160}$/.test(taskId)) {
      res.status(400).json({ error: 'Valid taskId query parameter is required.' });
      return;
    }

    const maybeArchive = async (primaryUrl: string) => {
      if (!episodeFolder || !subFolder || !fileName) return null;
      try {
        return await archiveRemoteMediaToDisk(primaryUrl, episodeFolder, subFolder, fileName);
      } catch (archiveErr) {
        console.warn('Warning: failed to archive generated asset locally:', archiveErr);
        return null;
      }
    };

    if (provider === 'veo') {
      const { status, json } = await callKieJson(
        `${KIE_BASE_URL}/api/v1/veo/record-info?taskId=${encodeURIComponent(taskId)}`,
        { method: 'GET', apiKey }
      );
      if (status >= 400 || (Number(json.code) && Number(json.code) !== 200)) {
        res.status(status >= 400 ? status : 502).json({
          error: String(json.msg || json.message || 'Veo status check failed.'),
        });
        return;
      }
      const dataObj = (json.data || {}) as Record<string, unknown>;
      const flag = Number(dataObj.successFlag);
      const urls = extractUrlsFromKieResult(dataObj);
      if (flag === 1 && urls.length > 0) {
        const archived = await maybeArchive(urls[0]);
        res.json({
          taskId,
          status: 'success',
          url: urls[0],
          urls,
          ...(archived ? { localPath: archived.localPath, fileName: archived.fileName } : {}),
        });
      } else if (flag === 2 || flag === 3) {
        res.json({
          taskId,
          status: 'fail',
          error: String(dataObj.errorMessage || dataObj.failMsg || 'Veo generation failed.'),
        });
      } else {
        res.json({ taskId, status: 'pending' });
      }
      return;
    }

    const { status, json } = await callKieJson(
      `${KIE_BASE_URL}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`,
      { method: 'GET', apiKey }
    );
    if (status >= 400 || (Number(json.code) && Number(json.code) !== 200)) {
      res.status(status >= 400 ? status : 502).json({
        error: String(json.msg || json.message || 'Kie task status check failed.'),
      });
      return;
    }
    const dataObj = (json.data || {}) as Record<string, unknown>;
    const rawState = String(dataObj.state || dataObj.taskStatus || '').toLowerCase();
    const urls = extractUrlsFromKieResult(dataObj);

    if ((rawState === 'success' || rawState === 'completed') && urls.length > 0) {
      const archived = await maybeArchive(urls[0]);
      res.json({
        taskId,
        status: 'success',
        url: urls[0],
        urls,
        ...(archived ? { localPath: archived.localPath, fileName: archived.fileName } : {}),
      });
    } else if (rawState === 'fail' || rawState === 'failed' || rawState === 'error') {
      res.json({
        taskId,
        status: 'fail',
        error: String(dataObj.failMsg || dataObj.errorMessage || 'Generation failed on Kie.ai.'),
      });
    } else {
      res.json({ taskId, status: 'pending' });
    }
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// Mount Vite in dev or static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hinglish Documentary Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

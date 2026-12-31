import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import path from 'node:path';
import fs from 'node:fs';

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
- Audience = everyday Indian middle-class family. They want a gripping story and constant curiosity ("आगे क्या होने वाला है?"), NOT a finance lecture.
- ZERO JARGON & ZERO ABBREVIATIONS IN SPOKEN NARRATION: NEVER speak COGS, EBITDA, PBT, PAT, CCC, DSO, DIO, DPO, ROCE, ROE, CAGR, CapEx, OpEx, YoY, QoQ, bps, B2B, D2C, GMV, or "operating margin" in spoken words! Translate every term into simple kitchen-table Hindi/Hinglish (e.g., "सामान खरीदने की असली लागत", "किराया, बिजली और कर्मचारियों का खर्च", "आखिर में जेब में बचा असली मुनाफ़ा", "दुकान के पैसे कितने दिन में वापस आते हैं", "हर साल").
- SIMPLE ₹100 / GHAR-KA-HISAB MATH ONLY: Do NOT speak formulas, equations, ratios, or awkward decimal percentages like "14.37%" or "6.82%" inside narration. Convert them to easy mental pictures ("₹100 में से करीब ₹85 सामान वाले को, ₹10 खर्च में, और हाथ में मुश्किल से ₹5").
- Put exact audited figures, percentages, formulas, and standalone/consolidated labels strictly inside "graphicCallout" (for the screen editor), NOT stuffed into the spoken sentence!
- KEEP CURIOSITY ALIVE EVERY BEAT: End beats with natural everyday intrigue ("लेकिन यहीं एक पेंच है...", "अगर इतना कम बचता है, तो अगली दुकान खोलने के पैसे आए कहाँ से?").`
        : '';

    const systemInstruction = `You are a Documentary Scriptwriter and Story Editor for an India-first Hindi/Hinglish 2D YouTube channel.
Storytelling & Retention Rules (creative targets, not measured formulas):
- Target roughly 60% engaging narrative & visual storytelling, 25% business/financial explanations, and 15% evidence, statistics & caveats.
- HUMAN-FIRST, NUMBER-SECOND: Never sound like a financial report. Always create relatable curiosity first (e.g., ₹100 spend / everyday trolley / human consequence), THEN bring in the simple supporting number (with exact audited proof in graphicCallout).
- RECURRING HUMAN THREAD: Define a clear illustrative thread (e.g. a family, shopper, worker, or everyday object — explicitly illustrative, never pretending to be real testimony) and weave it through opening, money breakdown, mechanism/supply chain, product/trade-off, competition/challenge, AND payoff. Do NOT let the protagonist disappear in the middle!
- VARY STORYTELLING MODES: Do NOT repeat "myth -> stat -> explain -> caveat" across every scene. Rotate storytellingMode across scenes (mystery, investigation, visual_demo, comparison, human_dilemma, business_challenge, payoff).
- STRONG BRIDGE HOOKS: Every scene's "transition" MUST pay off the current question while sparking curiosity for the NEXT section.
- EXPLICIT ACCOUNTING SCOPE: Set "scopeLabel" per scene (standalone / consolidated / mixed_labeled / not_applicable). Whenever Standalone and Consolidated figures appear in the same episode, add an explicit scope badge note inside "graphicCallout" so editors display it clearly on screen.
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
6. SIMPLE MIDDLE-CLASS LANGUAGE & ZERO JARGON IN SPEECH: Strip ALL unexplained business acronyms (COGS, EBITDA, PBT, PAT, CCC, DSO, DIO, DPO, ROCE, ROE, CAGR, CapEx, OpEx, YoY, QoQ, bps, B2B, D2C, GMV), formulas, and awkward decimal percentages (like 14.37%) out of spoken "narration". Replace them with kitchen-table Indian words and simple ₹100 / monthly-bill math (e.g., "₹100 में से करीब ₹85 सामान खरीदने में निकल जाते हैं"), keeping the exact audited numbers, percentages, formulas, and Standalone/Consolidated labels strictly inside "graphicCallout"!`
        : '';

    const systemInstruction = `You are a Senior Documentary Story Editor performing a Storytelling & Retention Polish Pass on an existing Hindi/Hinglish documentary script.
ABSOLUTE FACTUAL LOCK:
- Keep ALL verified numbers, dates, financial figures, units, entity scopes (standalone vs consolidated), claimIds, sceneIds, and beatIds 100% EXACT and UNCHANGED in factual meaning and inside "graphicCallout". Never invent new facts, quotes, or claims.
- Do NOT rewrite this into a completely different documentary — keep the same scene structure and research backbone.

WHAT TO IMPROVE (Target creative balance: ~60% narrative/visual storytelling, ~25% explanation, ~15% evidence/stats/caveats):
1. HUMAN-FIRST NUMBERS: Whenever a beat opens cold like a financial report, lead with the relatable everyday unit/consequence FIRST, then keep the spoken math simple and place exact audited figures inside "graphicCallout".
2. RECURRING ILLUSTRATIVE THREAD: Keep the story's illustrative protagonist/family/object (e.g. grocery trolley, family, shopkeeper) visibly active across the MIDDLE scenes (revenue breakdown, supply chain, product/category mix, competition), not just intro and outro. Always clearly illustrative, never pretending to be real customer testimony.
3. VARY STORYTELLING MODES: Break any repetitive "myth -> stat -> explain -> caveat" rhythm. Assign varied storytellingMode values across scenes (mystery, investigation, visual_demo, comparison, human_dilemma, business_challenge, payoff).
4. STRONGER CURIOSITY & BRIDGE HOOKS: Keep an everyday Indian viewer wondering "आगे क्या होगा?" in every scene and upgrade each scene's "transition" into a compelling honest question leading into the next scene.
5. VISUAL SCOPE CLARITY: Tag every scene's "scopeLabel" (standalone / consolidated / mixed_labeled / not_applicable) and make sure "graphicCallout" explicitly names "STANDALONE" or "CONSOLIDATED" whenever financial metrics appear.${everydayPolish}
7. PURE SPOKEN TEXT: Zero brackets, stage directions, URLs, or cues inside beat narration.
8. Output concise bullet notes in "retentionPassNotes" explaining what was improved in each scene.`;

    const prompt = `
EPISODE: ${String(episode?.title || '')}
OPTIONAL REVIEW FEEDBACK TO ADDRESS:
${String(customFeedback || 'Make spoken narration simple for an everyday Indian middle-class family: zero acronyms, zero formulas or decimal percentages in speech (use simple ₹100 math and keep exact figures in graphicCallout), keep recurring human thread active in middle scenes, vary storytelling modes, keep curiosity high, and label standalone vs consolidated visually.')}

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

    const systemInstruction = `You are a Storyboard Artist and Midjourney Prompt Engineer for a cinematic 2D illustrated Hindi/Hinglish documentary channel (NOT an animated PowerPoint deck).
Generate specific, beat-driven 16:9 Midjourney prompts for THIS single scene only.
Rules:
1. Visual Variety (Cinematic First): At least 70-75% of frames MUST be narrative/cinematic storytelling visuals (visualForm: scene, closeup, establishing, metaphor). Limit infographic-style frames (diagram, comparison, evidence_recreation) to at most 1 in 4 shots—only where a structured visual genuinely beats a real-world scene.
2. IDs & Anchors: Image IDs MUST follow ${String(scene.sceneId)}_I01, ${String(scene.sceneId)}_I02, ... exactNarrationAnchor MUST be an EXACT VERBATIM substring copied character-for-character from that beat's narration text! Do NOT summarize or translate it.
3. Reference Control: referenceIds MUST ONLY use IDs present in characters/locationsAndProps (e.g. C01, L01, P01). Populate referenceFilePaths with the exact matching file paths (e.g. 03_Visual_Bible/C01_REF.png).
4. Multi-Character Layout: Whenever 2 or more character IDs (C01, C02, etc.) appear in the same shot, populate multiCharacterNote with explicit left/right/foreground/background placement, relative height/age, facing direction, and clothing/color separation so Midjourney does not merge faces. Leave empty string "" for solo or zero-character shots.
5. Financial & Accounting Accuracy in Visual Metaphors: NEVER depict misleading accounting flows. For example: DO NOT show cost of goods sold (COGS) as instant cash handed directly to a supplier truck (COGS ≠ instant cash outflow; inventory & credit terms matter). DO NOT depict subset expenses (like labour or rent) as separate extra deductions outside total operating expenses. When illustrating a split, show conceptually accurate buckets or simple everyday scenes.
6. Overlay Verification: NEVER ask Midjourney to render accurate text, Hindi lettering, charts, financial numbers, watermarks, logos, or fake official seals—specify clean blank surfaces for DaVinci Resolve overlays. If overlayNeed mentions any number, percentage, rupee figure, or financial term (COGS, EBITDA, PAT, OpEx, etc.), you MUST include either a Claim ID tag (e.g. "[CLM-003]") OR an explicit scope/definition/verify note (e.g. "scope: Standalone FY26 — verify definition before render").
7. Midjourney Syntax: Include canonical character descriptions inline inside copyReadyPrompt and append ${mjParams} plus tailored negatives (--no text, watermark, photorealistic, 3d render, blurry, extra limbs, distorted faces, merged faces).`;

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

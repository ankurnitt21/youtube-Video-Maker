import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import path from 'node:path';
import fs from 'node:fs';
import JSZip from 'jszip';
import { loadStagePrompt, loadTemplatePrompt } from './promptLoader.ts';
import { runQualityGate } from './qualityGate.ts';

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

    const { systemInstruction, userPrompt: contextText } = await loadStagePrompt(
      'stage_01_research/step_01_research_and_blueprint.md',
      {
        EPISODE_TITLE: String(episode.title),
        EPISODE_PILLAR: String(episode.pillar),
        TARGET_AUDIENCE_PROBLEM: String(
          episode.targetAudienceProblem || 'Explain the real mechanism clearly for Indian viewers'
        ),
        GEOGRAPHY: String(episode.geography || 'India'),
        DATE_RANGE_CUTOFF: String(episode.dateRangeCutoff || 'Verify dates strictly from uploaded sources'),
        ENTITY_SCOPE: String(episode.entityScope || 'Use exact scope disclosed in sources'),
        CONSTRAINTS: String(episode.constraints || 'None'),
        CHANNEL_PROMISE: String(config?.channelPromise || ''),
        TARGET_MIN_MINUTES: Number(config?.targetMinMinutes || 12),
        TARGET_MAX_MINUTES: Number(config?.targetMaxMinutes || 16),
        ENABLE_RECURRING_HOST: Boolean(config?.enableRecurringHost),
        HOST_NAME: String(config?.hostName || 'Guide'),
        ENFORCE_PUBLIC_SOURCE_SHEET: Boolean(config?.enforcePublicSourceSheet),
      }
    );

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

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_02_script/step_01_master_script.md',
      {
        TARGET_MIN_MINUTES: minMin,
        TARGET_MAX_MINUTES: maxMin,
        SPEAKING_WPM: wpm,
        TARGET_WORDS_MIN: targetWordsMin,
        TARGET_WORDS_MAX: targetWordsMax,
        TTS_ENGINE: String(config?.ttsEngine || 'elevenlabs'),
        EPISODE_TITLE: String(episode?.title || ''),
        EPISODE_PILLAR: String(episode?.pillar || ''),
        RECURRING_HOST_LABEL: config?.enableRecurringHost
          ? String(config.hostName)
          : 'None (disembodied narrator)',
        STORY_BLUEPRINT_JSON: JSON.stringify(stage01.storyBlueprint, null, 2),
        CLAIMS_JSON: JSON.stringify(stage01.claims, null, 2),
        CALCULATIONS_JSON: JSON.stringify(stage01.calculations || [], null, 2),
        GAPS_AND_CONFLICTS_JSON: JSON.stringify(stage01.gapsAndConflicts || [], null, 2),
        PROHIBITED_CLAIMS_JSON: JSON.stringify(stage01.prohibitedClaims || [], null, 2),
      },
      {
        ENFORCE_EVERYDAY_HINGLISH: config?.enforceEverydayHinglish !== false,
      }
    );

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

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_02_script/step_02_retention_polish.md',
      {
        EPISODE_TITLE: String(episode?.title || ''),
        CUSTOM_FEEDBACK: String(
          customFeedback ||
            'Make spoken narration simple for an everyday Indian middle-class family: zero unexplained acronyms, zero formulas or decimal percentages in speech, keep the recurring human thread active in middle scenes, vary storytelling modes, keep curiosity high, and label data scope visually.'
        ),
        CLAIMS_COMPACT_JSON: JSON.stringify(
          (stage01?.claims || []).map((c: Record<string, unknown>) => ({
            id: c.id,
            proposition: c.proposition,
            scope: c.entityScope,
            period: c.periodDescribed,
            qualification: c.requiredQualification,
          })),
          null,
          2
        ),
        STAGE02_CURRENT_JSON: JSON.stringify(stage02, null, 2),
      },
      {
        ENFORCE_EVERYDAY_HINGLISH: config?.enforceEverydayHinglish !== false,
      }
    );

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

// STAGE 02C: Script Quality Gate (Evaluator-Optimizer loop, max 2 fix rounds)
app.post('/api/studio/script-quality', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { stage01, stage02, config } = req.body ?? {};
    if (!Array.isArray(stage01?.claims)) {
      res.status(400).json({ error: 'Stage 01 claims are required before running the script quality gate.' });
      return;
    }
    if (!Array.isArray(stage02?.scenes) || stage02.scenes.length === 0) {
      res.status(400).json({ error: 'Stage 02 scenes are required before running the script quality gate.' });
      return;
    }

    const result = await runQualityGate(runStructuredJson, stage01, stage02, config);
    res.json(result);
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

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_03_visuals/step_01_visual_bible.md',
      {
        MIDJOURNEY_PARAMS: mjParams,
        EPISODE_TITLE: String(episode?.title || ''),
        EPISODE_PILLAR: String(episode?.pillar || ''),
        RECURRING_HOST_TEXT: config?.enableRecurringHost
          ? `${String(config.hostName)} — ${String(config.hostDescription)}`
          : 'No recurring host',
        MAP_COMPLIANCE_TEXT: config?.enforceSurveyOfIndiaMaps
          ? 'Any Indian map MUST specify Survey of India compliant borders (editor-added SVG recommended).'
          : 'Standard',
        SCENE_DIGEST_JSON: JSON.stringify(sceneDigest, null, 2),
      }
    );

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

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_03_visuals/step_02_scene_image_prompts.md',
      {
        SCENE_ID: String(scene.sceneId),
        SCENE_TITLE: String(scene.title || ''),
        MIDJOURNEY_PARAMS: mjParams,
        EPISODE_TITLE: String(episode?.title || ''),
        STYLE_BIBLE_JSON: JSON.stringify(styleBible || {}),
        CHARACTERS_JSON: JSON.stringify(
          (characters || []).map((c: Record<string, unknown>) => ({
            id: c.id,
            canonical: c.canonicalDescription,
            palette: c.palette,
            referenceFilePath: c.referenceFilePath || `03_Visual_Bible/${String(c.id)}_REF.png`,
          }))
        ),
        LOCATIONS_AND_PROPS_JSON: JSON.stringify(
          (locationsAndProps || []).map((l: Record<string, unknown>) => ({
            id: l.id,
            kind: l.kind,
            name: l.name,
            canonical: l.canonicalDescription,
            referenceFilePath: l.referenceFilePath || `03_Visual_Bible/${String(l.id)}_REF.png`,
          }))
        ),
        SCENE_BEATS_JSON: JSON.stringify(scene.beats, null, 2),
      }
    );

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

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_03b_animation/step_01_animation_plan_and_prompts.md',
      {
        TARGET_COUNT: targetCount,
        CLAMPED_PCT: clampedPct,
        TOTAL_MAIN_PROMPTS: mainPrompts.length,
        HOOK_COUNT: sectionCounts.hook,
        MIDDLE_COUNT: sectionCounts.middle,
        END_COUNT: sectionCounts.end,
        EPISODE_TITLE: String(episode?.title || ''),
        EPISODE_PILLAR: String(episode?.pillar || ''),
        SCENE_DIGEST_JSON: JSON.stringify(sceneDigest, null, 2),
        COMPACT_PROMPTS_JSON: JSON.stringify(compactPrompts, null, 2),
      }
    );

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
    const { episode, stage02, stage03, animationPlan } = req.body ?? {};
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

    const animatedClips = Array.isArray(animationPlan?.clips)
      ? animationPlan.clips
          .filter((c: Record<string, unknown>) => c && c.enabled !== false)
          .map((c: Record<string, unknown>) => ({
            imageId: String(c.imageId || ''),
            sceneId: String(c.sceneId || ''),
            beatId: String(c.beatId || ''),
            shotTitle: String(c.shotTitle || ''),
            subjectMotion: String(c.subjectMotion || ''),
            cameraMovement: String(c.cameraMovement || ''),
          }))
      : [];

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_04_production/step_02_music_and_ducking.md',
      {
        EPISODE_TITLE: String(episode?.title || ''),
        EPISODE_PILLAR: String(episode?.pillar || ''),
        VISUAL_MIX_SUMMARY: musicHintsFromStage03 || 'Not generated yet',
        ANIMATED_CLIPS_JSON:
          animatedClips.length > 0
            ? JSON.stringify(animatedClips, null, 2)
            : '[] (No animated clips yet — treat all shots as static 2D Ken Burns and avoid unnecessary foley SFX.)',
        SCENE_DIGEST_JSON: JSON.stringify(sceneDigest, null, 2),
      }
    );

    const schema = {
      type: 'object',
      properties: {
        overallAudioStrategy: { type: 'string' },
        targetExportLufs: { type: 'string' },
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
              silenceWindow: { type: 'string' },
              reason: { type: 'string' },
              sfxHint: { type: 'string' },
              youtubeAudioLibrary: {
                type: 'object',
                properties: {
                  searchKeywords: { type: 'string' },
                  genre: { type: 'string' },
                  mood: { type: 'string' },
                  instruments: { type: 'string' },
                  licenseNote: { type: 'string' },
                },
                required: ['searchKeywords', 'genre', 'mood', 'instruments', 'licenseNote'],
              },
              sfxCues: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    beatId: { type: 'string' },
                    imageId: { type: 'string' },
                    trigger: {
                      type: 'string',
                      enum: ['animated_action', 'scene_transition', 'data_reveal', 'silence_dip'],
                    },
                    soundName: { type: 'string' },
                    ytAudioLibKeyword: { type: 'string' },
                    levelDb: { type: 'string' },
                    timingNote: { type: 'string' },
                  },
                  required: [
                    'beatId',
                    'imageId',
                    'trigger',
                    'soundName',
                    'ytAudioLibKeyword',
                    'levelDb',
                    'timingNote',
                  ],
                },
              },
            },
            required: [
              'sceneId',
              'sceneTitle',
              'useMusic',
              'moodLabel',
              'trackSlot',
              'musicPrompt',
              'speakingDb',
              'pauseDb',
              'fadeSpec',
              'silenceWindow',
              'reason',
              'sfxHint',
              'youtubeAudioLibrary',
              'sfxCues',
            ],
          },
        },
      },
      required: ['overallAudioStrategy', 'targetExportLufs', 'duckingPreset', 'cues'],
    };

    const raw = await runStructuredJson<{
      overallAudioStrategy: string;
      targetExportLufs?: string;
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

    const VALID_TRIGGERS = new Set([
      'animated_action',
      'scene_transition',
      'data_reveal',
      'silence_dip',
    ]);

    const cleanCues = scenes.map((s: Record<string, unknown>) => {
      const sid = String(s.sceneId || '');
      const title = String(s.title || sid);
      const found = cueById.get(sid);
      const rawUse = String(found?.useMusic || 'MINIMAL').toUpperCase();
      const useMusic: 'USE' | 'MINIMAL' | 'OFF' =
        rawUse === 'USE' || rawUse === 'OFF' ? rawUse : 'MINIMAL';

      const rawYt = (found?.youtubeAudioLibrary || {}) as Record<string, unknown>;
      const youtubeAudioLibrary =
        useMusic === 'OFF'
          ? undefined
          : {
              searchKeywords: String(rawYt.searchKeywords || ''),
              genre: String(rawYt.genre || ''),
              mood: String(rawYt.mood || ''),
              instruments: String(rawYt.instruments || ''),
              licenseNote: String(
                rawYt.licenseNote ||
                  'Filter "Attribution not required" (or add Creative Commons credit if required).'
              ),
            };

      const rawSfxList = Array.isArray(found?.sfxCues) ? found.sfxCues : [];
      const sfxCues = rawSfxList
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const trig = String(item.trigger || 'scene_transition');
          const safeTrigger = VALID_TRIGGERS.has(trig) ? trig : 'scene_transition';
          const imageId = String(item.imageId || '').trim();
          return {
            beatId: String(item.beatId || sid),
            ...(imageId ? { imageId } : {}),
            trigger: safeTrigger as
              | 'animated_action'
              | 'scene_transition'
              | 'data_reveal'
              | 'silence_dip',
            soundName: String(item.soundName || ''),
            ytAudioLibKeyword: String(item.ytAudioLibKeyword || ''),
            levelDb: String(item.levelDb || '-20 dB'),
            timingNote: String(item.timingNote || ''),
          };
        })
        .filter((c) => c.soundName.length > 0);

      const fallbackHint =
        sfxCues.length > 0
          ? sfxCues.map((c) => `${c.soundName} (${c.levelDb})`).join('; ')
          : 'None';

      return {
        sceneId: sid,
        sceneTitle: title,
        useMusic,
        moodLabel: String(
          found?.moodLabel || (useMusic === 'OFF' ? 'Silence (Voiceover Only)' : 'Subtle Underscore')
        ),
        trackSlot: String(found?.trackSlot || (useMusic === 'OFF' ? 'NONE' : 'Track A — Neutral Bed')),
        musicPrompt: useMusic === 'OFF' ? '' : String(found?.musicPrompt || ''),
        speakingDb: useMusic === 'OFF' ? 'Mute' : String(found?.speakingDb || '-28 dB'),
        pauseDb: useMusic === 'OFF' ? 'Mute' : String(found?.pauseDb || '-19 dB'),
        fadeSpec: String(
          found?.fadeSpec || (useMusic === 'OFF' ? 'Fade out 0.8s' : 'Crossfade 0.8s in · Out 1.0s')
        ),
        silenceWindow: String(found?.silenceWindow || '').trim(),
        reason: String(found?.reason || 'Auto-balanced for voiceover clarity and scene pacing.'),
        sfxHint: String(found?.sfxHint || fallbackHint),
        ...(youtubeAudioLibrary ? { youtubeAudioLibrary } : {}),
        sfxCues,
      };
    });

    res.json({
      generatedAt: new Date().toISOString(),
      sourceScriptVersion: String(stage02?.scriptVersion || 'SCRIPT_v1.0_DRAFT'),
      sourceEngine: 'ai',
      overallAudioStrategy: String(raw.overallAudioStrategy || ''),
      targetExportLufs: String(raw.targetExportLufs || '-14 LUFS integrated'),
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

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_04_production/step_01_placement_and_davinci.md',
      {
        AUDIO_EXT: audioExt,
        TTS_ENGINE: String(config?.ttsEngine || 'sarvam'),
        SPEAKING_WPM: wpm,
        FPS: fps,
        EPISODE_TITLE: String(episode?.title || ''),
        COMPACT_PROMPTS_JSON: JSON.stringify(compactPrompts, null, 2),
        COMPACT_SCENES_JSON: JSON.stringify(compactScenes, null, 2),
        CLAIMS_CITATION_JSON: JSON.stringify(
          (stage01?.claims || []).map((c: Record<string, unknown>) => ({
            id: c.id,
            unitDenominator: c.unitDenominator,
            period: c.periodDescribed,
          })),
          null,
          2
        ),
      }
    );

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

const SEO_STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'is', 'are', 'was', 'be',
  'and', 'or', 'vs', 'with', 'from', 'how', 'why', 'what', 'when', 'who', 'this', 'that',
  'ki', 'ka', 'ke', 'ko', 'se', 'me', 'mein', 'ne', 'pe', 'par', 'hi', 'bhi', 'hai', 'hain',
  'aur', 'ya', 'ek', 'ye', 'yeh', 'wo', 'woh', 'kya', 'kaise', 'kyon', 'kyun',
  'की', 'का', 'के', 'को', 'से', 'में', 'ने', 'पे', 'पर', 'ही', 'भी', 'है', 'हैं', 'और', 'या', 'एक',
]);

function extractMeaningfulWords(text: string): Set<string> {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[|:,.;!?'"()[\]{}/\\—–-]+/g, ' ')
    .trim();
  if (!cleaned) return new Set();
  const words = cleaned
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !SEO_STOP_WORDS.has(w));
  return new Set(words);
}

function computeStage05SeoLint(data: Record<string, unknown>): string[] {
  const warnings: string[] = [];

  const titleOptions = Array.isArray(data.titleOptions)
    ? (data.titleOptions as Array<Record<string, unknown>>)
    : [];
  const thumbnailConcepts = Array.isArray(data.thumbnailConcepts)
    ? (data.thumbnailConcepts as Array<Record<string, unknown>>)
    : [];
  const thumbById = new Map<string, Record<string, unknown>>();
  for (const th of thumbnailConcepts) {
    if (th?.id) thumbById.set(String(th.id), th);
  }

  // 1. Title length checks (>100 hard error, >60 mobile truncation warning)
  for (const t of titleOptions) {
    const title = String(t?.title || '');
    const len = title.length;
    if (len > 100) {
      warnings.push(`Title exceeds 100-char YouTube limit (${len} chars): "${title.slice(0, 50)}..."`);
    } else if (len > 60) {
      warnings.push(`Title may truncate on mobile (${len}/60 chars): "${title}"`);
    }
  }

  // 2. Thumbnail editorAddedText word count (>4 words)
  for (const th of thumbnailConcepts) {
    const txt = String(th?.editorAddedText || '').trim();
    const wc = txt ? txt.split(/\s+/).filter(Boolean).length : 0;
    if (wc > 4) {
      warnings.push(`Thumbnail ${String(th?.id || '')} text exceeds 4 words (${wc} words): "${txt}"`);
    }
  }

  const seoMeta = (data.seoMeta || {}) as Record<string, unknown>;
  const abTestPacks = Array.isArray(seoMeta.abTestPacks)
    ? (seoMeta.abTestPacks as Array<Record<string, unknown>>)
    : [];

  // 3. A/B test pack title vs paired thumbnail word overlap (>1 meaningful word)
  for (const pack of abTestPacks) {
    const thId = String(pack?.thumbnailConceptId || '');
    const thumb = thumbById.get(thId);
    if (!thumb) continue;
    const titleWords = extractMeaningfulWords(String(pack?.title || ''));
    const thumbWords = extractMeaningfulWords(String(thumb?.editorAddedText || ''));
    const overlap = [...titleWords].filter((w) => thumbWords.has(w));
    if (overlap.length > 1) {
      warnings.push(
        `A/B Pack ${String(pack?.packLabel || '')} overlaps ${overlap.length} meaningful words with ${thId} ("${overlap.join(', ')}")`
      );
    }
  }

  // 4. Description must include 00:00 and >=3 chapters
  const description = String(data.description || '');
  const chapters = Array.isArray(data.chapters) ? data.chapters : [];
  if (!description.includes('00:00')) {
    warnings.push('Description is missing the mandatory starting timestamp "00:00".');
  }
  if (chapters.length < 3) {
    warnings.push(`Only ${chapters.length} chapter(s) found — YouTube requires at least 3 chapters.`);
  }

  // 5. Hashtags (YouTube 3-5, Instagram <=5)
  const ytHashtags = Array.isArray(seoMeta.hashtags) ? seoMeta.hashtags : [];
  if (ytHashtags.length < 3 || ytHashtags.length > 5) {
    warnings.push(`YouTube hashtags count is ${ytHashtags.length} (recommended strictly 3–5).`);
  }

  const cross = (data.crossPlatformPack || {}) as Record<string, unknown>;
  const igHashtags = Array.isArray(cross.instagramHashtags) ? cross.instagramHashtags : [];
  if (igHashtags.length > 5) {
    warnings.push(`Instagram hashtags count is ${igHashtags.length} (exceeds 5-hashtag limit).`);
  }

  // 6. Instagram caption must not contain raw URLs
  const igCaption = String(cross.instagramCaption || '');
  if (/https?:\/\/|youtu\.be/i.test(igCaption)) {
    warnings.push('Instagram caption contains a raw URL — move links to bio/Story sticker/DM.');
  }

  // 7. Tags total length <= 500 chars
  const tags = Array.isArray(data.tagsAndKeywords)
    ? data.tagsAndKeywords.map((t) => String(t || ''))
    : [];
  const tagsLen = tags.join(',').length;
  if (tagsLen > 500) {
    warnings.push(`Tags total length is ${tagsLen} chars (exceeds YouTube 500-char limit).`);
  }

  // 8. Unresolved bracket placeholders (zero LLM cost)
  const placeholderRegex = /\[(?:INSERT_[A-Z0-9_]+|CHANNEL_NAME|TBD|TODO|PLACEHOLDER[^\]]*)\]/gi;
  const placeholderFields: Array<{ label: string; value: string }> = [
    { label: 'Description', value: description },
    { label: 'Pinned Comment', value: String(data.pinnedComment || '') },
  ];
  if (seoMeta.englishTranslatedDescription) {
    placeholderFields.push({
      label: 'English Translated Description',
      value: String(seoMeta.englishTranslatedDescription),
    });
  }
  for (const field of placeholderFields) {
    const matches = field.value.match(placeholderRegex);
    if (!matches || matches.length === 0) continue;
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const m of matches) {
      const key = m.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(m);
      }
    }
    warnings.push(
      `${field.label} still contains unresolved placeholder(s): ${unique.join(', ')} — replace before uploading.`
    );
  }

  return warnings;
}

// STAGE 05: YouTube Publishing, SEO & Cross-Platform Packager
app.post('/api/studio/publishing', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config, stage01, stage02, musicPlan } = req.body ?? {};
    if (!stage02?.scenes || !stage01?.storyBlueprint) {
      res.status(400).json({ error: 'Stage 01 and Stage 02 are required before generating publishing assets.' });
      return;
    }

    const activeMusic = musicPlan || episode?.musicPlan;
    const wpm = Math.max(80, Math.min(240, Number(config?.speakingWpm || 140)));
    const scenes = Array.isArray(stage02.scenes) ? stage02.scenes : [];
    const totalWords = scenes.reduce((sum: number, s: Record<string, unknown>) => {
      const beats = Array.isArray(s.beats) ? s.beats : [];
      return (
        sum +
        beats.reduce((bSum: number, b: Record<string, unknown>) => {
          const words = String(b.narration || '').trim().split(/\s+/).filter(Boolean).length;
          return bSum + words;
        }, 0)
      );
    }, 0);
    const estRuntimeMin = Math.max(1, Math.round(totalWords / wpm));

    const firstSceneBeats = Array.isArray(scenes[0]?.beats) ? scenes[0].beats : [];
    const scene01First30sHook = firstSceneBeats
      .map((b: Record<string, unknown>) => String(b.narration || ''))
      .join(' ')
      .trim()
      .split(/\s+/)
      .slice(0, 80)
      .join(' ');

    const scenesFullSummary = scenes.map((s: Record<string, unknown>) => {
      const beats = Array.isArray(s.beats) ? s.beats : [];
      const narrationExcerpt = beats
        .map((b: Record<string, unknown>) => `${String(b.beatId || '')}: ${String(b.narration || '').slice(0, 180)}`)
        .join(' | ')
        .slice(0, 750);
      const wordCount = beats.reduce(
        (sum: number, b: Record<string, unknown>) =>
          sum + String(b.narration || '').trim().split(/\s+/).filter(Boolean).length,
        0
      );
      return {
        sceneId: String(s.sceneId || ''),
        title: String(s.title || ''),
        storytellingMode: String(s.storytellingMode || ''),
        estSeconds: Math.round((wordCount / wpm) * 60),
        beatSummaries: narrationExcerpt,
      };
    });

    const keyEntitiesClaims = (stage01.claims || []).slice(0, 40).map((c: Record<string, unknown>) => ({
      id: c.id,
      status: c.status,
      proposition: String(c.proposition || '').slice(0, 180),
      entityScope: c.entityScope,
      periodDescribed: c.periodDescribed,
    }));

    const activeMusicCues = Array.isArray(activeMusic?.cues)
      ? activeMusic.cues.filter((c: Record<string, unknown>) => c?.useMusic && c.useMusic !== 'OFF')
      : [];
    const allHaveYtAudioLib =
      activeMusicCues.length > 0 &&
      activeMusicCues.every((c: Record<string, unknown>) => Boolean(c?.youtubeAudioLibrary));
    const musicHypeEligibility = activeMusic
      ? activeMusicCues.length === 0
        ? 'No active BGM tracks (voiceover-only) — eligible for YouTube Hype if zero copyright claims.'
        : allHaveYtAudioLib
          ? `Uses ${activeMusicCues.length} active cue(s) mapped to YouTube Audio Library filters (${activeMusic.sourceEngine}) — verify "Attribution not required" / no Content ID claims for Hype eligibility (first 7 days).`
          : `Music plan present (${activeMusic.sourceEngine}, ${activeMusicCues.length} active cues) — confirm every track is claim-free YouTube Audio Library before relying on Hype.`
      : 'Music plan not generated yet — verify final music is claim-free YouTube Audio Library for YouTube Hype eligibility (first 7 days).';

    const { systemInstruction, userPrompt: prompt } = await loadStagePrompt(
      'stage_05_publishing/step_01_youtube_packaging.md',
      {
        EPISODE_TITLE: String(episode?.title || ''),
        EPISODE_PILLAR: String(episode?.pillar || ''),
        TARGET_AUDIENCE: String(
          episode?.targetAudienceProblem || config?.audience || 'Middle-class Indian viewers'
        ),
        SERIES_TAGS_JSON: JSON.stringify(config?.seriesTags || []),
        ESTIMATED_RUNTIME_MIN: estRuntimeMin,
        MUSIC_HYPE_ELIGIBILITY: musicHypeEligibility,
        UNLISTED_24H: Boolean(config?.enforceUnlisted24hCheck),
        PUBLIC_SOURCE_SHEET: Boolean(config?.enforcePublicSourceSheet),
        INAUTHENTIC_RULE: Boolean(config?.enforceInauthenticContentRule),
        STORY_BLUEPRINT_JSON: JSON.stringify(stage01.storyBlueprint),
        SOURCE_REGISTER_JSON: JSON.stringify(stage01.sourceRegister || []),
        KEY_ENTITIES_CLAIMS_JSON: JSON.stringify(keyEntitiesClaims),
        PROHIBITED_CLAIMS_JSON: JSON.stringify(stage01.prohibitedClaims || []),
        SCENE01_FIRST30S_HOOK: scene01First30sHook,
        SCENES_FULL_SUMMARY_JSON: JSON.stringify(scenesFullSummary, null, 2),
      }
    );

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
        seoMeta: {
          type: 'object',
          properties: {
            primaryKeywordHinglish: { type: 'string' },
            secondaryKeywords: { type: 'array', items: { type: 'string' } },
            titleTruncationCheck: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  charCount: { type: 'number' },
                  mobileSafe: { type: 'boolean' },
                  scriptType: {
                    type: 'string',
                    enum: ['hinglish', 'english', 'devanagari', 'dual_pipe'],
                  },
                },
                required: ['title', 'charCount', 'mobileSafe', 'scriptType'],
              },
            },
            abTestPacks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  packLabel: { type: 'string', enum: ['A', 'B', 'C'] },
                  hypothesis: { type: 'string' },
                  title: { type: 'string' },
                  thumbnailConceptId: { type: 'string' },
                },
                required: ['packLabel', 'hypothesis', 'title', 'thumbnailConceptId'],
              },
            },
            descriptionFirst150Chars: { type: 'string' },
            hashtags: { type: 'array', items: { type: 'string' } },
            subtitleTermsToVerify: { type: 'array', items: { type: 'string' } },
            englishTranslatedTitle: { type: 'string' },
            englishTranslatedDescription: { type: 'string' },
            hypeEligibleNote: { type: 'string' },
            podcastPlaylistNote: { type: 'string' },
            uploadTimingNote: { type: 'string' },
          },
          required: [
            'primaryKeywordHinglish',
            'secondaryKeywords',
            'titleTruncationCheck',
            'abTestPacks',
            'descriptionFirst150Chars',
            'hashtags',
            'subtitleTermsToVerify',
            'englishTranslatedTitle',
            'englishTranslatedDescription',
            'hypeEligibleNote',
            'podcastPlaylistNote',
            'uploadTimingNote',
          ],
        },
        crossPlatformPack: {
          type: 'object',
          properties: {
            instagramReelHook: { type: 'string' },
            instagramTrialReelHooks: { type: 'array', items: { type: 'string' } },
            instagramCaption: { type: 'string' },
            instagramHashtags: { type: 'array', items: { type: 'string' } },
            instagramCarouselSlides: { type: 'array', items: { type: 'string' } },
            instagramFunnelCta: { type: 'string' },
            pinterestPinTitle: { type: 'string' },
            pinterestPinDescription: { type: 'string' },
            pinterestBoardName: { type: 'string' },
            pinterestGraphicBadge: { type: 'string' },
          },
          required: [
            'instagramReelHook',
            'instagramTrialReelHooks',
            'instagramCaption',
            'instagramHashtags',
            'instagramCarouselSlides',
            'instagramFunnelCta',
            'pinterestPinTitle',
            'pinterestPinDescription',
            'pinterestBoardName',
            'pinterestGraphicBadge',
          ],
        },
      },
      required: [
        'thumbnailConcepts',
        'titleOptions',
        'description',
        'chapters',
        'tagsAndKeywords',
        'pinnedComment',
        'endScreenRecommendation',
        'complianceNotes',
        'publishingChecklist',
        'seoMeta',
        'crossPlatformPack',
      ],
    };

    const data = await runStructuredJson<Record<string, unknown>>({
      systemInstruction,
      input: prompt,
      schema,
      thinkingLevel: 'medium',
    });

    // Recompute exact title charCount & mobileSafe deterministically
    const rawSeoMeta = (data.seoMeta || {}) as Record<string, unknown>;
    const rawChecks = Array.isArray(rawSeoMeta.titleTruncationCheck)
      ? (rawSeoMeta.titleTruncationCheck as Array<Record<string, unknown>>)
      : [];
    const normalizedChecks = rawChecks.map((c) => {
      const title = String(c?.title || '');
      const charCount = title.length;
      const st = String(c?.scriptType || 'hinglish');
      const scriptType = ['hinglish', 'english', 'devanagari', 'dual_pipe'].includes(st)
        ? st
        : 'hinglish';
      return {
        title,
        charCount,
        mobileSafe: charCount <= 60,
        scriptType,
      };
    });

    const enrichedData: Record<string, unknown> = {
      ...data,
      seoMeta: {
        ...rawSeoMeta,
        titleTruncationCheck: normalizedChecks,
      },
    };
    const seoLintWarnings = computeStage05SeoLint(enrichedData);

    res.json({
      ...enrichedData,
      seoLintWarnings,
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

    const { systemInstruction, userPrompt: auditInput } = await loadStagePrompt(
      'stage_06_audit/step_01_editorial_audit.md',
      {
        AUDIT_PAYLOAD_JSON: JSON.stringify(payload, null, 2),
      }
    );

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
      input: auditInput,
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

// STAGE 06B: YouTube Upload & Compliance Assistant (Full Episode Package Audit)
app.post('/api/studio/upload-compliance', async (req: Request, res: Response) => {
  if (!assertApiKey(res)) return;
  try {
    const { episode, config } = req.body ?? {};
    if (!episode?.stage01 || !episode?.stage02) {
      res.status(400).json({
        error: 'Stage 01 and Stage 02 are required to generate the Upload & Compliance Sheet.',
      });
      return;
    }

    const payload = {
      episodeMeta: {
        episodeNumber: episode.episodeNumber,
        title: episode.title,
        pillar: episode.pillar,
        targetAudienceProblem: episode.targetAudienceProblem,
        geography: episode.geography,
        entityScope: episode.entityScope,
        scriptVersion: episode.stage02?.scriptVersion,
        isLocked: Boolean(episode.stage02?.isLocked),
      },
      config: {
        channelName: config?.channelName,
        ttsEngine: config?.ttsEngine,
        audioFormat: config?.audioFormat,
        enforceSurveyOfIndiaMaps: config?.enforceSurveyOfIndiaMaps,
        enforcePublicSourceSheet: config?.enforcePublicSourceSheet,
        enforceUnlisted24hCheck: config?.enforceUnlisted24hCheck,
        enforceInauthenticContentRule: config?.enforceInauthenticContentRule,
        allowAiSyntheticDisclosureReview: config?.allowAiSyntheticDisclosureReview,
        enforceEverydayHinglish: config?.enforceEverydayHinglish,
      },
      stage01: {
        releaseDecision: episode.stage01?.releaseDecision,
        prohibitedClaims: episode.stage01?.prohibitedClaims || [],
        claims: (episode.stage01?.claims || []).map((c: Record<string, unknown>) => ({
          id: c.id,
          type: c.type,
          status: c.status,
          proposition: c.proposition,
          entityScope: c.entityScope,
          periodDescribed: c.periodDescribed,
          requiredQualification: c.requiredQualification,
          sourceTitle: c.sourceTitle,
          publisher: c.publisher,
        })),
        sourceRegister: episode.stage01?.sourceRegister || [],
      },
      stage02: {
        recurringThread: episode.stage02?.recurringThread || '',
        scenes: (episode.stage02?.scenes || []).map((s: Record<string, unknown>) => ({
          sceneId: s.sceneId,
          title: s.title,
          storytellingMode: s.storytellingMode,
          scopeLabel: s.scopeLabel,
          transition: s.transition,
          beats: Array.isArray(s.beats)
            ? s.beats.map((b: Record<string, unknown>) => ({
                beatId: b.beatId,
                claimIds: b.claimIds || [],
                narration: b.narration,
                visualNeed: b.visualNeed,
                graphicCallout: b.graphicCallout,
              }))
            : [],
        })),
      },
      stage03: {
        characters: (episode.stage03?.characters || []).map((c: Record<string, unknown>) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          status: c.status,
          usedInScenes: c.usedInScenes || [],
        })),
        imagePrompts: (episode.stage03?.imagePrompts || [])
          .filter((p: Record<string, unknown>) => !p?.isReferenceOnly)
          .map((p: Record<string, unknown>) => ({
            imageId: p.imageId,
            sceneId: p.sceneId,
            beatId: p.beatId,
            visualForm: p.visualForm,
            settingContext: String(p.settingContext || '').slice(0, 180),
            overlayNeed: String(p.overlayNeed || '').slice(0, 180),
            copyReadyPrompt: String(p.copyReadyPrompt || '').slice(0, 220),
          })),
      },
      animationPlan: {
        targetPercent: episode.animationPlan?.targetPercent,
        clips: (episode.animationPlan?.clips || [])
          .filter((c: Record<string, unknown>) => c && c.enabled !== false)
          .map((c: Record<string, unknown>) => ({
            imageId: c.imageId,
            sceneId: c.sceneId,
            beatId: c.beatId,
            shotTitle: c.shotTitle,
            durationSec: c.durationSec,
            subjectMotion: c.subjectMotion,
          })),
      },
      musicPlan: {
        sourceEngine: episode.musicPlan?.sourceEngine || 'none',
        targetExportLufs: episode.musicPlan?.targetExportLufs || '-14 LUFS integrated',
        cues: (episode.musicPlan?.cues || []).map((c: Record<string, unknown>) => ({
          sceneId: c.sceneId,
          useMusic: c.useMusic,
          trackSlot: c.trackSlot,
          moodLabel: c.moodLabel,
          youtubeAudioLibrary: c.youtubeAudioLibrary || null,
          sfxCues: c.sfxCues || [],
          silenceWindow: c.silenceWindow || '',
        })),
      },
      stage04: {
        overlaysCount: Array.isArray(episode.stage04?.overlays) ? episode.stage04.overlays.length : 0,
        rightsChecklist: episode.stage04?.rightsChecklist || [],
      },
      stage05: episode.stage05
        ? {
            titleOptions: episode.stage05.titleOptions || [],
            thumbnailConcepts: (episode.stage05.thumbnailConcepts || []).map(
              (t: Record<string, unknown>) => ({
                id: t.id,
                conceptName: t.conceptName,
                editorAddedText: t.editorAddedText,
                complementaryTitle: t.complementaryTitle,
              })
            ),
            description: episode.stage05.description || '',
            chapters: episode.stage05.chapters || [],
            pinnedComment: episode.stage05.pinnedComment || '',
            endScreenRecommendation: episode.stage05.endScreenRecommendation || '',
            complianceNotes: episode.stage05.complianceNotes || '',
          }
        : null,
    };

    const { systemInstruction, userPrompt } = await loadStagePrompt(
      'stage_06_audit/step_02_upload_compliance.md',
      {
        EPISODE_COMPLIANCE_PAYLOAD_JSON: JSON.stringify(payload, null, 2),
      }
    );

    const schema = {
      type: 'object',
      properties: {
        overallStatus: { type: 'string', enum: ['READY', 'ACTION_REQUIRED', 'HIGH_RISK'] },
        summary: { type: 'string' },
        studioSettings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              setting: { type: 'string' },
              recommendedValue: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['setting', 'recommendedValue', 'reason'],
          },
        },
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string' },
              whereToAct: {
                type: 'string',
                enum: [
                  'youtube_studio',
                  'description',
                  'pinned_comment',
                  'davinci_edit',
                  'backup_folder',
                ],
              },
              status: { type: 'string', enum: ['action_required', 'recommended', 'safe'] },
              item: { type: 'string' },
              exactReference: { type: 'string' },
              instruction: { type: 'string' },
              copyText: { type: 'string' },
            },
            required: [
              'category',
              'whereToAct',
              'status',
              'item',
              'exactReference',
              'instruction',
            ],
          },
        },
        copyReadyDisclosureBlock: { type: 'string' },
        backupChecklist: { type: 'array', items: { type: 'string' } },
      },
      required: [
        'overallStatus',
        'summary',
        'studioSettings',
        'actions',
        'copyReadyDisclosureBlock',
        'backupChecklist',
      ],
    };

    const data = await runStructuredJson<{
      overallStatus: 'READY' | 'ACTION_REQUIRED' | 'HIGH_RISK';
      summary: string;
      studioSettings: Array<{ setting: string; recommendedValue: string; reason: string }>;
      actions: Array<Record<string, unknown>>;
      copyReadyDisclosureBlock: string;
      backupChecklist: string[];
    }>({
      systemInstruction,
      input: userPrompt,
      schema,
      thinkingLevel: 'medium',
    });

    res.json({
      generatedAt: new Date().toISOString(),
      overallStatus: data.overallStatus,
      summary: String(data.summary || ''),
      studioSettings: Array.isArray(data.studioSettings) ? data.studioSettings : [],
      actions: Array.isArray(data.actions)
        ? data.actions.map((a) => ({
            category: String(a.category || ''),
            whereToAct: String(a.whereToAct || 'youtube_studio'),
            status: String(a.status || 'recommended'),
            item: String(a.item || ''),
            exactReference: String(a.exactReference || ''),
            instruction: String(a.instruction || ''),
            ...(a.copyText ? { copyText: String(a.copyText) } : {}),
          }))
        : [],
      copyReadyDisclosureBlock: String(data.copyReadyDisclosureBlock || ''),
      backupChecklist: Array.isArray(data.backupChecklist)
        ? data.backupChecklist.map((s) => String(s))
        : [],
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

// Live prompt renderer for Stage 03 Step 03 (Master Style Anchor Frame)
app.post('/api/prompts/style-anchor', async (req: Request, res: Response) => {
  try {
    const sb = (req.body?.styleBible || {}) as Record<string, unknown>;
    const prompt = await loadTemplatePrompt('stage_03_visuals/step_03_style_anchor_frame.md', {
      LINE_AND_SHAPE: String(sb.lineAndShape || ''),
      PALETTE: String(sb.palette || ''),
      LIGHTING_AND_TEXTURE: String(sb.lightingAndTexture || ''),
      CAMERA_GRAMMAR: String(sb.cameraGrammar || ''),
      PROHIBITED_DRIFT: String(sb.prohibitedDrift || ''),
    });
    res.json({ prompt });
  } catch (err) {
    const formatted = formatError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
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
          ? await loadTemplatePrompt('stage_03b_animation/step_02_video_ref_frame_wrapper.md', {
              RAW_PROMPT: cleanPrompt,
            })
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

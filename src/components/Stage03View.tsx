import { ArrowRight, CheckSquare, Layers, RefreshCw, Square } from 'lucide-react';
import { useState } from 'react';
import type { ChannelConfig, Episode, ImagePromptItem, Stage03Data } from '../types/studio';
import { CopyButton } from './CopyButton';

const INFOGRAPHIC_FORMS = new Set<ImagePromptItem['visualForm']>(['diagram', 'comparison', 'evidence_recreation']);
const NUMERIC_FIN_REGEX = /(?:₹|Rs\.?\s*\d|\d+(?:\.\d+)?\s*%|\b(?:COGS|EBITDA|EBIT|PBT|PAT|OpEx|CapEx|ROCE|ROE|CAGR|crore|lakh)\b)/i;
const VERIFIED_TAG_REGEX = /(?:CLM-\d+|scope|standalone|consolidated|verify|definition|illustrative)/i;

function pickRecommendedPilotPrompts(prompts: ImagePromptItem[]): ImagePromptItem[] {
  const main = prompts.filter((p) => !p.isReferenceOnly);
  const manual = main.filter((p) => p.isPilotTest);
  if (manual.length > 0) return manual.slice(0, 5);

  const chosen: ImagePromptItem[] = [];
  const used = new Set<string>();
  const tryPick = (predicate: (p: ImagePromptItem) => boolean) => {
    if (chosen.length >= 5) return;
    const hit = main.find((p) => !used.has(p.imageId) && predicate(p));
    if (hit) {
      used.add(hit.imageId);
      chosen.push(hit);
    }
  };

  // 1. Human / narrative scene
  tryPick((p) => p.visualForm === 'scene' && p.referenceIds.some((id) => id.startsWith('C')));
  // 2. Character / host close-up
  tryPick((p) => p.visualForm === 'closeup');
  // 3. Financial / story metaphor
  tryPick((p) => p.visualForm === 'metaphor');
  // 4. Environment / logistics establishing shot
  tryPick((p) => p.visualForm === 'establishing' || p.visualForm === 'map');
  // 5. Structured diagram / comparison
  tryPick((p) => INFOGRAPHIC_FORMS.has(p.visualForm));

  // Fill up to 5 with remaining distinct shots if any category is absent
  for (const p of main) {
    if (chosen.length >= 5) break;
    if (!used.has(p.imageId)) {
      used.add(p.imageId);
      chosen.push(p);
    }
  }
  return chosen;
}

interface Stage03ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  busySceneId: string | null;
  onRunBible: () => void;
  onRunScenePrompts: (sceneId: string) => void;
  onRunAllMissingScenes: () => void;
  onUpdateStage03: (next: Stage03Data) => void;
  onGoStage04: () => void;
}

export function Stage03View({
  episode,
  config,
  isBusy,
  busySceneId,
  onRunBible,
  onRunScenePrompts,
  onRunAllMissingScenes,
  onUpdateStage03,
  onGoStage04,
}: Stage03ViewProps) {
  const [tab, setTab] = useState<'prompts' | 'characters' | 'locations' | 'style'>('prompts');
  const data = episode.stage03;
  const scenes = episode.stage02?.scenes || [];

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 03 · Character, Style & Midjourney Prompts</div>
        <h2 className="text-lg font-semibold text-slate-900">Create Visual Bible first, then batch scene prompts</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Splitting the Visual Bible from scene-by-scene prompt generation ensures 40–60+ detailed 16:9 Midjourney prompts never truncate inside a single call.
        </p>
        <button
          type="button"
          disabled={!episode.stage02 || isBusy}
          onClick={onRunBible}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Building Visual Bible...' : 'Generate Visual Bible'}</span>
        </button>
        {!episode.stage02 && <p className="text-xs text-[#B45309]">Complete Stage 02 Script first.</p>}
      </div>
    );
  }

  const isStale = Boolean(episode.stage02) && data.sourceScriptVersion !== episode.stage02?.scriptVersion;
  const promptsByScene = (sceneId: string) => data.imagePrompts.filter((p) => p.sceneId === sceneId);
  const missingScenesCount = scenes.filter((s) => promptsByScene(s.sceneId).length === 0).length;

  const mainPrompts = data.imagePrompts.filter((p) => !p.isReferenceOnly);
  const infographicCount = mainPrompts.filter((p) => INFOGRAPHIC_FORMS.has(p.visualForm)).length;
  const cinematicCount = mainPrompts.length - infographicCount;
  const infographicPct = mainPrompts.length > 0 ? Math.round((infographicCount / mainPrompts.length) * 100) : 0;
  const highInfographicWarning = mainPrompts.length >= 4 && infographicPct > 35;

  const charIdSet = new Set(data.characters.map((c) => c.id));
  const pilotPrompts = pickRecommendedPilotPrompts(data.imagePrompts);
  const hasManualPilot = mainPrompts.some((p) => p.isPilotTest);

  const togglePilotTest = (imageId: string) => {
    const nextPrompts = data.imagePrompts.map((p) =>
      p.imageId === imageId ? { ...p, isPilotTest: !p.isPilotTest } : p
    );
    onUpdateStage03({ ...data, imagePrompts: nextPrompts });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 03 · Midjourney default: {config.midjourneyParams}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Visual Bible & Scene Prompts
          </h1>
          <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 tabular-nums">
            <span>{data.characters.length} characters</span>
            <span className="text-slate-300">·</span>
            <span>{data.locationsAndProps.length} locations/props</span>
            <span className="text-slate-300">·</span>
            <span>{mainPrompts.length} scene prompts</span>
            {mainPrompts.length > 0 && (
              <>
                <span className="text-slate-300">·</span>
                <span className={highInfographicWarning ? 'text-[#B45309] font-semibold' : 'text-[#0F766E]'}>
                  {cinematicCount} cinematic / {infographicCount} infographic ({infographicPct}%)
                </span>
              </>
            )}
            {isStale && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-[#B45309] font-semibold">
                  Stale (script moved to {episode.stage02?.scriptVersion})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunBible}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy && !busySceneId ? 'animate-spin' : ''}`} />
            <span>Rebuild Bible</span>
          </button>
          <button
            type="button"
            disabled={isBusy || missingScenesCount === 0}
            onClick={onRunAllMissingScenes}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {busySceneId
                ? `Generating ${busySceneId}...`
                : missingScenesCount > 0
                  ? `Generate ${missingScenesCount} Missing Scene(s)`
                  : 'All Scenes Generated'}
            </span>
          </button>
          <button
            type="button"
            disabled={data.imagePrompts.length === 0}
            onClick={onGoStage04}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <span>Audio & Placement</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(
          [
            ['prompts', `Scene Prompts (${data.imagePrompts.length})`],
            ['characters', `Characters (${data.characters.length})`],
            ['locations', `Locations & Props (${data.locationsAndProps.length})`],
            ['style', 'Style Bible'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              tab === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'prompts' && (
        <div className="space-y-5">
          {/* 5-Prompt Pilot Test Panel */}
          {pilotPrompts.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    5-Prompt Midjourney Pilot Test {hasManualPilot ? '(Custom Selection)' : '(Auto-Selected)'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Generate these representative frames first to lock your active Midjourney version/style params (<span className="font-mono">{config.midjourneyParams}</span>), <span className="font-mono">--cref</span> character faces, and <span className="font-mono">--sref</span> palette before running all {mainPrompts.length} prompts.
                  </p>
                </div>
                <CopyButton
                  text={pilotPrompts
                    .map((p) => `${p.imageId} — ${p.shotTitle} (${p.visualForm})\n${p.copyReadyPrompt}`)
                    .join('\n\n')}
                  label="Copy all 5"
                />
              </div>
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {pilotPrompts.map((p) => (
                  <div key={p.imageId} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[#1D4ED8] mr-2">{p.imageId}</span>
                      <span className="font-medium text-slate-900">{p.shotTitle}</span>
                      <span className="text-slate-400 mx-2">·</span>
                      <span className="text-slate-600">{p.visualForm}</span>
                      {p.referenceIds.length > 0 && (
                        <>
                          <span className="text-slate-400 mx-2">·</span>
                          <span className="font-mono text-slate-500">{p.referenceIds.join(', ')}</span>
                        </>
                      )}
                    </div>
                    <CopyButton text={p.copyReadyPrompt} label="Copy" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {highInfographicWarning && (
            <div className="px-4 py-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
              Visual balance check: {infographicCount}/{mainPrompts.length} ({infographicPct}%) prompts are infographic-style (diagram, comparison, or evidence card). Regenerate slide-heavy scenes to aim closer to 20–25% diagrams and keep the documentary cinematic.
            </div>
          )}

          {scenes.map((scene) => {
            const list = promptsByScene(scene.sceneId);
            const generatingThis = busySceneId === scene.sceneId;
            return (
              <div key={scene.sceneId} className="bg-white border border-slate-200 rounded-md overflow-hidden">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-semibold text-slate-600 mr-2">{scene.sceneId}</span>
                    <span className="text-sm font-semibold text-slate-900">{scene.title}</span>
                    <span className="ml-2 text-xs text-slate-500 tabular-nums">({list.length} prompt{list.length === 1 ? '' : 's'})</span>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRunScenePrompts(scene.sceneId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${generatingThis ? 'animate-spin' : ''}`} />
                    <span>{generatingThis ? 'Generating...' : list.length === 0 ? 'Generate Scene' : 'Regenerate Scene'}</span>
                  </button>
                </div>

                {list.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    No image prompts generated for {scene.sceneId} yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {list.map((p) => {
                      const charCount = p.referenceIds.filter((id) => charIdSet.has(id)).length;
                      const overlayText = (p.overlayNeed || '').trim();
                      const needsOverlayCheck =
                        overlayText.length > 0 &&
                        NUMERIC_FIN_REGEX.test(overlayText) &&
                        !VERIFIED_TAG_REGEX.test(overlayText);
                      const isMissingMultiNote = charCount >= 2 && !p.multiCharacterNote?.trim();

                      return (
                        <div key={p.imageId} className="p-5 space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="text-xs font-semibold text-slate-900">
                                <span className="font-mono text-[#1D4ED8] mr-2">{p.imageId}</span>
                                {p.shotTitle}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {p.beatId} · {p.visualForm} · Refs: {p.referenceIds.join(', ') || 'none'}
                                {p.referenceFilePaths && p.referenceFilePaths.length > 0 && (
                                  <>
                                    {' '}· Files: <span className="font-mono">{p.referenceFilePaths.join(', ')}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => togglePilotTest(p.imageId)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap cursor-pointer ${
                                  p.isPilotTest
                                    ? 'border-[#1D4ED8] text-[#1D4ED8] bg-[#EFF6FF]/60'
                                    : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'
                                }`}
                              >
                                {p.isPilotTest ? <CheckSquare className="w-3 h-3" /> : <Square className="w-3 h-3" />}
                                <span>Pilot test</span>
                              </button>
                              <CopyButton text={p.copyReadyPrompt} label="Copy prompt" />
                            </div>
                          </div>

                          <div className="text-xs text-slate-700">
                            <span className="font-medium text-slate-500">Exact anchor:</span> “{p.exactNarrationAnchor}”
                          </div>

                          {p.multiCharacterNote?.trim() ? (
                            <div className="text-[11px] text-slate-700">
                              <span className="font-medium text-slate-500">Multi-character layout:</span> {p.multiCharacterNote}
                            </div>
                          ) : isMissingMultiNote ? (
                            <div className="text-[11px] text-[#B45309]">
                              Multi-character check: {charCount} characters share this frame without explicit left/right separation guidance.
                            </div>
                          ) : null}

                          <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                            {p.copyReadyPrompt}
                          </pre>

                          {overlayText && (
                            <div className="text-[11px] text-slate-600">
                              <span className="font-medium text-slate-500">Editor overlay (DaVinci):</span> {overlayText}
                              {needsOverlayCheck && (
                                <span className="ml-2 text-[#B45309] font-medium">
                                  · Verify Claim ID / scope / definition before rendering
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'characters' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {data.characters.map((c) => (
            <div key={c.id} className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    <span className="font-mono text-slate-500 mr-2">{c.id}</span>
                    {c.name}
                  </div>
                  <div className="text-xs text-slate-500">{c.role} · {c.status} · {c.ageAppearance}</div>
                </div>
                <CopyButton text={c.referencePrompt} label="Copy ref" />
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{c.canonicalDescription}</p>
              <div className="text-[11px] text-slate-600 space-y-1">
                <div>
                  <span className="font-medium text-slate-500">Immutable features:</span> {c.immutableFeatures}
                </div>
                <div>
                  <span className="font-medium text-slate-500">Master ref file:</span>{' '}
                  <span className="font-mono text-slate-800">
                    {c.referenceFilePath || `03_Visual_Bible/${c.id}_REF.png`}
                  </span>
                </div>
                {c.midjourneyRefNote && (
                  <div>
                    <span className="font-medium text-slate-500">Midjourney lock (--cref / --sref):</span>{' '}
                    {c.midjourneyRefNote}
                  </div>
                )}
              </div>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap">
                {c.referencePrompt}
              </pre>
            </div>
          ))}
        </div>
      )}

      {tab === 'locations' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {data.locationsAndProps.map((l) => (
            <div key={l.id} className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    <span className="font-mono text-slate-500 mr-2">{l.id}</span>
                    {l.name}
                  </div>
                  <div className="text-xs text-slate-500">{l.kind} · Scenes: {l.usedInScenes.join(', ')}</div>
                </div>
                <CopyButton text={l.referencePrompt} label="Copy ref" />
              </div>
              <p className="text-xs text-slate-700">{l.canonicalDescription}</p>
              <div className="text-[11px] text-slate-600">
                <span className="font-medium text-slate-500">Master ref file:</span>{' '}
                <span className="font-mono text-slate-800">
                  {l.referenceFilePath || `03_Visual_Bible/${l.id}_REF.png`}
                </span>
              </div>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap">
                {l.referencePrompt}
              </pre>
            </div>
          ))}
        </div>
      )}

      {tab === 'style' && (
        <div className="bg-white border border-slate-200 rounded-md p-6 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
          {[
            ['Line & shape language', data.styleBible.lineAndShape],
            ['Color palette', data.styleBible.palette],
            ['Lighting & texture', data.styleBible.lightingAndTexture],
            ['Camera grammar', data.styleBible.cameraGrammar],
            ['Diagrams & typography', data.styleBible.diagramAndTypography],
            ['Prohibited drift', data.styleBible.prohibitedDrift],
          ].map(([k, v]) => (
            <div key={k}>
              <div className="text-[11px] font-medium text-slate-500">{k}</div>
              <p className="mt-1 text-slate-800 leading-relaxed">{v}</p>
            </div>
          ))}
          <div className="md:col-span-2 pt-3 border-t border-slate-100">
            <div className="text-[11px] font-medium text-slate-500">Continuity notes</div>
            <p className="mt-1 text-slate-800 leading-relaxed">{data.continuityNotes}</p>
          </div>
        </div>
      )}
    </div>
  );
}

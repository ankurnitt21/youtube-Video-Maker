import {
  ArrowRight,
  CheckSquare,
  Download,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Maximize2,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  ChannelConfig,
  Episode,
  GeneratedAssetItem,
  ImagePromptItem,
  Stage03Data,
} from '../types/studio';
import { buildImageJsonPayload, resolveModelPresets } from '../lib/modelPayloads';
import {
  archiveKieAsset,
  pollKieStatus,
  runKieJobWithPolling,
  startKieImage,
} from '../lib/kieClient';
import {
  buildRefAssetFilename,
  buildSceneImageFilename,
  buildStyleRefFilename,
  getEpisodeFolder,
  resolveSceneOrderMap,
  sanitizeExt,
  type AssetSaveMeta,
} from '../lib/assetNaming';
import { CopyButton } from './CopyButton';
import { MediaPreviewModal, type PreviewMediaItem } from './MediaPreviewModal';

const isSafeHttpUrl = (url?: string): boolean =>
  Boolean(url && /^https?:\/\//i.test(url.trim()));

const isSafeMediaSrc = (src?: string): boolean =>
  Boolean(src && (/^https?:\/\//i.test(src.trim()) || src.trim().startsWith('/api/assets/')));

const STYLE_REF_ID = 'STYLE_REF';

function buildStyleAnchorPrompt(styleBible: Stage03Data['styleBible']): string {
  return [
    'Clean 16:9 documentary style anchor frame showcasing the visual system with zero text or labels.',
    `Line & shape language: ${styleBible.lineAndShape}`,
    `Color palette: ${styleBible.palette}`,
    `Lighting & texture: ${styleBible.lightingAndTexture}`,
    `Camera & framing: ${styleBible.cameraGrammar}`,
    `Avoid: ${styleBible.prohibitedDrift}`,
  ]
    .filter(Boolean)
    .join(' ');
}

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
  kieConfigured: boolean | null;
  onRunBible: () => void;
  onRunScenePrompts: (sceneId: string) => void;
  onRunAllMissingScenes: () => void;
  onUpdateStage03: (next: Stage03Data) => void;
  onUpdateAsset: (
    episodeId: string,
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    asset: GeneratedAssetItem
  ) => void;
  onNotify?: (msg: string) => void;
  onGoAnimation: () => void;
  onGoStage04: () => void;
}

export function Stage03View({
  episode,
  config,
  isBusy,
  busySceneId,
  kieConfigured,
  onRunBible,
  onRunScenePrompts,
  onRunAllMissingScenes,
  onUpdateStage03,
  onUpdateAsset,
  onNotify,
  onGoAnimation,
}: Stage03ViewProps) {
  const [tab, setTab] = useState<'prompts' | 'characters' | 'locations' | 'style'>('prompts');
  const [inFlight, setInFlight] = useState<Record<string, boolean>>({});
  const [activeBatch, setActiveBatch] = useState<{
    key: string;
    label: string;
    current: number;
    total: number;
  } | null>(null);
  const cancelBatchRef = useRef(false);
  const [previewItem, setPreviewItem] = useState<PreviewMediaItem | null>(null);
  const data = episode.stage03;
  const presets = resolveModelPresets(config);
  const scenes = episode.stage02?.scenes || [];
  const imageAssets = episode.generatedAssets?.images || {};
  const episodeFolder = getEpisodeFolder(episode.episodeNumber);
  const imageExt = sanitizeExt(presets.image.output_format, 'png');
  const sceneOrderMap = resolveSceneOrderMap(episode);
  const [liveStylePrompt, setLiveStylePrompt] = useState<string | null>(null);

  useEffect(() => {
    if (!data?.styleBible) {
      setLiveStylePrompt(null);
      return;
    }
    if (tab !== 'style') return;
    let cancelled = false;
    void fetch('/api/prompts/style-anchor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ styleBible: data.styleBible }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { prompt?: string } | null) => {
        if (!cancelled && json?.prompt) {
          setLiveStylePrompt(json.prompt);
        }
      })
      .catch(() => {
        // Offline fallback uses local buildStyleAnchorPrompt
      });
    return () => {
      cancelled = true;
    };
  }, [tab, data?.styleBible]);

  const generateImageAsset = async (
    assetId: string,
    promptText: string,
    refUrls: string[] = [],
    label = assetId,
    saveMeta?: AssetSaveMeta
  ): Promise<boolean> => {
    const epId = episode.id;
    setInFlight((prev) => ({ ...prev, [assetId]: true }));
    try {
      const result = await runKieJobWithPolling(
        () => startKieImage(presets, promptText, refUrls),
        (asset) => onUpdateAsset(epId, 'images', assetId, asset),
        { saveMeta }
      );
      if (result.status === 'success') {
        onNotify?.(
          result.localPath
            ? `${label} saved to backend (${result.fileName || saveMeta?.fileName || 'done'})`
            : `${label} generated on Muse 2.0`
        );
        return true;
      } else if (result.status === 'fail') {
        onNotify?.(`${label}: ${result.error || 'Generation failed'}`);
        return false;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start image job.';
      onUpdateAsset(epId, 'images', assetId, {
        taskId: '',
        provider: 'jobs',
        status: 'fail',
        fileName: saveMeta?.fileName,
        error: msg,
        model: 'muse/image-2-0',
        updatedAt: new Date().toISOString(),
      });
      return false;
    } finally {
      setInFlight((prev) => ({ ...prev, [assetId]: false }));
    }
  };

  interface BatchImageTask {
    assetId: string;
    promptText: string;
    refUrls: string[];
    label: string;
    saveMeta: AssetSaveMeta;
  }

  const runImageBatch = async (key: string, batchLabel: string, items: BatchImageTask[]) => {
    if (activeBatch || items.length === 0) return;
    cancelBatchRef.current = false;
    let succeeded = 0;
    let completed = 0;
    try {
      for (let i = 0; i < items.length; i++) {
        if (cancelBatchRef.current) {
          onNotify?.(`${batchLabel} stopped (${succeeded}/${completed} succeeded).`);
          return;
        }
        const item = items[i];
        setActiveBatch({ key, label: batchLabel, current: i + 1, total: items.length });
        const ok = await generateImageAsset(
          item.assetId,
          item.promptText,
          item.refUrls,
          item.label,
          item.saveMeta
        );
        completed += 1;
        if (ok) succeeded += 1;
      }
      onNotify?.(`${batchLabel} complete: ${succeeded}/${items.length} generated.`);
    } finally {
      cancelBatchRef.current = false;
      setActiveBatch(null);
    }
  };

  const stopImageBatch = () => {
    cancelBatchRef.current = true;
    onNotify?.('Stopping batch after current image completes...');
  };

  const getValidAssetUrl = (id: string): string | null => {
    const a = imageAssets[id];
    if (a?.status === 'success' && isSafeHttpUrl(a.url) && a.url) {
      return a.url.trim();
    }
    return null;
  };

  const getSceneRefAttachments = (referenceIds: string[]): { ids: string[]; urls: string[] } => {
    const ids: string[] = [];
    const urls: string[] = [];
    const seenUrls = new Set<string>();
    const addRef = (id: string) => {
      if (urls.length >= 10) return;
      const u = getValidAssetUrl(id);
      if (u && !seenUrls.has(u)) {
        seenUrls.add(u);
        ids.push(id);
        urls.push(u);
      }
    };
    for (const id of referenceIds) addRef(id);
    addRef(STYLE_REF_ID);
    return { ids, urls };
  };

  const getStyleRefAttachments = (): { ids: string[]; urls: string[] } => {
    const u = getValidAssetUrl(STYLE_REF_ID);
    return u ? { ids: [STYLE_REF_ID], urls: [u] } : { ids: [], urls: [] };
  };

  const handleSaveAssetToServer = async (
    assetId: string,
    existing: GeneratedAssetItem,
    saveMeta: AssetSaveMeta
  ) => {
    if (!existing.url || !isSafeHttpUrl(existing.url)) return;
    setInFlight((prev) => ({ ...prev, [assetId]: true }));
    try {
      const archived = await archiveKieAsset(existing.url, saveMeta);
      onUpdateAsset(episode.id, 'images', assetId, {
        ...existing,
        localPath: archived.localPath,
        fileName: archived.fileName,
        updatedAt: new Date().toISOString(),
      });
      onNotify?.(`Saved ${archived.fileName} to backend disk.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save asset on backend.');
    } finally {
      setInFlight((prev) => ({ ...prev, [assetId]: false }));
    }
  };

  const handleCheckImageStatus = async (
    imageId: string,
    existing: GeneratedAssetItem,
    saveMeta?: AssetSaveMeta
  ) => {
    if (!existing.taskId) return;
    const epId = episode.id;
    setInFlight((prev) => ({ ...prev, [imageId]: true }));
    try {
      const polled = await pollKieStatus(existing.taskId, existing.provider, saveMeta);
      onUpdateAsset(epId, 'images', imageId, {
        ...existing,
        status: polled.status,
        url: polled.url || existing.url,
        localPath: polled.localPath || existing.localPath,
        fileName: polled.fileName || saveMeta?.fileName || existing.fileName,
        error: polled.status === 'fail' ? polled.error || 'Task failed on Kie.ai.' : undefined,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not check status.');
    } finally {
      setInFlight((prev) => ({ ...prev, [imageId]: false }));
    }
  };

  const renderSideAssetPanel = (
    assetId: string,
    asset: GeneratedAssetItem | undefined,
    isGenerating: boolean,
    altText: string,
    saveMeta: AssetSaveMeta,
    linkNote: string
  ) => {
    const displaySrc = asset?.localPath || asset?.url || '';
    const fileName = asset?.fileName || saveMeta.fileName;
    const fullStoragePath = `generated_assets/${saveMeta.episodeFolder}/${saveMeta.subFolder}/${fileName}`;
    const hasImage = asset?.status === 'success' && isSafeMediaSrc(displaySrc);
    const downloadHref =
      asset?.localPath && asset.localPath.startsWith('/api/assets/')
        ? `${asset.localPath}?download=1`
        : asset?.url;

    return (
      <div className="w-full md:w-72 shrink-0 bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
              Target File
            </div>
            <div className="font-mono text-[11px] font-semibold text-slate-900 truncate" title={fileName}>
              {fileName}
            </div>
          </div>
          <CopyButton text={fileName} label="Copy" />
        </div>

        <div className="text-[10px] text-slate-500 leading-snug break-all bg-white border border-slate-200/80 rounded px-2 py-1.5">
          <span className="font-medium text-slate-600">
            {asset?.localPath ? 'Saved in:' : 'Target path:'}
          </span>{' '}
          <span className="font-mono text-slate-800">{fullStoragePath}</span>
        </div>

        {!asset && (
          <div className="aspect-video rounded border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center p-3 text-center gap-1">
            <ImageIcon className="w-4 h-4 text-slate-300" />
            <div className="text-[11px] font-medium text-slate-500">Preview appears here</div>
            <div className="text-[10px] font-mono text-slate-400 truncate max-w-full">
              {saveMeta.episodeFolder}/{saveMeta.subFolder}
            </div>
          </div>
        )}

        {asset?.status === 'pending' && (
          <div className="aspect-video rounded border border-slate-200 bg-white flex flex-col items-center justify-center p-3 text-center gap-1.5 text-[11px] text-slate-600">
            <RefreshCw className={`w-4 h-4 text-[#1D4ED8] ${isGenerating ? 'animate-spin' : ''}`} />
            <div className="font-medium">Rendering on Muse 2.0…</div>
            {asset.taskId && (
              <div className="font-mono text-[10px] text-slate-400 truncate max-w-full">
                Task {asset.taskId}
              </div>
            )}
            {asset.error && <div className="text-[10px] text-[#B45309]">{asset.error}</div>}
          </div>
        )}

        {asset?.status === 'fail' && (
          <div className="p-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded text-[11px] text-[#991B1B]">
            {asset.error || 'Image generation failed on Kie.ai.'}
          </div>
        )}

        {hasImage && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() =>
                setPreviewItem({
                  kind: 'image',
                  src: displaySrc,
                  remoteUrl: isSafeHttpUrl(asset.url) ? asset.url : undefined,
                  title: altText,
                  fileName,
                  storagePath: fullStoragePath,
                  subtitle: linkNote,
                  savedOnServer: Boolean(asset.localPath),
                })
              }
              className="group relative w-full aspect-video rounded border border-slate-200 bg-white overflow-hidden cursor-pointer block text-left"
              title="Click to enlarge"
            >
              <img
                src={displaySrc}
                alt={altText}
                className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
              />
              <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950/75 text-white text-[10px] font-medium opacity-90 group-hover:opacity-100">
                <Maximize2 className="w-2.5 h-2.5" />
                <span>Enlarge</span>
              </span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
              {asset.localPath ? (
                <span
                  className="inline-flex items-center gap-1 text-[#0F766E] font-medium"
                  title={fullStoragePath}
                >
                  <HardDrive className="w-3 h-3" />
                  <span>Saved on backend</span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => void handleSaveAssetToServer(assetId, asset, saveMeta)}
                  className="inline-flex items-center gap-1 text-[#B45309] hover:underline font-medium cursor-pointer disabled:opacity-50"
                >
                  <HardDrive className="w-3 h-3" />
                  <span>Save to backend</span>
                </button>
              )}
              <span className="text-slate-400 font-mono truncate">{asset.model}</span>
            </div>

            {isSafeHttpUrl(asset.url) ? (
              <div className="flex items-center justify-between gap-2 text-[10px] bg-white border border-slate-200/80 rounded px-2 py-1">
                <span className="text-slate-600 truncate" title={asset.url}>
                  URL logged in <span className="font-mono">{saveMeta.episodeFolder}/asset_urls.json</span>
                </span>
                <CopyButton text={asset.url!} label="Copy URL" />
              </div>
            ) : asset.localPath ? (
              <div className="text-[10px] text-slate-500 bg-white border border-slate-200/80 rounded px-2 py-1">
                Remote URL expired/removed · Local file active
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setPreviewItem({
                    kind: 'image',
                    src: displaySrc,
                    remoteUrl: isSafeHttpUrl(asset.url) ? asset.url : undefined,
                    title: altText,
                    fileName,
                    storagePath: fullStoragePath,
                    subtitle: linkNote,
                    savedOnServer: Boolean(asset.localPath),
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 font-medium cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
                <span>View</span>
              </button>
              {downloadHref && (
                <a
                  href={downloadHref}
                  download={fileName}
                  target={downloadHref.startsWith('/api/') ? undefined : '_blank'}
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 font-medium"
                >
                  <Download className="w-3 h-3" />
                  <span>Download</span>
                </a>
              )}
            </div>
            <div className="text-[10px] text-slate-500 leading-snug">{linkNote}</div>
          </div>
        )}
      </div>
    );
  };

  const toggleCharacterPilot = (charId: string) => {
    if (!data) return;
    onUpdateStage03({
      ...data,
      characters: data.characters.map((c) =>
        c.id === charId ? { ...c, isPilotTest: !c.isPilotTest } : c
      ),
    });
  };

  const toggleLocationPilot = (locId: string) => {
    if (!data) return;
    onUpdateStage03({
      ...data,
      locationsAndProps: data.locationsAndProps.map((l) =>
        l.id === locId ? { ...l, isPilotTest: !l.isPilotTest } : l
      ),
    });
  };

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 03 · Character, Style &amp; Image Prompts (Muse 2.0)</div>
        <h2 className="text-lg font-semibold text-slate-900">Create Visual Bible first, then batch scene prompts</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Splitting the Visual Bible from scene-by-scene prompt generation ensures 40–60+ detailed 16:9 image prompts (Muse 2.0 / Midjourney) never truncate inside a single call.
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
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 03 · Style suffix: {config.midjourneyParams}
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
            onClick={onGoAnimation}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <span>Animation Plan</span>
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

      {tab === 'prompts' && (() => {
        const missingMainPrompts = mainPrompts.filter((p) => imageAssets[p.imageId]?.status !== 'success');
        const generatedMainCount = mainPrompts.length - missingMainPrompts.length;
        const buildPromptTask = (p: ImagePromptItem): BatchImageTask => ({
          assetId: p.imageId,
          promptText: p.copyReadyPrompt,
          refUrls: getSceneRefAttachments(p.referenceIds).urls,
          label: p.imageId,
          saveMeta: {
            episodeFolder,
            subFolder: '03_Scene_Images',
            fileName: buildSceneImageFilename(
              sceneOrderMap.get(p.imageId) || 1,
              p.imageId,
              p.shotTitle,
              imageExt
            ),
          },
        });

        return (
        <div className="space-y-5">
          {kieConfigured === false && (
            <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
              Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to enable live Muse 2.0 image generation. Copy JSON works anytime.
            </div>
          )}

          {mainPrompts.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900">
                  Batch Scene Image Generation ({generatedMainCount}/{mainPrompts.length} generated)
                </div>
                <div className="text-[11px] text-slate-600">
                  Generates all missing scene images sequentially (1 credit/image on Muse 2.0) and saves directly to{' '}
                  <span className="font-mono text-slate-800">generated_assets/{episodeFolder}/03_Scene_Images/</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeBatch && (
                  <button
                    type="button"
                    onClick={stopImageBatch}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Stop Batch ({activeBatch.current}/{activeBatch.total})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(activeBatch) || missingMainPrompts.length === 0}
                  onClick={() =>
                    void runImageBatch(
                      'prompts-all',
                      'All Scene Images',
                      missingMainPrompts.map(buildPromptTask)
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>
                    {activeBatch?.key === 'prompts-all'
                      ? `Generating ${activeBatch.current}/${activeBatch.total}...`
                      : missingMainPrompts.length > 0
                        ? `Generate All Images (${missingMainPrompts.length} missing)`
                        : 'All Scene Images Generated'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* 5-Prompt Pilot Test Panel */}
          {pilotPrompts.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    5-Prompt Visual Pilot Test {hasManualPilot ? '(Custom Selection)' : '(Auto-Selected)'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Generate these representative frames first in Muse 2.0 (or Midjourney with <span className="font-mono">{config.midjourneyParams}</span>) to lock character faces and palette consistency before running all {mainPrompts.length} prompts.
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
            const sceneMissing = list.filter((p) => !p.isReferenceOnly && imageAssets[p.imageId]?.status !== 'success');
            const generatingThis = busySceneId === scene.sceneId;
            return (
              <div key={scene.sceneId} className="bg-white border border-slate-200 rounded-md overflow-hidden">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-semibold text-slate-600 mr-2">{scene.sceneId}</span>
                    <span className="text-sm font-semibold text-slate-900">{scene.title}</span>
                    <span className="ml-2 text-xs text-slate-500 tabular-nums">({list.length} prompt{list.length === 1 ? '' : 's'})</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {list.length > 0 && (
                      <button
                        type="button"
                        disabled={Boolean(activeBatch) || sceneMissing.length === 0}
                        onClick={() =>
                          void runImageBatch(
                            `scene-${scene.sceneId}`,
                            `${scene.sceneId} Images`,
                            sceneMissing.map(buildPromptTask)
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
                      >
                        <ImageIcon className="w-3 h-3" />
                        <span>
                          {activeBatch?.key === `scene-${scene.sceneId}`
                            ? `Generating ${activeBatch.current}/${activeBatch.total}...`
                            : sceneMissing.length > 0
                              ? `Generate ${sceneMissing.length} Image${sceneMissing.length === 1 ? '' : 's'}`
                              : 'Scene Images Done'}
                        </span>
                      </button>
                    )}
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
                      const asset = imageAssets[p.imageId];
                      const isGenerating = Boolean(inFlight[p.imageId]);
                      const attachedRefs = getSceneRefAttachments(p.referenceIds);
                      const sceneOrder = sceneOrderMap.get(p.imageId) || 1;
                      const canonicalFileName = buildSceneImageFilename(
                        sceneOrder,
                        p.imageId,
                        p.shotTitle,
                        imageExt
                      );
                      const saveMeta: AssetSaveMeta = {
                        episodeFolder,
                        subFolder: '03_Scene_Images',
                        fileName: canonicalFileName,
                      };

                      return (
                        <div key={p.imageId} className="p-5 flex flex-col md:flex-row gap-4 items-start">
                          <div className="flex-1 min-w-0 space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <div className="text-xs font-semibold text-slate-900">
                                  <span className="font-mono text-[#1D4ED8] mr-2">{p.imageId}</span>
                                  {p.shotTitle}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {p.beatId} · {p.visualForm} · Refs: {p.referenceIds.join(', ') || 'none'}
                                  {attachedRefs.ids.length > 0 && (
                                    <>
                                      {' '}· <span className="text-[#0F766E] font-medium">Auto-attached: {attachedRefs.ids.join(', ')}</span>
                                    </>
                                  )}
                                  {p.referenceFilePaths && p.referenceFilePaths.length > 0 && (
                                    <>
                                      {' '}· Files: <span className="font-mono">{p.referenceFilePaths.join(', ')}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                                <button
                                  type="button"
                                  disabled={isGenerating || Boolean(activeBatch)}
                                  onClick={() =>
                                    void generateImageAsset(
                                      p.imageId,
                                      p.copyReadyPrompt,
                                      attachedRefs.urls,
                                      p.imageId,
                                      saveMeta
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                >
                                  {isGenerating ? (
                                    <RefreshCw className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <ImageIcon className="w-3 h-3" />
                                  )}
                                  <span>{isGenerating ? 'Generating...' : asset?.status === 'success' ? 'Regenerate' : 'Generate Image'}</span>
                                </button>
                                {asset?.status === 'pending' && asset.taskId && !isGenerating && (
                                  <button
                                    type="button"
                                    onClick={() => void handleCheckImageStatus(p.imageId, asset, saveMeta)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    <span>Check status</span>
                                  </button>
                                )}
                                <CopyButton text={p.copyReadyPrompt} label="Copy prompt" />
                                <CopyButton
                                  text={buildImageJsonPayload(presets, p.copyReadyPrompt, attachedRefs.urls)}
                                  label="Copy Image JSON"
                                />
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

                          {renderSideAssetPanel(
                            p.imageId,
                            asset,
                            isGenerating,
                            `${p.imageId} — ${p.shotTitle}`,
                            saveMeta,
                            'Auto-linked to Stage 03b & Placement Sheet.'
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
        );
      })()}

      {tab === 'characters' && (
        <div className="space-y-4">
          {kieConfigured === false && (
            <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
              Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to enable live Muse 2.0 character reference generation. Copy Image JSON works anytime.
            </div>
          )}

          {data.characters.length > 0 && (() => {
            const pilotChars = data.characters.filter((c) => c.isPilotTest);
            const displayList = pilotChars.length > 0 ? pilotChars : data.characters;
            const styleRefs = getStyleRefAttachments();
            const missingChars = data.characters.filter((c) => imageAssets[c.id]?.status !== 'success');
            return (
              <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Character Reference Sheet Test {pilotChars.length > 0 ? `(${pilotChars.length} Selected)` : '(Generate Before Scenes)'}
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Generate each character reference once (1 credit/image on Muse 2.0). Saves to{' '}
                      <span className="font-mono text-slate-800">generated_assets/{episodeFolder}/03_Visual_Bible/</span>.
                      {styleRefs.ids.length > 0 && (
                        <> <span className="text-[#0F766E] font-medium">Style anchor ({STYLE_REF_ID}) will auto-attach.</span></>
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeBatch && (
                      <button
                        type="button"
                        onClick={stopImageBatch}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Stop Batch ({activeBatch.current}/{activeBatch.total})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(activeBatch) || missingChars.length === 0}
                      onClick={() =>
                        void runImageBatch(
                          'chars-all',
                          'All Characters',
                          missingChars.map((c) => ({
                            assetId: c.id,
                            promptText: c.referencePrompt,
                            refUrls: styleRefs.urls,
                            label: `${c.id} (${c.name})`,
                            saveMeta: {
                              episodeFolder,
                              subFolder: '03_Visual_Bible',
                              fileName: buildRefAssetFilename(c.id, c.name, imageExt),
                            },
                          }))
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>
                        {activeBatch?.key === 'chars-all'
                          ? `Generating ${activeBatch.current}/${activeBatch.total}...`
                          : missingChars.length > 0
                            ? `Generate All Characters (${missingChars.length})`
                            : 'All Characters Generated'}
                      </span>
                    </button>
                    <CopyButton
                      text={displayList.map((c) => `${c.id} — ${c.name}\n${c.referencePrompt}`).join('\n\n')}
                      label={pilotChars.length > 0 ? `Copy ${pilotChars.length} pilot` : `Copy all ${displayList.length}`}
                    />
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="space-y-4">
            {data.characters.map((c) => {
              const asset = imageAssets[c.id];
              const isGenerating = Boolean(inFlight[c.id]);
              const styleRefs = getStyleRefAttachments();
              const canonicalFileName = buildRefAssetFilename(c.id, c.name, imageExt);
              const saveMeta: AssetSaveMeta = {
                episodeFolder,
                subFolder: '03_Visual_Bible',
                fileName: canonicalFileName,
              };
              return (
                <div key={c.id} className="bg-white border border-slate-200 rounded-md p-5 flex flex-col md:flex-row gap-4 items-start">
                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          <span className="font-mono text-[#1D4ED8] mr-2">{c.id}</span>
                          {c.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {c.role} · {c.status} · {c.ageAppearance}
                          {styleRefs.ids.length > 0 && (
                            <> · <span className="text-[#0F766E] font-medium">Auto-attached: {styleRefs.ids.join(', ')}</span></>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleCharacterPilot(c.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap cursor-pointer ${
                            c.isPilotTest
                              ? 'border-[#1D4ED8] text-[#1D4ED8] bg-[#EFF6FF]/60'
                              : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'
                          }`}
                        >
                          {c.isPilotTest ? <CheckSquare className="w-3 h-3" /> : <Square className="w-3 h-3" />}
                          <span>Pilot test</span>
                        </button>
                        <button
                          type="button"
                          disabled={isGenerating || Boolean(activeBatch)}
                          onClick={() =>
                            void generateImageAsset(
                              c.id,
                              c.referencePrompt,
                              styleRefs.urls,
                              `${c.id} (${c.name})`,
                              saveMeta
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          {isGenerating ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <ImageIcon className="w-3 h-3" />
                          )}
                          <span>{isGenerating ? 'Generating...' : asset?.status === 'success' ? 'Regenerate' : 'Generate Image'}</span>
                        </button>
                        {asset?.status === 'pending' && asset.taskId && !isGenerating && (
                          <button
                            type="button"
                            onClick={() => void handleCheckImageStatus(c.id, asset, saveMeta)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Check status</span>
                          </button>
                        )}
                        <CopyButton text={c.referencePrompt} label="Copy prompt" />
                        <CopyButton
                          text={buildImageJsonPayload(presets, c.referencePrompt, styleRefs.urls)}
                          label="Copy Image JSON"
                        />
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{c.canonicalDescription}</p>
                    <div className="text-[11px] text-slate-600 space-y-1">
                      <div>
                        <span className="font-medium text-slate-500">Immutable features:</span> {c.immutableFeatures}
                      </div>
                      <div>
                        <span className="font-medium text-slate-500">Master ref file:</span>{' '}
                        <span className="font-mono text-slate-800">
                          03_Visual_Bible/{canonicalFileName}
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

                  {renderSideAssetPanel(
                    c.id,
                    asset,
                    isGenerating,
                    `${c.id} — ${c.name}`,
                    saveMeta,
                    `Auto-linked as reference for Scene Prompts using ${c.id}.`
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'locations' && (
        <div className="space-y-4">
          {kieConfigured === false && (
            <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
              Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to enable live Muse 2.0 location/prop reference generation. Copy Image JSON works anytime.
            </div>
          )}

          {data.locationsAndProps.length > 0 && (() => {
            const pilotLocs = data.locationsAndProps.filter((l) => l.isPilotTest);
            const displayList = pilotLocs.length > 0 ? pilotLocs : data.locationsAndProps;
            const styleRefs = getStyleRefAttachments();
            const missingLocs = data.locationsAndProps.filter((l) => imageAssets[l.id]?.status !== 'success');
            return (
              <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Location &amp; Prop Reference Test {pilotLocs.length > 0 ? `(${pilotLocs.length} Selected)` : '(Generate Before Scenes)'}
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Generate key recurring locations/props once (1 credit/image on Muse 2.0). Saves to{' '}
                      <span className="font-mono text-slate-800">generated_assets/{episodeFolder}/03_Visual_Bible/</span>.
                      {styleRefs.ids.length > 0 && (
                        <> <span className="text-[#0F766E] font-medium">Style anchor ({STYLE_REF_ID}) will auto-attach.</span></>
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeBatch && (
                      <button
                        type="button"
                        onClick={stopImageBatch}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Stop Batch ({activeBatch.current}/{activeBatch.total})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(activeBatch) || missingLocs.length === 0}
                      onClick={() =>
                        void runImageBatch(
                          'locs-all',
                          'All Locations & Props',
                          missingLocs.map((l) => ({
                            assetId: l.id,
                            promptText: l.referencePrompt,
                            refUrls: styleRefs.urls,
                            label: `${l.id} (${l.name})`,
                            saveMeta: {
                              episodeFolder,
                              subFolder: '03_Visual_Bible',
                              fileName: buildRefAssetFilename(l.id, l.name, imageExt),
                            },
                          }))
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>
                        {activeBatch?.key === 'locs-all'
                          ? `Generating ${activeBatch.current}/${activeBatch.total}...`
                          : missingLocs.length > 0
                            ? `Generate All Locations (${missingLocs.length})`
                            : 'All Locations Generated'}
                      </span>
                    </button>
                    <CopyButton
                      text={displayList.map((l) => `${l.id} — ${l.name}\n${l.referencePrompt}`).join('\n\n')}
                      label={pilotLocs.length > 0 ? `Copy ${pilotLocs.length} pilot` : `Copy all ${displayList.length}`}
                    />
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="space-y-4">
            {data.locationsAndProps.map((l) => {
              const asset = imageAssets[l.id];
              const isGenerating = Boolean(inFlight[l.id]);
              const styleRefs = getStyleRefAttachments();
              const canonicalFileName = buildRefAssetFilename(l.id, l.name, imageExt);
              const saveMeta: AssetSaveMeta = {
                episodeFolder,
                subFolder: '03_Visual_Bible',
                fileName: canonicalFileName,
              };
              return (
                <div key={l.id} className="bg-white border border-slate-200 rounded-md p-5 flex flex-col md:flex-row gap-4 items-start">
                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          <span className="font-mono text-[#1D4ED8] mr-2">{l.id}</span>
                          {l.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {l.kind} · Scenes: {l.usedInScenes.join(', ')}
                          {styleRefs.ids.length > 0 && (
                            <> · <span className="text-[#0F766E] font-medium">Auto-attached: {styleRefs.ids.join(', ')}</span></>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleLocationPilot(l.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap cursor-pointer ${
                            l.isPilotTest
                              ? 'border-[#1D4ED8] text-[#1D4ED8] bg-[#EFF6FF]/60'
                              : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'
                          }`}
                        >
                          {l.isPilotTest ? <CheckSquare className="w-3 h-3" /> : <Square className="w-3 h-3" />}
                          <span>Pilot test</span>
                        </button>
                        <button
                          type="button"
                          disabled={isGenerating || Boolean(activeBatch)}
                          onClick={() =>
                            void generateImageAsset(
                              l.id,
                              l.referencePrompt,
                              styleRefs.urls,
                              `${l.id} (${l.name})`,
                              saveMeta
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          {isGenerating ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <ImageIcon className="w-3 h-3" />
                          )}
                          <span>{isGenerating ? 'Generating...' : asset?.status === 'success' ? 'Regenerate' : 'Generate Image'}</span>
                        </button>
                        {asset?.status === 'pending' && asset.taskId && !isGenerating && (
                          <button
                            type="button"
                            onClick={() => void handleCheckImageStatus(l.id, asset, saveMeta)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Check status</span>
                          </button>
                        )}
                        <CopyButton text={l.referencePrompt} label="Copy prompt" />
                        <CopyButton
                          text={buildImageJsonPayload(presets, l.referencePrompt, styleRefs.urls)}
                          label="Copy Image JSON"
                        />
                      </div>
                    </div>
                    <p className="text-xs text-slate-700">{l.canonicalDescription}</p>
                    <div className="text-[11px] text-slate-600">
                      <span className="font-medium text-slate-500">Master ref file:</span>{' '}
                      <span className="font-mono text-slate-800">
                        03_Visual_Bible/{canonicalFileName}
                      </span>
                    </div>
                    <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap">
                      {l.referencePrompt}
                    </pre>
                  </div>

                  {renderSideAssetPanel(
                    l.id,
                    asset,
                    isGenerating,
                    `${l.id} — ${l.name}`,
                    saveMeta,
                    `Auto-linked as reference for Scene Prompts using ${l.id}.`
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'style' && (() => {
        const stylePrompt = liveStylePrompt || buildStyleAnchorPrompt(data.styleBible);
        const styleAsset = imageAssets[STYLE_REF_ID];
        const isGeneratingStyle = Boolean(inFlight[STYLE_REF_ID]);
        const styleSaveMeta: AssetSaveMeta = {
          episodeFolder,
          subFolder: '03_Visual_Bible',
          fileName: buildStyleRefFilename(imageExt),
        };
        const handleGenerateStyleAnchor = async () => {
          let freshPrompt = stylePrompt;
          try {
            const resp = await fetch('/api/prompts/style-anchor', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ styleBible: data.styleBible }),
            });
            if (resp.ok) {
              const json = (await resp.json()) as { prompt?: string };
              if (json?.prompt) {
                freshPrompt = json.prompt;
                setLiveStylePrompt(json.prompt);
              }
            }
          } catch {
            // fallback to current prompt
          }
          await generateImageAsset(
            STYLE_REF_ID,
            freshPrompt,
            [],
            'Master Style Anchor (STYLE_REF)',
            styleSaveMeta
          );
        };
        return (
          <div className="space-y-5">
            {kieConfigured === false && (
              <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
                Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to generate your Master Style Anchor Frame (1 credit). Copy Image JSON works anytime.
              </div>
            )}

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

            <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col md:flex-row gap-4 items-start">
              <div className="flex-1 min-w-0 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      <span className="font-mono text-[#1D4ED8] mr-2">{STYLE_REF_ID}</span>
                      Master Style Anchor Frame (Optional · 1 credit)
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Generate one style reference frame to lock line weight, color palette, and lighting. Saves to{' '}
                      <span className="font-mono text-slate-800">
                        generated_assets/{episodeFolder}/03_Visual_Bible/{styleSaveMeta.fileName}
                      </span>{' '}
                      and auto-attaches to Characters, Locations &amp; Props, and Scene Prompts.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isGeneratingStyle || Boolean(activeBatch)}
                      onClick={() => void handleGenerateStyleAnchor()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {isGeneratingStyle ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <ImageIcon className="w-3 h-3" />
                      )}
                      <span>
                        {isGeneratingStyle
                          ? 'Generating...'
                          : styleAsset?.status === 'success'
                            ? 'Regenerate'
                            : 'Generate Image'}
                      </span>
                    </button>
                    {styleAsset?.status === 'pending' && styleAsset.taskId && !isGeneratingStyle && (
                      <button
                        type="button"
                        onClick={() => void handleCheckImageStatus(STYLE_REF_ID, styleAsset, styleSaveMeta)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Check status</span>
                      </button>
                    )}
                    <CopyButton text={stylePrompt} label="Copy prompt" />
                    <CopyButton
                      text={buildImageJsonPayload(presets, stylePrompt)}
                      label="Copy Image JSON"
                    />
                  </div>
                </div>
                <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap">
                  {stylePrompt}
                </pre>
              </div>

              {renderSideAssetPanel(
                STYLE_REF_ID,
                styleAsset,
                isGeneratingStyle,
                'Master Style Anchor Frame (STYLE_REF)',
                styleSaveMeta,
                'Auto-linked as style anchor across Characters, Locations & Props, and Scene Prompts.'
              )}
            </div>
          </div>
        );
      })()}

      <MediaPreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />
    </div>
  );
}

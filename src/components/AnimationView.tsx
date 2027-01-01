import {
  ArrowRight,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  HardDrive,
  Maximize2,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type {
  AnimationPlanData,
  ChannelConfig,
  Episode,
  GeneratedAssetItem,
  ImagePromptItem,
  MotionClipItem,
} from '../types/studio';
import { downloadTextFile } from '../lib/exporter';
import {
  buildVideoJsonPayload,
  resolveModelPresets,
  VIDEO_MODEL_LABELS,
} from '../lib/modelPayloads';
import {
  archiveKieAsset,
  pollKieStatus,
  runKieJobWithPolling,
  startKieVideo,
} from '../lib/kieClient';
import {
  buildAnimationClipFilename,
  getEpisodeFolder,
  resolveSceneImageFilename,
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

interface AnimationViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  kieConfigured: boolean | null;
  onRunAnimationPlan: (targetPercent: number) => void;
  onUpdateAnimationPlan: (next: AnimationPlanData) => void;
  onUpdateAsset: (
    episodeId: string,
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    asset: GeneratedAssetItem
  ) => void;
  onNotify?: (msg: string) => void;
  onGoStage04: () => void;
}

type AnimationTab = 'all' | '4' | '6' | '8' | 'by_scene';

const PERCENT_OPTIONS = [25, 30, 35, 40, 50];
const VEO_DURATIONS = [4, 6, 8] as const;
const VEO_UNIT_PRICE_USD = 0.175;
const INFOGRAPHIC_FORMS = new Set(['diagram', 'comparison', 'evidence_recreation']);

function snapVeoDuration(sec: number): 4 | 6 | 8 {
  if (sec <= 5) return 4;
  if (sec <= 7) return 6;
  return 8;
}

export function AnimationView({
  episode,
  config,
  isBusy,
  kieConfigured,
  onRunAnimationPlan,
  onUpdateAnimationPlan,
  onUpdateAsset,
  onNotify,
  onGoStage04,
}: AnimationViewProps) {
  const data = episode.animationPlan;
  const presets = resolveModelPresets(config);
  const activeVideoLabel = VIDEO_MODEL_LABELS[presets.video.activeModel];
  const [targetPercent, setTargetPercent] = useState<number>(data?.targetPercent || 30);
  const [activeTab, setActiveTab] = useState<AnimationTab>('all');
  const [expandedImagePrompts, setExpandedImagePrompts] = useState<Record<string, boolean>>({});
  const [inFlight, setInFlight] = useState<Record<string, boolean>>({});
  const [activeBatch, setActiveBatch] = useState<{ current: number; total: number } | null>(null);
  const cancelBatchRef = useRef(false);
  const [imageUrlOverrides, setImageUrlOverrides] = useState<Record<string, string>>({});
  const [showCustomUrlInput, setShowCustomUrlInput] = useState<Record<string, boolean>>({});
  const [previewItem, setPreviewItem] = useState<PreviewMediaItem | null>(null);

  const imageAssets = episode.generatedAssets?.images || {};
  const videoAssets = episode.generatedAssets?.videos || {};
  const episodeFolder = getEpisodeFolder(episode.episodeNumber);
  const imageExt = sanitizeExt(presets.image.output_format, 'png');
  const sceneOrderMap = useMemo(() => resolveSceneOrderMap(episode), [episode]);

  const getVideoSaveMeta = (
    clip: Pick<MotionClipItem, 'imageId' | 'shotTitle'> & { snappedDuration: 4 | 6 | 8 }
  ): AssetSaveMeta => ({
    episodeFolder,
    subFolder: '03b_Animation_Clips',
    fileName: buildAnimationClipFilename(
      sceneOrderMap.get(clip.imageId) || 1,
      clip.imageId,
      clip.shotTitle,
      clip.snappedDuration
    ),
  });

  const handleAnimateClip = async (
    clip: MotionClipItem & { snappedDuration: 4 | 6 | 8 },
    effectiveImageUrl: string
  ): Promise<boolean> => {
    const epId = episode.id;
    const validUrls = isSafeHttpUrl(effectiveImageUrl) ? [effectiveImageUrl.trim()] : [];
    const saveMeta = getVideoSaveMeta(clip);
    setInFlight((prev) => ({ ...prev, [clip.imageId]: true }));
    try {
      const result = await runKieJobWithPolling(
        () => startKieVideo(presets, clip.klingPrompt, clip.snappedDuration, validUrls),
        (asset) => onUpdateAsset(epId, 'videos', clip.imageId, asset),
        { maxAttempts: 120, intervalMs: 4500, saveMeta }
      );
      if (result.status === 'success') {
        onNotify?.(
          result.localPath
            ? `${saveMeta.fileName} saved to backend`
            : `${clip.imageId} animated via ${result.model}`
        );
        return true;
      } else if (result.status === 'fail') {
        onNotify?.(`${clip.imageId}: ${result.error || 'Animation failed'}`);
        return false;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start video job.';
      onUpdateAsset(epId, 'videos', clip.imageId, {
        taskId: '',
        provider: presets.video.activeModel === 'veo-3.1-lite' ? 'veo' : 'jobs',
        status: 'fail',
        fileName: saveMeta.fileName,
        error: msg,
        model: presets.video.activeModel,
        updatedAt: new Date().toISOString(),
      });
      return false;
    } finally {
      setInFlight((prev) => ({ ...prev, [clip.imageId]: false }));
    }
  };

  const runAnimateBatch = async (
    clipsToRun: Array<MotionClipItem & { snappedDuration: 4 | 6 | 8 }>
  ) => {
    if (activeBatch || clipsToRun.length === 0) return;
    cancelBatchRef.current = false;
    let succeeded = 0;
    let completed = 0;
    try {
      for (let i = 0; i < clipsToRun.length; i++) {
        if (cancelBatchRef.current) {
          onNotify?.(`Animation batch stopped (${succeeded}/${completed} succeeded).`);
          return;
        }
        const clip = clipsToRun[i];
        setActiveBatch({ current: i + 1, total: clipsToRun.length });
        const defaultUrl = imageAssets[clip.imageId]?.url || '';
        const effUrl = (imageUrlOverrides[clip.imageId] ?? defaultUrl).trim();
        const ok = await handleAnimateClip(clip, effUrl);
        completed += 1;
        if (ok) succeeded += 1;
      }
      onNotify?.(`Animation batch complete: ${succeeded}/${clipsToRun.length} clips animated.`);
    } finally {
      cancelBatchRef.current = false;
      setActiveBatch(null);
    }
  };

  const stopAnimateBatch = () => {
    cancelBatchRef.current = true;
    onNotify?.('Stopping animation batch after current clip completes...');
  };

  const handleCheckVideoStatus = async (
    imageId: string,
    existing: GeneratedAssetItem,
    saveMeta: AssetSaveMeta
  ) => {
    if (!existing.taskId) return;
    const epId = episode.id;
    setInFlight((prev) => ({ ...prev, [imageId]: true }));
    try {
      const polled = await pollKieStatus(existing.taskId, existing.provider, saveMeta);
      onUpdateAsset(epId, 'videos', imageId, {
        ...existing,
        status: polled.status,
        url: polled.url || existing.url,
        localPath: polled.localPath || existing.localPath,
        fileName: polled.fileName || saveMeta.fileName || existing.fileName,
        error: polled.status === 'fail' ? polled.error || 'Task failed on Kie.ai.' : undefined,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not check status.');
    } finally {
      setInFlight((prev) => ({ ...prev, [imageId]: false }));
    }
  };

  const handleSaveVideoToServer = async (
    imageId: string,
    existing: GeneratedAssetItem,
    saveMeta: AssetSaveMeta
  ) => {
    if (!existing.url || !isSafeHttpUrl(existing.url)) return;
    setInFlight((prev) => ({ ...prev, [imageId]: true }));
    try {
      const archived = await archiveKieAsset(existing.url, saveMeta);
      onUpdateAsset(episode.id, 'videos', imageId, {
        ...existing,
        localPath: archived.localPath,
        fileName: archived.fileName,
        updatedAt: new Date().toISOString(),
      });
      onNotify?.(`Saved ${archived.fileName} to backend disk.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save video on backend.');
    } finally {
      setInFlight((prev) => ({ ...prev, [imageId]: false }));
    }
  };

  const mainPrompts = useMemo(
    () => (episode.stage03?.imagePrompts ?? []).filter((p) => !p.isReferenceOnly),
    [episode.stage03]
  );

  const promptById = useMemo(() => {
    const map = new Map<string, ImagePromptItem>();
    for (const p of mainPrompts) map.set(p.imageId, p);
    return map;
  }, [mainPrompts]);

  const estimatedCount =
    mainPrompts.length > 0
      ? Math.max(1, Math.round((mainPrompts.length * targetPercent) / 100))
      : 0;

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-4">
        <div className="text-xs font-mono text-slate-500">
          Stage 03b · Google Veo 3.1 Lite Animation Plan
        </div>
        <h2 className="text-lg font-semibold text-slate-900">
          Let AI pick the best ~{targetPercent}% images &amp; exact 4s / 6s / 8s durations
        </h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Applies the hybrid documentary mix — <strong>Hook 60–75%</strong> animated, <strong>Middle 20–35%</strong> (turning points only), <strong>End 40–50%</strong> payoff — assigns exact <strong>4s / 6s / 8s</strong> Google Veo 3.1 Lite durations, and keeps diagrams/facts static for slow 100%→108% zoom &amp; clean overlays.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <span>Animate share</span>
            <select
              value={targetPercent}
              onChange={(e) => setTargetPercent(Number(e.target.value) || 30)}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            >
              {PERCENT_OPTIONS.map((pct) => (
                <option key={pct} value={pct}>
                  {pct}% ({mainPrompts.length > 0 ? Math.max(1, Math.round((mainPrompts.length * pct) / 100)) : 0} clips)
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={mainPrompts.length === 0 || isBusy}
            onClick={() => onRunAnimationPlan(targetPercent)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>
              {isBusy
                ? 'Selecting shots & durations...'
                : `Generate ${estimatedCount} Veo Prompts`}
            </span>
          </button>
        </div>

        {mainPrompts.length === 0 && (
          <p className="text-xs text-[#B45309]">
            Generate Stage 03 scene image prompts first so AI can pick the best shots to animate.
          </p>
        )}
      </div>
    );
  }

  const isStale =
    Boolean(episode.stage02) && data.sourceScriptVersion !== episode.stage02?.scriptVersion;

  const normalizedClips: Array<MotionClipItem & { snappedDuration: 4 | 6 | 8; resolvedSceneId: string }> =
    data.clips.map((c) => ({
      ...c,
      snappedDuration: snapVeoDuration(c.durationSec),
      resolvedSceneId: c.sceneId || promptById.get(c.imageId)?.sceneId || 'UNASSIGNED',
    }));

  const enabledClips = normalizedClips.filter((c) => c.enabled);
  const selectedIds = new Set(data.clips.map((c) => c.imageId));
  const staticCount = Math.max(0, mainPrompts.length - enabledClips.length);
  const actualPct =
    mainPrompts.length > 0 ? Math.round((enabledClips.length / mainPrompts.length) * 100) : 0;

  const count4s = enabledClips.filter((c) => c.snappedDuration === 4).length;
  const count6s = enabledClips.filter((c) => c.snappedDuration === 6).length;
  const count8s = enabledClips.filter((c) => c.snappedDuration === 8).length;
  const totalVeoSeconds = enabledClips.reduce((acc, c) => acc + c.snappedDuration, 0);
  const estCostUsd = (enabledClips.length * VEO_UNIT_PRICE_USD).toFixed(2);

  // Per-scene breakdown covering all Stage 02 scenes (or Stage 03 scene IDs if Stage 02 missing)
  const sceneOrder = (() => {
    const out: Array<{ sceneId: string; title: string }> = [];
    const seen = new Set<string>();
    for (const s of episode.stage02?.scenes ?? []) {
      if (!seen.has(s.sceneId)) {
        seen.add(s.sceneId);
        out.push({ sceneId: s.sceneId, title: s.title });
      }
    }
    for (const p of mainPrompts) {
      if (p.sceneId && !seen.has(p.sceneId)) {
        seen.add(p.sceneId);
        out.push({ sceneId: p.sceneId, title: p.sceneId });
      }
    }
    return out;
  })();

  const hookSceneId = sceneOrder[0]?.sceneId || '';
  const endSceneId = sceneOrder.length > 1 ? sceneOrder[sceneOrder.length - 1].sceneId : '';
  const getSection = (sceneId: string): 'hook' | 'middle' | 'end' => {
    if (hookSceneId && sceneId === hookSceneId) return 'hook';
    if (endSceneId && sceneId === endSceneId) return 'end';
    return 'middle';
  };

  const sectionTotals = { hook: 0, middle: 0, end: 0 };
  const sectionAnimated = { hook: 0, middle: 0, end: 0 };
  let infographicCount = 0;
  for (const p of mainPrompts) {
    sectionTotals[getSection(p.sceneId)] += 1;
    if (INFOGRAPHIC_FORMS.has(p.visualForm)) infographicCount += 1;
  }
  for (const c of enabledClips) {
    sectionAnimated[c.videoSection || getSection(c.resolvedSceneId)] += 1;
  }
  const infographicPct =
    mainPrompts.length > 0 ? Math.round((infographicCount / mainPrompts.length) * 100) : 0;
  const staticScenePct = Math.max(0, 100 - actualPct - infographicPct);
  const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

  const sceneSummaryRows = sceneOrder.map((sc) => {
    const allInScene = mainPrompts.filter((p) => p.sceneId === sc.sceneId);
    const animInScene = enabledClips.filter((c) => c.resolvedSceneId === sc.sceneId);
    const c4 = animInScene.filter((c) => c.snappedDuration === 4).length;
    const c6 = animInScene.filter((c) => c.snappedDuration === 6).length;
    const c8 = animInScene.filter((c) => c.snappedDuration === 8).length;
    const secSum = animInScene.reduce((acc, c) => acc + c.snappedDuration, 0);
    return {
      sceneId: sc.sceneId,
      title: sc.title,
      section: getSection(sc.sceneId),
      totalImages: allInScene.length,
      animatedClips: animInScene,
      staticImages: Math.max(0, allInScene.length - animInScene.length),
      c4,
      c6,
      c8,
      secSum,
    };
  });

  const visibleClips = normalizedClips.filter((c) => {
    if (activeTab === '4') return c.snappedDuration === 4;
    if (activeTab === '6') return c.snappedDuration === 6;
    if (activeTab === '8') return c.snappedDuration === 8;
    return true;
  });

  const toggleClip = (imageId: string) => {
    onUpdateAnimationPlan({
      ...data,
      clips: data.clips.map((c) => (c.imageId === imageId ? { ...c, enabled: !c.enabled } : c)),
    });
  };

  const updateClipDuration = (imageId: string, durationSec: 4 | 6 | 8) => {
    onUpdateAnimationPlan({
      ...data,
      clips: data.clips.map((c) => (c.imageId === imageId ? { ...c, durationSec } : c)),
    });
  };

  const toggleImagePrompt = (imageId: string) => {
    setExpandedImagePrompts((prev) => ({ ...prev, [imageId]: !prev[imageId] }));
  };

  const formatClipExport = (c: typeof normalizedClips[number]) => {
    const img = promptById.get(c.imageId);
    const imageDetails = img
      ? `Anchor: "${img.exactNarrationAnchor}"\nScene (${img.visualForm}): ${img.subjectActionEmotion}\nRefs: ${img.referenceIds.join(', ') || 'none'}\nImage Prompt (Muse):\n${img.copyReadyPrompt}\n`
      : '';
    return `=== ${c.resolvedSceneId} · ${c.imageId} · ${c.shotTitle} (${c.snappedDuration}s · ${c.priority.toUpperCase()}) ===\n${imageDetails}${c.durationReason ? `Why ${c.snappedDuration}s: ${c.durationReason}\n` : ''}Why animate: ${c.selectionReason}\nCamera: ${c.cameraMovement}\nMotion: ${c.subjectMotion}\nGoogle Veo 3.1 Lite Prompt (1080p I2V · ${c.snappedDuration}s — mute audio in DaVinci):\n${c.klingPrompt}\nNegative: ${c.negativeMotion}`;
  };

  const exportList = activeTab === '4' || activeTab === '6' || activeTab === '8'
    ? visibleClips.filter((c) => c.enabled)
    : enabledClips;

  const allVeoExportText = exportList.map(formatClipExport).join('\n\n');

  const exportLabel =
    activeTab === '4' || activeTab === '6' || activeTab === '8'
      ? `Copy ${exportList.length} (${activeTab}s) prompts`
      : `Copy ${exportList.length} prompts`;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 03b · Google Veo 3.1 Lite Image-to-Video
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Animation Plan
          </h1>
          <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 tabular-nums">
            <span className="text-[#0F766E] font-medium">
              {enabledClips.length} animated ({actualPct}%)
            </span>
            <span className="text-slate-300">·</span>
            <span>{totalVeoSeconds}s total ({count4s}×4s · {count6s}×6s · {count8s}×8s)</span>
            <span className="text-slate-300">·</span>
            <span>est. ${estCostUsd} (Veo 3.1 Lite)</span>
            <span className="text-slate-300">·</span>
            <span>{staticCount} static</span>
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
          <select
            value={targetPercent}
            onChange={(e) => setTargetPercent(Number(e.target.value) || 25)}
            aria-label="Target animation percentage"
            className="px-2.5 py-2 text-xs font-mono border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
          >
            {PERCENT_OPTIONS.map((pct) => (
              <option key={pct} value={pct}>
                Target {pct}%
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={isBusy || mainPrompts.length === 0}
            onClick={() => onRunAnimationPlan(targetPercent)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>{isBusy ? 'Regenerating...' : 'Regenerate Plan'}</span>
          </button>
          <button
            type="button"
            onClick={onGoStage04}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <span>Audio & DaVinci</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Strategy Summary + Batch Copy/Export */}
      <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-slate-900">
            Hybrid Split · Animated {actualPct}% (target 25–40%) · Static Zoom/Pan {staticScenePct}% (target 50–65%) · Data/Graphic {infographicPct}% (target 10–15%)
          </div>
          <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
            {data.strategySummary}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <CopyButton text={allVeoExportText} label={exportLabel} />
          <button
            type="button"
            disabled={exportList.length === 0}
            onClick={() =>
              downloadTextFile(
                `EP${String(episode.episodeNumber).padStart(2, '0')}_Veo_Animation_${activeTab === '4' || activeTab === '6' || activeTab === '8' ? `${activeTab}s_` : ''}Prompts.txt`,
                allVeoExportText,
                'text/plain;charset=utf-8'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.txt</span>
          </button>
        </div>
      </div>

      {/* Hook / Middle / End Section Targets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            label: 'Hook (Start · ~30–60s)',
            target: '60–75% animated',
            done: sectionAnimated.hook,
            total: sectionTotals.hook,
            note: 'Stop scroll & signal quality immediately',
          },
          {
            label: 'Middle (Body · story & numbers)',
            target: '20–35% animated',
            done: sectionAnimated.middle,
            total: sectionTotals.middle,
            note: 'Turning points animated; facts static zoom',
          },
          {
            label: 'End (Payoff & CTA · ~45–90s)',
            target: '40–50% animated',
            done: sectionAnimated.end,
            total: sectionTotals.end,
            note: 'Re-engage for takeaway & closing line',
          },
        ].map((box) => (
          <div key={box.label} className="bg-white border border-slate-200 rounded-md p-4 space-y-1 text-xs">
            <div className="font-semibold text-slate-900">{box.label}</div>
            <div className="font-mono text-sm font-bold text-[#1D4ED8] tabular-nums">
              {box.done} / {box.total} ({pctOf(box.done, box.total)}%)
            </div>
            <div className="text-[11px] text-slate-500">
              Target: <span className="font-medium text-slate-700">{box.target}</span> · {box.note}
            </div>
          </div>
        ))}
      </div>

      {/* Duration & Scene Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(
          [
            ['all', `All Clips (${data.clips.length})`],
            ['4', `4s (${normalizedClips.filter((c) => c.snappedDuration === 4).length})`],
            ['6', `6s (${normalizedClips.filter((c) => c.snappedDuration === 6).length})`],
            ['8', `8s (${normalizedClips.filter((c) => c.snappedDuration === 8).length})`],
            ['by_scene', `By Scene (${sceneSummaryRows.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
              activeTab === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'by_scene' ? (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">
              Scene-Wise Google Veo Duration Breakdown (4s / 6s / 8s)
            </span>
            <span className="text-slate-500 tabular-nums">
              Total: {enabledClips.length} animated clips · {totalVeoSeconds}s
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-4">Scene</th>
                  <th className="py-2.5 px-3">Animated Clips &amp; Durations</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">4s</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">6s</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">8s</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Sec</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Static (DaVinci)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {sceneSummaryRows.map((row) => (
                  <tr key={row.sceneId} className="hover:bg-slate-50/50">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-x-1.5">
                        <span className="font-mono font-medium text-[#1D4ED8]">{row.sceneId}</span>
                        <span className="text-[10px] font-mono uppercase text-slate-400">{row.section}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 max-w-[180px] truncate">{row.title}</div>
                    </td>
                    <td className="py-3 px-3">
                      {row.animatedClips.length === 0 ? (
                        <span className="text-slate-400">None — 100% static (DaVinci zoom / graphics)</span>
                      ) : (
                        <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-slate-700">
                          {row.animatedClips.map((clip) => (
                            <span key={clip.imageId}>
                              <span className="text-[#0F766E] font-medium">{clip.imageId}</span>
                              <span className="text-slate-400">:</span> {clip.snappedDuration}s
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {row.c4 || '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {row.c6 || '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {row.c8 || '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {row.secSum > 0 ? `${row.secSum}s` : '0s'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                      {row.staticImages} / {row.totalImages}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Selected Clips (All / 4s / 6s / 8s) */
        <div className="space-y-3">
          {kieConfigured === false && (
            <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
              Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to enable live animation generation via {activeVideoLabel}.
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            {(() => {
              const batchTargets = (
                activeTab === '4' || activeTab === '6' || activeTab === '8' ? visibleClips : enabledClips
              ).filter((c) => c.enabled && videoAssets[c.imageId]?.status !== 'success');
              return (
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900">
                      {activeTab === 'all'
                        ? `Selected Animated Clips (${visibleClips.length})`
                        : `${activeTab}-Second Clips (${visibleClips.length})`}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Active preset: <span className="font-mono text-slate-700">{activeVideoLabel}</span> · Saves to{' '}
                      <span className="font-mono text-slate-700">
                        generated_assets/{episodeFolder}/03b_Animation_Clips/
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeBatch && (
                      <button
                        type="button"
                        onClick={stopAnimateBatch}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Stop Batch ({activeBatch.current}/{activeBatch.total})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(activeBatch) || batchTargets.length === 0}
                      onClick={() => void runAnimateBatch(batchTargets)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>
                        {activeBatch
                          ? `Animating ${activeBatch.current}/${activeBatch.total}...`
                          : batchTargets.length > 0
                            ? `Animate All (${batchTargets.length} missing)`
                            : 'All Enabled Clips Animated'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })()}

          {visibleClips.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No clips assigned to {activeTab}s in this plan. Switch tabs or change a clip&apos;s duration selector.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleClips.map((clip) => {
                const sourceImg = promptById.get(clip.imageId);
                const showImgPrompt = Boolean(expandedImagePrompts[clip.imageId]);
                const imgAsset = imageAssets[clip.imageId];
                const defaultImgUrl = imgAsset?.url || '';
                const imgDisplaySrc = imgAsset?.localPath || imgAsset?.url || '';
                const effectiveImgUrl = (imageUrlOverrides[clip.imageId] ?? defaultImgUrl).trim();
                const videoAsset = videoAssets[clip.imageId];
                const isGenerating = Boolean(inFlight[clip.imageId]);
                const canonicalImageFile = resolveSceneImageFilename(
                  episode,
                  clip.imageId,
                  clip.shotTitle,
                  imageExt
                );
                const videoSaveMeta = getVideoSaveMeta(clip);
                const videoDisplaySrc = videoAsset?.localPath || videoAsset?.url || '';
                const videoDownloadHref =
                  videoAsset?.localPath && videoAsset.localPath.startsWith('/api/assets/')
                    ? `${videoAsset.localPath}?download=1`
                    : videoAsset?.url;

                return (
                  <div
                    key={clip.imageId}
                    className={`p-5 space-y-3 transition-opacity ${clip.enabled ? '' : 'opacity-50'}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs">
                          <span className="font-mono text-[10px] uppercase text-slate-400">
                            {clip.videoSection || getSection(clip.resolvedSceneId)}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono font-medium text-slate-500">
                            {clip.resolvedSceneId}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono font-semibold text-[#1D4ED8]">
                            {clip.imageId}
                          </span>
                          {sourceImg && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono text-slate-500">
                                {sourceImg.visualForm}
                              </span>
                            </>
                          )}
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-slate-900">{clip.shotTitle}</span>
                          <span className="text-slate-300">·</span>
                          <span
                            className={`font-mono text-[11px] font-medium ${
                              clip.priority === 'must' ? 'text-[#0F766E]' : 'text-[#B45309]'
                            }`}
                          >
                            {clip.priority.toUpperCase()}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>Image: {canonicalImageFile}</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-[#0F766E] font-semibold">
                            Clip path: generated_assets/{videoSaveMeta.episodeFolder}/{videoSaveMeta.subFolder}/{videoAsset?.fileName || videoSaveMeta.fileName}
                          </span>
                          {sourceImg && sourceImg.referenceIds.length > 0 && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span>Refs: {sourceImg.referenceIds.join(', ')}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          value={clip.snappedDuration}
                          onChange={(e) =>
                            updateClipDuration(
                              clip.imageId,
                              Number(e.target.value) as 4 | 6 | 8
                            )
                          }
                          aria-label={`Duration for ${clip.imageId}`}
                          className="px-2 py-1 text-[11px] font-mono font-semibold border border-slate-200 rounded bg-white text-slate-900 focus:border-[#1D4ED8]"
                        >
                          {VEO_DURATIONS.map((sec) => (
                            <option key={sec} value={sec}>
                              {sec}s
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => toggleClip(clip.imageId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          {clip.enabled ? (
                            <CheckSquare className="w-3 h-3" />
                          ) : (
                            <Square className="w-3 h-3" />
                          )}
                          <span>{clip.enabled ? 'Included' : 'Skipped'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isGenerating || Boolean(activeBatch)}
                          onClick={() => void handleAnimateClip(clip, effectiveImgUrl)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          {isGenerating ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <Film className="w-3 h-3" />
                          )}
                          <span>{isGenerating ? 'Animating...' : videoAsset?.status === 'success' ? 'Re-animate' : 'Animate'}</span>
                        </button>
                        {videoAsset?.status === 'pending' && videoAsset.taskId && !isGenerating && (
                          <button
                            type="button"
                            onClick={() => void handleCheckVideoStatus(clip.imageId, videoAsset, videoSaveMeta)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Check status</span>
                          </button>
                        )}
                        {sourceImg && (
                          <CopyButton text={sourceImg.copyReadyPrompt} label="Copy image prompt" />
                        )}
                        <CopyButton text={clip.klingPrompt} label="Copy prompt" />
                        <CopyButton
                          text={buildVideoJsonPayload(
                            presets,
                            clip.klingPrompt,
                            clip.snappedDuration,
                            effectiveImgUrl || canonicalImageFile
                          )}
                          label="Copy JSON"
                        />
                      </div>
                    </div>

                    {/* Start-Frame Image (Backend-saved from Stage 03) */}
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded flex flex-col gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {imgAsset?.status === 'success' && isSafeMediaSrc(imgDisplaySrc) ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewItem({
                                  kind: 'image',
                                  src: imgDisplaySrc,
                                  remoteUrl: isSafeHttpUrl(imgAsset.url) ? imgAsset.url : undefined,
                                  title: `${clip.imageId} — ${clip.shotTitle}`,
                                  fileName: imgAsset.fileName || canonicalImageFile,
                                  storagePath: `generated_assets/${episodeFolder}/03_Scene_Images/${imgAsset.fileName || canonicalImageFile}`,
                                  subtitle: 'Start frame from Stage 03',
                                  savedOnServer: Boolean(imgAsset.localPath),
                                })
                              }
                              className="shrink-0 group relative w-24 aspect-video rounded border border-slate-200 bg-slate-100 overflow-hidden cursor-pointer"
                              title="Click to enlarge start frame"
                            >
                              <img
                                src={imgDisplaySrc}
                                alt={clip.shotTitle}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            </button>
                          ) : (
                            <div className="shrink-0 w-24 aspect-video rounded border border-dashed border-slate-300 bg-white flex items-center justify-center text-[10px] font-mono text-slate-400">
                              {clip.imageId}
                            </div>
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-medium text-slate-700 break-all">
                              Start frame:{' '}
                              <span className="font-mono text-slate-900">
                                generated_assets/{episodeFolder}/03_Scene_Images/{imgAsset?.fileName || canonicalImageFile}
                              </span>
                            </div>
                            {imgAsset?.status === 'success' ? (
                              <div className="text-[10px] text-[#0F766E] font-medium inline-flex items-center gap-1">
                                <HardDrive className="w-3 h-3" />
                                <span>
                                  {imgAsset.localPath
                                    ? 'Saved on backend & ready to animate'
                                    : 'Stage 03 image ready to animate'}
                                </span>
                              </div>
                            ) : (
                              <div className="text-[10px] text-slate-500">
                                Generate this image in Stage 03 first (auto-links here automatically).
                              </div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setShowCustomUrlInput((prev) => ({
                              ...prev,
                              [clip.imageId]: !prev[clip.imageId],
                            }))
                          }
                          className="text-[10px] text-slate-500 hover:text-slate-800 underline cursor-pointer shrink-0"
                        >
                          {showCustomUrlInput[clip.imageId] ? 'Hide custom override' : 'Custom URL override'}
                        </button>
                      </div>
                      {showCustomUrlInput[clip.imageId] && (
                        <input
                          type="url"
                          value={imageUrlOverrides[clip.imageId] ?? ''}
                          onChange={(e) =>
                            setImageUrlOverrides((prev) => ({
                              ...prev,
                              [clip.imageId]: e.target.value,
                            }))
                          }
                          placeholder="Optional external image override (https://...)"
                          className="w-full px-2.5 py-1 font-mono text-[11px] border border-slate-200 rounded bg-white focus:border-[#1D4ED8]"
                        />
                      )}
                    </div>

                    {/* Which Stage 03 image is this? */}
                    {sourceImg ? (
                      <div className="p-3 bg-slate-50/70 border border-slate-200 rounded space-y-1.5 text-xs">
                        <div className="text-slate-800">
                          <span className="font-medium text-slate-500">Exact narration line:</span>{' '}
                          “{sourceImg.exactNarrationAnchor}”
                        </div>
                        <div className="text-[11px] text-slate-700 leading-relaxed">
                          <span className="font-medium text-slate-500">What&apos;s in this image:</span>{' '}
                          {sourceImg.subjectActionEmotion}
                          {sourceImg.settingContext ? ` — ${sourceImg.settingContext}` : ''}
                        </div>
                        {sourceImg.referenceFilePaths && sourceImg.referenceFilePaths.length > 0 && (
                          <div className="text-[11px] text-slate-500">
                            <span className="font-medium">Ref files:</span>{' '}
                            <span className="font-mono">{sourceImg.referenceFilePaths.join(', ')}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleImagePrompt(clip.imageId)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline pt-0.5 cursor-pointer"
                        >
                          {showImgPrompt ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                          <span>
                            {showImgPrompt
                              ? 'Hide Stage 03 image prompt'
                              : 'View Stage 03 image prompt (Muse 2.0)'}
                          </span>
                        </button>
                        {showImgPrompt && (
                          <pre className="mt-1.5 p-2.5 bg-white border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                            {sourceImg.copyReadyPrompt}
                          </pre>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#B45309]">
                        Matching Stage 03 prompt not found for {clip.imageId} — Stage 03 may have been regenerated. Re-run Animation Plan to refresh.
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] text-slate-600">
                      <div>
                        <span className="font-medium text-slate-500">Why {clip.snappedDuration}s:</span>{' '}
                        {clip.durationReason || 'Matched to shot pacing & beat length.'}
                      </div>
                      <div>
                        <span className="font-medium text-slate-500">Why animate:</span>{' '}
                        {clip.selectionReason}
                      </div>
                      <div>
                        <span className="font-medium text-slate-500">Camera:</span>{' '}
                        {clip.cameraMovement}
                      </div>
                      <div>
                        <span className="font-medium text-slate-500">Movement:</span>{' '}
                        {clip.subjectMotion}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        Google Veo 3.1 Lite Image-to-Video prompt ({clip.snappedDuration}s · 1080p · mute clip audio in DaVinci)
                      </div>
                      <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                        {clip.klingPrompt}
                      </pre>
                    </div>

                    {clip.negativeMotion && (
                      <div className="text-[11px] text-slate-500">
                        <span className="font-medium">Avoid / negative:</span> {clip.negativeMotion}
                      </div>
                    )}

                    {videoAsset && (
                      <div className="pt-1">
                        {videoAsset.status === 'pending' && (
                          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                            <RefreshCw className={`w-3 h-3 text-[#1D4ED8] ${isGenerating ? 'animate-spin' : ''}`} />
                            <span>
                              Animating on <span className="font-mono">{videoAsset.model}</span>
                              {videoAsset.taskId ? ` (Task ${videoAsset.taskId})` : ''}…
                            </span>
                            {videoAsset.error && <span className="text-[#B45309]">{videoAsset.error}</span>}
                          </div>
                        )}
                        {videoAsset.status === 'fail' && (
                          <div className="px-3 py-2 bg-[#FEF2F2] border border-[#FECACA] rounded text-[11px] text-[#991B1B]">
                            {videoAsset.error || 'Video animation failed on Kie.ai.'}
                          </div>
                        )}
                        {videoAsset.status === 'success' && isSafeMediaSrc(videoDisplaySrc) && (
                          <div className="p-3 bg-slate-50 border border-slate-200 rounded flex flex-col sm:flex-row gap-3 items-start">
                            <video
                              src={videoDisplaySrc}
                              controls
                              playsInline
                              className="w-full sm:w-72 aspect-video rounded border border-slate-200 bg-black"
                            />
                            <div className="space-y-2 text-[11px] min-w-0">
                              <div className="font-mono font-semibold text-slate-900">
                                {videoAsset.fileName || videoSaveMeta.fileName}
                              </div>
                              <div className="text-[10px] text-slate-500 break-all">
                                <span>{videoAsset.localPath ? 'Saved in:' : 'Target path:'}</span>{' '}
                                <span className="font-mono text-slate-800">
                                  generated_assets/{videoSaveMeta.episodeFolder}/{videoSaveMeta.subFolder}/{videoAsset.fileName || videoSaveMeta.fileName}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 text-slate-500">
                                <span>Generated via <span className="font-mono">{videoAsset.model}</span></span>
                                {videoAsset.localPath ? (
                                  <span className="inline-flex items-center gap-1 text-[#0F766E] font-medium">
                                    <HardDrive className="w-3 h-3" />
                                    <span>Saved on backend</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isGenerating}
                                    onClick={() => void handleSaveVideoToServer(clip.imageId, videoAsset, videoSaveMeta)}
                                    className="inline-flex items-center gap-1 text-[#B45309] hover:underline font-medium cursor-pointer"
                                  >
                                    <HardDrive className="w-3 h-3" />
                                    <span>Save to backend</span>
                                  </button>
                                )}
                              </div>
                              <div className="text-slate-500">
                                Mute clip audio in DaVinci. Auto-linked to Placement Sheet.
                              </div>
                              {isSafeHttpUrl(videoAsset.url) ? (
                                <div className="flex items-center justify-between gap-2 text-[10px] bg-white border border-slate-200/80 rounded px-2 py-1">
                                  <span className="text-slate-600 truncate" title={videoAsset.url}>
                                    URL logged in <span className="font-mono">{videoSaveMeta.episodeFolder}/asset_urls.json</span>
                                  </span>
                                  <CopyButton text={videoAsset.url!} label="Copy URL" />
                                </div>
                              ) : videoAsset.localPath ? (
                                <div className="text-[10px] text-slate-500 bg-white border border-slate-200/80 rounded px-2 py-1">
                                  Remote URL expired/removed · Local clip active
                                </div>
                              ) : null}
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewItem({
                                      kind: 'video',
                                      src: videoDisplaySrc,
                                      remoteUrl: isSafeHttpUrl(videoAsset.url) ? videoAsset.url : undefined,
                                      title: `${clip.imageId} — ${clip.shotTitle}`,
                                      fileName: videoAsset.fileName || videoSaveMeta.fileName,
                                      storagePath: `generated_assets/${videoSaveMeta.episodeFolder}/${videoSaveMeta.subFolder}/${videoAsset.fileName || videoSaveMeta.fileName}`,
                                      subtitle: `${clip.snappedDuration}s clip · ${videoAsset.model}`,
                                      savedOnServer: Boolean(videoAsset.localPath),
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                                >
                                  <Maximize2 className="w-3 h-3" />
                                  <span>Enlarge</span>
                                </button>
                                {videoDownloadHref && (
                                  <a
                                    href={videoDownloadHref}
                                    download={videoAsset.fileName || videoSaveMeta.fileName}
                                    target={videoDownloadHref.startsWith('/api/') ? undefined : '_blank'}
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 font-medium"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>Download</span>
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </div>
      )}

      {/* Remaining Static Shots Info */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2 text-xs">
        <div className="font-semibold text-slate-900">
          Remaining Static Images ({mainPrompts.filter((p) => !selectedIds.has(p.imageId)).length} — DaVinci Dynamic Zoom)
        </div>
        <p className="text-slate-600 leading-relaxed">
          Keep these images static with slow <strong>100% → 108% zoom-in over ~6 seconds</strong> (or subtle pan) in DaVinci Resolve paired with clean overlays and subtle SFX — sharper for numbers/facts and saves animation budget.
        </p>
        <div className="text-[11px] font-mono text-slate-500 leading-relaxed">
          {mainPrompts
            .filter((p) => !selectedIds.has(p.imageId))
            .map((p) => p.imageId)
            .join(', ') || 'None'}
        </div>
      </div>

      <MediaPreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />
    </div>
  );
}

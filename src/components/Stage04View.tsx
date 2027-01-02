import {
  ArrowRight,
  Download,
  HardDrive,
  Maximize2,
  Play,
  RefreshCw,
  Volume2,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  ChannelConfig,
  Episode,
  GeneratedAssetItem,
  Stage04Data,
} from '../types/studio';
import { deriveSceneMusicPlan, deriveSceneTtsScripts, formatDuration } from '../lib/engines';
import { downloadTextFile } from '../lib/exporter';
import { buildTtsJsonPayload, resolveModelPresets } from '../lib/modelPayloads';
import {
  archiveKieAsset,
  pollKieStatus,
  runKieJobWithPolling,
  startKieTts,
} from '../lib/kieClient';
import {
  buildAnimationClipFilename,
  buildSceneImageFilename,
  getEpisodeFolder,
  sanitizeExt,
  type AssetSaveMeta,
} from '../lib/assetNaming';
import { CopyButton } from './CopyButton';
import { MediaPreviewModal, type PreviewMediaItem } from './MediaPreviewModal';

const isSafeHttpUrl = (url?: string): boolean =>
  Boolean(url && /^https?:\/\//i.test(url.trim()));

const isSafeMediaSrc = (src?: string): boolean =>
  Boolean(src && (/^https?:\/\//i.test(src.trim()) || src.trim().startsWith('/api/assets/')));

interface Stage04ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  kieConfigured: boolean | null;
  onRunStage04: () => void;
  onRunMusicPlan: () => void;
  onUpdateStage04: (next: Stage04Data) => void;
  onUpdateAsset: (
    episodeId: string,
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    asset: GeneratedAssetItem
  ) => void;
  onNotify?: (msg: string) => void;
  onGoStage05: () => void;
}

export function Stage04View({
  episode,
  config,
  isBusy,
  kieConfigured,
  onRunStage04,
  onRunMusicPlan,
  onUpdateStage04,
  onUpdateAsset,
  onNotify,
  onGoStage05,
}: Stage04ViewProps) {
  const [tab, setTab] = useState<'placement' | 'tts' | 'music' | 'davinci' | 'overlays'>('placement');
  const [ttsViewMode, setTtsViewMode] = useState<'elevenlabs_v4' | 'clean'>(
    config.ttsEngine === 'elevenlabs' ? 'elevenlabs_v4' : 'clean'
  );
  const [inFlightAudio, setInFlightAudio] = useState<Record<string, boolean>>({});
  const [activeAudioBatch, setActiveAudioBatch] = useState<{ current: number; total: number } | null>(null);
  const cancelAudioBatchRef = useRef(false);
  const [previewItem, setPreviewItem] = useState<PreviewMediaItem | null>(null);
  const data = episode.stage04;
  const presets = resolveModelPresets(config);
  const audioAssets = episode.generatedAssets?.audio || {};
  const ttsFiles = deriveSceneTtsScripts(episode.stage02, config);
  const episodeFolder = getEpisodeFolder(episode.episodeNumber);
  const imageExt = sanitizeExt(presets.image.output_format, 'png');

  const getAudioSaveMeta = (audioFilename: string): AssetSaveMeta => ({
    episodeFolder,
    subFolder: '04_Voiceover_Audio',
    fileName: audioFilename,
  });

  const handleGenerateAudio = async (
    sceneId: string,
    text: string,
    audioFilename: string
  ): Promise<boolean> => {
    const epId = episode.id;
    const saveMeta = getAudioSaveMeta(audioFilename);
    setInFlightAudio((prev) => ({ ...prev, [sceneId]: true }));
    try {
      const result = await runKieJobWithPolling(
        () => startKieTts(presets, text),
        (asset) => onUpdateAsset(epId, 'audio', sceneId, asset),
        { saveMeta }
      );
      if (result.status === 'success') {
        onNotify?.(
          result.localPath
            ? `${audioFilename} saved to backend`
            : `${sceneId} audio generated on ElevenLabs V4`
        );
        return true;
      } else if (result.status === 'fail') {
        onNotify?.(`${sceneId}: ${result.error || 'Audio generation failed'}`);
        return false;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start TTS job.';
      onUpdateAsset(epId, 'audio', sceneId, {
        taskId: '',
        provider: 'jobs',
        status: 'fail',
        fileName: audioFilename,
        error: msg,
        model: 'elevenlabs/text-to-speech-v4',
        updatedAt: new Date().toISOString(),
      });
      return false;
    } finally {
      setInFlightAudio((prev) => ({ ...prev, [sceneId]: false }));
    }
  };

  const runAudioBatch = async (
    items: Array<{ sceneId: string; text: string; audioFilename: string }>
  ) => {
    if (activeAudioBatch || items.length === 0) return;
    cancelAudioBatchRef.current = false;
    let succeeded = 0;
    let completed = 0;
    try {
      for (let i = 0; i < items.length; i++) {
        if (cancelAudioBatchRef.current) {
          onNotify?.(`Voiceover batch stopped (${succeeded}/${completed} succeeded).`);
          return;
        }
        const item = items[i];
        setActiveAudioBatch({ current: i + 1, total: items.length });
        const ok = await handleGenerateAudio(item.sceneId, item.text, item.audioFilename);
        completed += 1;
        if (ok) succeeded += 1;
      }
      onNotify?.(`Voiceover batch complete: ${succeeded}/${items.length} generated.`);
    } finally {
      cancelAudioBatchRef.current = false;
      setActiveAudioBatch(null);
    }
  };

  const stopAudioBatch = () => {
    cancelAudioBatchRef.current = true;
    onNotify?.('Stopping voiceover batch after current scene completes...');
  };

  const handleCheckAudioStatus = async (
    sceneId: string,
    existing: GeneratedAssetItem,
    audioFilename: string
  ) => {
    if (!existing.taskId) return;
    const epId = episode.id;
    const saveMeta = getAudioSaveMeta(audioFilename);
    setInFlightAudio((prev) => ({ ...prev, [sceneId]: true }));
    try {
      const polled = await pollKieStatus(existing.taskId, existing.provider, saveMeta);
      onUpdateAsset(epId, 'audio', sceneId, {
        ...existing,
        status: polled.status,
        url: polled.url || existing.url,
        localPath: polled.localPath || existing.localPath,
        fileName: polled.fileName || audioFilename || existing.fileName,
        error: polled.status === 'fail' ? polled.error || 'Task failed on Kie.ai.' : undefined,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not check status.');
    } finally {
      setInFlightAudio((prev) => ({ ...prev, [sceneId]: false }));
    }
  };

  const handleSaveAssetToServer = async (
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    existing: GeneratedAssetItem,
    saveMeta: AssetSaveMeta
  ) => {
    if (!existing.url || !isSafeHttpUrl(existing.url)) return;
    try {
      const archived = await archiveKieAsset(existing.url, saveMeta);
      onUpdateAsset(episode.id, kind, itemId, {
        ...existing,
        localPath: archived.localPath,
        fileName: archived.fileName,
        updatedAt: new Date().toISOString(),
      });
      onNotify?.(`Saved ${archived.fileName} to backend disk.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save asset on backend.');
    }
  };
  const aiMusicPlan = episode.musicPlan;
  const musicPlan = aiMusicPlan?.cues?.length ? aiMusicPlan.cues : deriveSceneMusicPlan(episode.stage02);
  const musicIsStale =
    Boolean(aiMusicPlan && episode.stage02) &&
    aiMusicPlan?.sourceScriptVersion !== episode.stage02?.scriptVersion;

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 04 · Audio, Placement & DaVinci</div>
        <h2 className="text-lg font-semibold text-slate-900">Build exact Placement Sheet & Editing Handoff</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Places every Stage 03 image ID with verbatim start/end narration anchors, builds your DaVinci Resolve spec ({config.defaultFrameRate} fps, 1080p, 48 kHz), and slices zero-drift {config.ttsEngine.toUpperCase()} (<span className="font-mono">.{config.audioFormat}</span>) scripts straight from your Master Narration.
        </p>
        <button
          type="button"
          disabled={!episode.stage03 || episode.stage03.imagePrompts.length === 0 || isBusy}
          onClick={onRunStage04}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Building timeline...' : 'Generate Production Handoff'}</span>
        </button>
        {(!episode.stage03 || episode.stage03.imagePrompts.length === 0) && (
          <p className="text-xs text-[#B45309]">Generate at least one scene of Stage 03 prompts first.</p>
        )}
      </div>
    );
  }

  const isStale = Boolean(episode.stage02) && data.sourceScriptVersion !== episode.stage02?.scriptVersion;

  const toggleRight = (idx: number) => {
    onUpdateStage04({
      ...data,
      rightsChecklist: data.rightsChecklist.map((r, i) => (i === idx ? { ...r, checked: !r.checked } : r)),
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 04 · {config.ttsEngine.toUpperCase()} (.{config.audioFormat})
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Placement Sheet, Voiceover & DaVinci
          </h1>
          <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 tabular-nums">
            <span>{data.placementRows.length} placed visuals</span>
            <span className="text-slate-300">·</span>
            <span>{ttsFiles.length} zero-drift TTS scripts</span>
            <span className="text-slate-300">·</span>
            <span>{data.overlays.length} overlays</span>
            {isStale && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-[#B45309] font-semibold">Stale vs {episode.stage02?.scriptVersion}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunStage04}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Re-run Stage 04</span>
          </button>
          <button
            type="button"
            onClick={onGoStage05}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <span>Publishing Pack</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(
          [
            ['placement', `Placement Sheet (${data.placementRows.length})`],
            ['tts', `Voiceover Scripts (${ttsFiles.length})`],
            ['music', `Music & Auto-dB (${musicPlan.filter((m) => m.useMusic !== 'OFF').length})`],
            ['davinci', 'DaVinci Setup'],
            ['overlays', `Overlays & Rights (${data.overlays.length})`],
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

      {tab === 'placement' && (() => {
        const promptMap = new Map(
          (episode.stage03?.imagePrompts || []).map((p) => [p.imageId, p])
        );
        const animMap = new Map(
          (episode.animationPlan?.clips || [])
            .filter((c) => c.enabled)
            .map((c) => [c.imageId, c])
        );
        const imageMap = episode.generatedAssets?.images || {};
        const videoMap = episode.generatedAssets?.videos || {};
        const audioMap = episode.generatedAssets?.audio || {};
        const animatedPlacedCount = data.placementRows.filter((r) => animMap.has(r.imageId)).length;
        const staticPlacedCount = Math.max(0, data.placementRows.length - animatedPlacedCount);

        return (
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-semibold text-slate-900">
                  Consolidated Visual Placement Sheet (Timeline Order)
                </span>
                <span className="ml-2 text-slate-500 tabular-nums">
                  · {animatedPlacedCount} Video (Stage 03b) · {staticPlacedCount} Static (Zoom 100%→108%)
                </span>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Media folder root:{' '}
                  <span className="font-mono text-slate-700">
                    generated_assets/{episodeFolder}/ → 03_Scene_Images/ · 03b_Animation_Clips/ · 04_Voiceover_Audio/
                  </span>
                </div>
              </div>
              <span className="text-slate-500">
                Character/Location/Style refs stay off timeline — only scene images &amp; 03b clips go in DaVinci.
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 px-3 text-right">#</th>
                    <th className="py-2.5 px-3">Visual Asset &amp; Canonical Filename</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Audio file</th>
                    <th className="py-2.5 px-3">Start anchor</th>
                    <th className="py-2.5 px-3">End anchor</th>
                    <th className="py-2.5 px-3 text-right">Sec</th>
                    <th className="py-2.5 px-3">Motion / Transition</th>
                    <th className="py-2.5 px-3">Overlay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {data.placementRows.map((row) => {
                    const prompt = promptMap.get(row.imageId);
                    const animClip = animMap.get(row.imageId);
                    const imgAsset = imageMap[row.imageId];
                    const vidAsset = videoMap[row.imageId];
                    const audAsset = audioMap[row.sceneId];
                    const imgDisplaySrc = imgAsset?.localPath || imgAsset?.url || '';
                    const vidDisplaySrc = vidAsset?.localPath || vidAsset?.url || '';
                    const audDisplaySrc = audAsset?.localPath || audAsset?.url || '';
                    const hasImg = imgAsset?.status === 'success' && isSafeMediaSrc(imgDisplaySrc);
                    const hasVid = vidAsset?.status === 'success' && isSafeMediaSrc(vidDisplaySrc);
                    const hasAud = audAsset?.status === 'success' && isSafeMediaSrc(audDisplaySrc);
                    const snappedAnimSec = animClip
                      ? animClip.durationSec <= 5
                        ? 4
                        : animClip.durationSec <= 7
                          ? 6
                          : 8
                      : null;
                    const shotTitle = prompt?.shotTitle || animClip?.shotTitle || row.imageId;
                    const canonicalImageFile =
                      imgAsset?.fileName ||
                      buildSceneImageFilename(row.order, row.imageId, shotTitle, imageExt);
                    const canonicalVideoFile = animClip && snappedAnimSec
                      ? vidAsset?.fileName ||
                        buildAnimationClipFilename(row.order, row.imageId, shotTitle, snappedAnimSec)
                      : null;
                    const imgDownloadHref =
                      imgAsset?.localPath && imgAsset.localPath.startsWith('/api/assets/')
                        ? `${imgAsset.localPath}?download=1`
                        : imgAsset?.url;
                    const vidDownloadHref =
                      vidAsset?.localPath && vidAsset.localPath.startsWith('/api/assets/')
                        ? `${vidAsset.localPath}?download=1`
                        : vidAsset?.url;
                    const audDownloadHref =
                      audAsset?.localPath && audAsset.localPath.startsWith('/api/assets/')
                        ? `${audAsset.localPath}?download=1`
                        : audAsset?.url;

                    return (
                      <tr key={`${row.order}-${row.imageId}`} className="hover:bg-slate-50/50">
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500">
                          {row.order}
                        </td>
                        <td className="py-3 px-3 min-w-[270px]">
                          <div className="flex items-start gap-2.5">
                            {hasImg ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewItem({
                                    kind: 'image',
                                    src: imgDisplaySrc,
                                    remoteUrl: isSafeHttpUrl(imgAsset.url) ? imgAsset.url : undefined,
                                    title: `#${row.order} · ${row.imageId} — ${shotTitle}`,
                                    fileName: canonicalImageFile,
                                    storagePath: `generated_assets/${episodeFolder}/03_Scene_Images/${canonicalImageFile}`,
                                    subtitle: `${row.sceneId} · ${row.provisionalDurationSec}s`,
                                    savedOnServer: Boolean(imgAsset.localPath),
                                  })
                                }
                                className="shrink-0 group relative w-20 aspect-video rounded border border-slate-200 bg-slate-100 overflow-hidden cursor-pointer"
                                title={`Click to enlarge ${canonicalImageFile}`}
                              >
                                <img
                                  src={imgDisplaySrc}
                                  alt={shotTitle}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                />
                                <span className="absolute bottom-0.5 right-0.5 p-0.5 rounded bg-slate-950/75 text-white opacity-80 group-hover:opacity-100">
                                  <Maximize2 className="w-2.5 h-2.5" />
                                </span>
                              </button>
                            ) : (
                              <div className="shrink-0 w-20 aspect-video rounded border border-dashed border-slate-200 bg-slate-50 flex items-center justify-center text-[10px] font-mono text-slate-400">
                                {row.imageId}
                              </div>
                            )}

                            <div className="min-w-0 space-y-1">
                              <div>
                                <span className="font-mono font-semibold text-[#1D4ED8] mr-1.5">
                                  {row.imageId}
                                </span>
                                {prompt?.shotTitle && (
                                  <span className="text-[11px] text-slate-700 leading-snug">
                                    {prompt.shotTitle}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                <span className="text-slate-400">Img:</span>
                                <span className="font-mono text-slate-800 font-medium break-all">
                                  03_Scene_Images/{canonicalImageFile}
                                </span>
                                <CopyButton text={canonicalImageFile} label="Copy" />
                              </div>

                              {canonicalVideoFile && (
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                  <span className="text-[#0F766E] font-medium">Vid:</span>
                                  <span className="font-mono text-[#0F766E] font-medium break-all">
                                    03b_Animation_Clips/{canonicalVideoFile}
                                  </span>
                                  <CopyButton text={canonicalVideoFile} label="Copy" />
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] pt-0.5">
                                {hasImg && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPreviewItem({
                                          kind: 'image',
                                          src: imgDisplaySrc,
                                          remoteUrl: isSafeHttpUrl(imgAsset.url) ? imgAsset.url : undefined,
                                          title: `#${row.order} · ${row.imageId} — ${shotTitle}`,
                                          fileName: canonicalImageFile,
                                          storagePath: `generated_assets/${episodeFolder}/03_Scene_Images/${canonicalImageFile}`,
                                          subtitle: `${row.sceneId} · ${row.provisionalDurationSec}s`,
                                          savedOnServer: Boolean(imgAsset.localPath),
                                        })
                                      }
                                      className="text-[#0F766E] hover:underline font-medium cursor-pointer"
                                    >
                                      View image
                                    </button>
                                    {imgDownloadHref && (
                                      <a
                                        href={imgDownloadHref}
                                        download={canonicalImageFile}
                                        target={imgDownloadHref.startsWith('/api/') ? undefined : '_blank'}
                                        rel="noopener noreferrer"
                                        className="text-slate-600 hover:underline"
                                      >
                                        DL img
                                      </a>
                                    )}
                                    {!imgAsset.localPath && isSafeHttpUrl(imgAsset.url) && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleSaveAssetToServer('images', row.imageId, imgAsset, {
                                            episodeFolder,
                                            subFolder: '03_Scene_Images',
                                            fileName: canonicalImageFile,
                                          })
                                        }
                                        className="text-[#B45309] hover:underline font-medium cursor-pointer"
                                      >
                                        Save img
                                      </button>
                                    )}
                                  </>
                                )}
                                {hasVid && canonicalVideoFile && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPreviewItem({
                                          kind: 'video',
                                          src: vidDisplaySrc,
                                          remoteUrl: isSafeHttpUrl(vidAsset.url) ? vidAsset.url : undefined,
                                          title: `#${row.order} · ${row.imageId} — ${shotTitle}`,
                                          fileName: canonicalVideoFile,
                                          storagePath: `generated_assets/${episodeFolder}/03b_Animation_Clips/${canonicalVideoFile}`,
                                          subtitle: `${snappedAnimSec}s 03b clip`,
                                          savedOnServer: Boolean(vidAsset.localPath),
                                        })
                                      }
                                      className="inline-flex items-center gap-0.5 text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                                    >
                                      <Play className="w-2.5 h-2.5" />
                                      <span>Play clip</span>
                                    </button>
                                    {vidDownloadHref && (
                                      <a
                                        href={vidDownloadHref}
                                        download={canonicalVideoFile}
                                        target={vidDownloadHref.startsWith('/api/') ? undefined : '_blank'}
                                        rel="noopener noreferrer"
                                        className="text-slate-600 hover:underline"
                                      >
                                        DL clip
                                      </a>
                                    )}
                                  </>
                                )}
                                {!hasImg && !hasVid && (
                                  <span className="text-slate-400">Pending generation</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px]">
                          {animClip ? (
                            <span className="font-semibold text-[#0F766E]">
                              VIDEO · {snappedAnimSec}s
                            </span>
                          ) : (
                            <span className="text-slate-500">STATIC</span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">
                          <div className="text-[11px]">{row.audioFilename}</div>
                          <div className="text-[10px] text-slate-400">04_Voiceover_Audio/</div>
                          {hasAud && audDownloadHref && (
                            <a
                              href={audDownloadHref}
                              download={row.audioFilename}
                              target={audDownloadHref.startsWith('/api/') ? undefined : '_blank'}
                              rel="noopener noreferrer"
                              className="text-[10px] text-[#0F766E] hover:underline font-sans font-medium"
                            >
                              {audAsset.localPath ? 'Download saved' : 'Download'}
                            </a>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-800 min-w-[160px]">“{row.startAnchor}”</td>
                        <td className="py-3 px-3 text-slate-800 min-w-[160px]">“{row.endAnchor}”</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.provisionalDurationSec}s
                        </td>
                        <td className="py-3 px-3 text-slate-600 min-w-[130px]">
                          <div>
                            {animClip ? `Use 03b ${snappedAnimSec}s clip (mute)` : row.movement}
                          </div>
                          <div className="text-[11px] text-slate-400">{row.transition}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600 min-w-[160px]">
                          <div className="font-mono text-[11px] text-slate-500">{row.overlayId}</div>
                          <div>{row.overlayContent}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {tab === 'tts' && (() => {
        const missingAudioItems = ttsFiles
          .filter((f) => audioAssets[f.sceneId]?.status !== 'success')
          .map((f) => ({
            sceneId: f.sceneId,
            text: ttsViewMode === 'elevenlabs_v4' ? f.elevenLabsV4Text : f.spokenText,
            audioFilename: f.audioFilename,
          }));
        return (
        <div className="space-y-4">
          {kieConfigured === false && (
            <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
              Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to enable live ElevenLabs V4 audio generation.
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-900">
                {ttsViewMode === 'elevenlabs_v4'
                  ? 'ElevenLabs V4 Ready (Auto-Tagged Emotion + Pauses)'
                  : 'Clean Spoken Text (Zero Tags · Zero-Drift)'}
              </div>
              <p className="text-[11px] text-slate-600">
                {ttsViewMode === 'elevenlabs_v4'
                  ? `Active preset: ${presets.tts.model} · Voice: ${presets.tts.voice} · Stability: ${presets.tts.stability} · Similarity: ${presets.tts.similarity_boost} · Effects: ${presets.tts.audio_effects_enabled ? 'On' : 'Off'} (edit in Settings).`
                  : `Sliced word-for-word from your Master Script (${episode.stage02?.scriptVersion}) in code — zero paraphrasing drift for Sarvam AI or Human VO.`}
              </p>
              <div className="text-[11px] text-slate-500">
                Audio folder:{' '}
                <span className="font-mono text-slate-700">generated_assets/{episodeFolder}/04_Voiceover_Audio/</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {activeAudioBatch && (
                <button
                  type="button"
                  onClick={stopAudioBatch}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Stop Batch ({activeAudioBatch.current}/{activeAudioBatch.total})</span>
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(activeAudioBatch) || missingAudioItems.length === 0}
                onClick={() => void runAudioBatch(missingAudioItems)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>
                  {activeAudioBatch
                    ? `Generating ${activeAudioBatch.current}/${activeAudioBatch.total}...`
                    : missingAudioItems.length > 0
                      ? `Generate All Audio (${missingAudioItems.length})`
                      : 'All Scene Audio Generated'}
                </span>
              </button>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
                <button
                  type="button"
                  onClick={() => setTtsViewMode('elevenlabs_v4')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    ttsViewMode === 'elevenlabs_v4'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  V4 Auto-Tagged
                </button>
                <button
                  type="button"
                  onClick={() => setTtsViewMode('clean')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    ttsViewMode === 'clean'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Clean Words
                </button>
              </div>
            </div>
          </div>

          {ttsFiles.map((file) => {
            const delivery = data.audioDeliveries.find((d) => d.sceneId === file.sceneId);
            const activeText = ttsViewMode === 'elevenlabs_v4' ? file.elevenLabsV4Text : file.spokenText;
            const copyLabel = ttsViewMode === 'elevenlabs_v4' ? 'Copy V4 tagged' : 'Copy clean text';
            const audioAsset = audioAssets[file.sceneId];
            const isGenerating = Boolean(inFlightAudio[file.sceneId]);
            const audioStoragePath = `generated_assets/${episodeFolder}/04_Voiceover_Audio/${audioAsset?.fileName || file.audioFilename}`;
            const downloadName =
              ttsViewMode === 'elevenlabs_v4'
                ? `${file.sceneId}_ElevenLabsV4_Script.txt`
                : `${file.sceneId}_TTS_Script.txt`;
            return (
              <div key={file.sceneId} className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 font-mono">
                      {file.audioFilename}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {file.sceneTitle} · {file.wordCount} words · ~{formatDuration(file.estimatedSeconds)} provisional
                      {ttsViewMode === 'elevenlabs_v4' && (
                        <> · {file.v4TagCount} auto emotion tag{file.v4TagCount === 1 ? '' : 's'}</>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 break-all">
                      <span>{audioAsset?.localPath ? 'Saved in:' : 'Target path:'}</span>{' '}
                      <span className="font-mono text-slate-700">{audioStoragePath}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isGenerating || Boolean(activeAudioBatch)}
                      onClick={() => void handleGenerateAudio(file.sceneId, activeText, file.audioFilename)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {isGenerating ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isGenerating
                          ? 'Generating...'
                          : audioAsset?.status === 'success'
                            ? 'Regenerate Audio'
                            : 'Generate Audio'}
                      </span>
                    </button>
                    {audioAsset?.status === 'pending' && audioAsset.taskId && !isGenerating && (
                      <button
                        type="button"
                        onClick={() => void handleCheckAudioStatus(file.sceneId, audioAsset, file.audioFilename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Check status</span>
                      </button>
                    )}
                    <CopyButton text={activeText} label={copyLabel} />
                    {ttsViewMode === 'elevenlabs_v4' && (
                      <CopyButton
                        text={buildTtsJsonPayload(presets, activeText)}
                        label="Copy JSON"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          downloadName,
                          activeText,
                          'text/plain;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>.txt</span>
                    </button>
                  </div>
                </div>

                {audioAsset && (() => {
                  const audDisplaySrc = audioAsset.localPath || audioAsset.url || '';
                  const audDownloadHref =
                    audioAsset.localPath && audioAsset.localPath.startsWith('/api/assets/')
                      ? `${audioAsset.localPath}?download=1`
                      : audioAsset.url;
                  return (
                    <div>
                      {audioAsset.status === 'pending' && (
                        <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                          <RefreshCw className={`w-3 h-3 text-[#1D4ED8] ${isGenerating ? 'animate-spin' : ''}`} />
                          <span>
                            Generating voiceover on <span className="font-mono">{audioAsset.model}</span>
                            {audioAsset.taskId ? ` (Task ${audioAsset.taskId})` : ''}…
                          </span>
                          {audioAsset.error && <span className="text-[#B45309]">{audioAsset.error}</span>}
                        </div>
                      )}
                      {audioAsset.status === 'fail' && (
                        <div className="px-3 py-2 bg-[#FEF2F2] border border-[#FECACA] rounded text-[11px] text-[#991B1B]">
                          {audioAsset.error || 'Voiceover generation failed on Kie.ai.'}
                        </div>
                      )}
                      {audioAsset.status === 'success' && isSafeMediaSrc(audDisplaySrc) && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded flex flex-col sm:flex-row sm:items-center gap-3">
                          <audio src={audDisplaySrc} controls className="w-full sm:flex-1 max-w-md h-9" />
                          <div className="flex flex-wrap items-center gap-2 text-[11px] shrink-0">
                            {audioAsset.localPath ? (
                              <span className="inline-flex items-center gap-1 text-[#0F766E] font-medium">
                                <HardDrive className="w-3 h-3" />
                                <span>Saved on backend</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleSaveAssetToServer(
                                    'audio',
                                    file.sceneId,
                                    audioAsset,
                                    getAudioSaveMeta(file.audioFilename)
                                  )
                                }
                                className="inline-flex items-center gap-1 text-[#B45309] hover:underline font-medium cursor-pointer"
                              >
                                <HardDrive className="w-3 h-3" />
                                <span>Save to backend</span>
                              </button>
                            )}
                            {audDownloadHref && (
                              <a
                                href={audDownloadHref}
                                download={file.audioFilename}
                                target={audDownloadHref.startsWith('/api/') ? undefined : '_blank'}
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 font-medium"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </a>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded text-sm text-slate-900 leading-relaxed whitespace-pre-wrap">
                  {activeText}
                </div>

                {delivery && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] text-slate-600 pt-1">
                    <div>
                      <span className="font-medium text-slate-500">Tone / Pace:</span> {delivery.toneAndEmotion} ({delivery.pace})
                    </div>
                    <div>
                      <span className="font-medium text-slate-500">Emphasis / Pauses:</span> {delivery.emphasisAndPauses}
                    </div>
                    <div>
                      <span className="font-medium text-slate-500">Pronunciation:</span> {delivery.pronunciationNotes}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        );
      })()}

      {tab === 'music' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-slate-900">
                  AI Scene Music, YouTube Audio Library &amp; Action-Synced SFX (DaVinci Fairlight)
                </span>
                <span className="text-slate-300">·</span>
                <span
                  className={`font-mono text-[11px] font-medium ${
                    aiMusicPlan ? 'text-[#0F766E]' : 'text-[#B45309]'
                  }`}
                >
                  {aiMusicPlan ? 'AI-Generated' : 'Quick Estimate (Click Generate for AI)'}
                </span>
                <span className="text-slate-300">·</span>
                <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 font-medium">
                  Target Export: {aiMusicPlan?.targetExportLufs || '-14 LUFS integrated'}
                </span>
                {musicIsStale && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-[#B45309] font-semibold">
                      Stale vs {episode.stage02?.scriptVersion}
                    </span>
                  </>
                )}
              </div>
              {aiMusicPlan?.overallAudioStrategy ? (
                <p className="text-slate-700 leading-relaxed max-w-3xl">
                  {aiMusicPlan.overallAudioStrategy}
                </p>
              ) : null}
              <p className="text-slate-600 leading-relaxed max-w-3xl">
                DaVinci Fairlight (one-time setup): set <strong>A1 (Narration)</strong> Dynamics → Compressor → <strong>Send</strong>, then set <strong>A2 (Music)</strong> Dynamics → Compressor → <strong>Listen</strong> (Threshold <span className="font-mono">{aiMusicPlan?.duckingPreset?.sidechainThresholdDb || '-30 dB'}</span>, Ratio <span className="font-mono">{aiMusicPlan?.duckingPreset?.ratio || '4:1'}</span>, Release <span className="font-mono">{aiMusicPlan?.duckingPreset?.releaseMs || 400} ms</span>). Target Export: <span className="font-mono font-medium text-slate-800">{aiMusicPlan?.targetExportLufs || '-14 LUFS integrated'}</span>. Track A3 carries subtle action-synced SFX only on animated shots, transitions, and key data reveals.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBusy || !episode.stage02?.scenes?.length}
                onClick={onRunMusicPlan}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                <span>
                  {isBusy
                    ? 'Generating...'
                    : aiMusicPlan
                      ? 'Regenerate AI Music Plan'
                      : 'Generate AI Music & Auto-dB'}
                </span>
              </button>
              <CopyButton
                text={[
                  `Target Export: ${aiMusicPlan?.targetExportLufs || '-14 LUFS integrated'} | Ducking: Threshold ${aiMusicPlan?.duckingPreset?.sidechainThresholdDb || '-30 dB'}, Ratio ${aiMusicPlan?.duckingPreset?.ratio || '4:1'}, Release ${aiMusicPlan?.duckingPreset?.releaseMs || 400} ms`,
                  ...musicPlan.map((m) => {
                    const yt = m.youtubeAudioLibrary
                      ? ` | YT Audio Lib: ${[m.youtubeAudioLibrary.genre, m.youtubeAudioLibrary.mood, m.youtubeAudioLibrary.instruments, m.youtubeAudioLibrary.searchKeywords].filter(Boolean).join(' · ')} (${m.youtubeAudioLibrary.licenseNote})`
                      : '';
                    const silence = m.silenceWindow ? ` | Silence Dip: ${m.silenceWindow}` : '';
                    const sfxList =
                      m.sfxCues && m.sfxCues.length > 0
                        ? ` | SFX Cues: ${m.sfxCues
                            .map(
                              (c) =>
                                `[${c.beatId}${c.imageId ? `/${c.imageId}` : ''} · ${c.trigger}] ${c.soundName} (kw: ${c.ytAudioLibKeyword}, ${c.levelDb}) — ${c.timingNote}`
                            )
                            .join('; ')}`
                        : m.sfxHint
                          ? ` | SFX: ${m.sfxHint}`
                          : '';
                    return `${m.sceneId} — ${m.sceneTitle} | ${m.useMusic} | ${m.moodLabel} (${m.trackSlot}) | Speaking: ${m.speakingDb} | Pause: ${m.pauseDb} | ${m.fadeSpec}${silence} | Why: ${m.reason}${yt}${m.musicPrompt ? ` | Music Prompt: ${m.musicPrompt}` : ''}${sfxList}`;
                  }),
                ].join('\n')}
                label="Copy music sheet"
              />
            </div>
          </div>

          <div className="space-y-3">
            {musicPlan.map((m) => {
              const yt = m.youtubeAudioLibrary;
              const ytSummary = yt
                ? [yt.genre, yt.mood, yt.instruments, yt.searchKeywords]
                    .filter((part) => Boolean(part && part.trim()))
                    .join(' · ')
                : '';
              const badgeClasses =
                m.useMusic === 'USE'
                  ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                  : m.useMusic === 'MINIMAL'
                    ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                    : 'bg-slate-100 text-slate-500 border-slate-200';
              const sfxCues = m.sfxCues || [];

              return (
                <div
                  key={m.sceneId}
                  className="bg-white border border-slate-200 rounded-md p-4 space-y-3 text-xs"
                >
                  {/* Scene Header & dB Strip */}
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[#1D4ED8]">{m.sceneId}</span>
                        <span className="font-semibold text-slate-900">{m.sceneTitle}</span>
                        <span
                          className={`inline-block px-2 py-0.5 font-mono text-[11px] font-semibold rounded border ${badgeClasses}`}
                        >
                          {m.useMusic}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                        <span className="font-medium text-slate-700">{m.moodLabel}</span>
                        <span className="text-slate-300">·</span>
                        <span>{m.trackSlot}</span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{m.reason}</p>
                    </div>

                    <div className="flex flex-wrap md:flex-col md:items-end gap-1.5 shrink-0 font-mono text-[11px] tabular-nums">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-900">
                          Speaking: <strong>{m.speakingDb}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-700">
                          Pause: <strong>{m.pauseDb}</strong>
                        </span>
                      </div>
                      <div className="text-slate-500">{m.fadeSpec}</div>
                      {m.silenceWindow && (
                        <div className="px-2 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] font-sans font-medium">
                          Silence dip: {m.silenceWindow}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* YouTube Audio Library Search Row */}
                  {m.useMusic !== 'OFF' && yt && ytSummary && (
                    <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-[11px] font-medium text-slate-700">
                          YouTube Audio Library Search{' '}
                          <span className="font-normal text-slate-400">
                            (youtube.com/audiolibrary)
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-800 break-words">
                          {ytSummary}
                        </div>
                        {yt.licenseNote && (
                          <div className="text-[10px] text-slate-500">{yt.licenseNote}</div>
                        )}
                      </div>
                      <div className="shrink-0">
                        <CopyButton text={yt.searchKeywords || ytSummary} label="Copy keywords" />
                      </div>
                    </div>
                  )}

                  {/* Optional Instrumental Prompt */}
                  {m.musicPrompt && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-md bg-white border border-slate-200">
                      <div className="text-[11px] font-mono text-slate-600 leading-snug min-w-0">
                        <span className="font-sans font-medium text-slate-500 mr-1.5">
                          AI Bed Prompt:
                        </span>
                        {m.musicPrompt}
                      </div>
                      <div className="shrink-0">
                        <CopyButton text={m.musicPrompt} label="Copy prompt" />
                      </div>
                    </div>
                  )}

                  {/* SFX / Foley Cues List */}
                  <div className="pt-1 border-t border-slate-100 space-y-1.5">
                    <div className="text-[11px] font-medium text-slate-500">
                      SFX / Foley Cues (Track A3)
                    </div>
                    {sfxCues.length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {sfxCues.map((cue, idx) => (
                          <div
                            key={`${m.sceneId}-${cue.beatId}-${idx}`}
                            className="px-3 py-2 rounded border border-slate-200 bg-slate-50/70 space-y-0.5 text-[11px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex flex-wrap items-center gap-1.5 font-mono">
                                <span className="font-semibold text-slate-900">
                                  {cue.beatId}
                                  {cue.imageId ? ` / ${cue.imageId}` : ''}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[#1D4ED8] text-[10px]">
                                  {cue.trigger}
                                </span>
                              </div>
                              <span className="font-mono font-semibold text-slate-700 tabular-nums">
                                {cue.levelDb}
                              </span>
                            </div>
                            <div className="text-slate-800">
                              <strong>{cue.soundName}</strong>
                              {cue.ytAudioLibKeyword ? (
                                <span className="text-slate-500">
                                  {' '}
                                  · search: <span className="font-mono">{cue.ytAudioLibKeyword}</span>
                                </span>
                              ) : null}
                            </div>
                            {cue.timingNote && (
                              <div className="text-slate-600">{cue.timingNote}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        {m.sfxHint || 'None — keep static Ken Burns clean.'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'davinci' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-md p-6 space-y-3 text-xs">
            <h2 className="text-sm font-semibold text-slate-900">Project & Export Settings</h2>
            {[
              ['Resolution', data.davinciConfig.resolution],
              ['Aspect ratio', data.davinciConfig.aspectRatio],
              ['Frame rate', data.davinciConfig.frameRate],
              ['Audio spec', data.davinciConfig.audioSpec],
              ['Color space', data.davinciConfig.colorSpace],
              ['Export preset', data.davinciConfig.exportSettings],
            ].map(([k, v]) => (
              <div key={k} className="flex items-start justify-between gap-4 py-1.5 border-b border-slate-100 last:border-0">
                <span className="text-slate-500">{k}</span>
                <span className="font-mono text-slate-900 text-right">{v}</span>
              </div>
            ))}
            <div className="pt-3">
              <div className="text-[11px] font-medium text-slate-500">Subtitle instructions</div>
              <p className="mt-1 text-slate-700 leading-relaxed">{data.subtitleInstructions}</p>
            </div>
            <div className="pt-2">
              <div className="text-[11px] font-medium text-slate-500">Audio conform notes</div>
              <p className="mt-1 text-slate-700 leading-relaxed">{data.audioConformInstructions}</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Timeline Track Layout
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2 px-4">Track</th>
                  <th className="py-2 px-4">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.davinciConfig.tracks.map((t, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{t.track}</td>
                    <td className="py-2.5 px-4 text-slate-700">{t.purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'overlays' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Graphics & Evidence Overlays (Editor-Added)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-2 px-4">ID</th>
                    <th className="py-2 px-4">Scene</th>
                    <th className="py-2 px-4">Exact text / value</th>
                    <th className="py-2 px-4">Source / Claim</th>
                    <th className="py-2 px-4">Unit / Date / Scope</th>
                    <th className="py-2 px-4">Position / Anim</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.overlays.map((o) => (
                    <tr key={o.graphicId}>
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{o.graphicId}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{o.sceneId}</td>
                      <td className="py-2.5 px-4 text-slate-800">{o.exactText}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{o.claimOrSourceId}</td>
                      <td className="py-2.5 px-4 text-slate-600">{o.unitDateDenominator}</td>
                      <td className="py-2.5 px-4 text-slate-600">{o.position} · {o.animation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Rights & Provenance Checklist</h2>
            {data.rightsChecklist.map((r, idx) => (
              <label key={idx} className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={r.checked}
                  onChange={() => toggleRight(idx)}
                  className="mt-0.5 rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>
                  <strong className="text-slate-900">{r.assetType}:</strong> {r.requirement}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      <MediaPreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />
    </div>
  );
}

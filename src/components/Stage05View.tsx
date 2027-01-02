import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  HardDrive,
  Image as ImageIcon,
  Maximize2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  ChannelConfig,
  Episode,
  GeneratedAssetItem,
  Stage05Data,
  ThumbnailConcept,
} from '../types/studio';
import { buildImageJsonPayload, resolveModelPresets } from '../lib/modelPayloads';
import {
  archiveKieAsset,
  pollKieStatus,
  runKieJobWithPolling,
  startKieImage,
} from '../lib/kieClient';
import {
  buildThumbnailFilename,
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

const STYLE_REF_ID = 'STYLE_REF';

interface Stage05ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  kieConfigured: boolean | null;
  onRunStage05: () => void;
  onUpdateStage05: (next: Stage05Data) => void;
  onUpdateAsset: (
    episodeId: string,
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    asset: GeneratedAssetItem
  ) => void;
  onNotify?: (msg: string) => void;
  onGoStage06: () => void;
}

export function Stage05View({
  episode,
  config,
  isBusy,
  kieConfigured,
  onRunStage05,
  onUpdateStage05,
  onUpdateAsset,
  onNotify,
  onGoStage06,
}: Stage05ViewProps) {
  const [inFlight, setInFlight] = useState<Record<string, boolean>>({});
  const [activeBatch, setActiveBatch] = useState<{ current: number; total: number } | null>(null);
  const cancelBatchRef = useRef(false);
  const [previewItem, setPreviewItem] = useState<PreviewMediaItem | null>(null);
  const [crossTab, setCrossTab] = useState<'instagram' | 'pinterest'>('instagram');
  const [showCrossPack, setShowCrossPack] = useState(true);
  const data = episode.stage05;
  const presets = resolveModelPresets(config);
  const imageAssets = episode.generatedAssets?.images || {};
  const episodeFolder = getEpisodeFolder(episode.episodeNumber);
  const imageExt = sanitizeExt(presets.image.output_format, 'png');
  const styleRefAsset = imageAssets[STYLE_REF_ID];
  const styleRefUrl =
    styleRefAsset?.status === 'success' && isSafeHttpUrl(styleRefAsset.url) && styleRefAsset.url
      ? styleRefAsset.url.trim()
      : null;
  const attachedStyleUrls = styleRefUrl ? [styleRefUrl] : [];

  const getThumbSaveMeta = (th: ThumbnailConcept): AssetSaveMeta => ({
    episodeFolder,
    subFolder: '05_Thumbnails',
    fileName: buildThumbnailFilename(th.id, th.conceptName, imageExt),
  });

  const handleGenerateThumbnail = async (th: ThumbnailConcept): Promise<boolean> => {
    const epId = episode.id;
    const assetKey = `THUMB_${th.id}`;
    const saveMeta = getThumbSaveMeta(th);
    setInFlight((prev) => ({ ...prev, [assetKey]: true }));
    try {
      const result = await runKieJobWithPolling(
        () => startKieImage(presets, th.imagePrompt, attachedStyleUrls),
        (asset) => onUpdateAsset(epId, 'images', assetKey, asset),
        { saveMeta }
      );
      if (result.status === 'success') {
        onNotify?.(
          result.localPath
            ? `${saveMeta.fileName} saved to backend`
            : `${th.id} thumbnail generated on Muse 2.0`
        );
        return true;
      } else if (result.status === 'fail') {
        onNotify?.(`${th.id}: ${result.error || 'Thumbnail generation failed'}`);
        return false;
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start thumbnail job.';
      onUpdateAsset(epId, 'images', assetKey, {
        taskId: '',
        provider: 'jobs',
        status: 'fail',
        fileName: saveMeta.fileName,
        error: msg,
        model: 'muse/image-2-0',
        updatedAt: new Date().toISOString(),
      });
      return false;
    } finally {
      setInFlight((prev) => ({ ...prev, [assetKey]: false }));
    }
  };

  const runThumbBatch = async (thumbs: ThumbnailConcept[]) => {
    if (activeBatch || thumbs.length === 0) return;
    cancelBatchRef.current = false;
    let succeeded = 0;
    let completed = 0;
    try {
      for (let i = 0; i < thumbs.length; i++) {
        if (cancelBatchRef.current) {
          onNotify?.(`Thumbnail batch stopped (${succeeded}/${completed} succeeded).`);
          return;
        }
        setActiveBatch({ current: i + 1, total: thumbs.length });
        const ok = await handleGenerateThumbnail(thumbs[i]);
        completed += 1;
        if (ok) succeeded += 1;
      }
      onNotify?.(`Thumbnail batch complete: ${succeeded}/${thumbs.length} generated.`);
    } finally {
      cancelBatchRef.current = false;
      setActiveBatch(null);
    }
  };

  const stopThumbBatch = () => {
    cancelBatchRef.current = true;
    onNotify?.('Stopping thumbnail batch after current image completes...');
  };

  const handleCheckThumbnailStatus = async (
    assetKey: string,
    existing: GeneratedAssetItem,
    saveMeta: AssetSaveMeta
  ) => {
    if (!existing.taskId) return;
    const epId = episode.id;
    setInFlight((prev) => ({ ...prev, [assetKey]: true }));
    try {
      const polled = await pollKieStatus(existing.taskId, existing.provider, saveMeta);
      onUpdateAsset(epId, 'images', assetKey, {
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
      setInFlight((prev) => ({ ...prev, [assetKey]: false }));
    }
  };

  const handleSaveThumbToServer = async (
    assetKey: string,
    existing: GeneratedAssetItem,
    saveMeta: AssetSaveMeta
  ) => {
    if (!existing.url || !isSafeHttpUrl(existing.url)) return;
    setInFlight((prev) => ({ ...prev, [assetKey]: true }));
    try {
      const archived = await archiveKieAsset(existing.url, saveMeta);
      onUpdateAsset(episode.id, 'images', assetKey, {
        ...existing,
        localPath: archived.localPath,
        fileName: archived.fileName,
        updatedAt: new Date().toISOString(),
      });
      onNotify?.(`Saved ${archived.fileName} to backend disk.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save thumbnail on backend.');
    } finally {
      setInFlight((prev) => ({ ...prev, [assetKey]: false }));
    }
  };

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 05 · YouTube Publishing & Packaging</div>
        <h2 className="text-lg font-semibold text-slate-900">Package the episode honestly</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Generates 3+ distinct thumbnail concepts with copy-ready prompts, 5–8 title options, source-linked description, provisional chapters, tags, pinned comment, and compliance checklist.
        </p>
        <button
          type="button"
          disabled={!episode.stage02 || !episode.stage01 || isBusy}
          onClick={onRunStage05}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Generating packaging...' : 'Generate Publishing Pack'}</span>
        </button>
      </div>
    );
  }

  const toggleCheck = (idx: number) => {
    onUpdateStage05({
      ...data,
      publishingChecklist: data.publishingChecklist.map((item, i) =>
        i === idx ? { ...item, checked: !item.checked } : item
      ),
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 05 · Publishing Pack
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Thumbnails, Titles & Upload Compliance
          </h1>
          <div className="mt-1 text-xs text-slate-600">
            {data.thumbnailConcepts.length} thumbnail concepts · {data.titleOptions.length} titles · chapters marked provisional
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunStage05}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Regenerate</span>
          </button>
          <button
            type="button"
            onClick={onGoStage06}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <span>Run Quality Gates</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* SEO Lint Status */}
      {(() => {
        const warnings = data.seoLintWarnings || [];
        const hasSeo = Boolean(data.seoMeta || data.crossPlatformPack || data.seoLintWarnings);
        if (!hasSeo) return null;
        return (
          <section
            className={`rounded-md border px-5 py-3.5 text-xs ${
              warnings.length === 0
                ? 'bg-[#F0FDFA] border-[#99F6E4] text-[#115E59]'
                : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {warnings.length === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />
                )}
                <span>
                  SEO Lint:{' '}
                  {warnings.length === 0
                    ? 'All checks passed'
                    : `${warnings.length} warning${warnings.length === 1 ? '' : 's'} to review`}
                </span>
              </div>
              {data.seoMeta?.primaryKeywordHinglish && (
                <span className="font-mono text-[11px] bg-white border border-slate-200 text-slate-700 px-2 py-0.5 rounded">
                  Primary: {data.seoMeta.primaryKeywordHinglish}
                </span>
              )}
            </div>
            {warnings.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {warnings.map((w, i) => (
                  <span
                    key={i}
                    className="inline-block px-2 py-1 rounded bg-white border border-[#FCD34D] text-[11px] text-[#92400E]"
                  >
                    {w}
                  </span>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* Title Options */}
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Title Options</h2>
          {data.seoMeta?.secondaryKeywords && data.seoMeta.secondaryKeywords.length > 0 && (
            <span className="text-[11px] text-slate-500">
              Secondary: {data.seoMeta.secondaryKeywords.slice(0, 4).join(' · ')}
            </span>
          )}
        </div>
        <div className="divide-y divide-slate-100">
          {data.titleOptions.map((t, i) => {
            const check = data.seoMeta?.titleTruncationCheck?.find((c) => c.title === t.title);
            const charCount = check?.charCount ?? t.title.length;
            const mobileSafe = check?.mobileSafe ?? charCount <= 60;
            return (
              <div key={i} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 flex flex-wrap items-center gap-2">
                    {t.recommended && (
                      <span className="text-[#0F766E] font-semibold">Recommended ·</span>
                    )}
                    <span>{t.title}</span>
                    {check?.scriptType && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {check.scriptType}
                      </span>
                    )}
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${
                        charCount > 100
                          ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                          : mobileSafe
                            ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                            : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                      }`}
                    >
                      {charCount}/60 chars
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{t.angle}</div>
                </div>
                <CopyButton text={t.title} label="Copy" />
              </div>
            );
          })}
        </div>
      </section>

      {/* A/B Test & Compare Packs (A / B / C) */}
      {data.seoMeta?.abTestPacks && data.seoMeta.abTestPacks.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Test &amp; Compare Packs (A / B / C)
            </h2>
            <span className="text-[11px] text-slate-500">
              Optimizes for watch time per impression — not raw CTR
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {data.seoMeta.abTestPacks.map((pack) => {
              const len = pack.title.length;
              const isSafe = len <= 60;
              return (
                <div
                  key={pack.packLabel}
                  className="p-4 rounded-md border border-slate-200 bg-slate-50/50 space-y-2 text-xs flex flex-col"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-[11px] font-semibold">
                        Pack {pack.packLabel}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] text-[#1D4ED8] font-medium">
                        {pack.thumbnailConceptId}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${
                        isSafe
                          ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                          : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                      }`}
                    >
                      {len}/60 chars
                    </span>
                  </div>
                  <div className="font-medium text-slate-900 leading-snug">{pack.title}</div>
                  <p className="text-[11px] text-slate-600 leading-relaxed flex-1">
                    {pack.hypothesis}
                  </p>
                  <div className="pt-1">
                    <CopyButton
                      text={`Pack ${pack.packLabel}\nTitle: ${pack.title}\nThumbnail: ${pack.thumbnailConceptId}\nHypothesis: ${pack.hypothesis}`}
                      label={`Copy Pack ${pack.packLabel}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Thumbnails */}
      <section className="space-y-4">
        {(() => {
          const missingThumbs = data.thumbnailConcepts.filter(
            (th) => imageAssets[`THUMB_${th.id}`]?.status !== 'success'
          );
          return (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Thumbnail Concepts</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Muse 2.0 generates clean base artwork (1 credit/thumbnail). Saves to{' '}
                  <span className="font-mono text-slate-700">generated_assets/{episodeFolder}/05_Thumbnails/</span>.
                  {styleRefUrl && (
                    <> <span className="text-[#0F766E] font-medium">Auto-attaching {STYLE_REF_ID}.</span></>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeBatch && (
                  <button
                    type="button"
                    onClick={stopThumbBatch}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Stop Batch ({activeBatch.current}/{activeBatch.total})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(activeBatch) || missingThumbs.length === 0}
                  onClick={() => void runThumbBatch(missingThumbs)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>
                    {activeBatch
                      ? `Generating ${activeBatch.current}/${activeBatch.total}...`
                      : missingThumbs.length > 0
                        ? `Generate All Thumbnails (${missingThumbs.length})`
                        : 'All Thumbnails Generated'}
                  </span>
                </button>
                <CopyButton
                  text={data.thumbnailConcepts.map((th) => `${th.id} — ${th.conceptName}\n${th.imagePrompt}`).join('\n\n')}
                  label={`Copy all ${data.thumbnailConcepts.length} prompts`}
                />
              </div>
            </div>
          );
        })()}

        {kieConfigured === false && (
          <div className="px-4 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E]">
            Add <span className="font-mono font-semibold">KIE_API_KEY</span> in AI Studio Secrets to enable live Muse 2.0 thumbnail generation. Copy Image JSON works anytime.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {data.thumbnailConcepts.map((th) => {
            const assetKey = `THUMB_${th.id}`;
            const asset = imageAssets[assetKey];
            const isGenerating = Boolean(inFlight[assetKey]);
            const saveMeta = getThumbSaveMeta(th);
            const canonicalFileName = asset?.fileName || saveMeta.fileName;
            const thumbStoragePath = `generated_assets/${saveMeta.episodeFolder}/${saveMeta.subFolder}/${canonicalFileName}`;
            const displaySrc = asset?.localPath || asset?.url || '';
            const hasImage = asset?.status === 'success' && isSafeMediaSrc(displaySrc);
            const downloadHref =
              asset?.localPath && asset.localPath.startsWith('/api/assets/')
                ? `${asset.localPath}?download=1`
                : asset?.url;

            return (
              <div key={th.id} className="bg-white border border-slate-200 rounded-md p-5 flex flex-col gap-3">
                <div>
                  <div className="text-xs font-mono text-[#1D4ED8] font-semibold">{th.id}</div>
                  <div className="text-sm font-semibold text-slate-900">{th.conceptName}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-mono text-slate-600 truncate" title={canonicalFileName}>
                      {canonicalFileName}
                    </span>
                    <CopyButton text={canonicalFileName} label="Copy" />
                  </div>
                  <div className="mt-1 text-[10px] text-slate-500 break-all bg-slate-50 border border-slate-200/80 rounded px-2 py-1">
                    <span>{asset?.localPath ? 'Saved in:' : 'Target path:'}</span>{' '}
                    <span className="font-mono text-slate-700">{thumbStoragePath}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isGenerating || Boolean(activeBatch)}
                    onClick={() => void handleGenerateThumbnail(th)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {isGenerating ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <ImageIcon className="w-3 h-3" />
                    )}
                    <span>
                      {isGenerating
                        ? 'Generating...'
                        : asset?.status === 'success'
                          ? 'Regenerate'
                          : 'Generate Image'}
                    </span>
                  </button>
                  {asset?.status === 'pending' && asset.taskId && !isGenerating && (
                    <button
                      type="button"
                      onClick={() => void handleCheckThumbnailStatus(assetKey, asset, saveMeta)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Check status</span>
                    </button>
                  )}
                  <CopyButton text={th.imagePrompt} label="Copy prompt" />
                  <CopyButton
                    text={buildImageJsonPayload(presets, th.imagePrompt, attachedStyleUrls)}
                    label="Copy Image JSON"
                  />
                </div>

                {asset && (
                  <div>
                    {asset.status === 'pending' && (
                      <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                        <RefreshCw className={`w-3 h-3 text-[#1D4ED8] ${isGenerating ? 'animate-spin' : ''}`} />
                        <span>
                          Rendering on <span className="font-mono">{asset.model}</span>
                          {asset.taskId ? ` (Task ${asset.taskId})` : ''}…
                        </span>
                        {asset.error && <span className="text-[#B45309]">{asset.error}</span>}
                      </div>
                    )}
                    {asset.status === 'fail' && (
                      <div className="px-3 py-2 bg-[#FEF2F2] border border-[#FECACA] rounded text-[11px] text-[#991B1B]">
                        {asset.error || 'Thumbnail generation failed on Kie.ai.'}
                      </div>
                    )}
                    {hasImage && (
                      <div className="space-y-2 p-2.5 bg-slate-50 border border-slate-200 rounded">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewItem({
                              kind: 'image',
                              src: displaySrc,
                              remoteUrl: isSafeHttpUrl(asset.url) ? asset.url : undefined,
                              title: `${th.id} — ${th.conceptName}`,
                              fileName: canonicalFileName,
                              storagePath: thumbStoragePath,
                              subtitle: `YouTube Thumbnail · ${asset.model}`,
                              savedOnServer: Boolean(asset.localPath),
                            })
                          }
                          className="group relative w-full aspect-video rounded border border-slate-200 bg-white overflow-hidden cursor-pointer block"
                          title="Click to enlarge"
                        >
                          <img
                            src={displaySrc}
                            alt={th.conceptName}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                          />
                          <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950/75 text-white text-[10px] font-medium opacity-90 group-hover:opacity-100">
                            <Maximize2 className="w-2.5 h-2.5" />
                            <span>Enlarge</span>
                          </span>
                        </button>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          {asset.localPath ? (
                            <span
                              className="inline-flex items-center gap-1 text-[#0F766E] font-medium"
                              title={thumbStoragePath}
                            >
                              <HardDrive className="w-3 h-3" />
                              <span>Saved on backend</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isGenerating}
                              onClick={() => void handleSaveThumbToServer(assetKey, asset, saveMeta)}
                              className="inline-flex items-center gap-1 text-[#B45309] hover:underline font-medium cursor-pointer"
                            >
                              <HardDrive className="w-3 h-3" />
                              <span>Save to backend</span>
                            </button>
                          )}
                          <div className="flex items-center gap-1.5">
                            {downloadHref && (
                              <a
                                href={downloadHref}
                                download={canonicalFileName}
                                target={downloadHref.startsWith('/api/') ? undefined : '_blank'}
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 font-medium"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </a>
                            )}
                          </div>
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
                      </div>
                    )}
                  </div>
                )}

                <div className="text-xs space-y-1 text-slate-700">
                  <div><span className="text-slate-500">Editor text:</span> <strong className="text-slate-900">{th.editorAddedText}</strong></div>
                  <div><span className="text-slate-500">Pairs with:</span> {th.complementaryTitle}</div>
                  <div><span className="text-slate-500">Angle:</span> {th.curiosityAngle}</div>
                  <div><span className="text-slate-500">Safe zone:</span> {th.safeAreaNote}</div>
                </div>

                <pre className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-700 whitespace-pre-wrap mt-auto">
                  {th.imagePrompt}
                </pre>
              </div>
            );
          })}
        </div>
      </section>

      {/* Description, Chapters, Tags, Hashtags & Pinned Comment */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Description{' '}
              <span className="font-mono text-[11px] font-normal text-slate-500 tabular-nums">
                ({data.description.length}/5000 chars)
              </span>
            </h2>
            <CopyButton text={data.description} label="Copy description" />
          </div>

          {data.seoMeta?.descriptionFirst150Chars && (
            <div className="p-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#1D4ED8] text-[11px]">
                  First 150-char Search Preview ({data.seoMeta.descriptionFirst150Chars.length}/150)
                </span>
                <CopyButton text={data.seoMeta.descriptionFirst150Chars} label="Copy hook" />
              </div>
              <p className="text-slate-800 leading-relaxed">
                {data.seoMeta.descriptionFirst150Chars}
              </p>
            </div>
          )}

          <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50 border border-slate-200 rounded p-3.5">
            {data.description}
          </div>

          <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">Pinned Comment (First Comment)</span>
              <CopyButton text={data.pinnedComment} label="Copy comment" />
            </div>
            <p className="text-slate-700 leading-relaxed">{data.pinnedComment}</p>
          </div>

          <div className="text-xs text-slate-600">
            <span className="font-medium text-slate-900">End screen:</span> {data.endScreenRecommendation}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Provisional Chapters</h2>
            <ul className="space-y-1.5 text-xs">
              {data.chapters.map((ch, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="font-mono text-slate-500 whitespace-nowrap">{ch.provisionalLabel}</span>
                  <span className="text-slate-800">{ch.title}</span>
                  <span className="text-slate-400 font-mono text-[11px]">({ch.sceneId})</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Tags &amp; Keywords{' '}
                <span
                  className={`font-mono text-[11px] font-normal tabular-nums ${
                    data.tagsAndKeywords.join(',').length > 500
                      ? 'text-[#DC2626] font-semibold'
                      : 'text-slate-500'
                  }`}
                >
                  ({data.tagsAndKeywords.join(',').length}/500 chars)
                </span>
              </h2>
              <CopyButton text={data.tagsAndKeywords.join(', ')} label="Copy tags" />
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">{data.tagsAndKeywords.join(' · ')}</p>
          </div>

          {data.seoMeta?.hashtags && data.seoMeta.hashtags.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Hashtags ({data.seoMeta.hashtags.length}, target 3–5)
                </h2>
                <CopyButton text={data.seoMeta.hashtags.join(' ')} label="Copy hashtags" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {data.seoMeta.hashtags.map((tag, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-xs text-[#1D4ED8]"
                  >
                    {tag.startsWith('#') ? tag : `#${tag}`}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SRT Verification, Auto-Dubbing EN, Hype & Podcast */}
      {data.seoMeta && (
        <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">
            SRT Terms to Verify, Auto-Dubbing (EN), Hype &amp; Podcast
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  SRT / Auto-Caption Terms to Verify ({data.seoMeta.subtitleTermsToVerify.length})
                </span>
                <CopyButton
                  text={data.seoMeta.subtitleTermsToVerify.join(', ')}
                  label="Copy terms"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {data.seoMeta.subtitleTermsToVerify.map((term, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] text-slate-800"
                  >
                    {term}
                  </span>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">Auto-Dubbing English Metadata</span>
                <CopyButton
                  text={`${data.seoMeta.englishTranslatedTitle}\n\n${data.seoMeta.englishTranslatedDescription}`}
                  label="Copy EN"
                />
              </div>
              <div className="font-medium text-slate-900">{data.seoMeta.englishTranslatedTitle}</div>
              <p className="text-slate-600 leading-relaxed">
                {data.seoMeta.englishTranslatedDescription}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-md border border-slate-200 bg-white space-y-1">
              <div className="text-[11px] font-semibold text-slate-500">YouTube Hype Eligibility</div>
              <p className="text-slate-700 leading-relaxed">{data.seoMeta.hypeEligibleNote}</p>
            </div>
            <div className="p-3 rounded-md border border-slate-200 bg-white space-y-1">
              <div className="text-[11px] font-semibold text-slate-500">Podcast Playlist &amp; Cover</div>
              <p className="text-slate-700 leading-relaxed">{data.seoMeta.podcastPlaylistNote}</p>
            </div>
            <div className="p-3 rounded-md border border-slate-200 bg-white space-y-1">
              <div className="text-[11px] font-semibold text-slate-500">Upload Timing (IST)</div>
              <p className="text-slate-700 leading-relaxed">{data.seoMeta.uploadTimingNote}</p>
            </div>
          </div>
        </section>
      )}

      {/* Instagram & Pinterest Repurposing Pack */}
      {data.crossPlatformPack && (
        <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowCrossPack((v) => !v)}
              className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 cursor-pointer"
            >
              <span>Instagram &amp; Pinterest Repurposing Pack</span>
              {showCrossPack ? (
                <ChevronUp className="w-4 h-4 text-slate-500" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500" />
              )}
            </button>

            {showCrossPack && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setCrossTab('instagram')}
                  className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                    crossTab === 'instagram'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Instagram (Reel + Carousel)
                </button>
                <button
                  type="button"
                  onClick={() => setCrossTab('pinterest')}
                  className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                    crossTab === 'pinterest'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pinterest (2:3 Pin)
                </button>
              </div>
            )}
          </div>

          {showCrossPack && crossTab === 'instagram' && (
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">Reel Hook (≤60s · DM-Share Angle)</span>
                    <CopyButton text={data.crossPlatformPack.instagramReelHook} label="Copy" />
                  </div>
                  <p className="text-slate-800 leading-relaxed">
                    {data.crossPlatformPack.instagramReelHook}
                  </p>
                </div>

                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">3 Trial Reel Hooks (A/B Test)</span>
                    <CopyButton
                      text={data.crossPlatformPack.instagramTrialReelHooks.join('\n')}
                      label="Copy all"
                    />
                  </div>
                  <ol className="list-decimal pl-4 space-y-1 text-slate-700">
                    {data.crossPlatformPack.instagramTrialReelHooks.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ol>
                </div>
              </div>

              <div className="p-3.5 rounded-md border border-slate-200 bg-white space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Instagram Caption (No Raw URLs ·{' '}
                    {data.crossPlatformPack.instagramHashtags.length} hashtags)
                  </span>
                  <CopyButton
                    text={`${data.crossPlatformPack.instagramCaption}\n\n${data.crossPlatformPack.instagramHashtags.join(' ')}`}
                    label="Copy caption"
                  />
                </div>
                <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {data.crossPlatformPack.instagramCaption}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {data.crossPlatformPack.instagramHashtags.map((tag, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200 font-mono text-[11px] text-[#1D4ED8]"
                    >
                      {tag.startsWith('#') ? tag : `#${tag}`}
                    </span>
                  ))}
                </div>
                <div className="text-[11px] text-slate-600 pt-1">
                  <strong className="text-slate-800">Funnel CTA:</strong>{' '}
                  {data.crossPlatformPack.instagramFunnelCta}
                </div>
              </div>

              <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Carousel Outline ({data.crossPlatformPack.instagramCarouselSlides.length} slides)
                  </span>
                  <CopyButton
                    text={data.crossPlatformPack.instagramCarouselSlides
                      .map((s, i) => `Slide ${i + 1}: ${s}`)
                      .join('\n')}
                    label="Copy slides"
                  />
                </div>
                <ol className="list-decimal pl-5 space-y-1 text-slate-700 leading-relaxed">
                  {data.crossPlatformPack.instagramCarouselSlides.map((slide, i) => (
                    <li key={i}>{slide}</li>
                  ))}
                </ol>
              </div>
            </div>
          )}

          {showCrossPack && crossTab === 'pinterest' && (
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">Pin Title (2:3 · 1000×1500px)</span>
                    <CopyButton text={data.crossPlatformPack.pinterestPinTitle} label="Copy" />
                  </div>
                  <div className="font-medium text-slate-900">
                    {data.crossPlatformPack.pinterestPinTitle}
                  </div>
                </div>
                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <span className="font-semibold text-slate-900 block">Board &amp; Video Badge</span>
                  <div className="text-slate-700">
                    Board: <strong className="text-slate-900">{data.crossPlatformPack.pinterestBoardName}</strong>
                  </div>
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] font-semibold">
                      {data.crossPlatformPack.pinterestGraphicBadge}
                    </span>
                  </div>
                </div>
              </div>
              <div className="p-3.5 rounded-md border border-slate-200 bg-white space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Pin Description ({data.crossPlatformPack.pinterestPinDescription.length} chars)
                  </span>
                  <CopyButton text={data.crossPlatformPack.pinterestPinDescription} label="Copy" />
                </div>
                <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {data.crossPlatformPack.pinterestPinDescription}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Compliance & Upload Checklist */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Compliance Notes & Upload Checklist</h2>
        <p className="text-xs text-slate-700 leading-relaxed">{data.complianceNotes}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
          {data.publishingChecklist.map((c, idx) => (
            <label key={idx} className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={c.checked}
                onChange={() => toggleCheck(idx)}
                className="mt-0.5 rounded border-slate-300 text-[#1D4ED8]"
              />
              <span>{c.item}</span>
            </label>
          ))}
        </div>
      </section>

      <MediaPreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />
    </div>
  );
}

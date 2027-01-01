import { useEffect, useRef } from 'react';
import type { ChannelConfig, Episode, GeneratedAssetItem } from '../types/studio';
import {
  buildAnimationClipFilename,
  buildRefAssetFilename,
  buildSceneImageFilename,
  buildStyleRefFilename,
  buildThumbnailFilename,
  getEpisodeFolder,
  resolveSceneOrderMap,
  sanitizeExt,
  type AssetSaveMeta,
} from './assetNaming';
import { archiveKieAsset } from './kieClient';
import { resolveModelPresets } from './modelPayloads';

const isSafeHttpUrl = (url?: string): boolean =>
  Boolean(url && /^https?:\/\//i.test(url.trim()));

export function useAutoArchiveAssets(
  episode: Episode | undefined,
  config: ChannelConfig,
  onUpdateAsset: (
    episodeId: string,
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    asset: GeneratedAssetItem
  ) => void
): void {
  const attemptedRef = useRef<Set<string>>(new Set());
  const updateAssetRef = useRef(onUpdateAsset);
  updateAssetRef.current = onUpdateAsset;

  useEffect(() => {
    if (!episode?.generatedAssets) return;
    const epId = episode.id;
    const episodeFolder = getEpisodeFolder(episode.episodeNumber);
    const presets = resolveModelPresets(config);
    const imageExt = sanitizeExt(presets.image.output_format, 'png');
    const orderMap = resolveSceneOrderMap(episode);

    const queue: Array<{
      kind: 'images' | 'videos' | 'audio';
      itemId: string;
      asset: GeneratedAssetItem;
      saveMeta: AssetSaveMeta;
    }> = [];

    const images = episode.generatedAssets.images || {};
    const maybeQueue = (
      kind: 'images' | 'videos' | 'audio',
      itemId: string,
      asset: GeneratedAssetItem | undefined,
      saveMeta: AssetSaveMeta
    ) => {
      if (!asset || asset.status !== 'success' || asset.localPath || !isSafeHttpUrl(asset.url)) {
        return;
      }
      const key = `${epId}:${kind}:${itemId}:${asset.url}:${saveMeta.fileName}`;
      if (attemptedRef.current.has(key)) return;
      attemptedRef.current.add(key);
      queue.push({ kind, itemId, asset, saveMeta });
    };

    maybeQueue('images', 'STYLE_REF', images['STYLE_REF'], {
      episodeFolder,
      subFolder: '03_Visual_Bible',
      fileName: buildStyleRefFilename(imageExt),
    });

    for (const c of episode.stage03?.characters || []) {
      maybeQueue('images', c.id, images[c.id], {
        episodeFolder,
        subFolder: '03_Visual_Bible',
        fileName: buildRefAssetFilename(c.id, c.name, imageExt),
      });
    }

    for (const l of episode.stage03?.locationsAndProps || []) {
      maybeQueue('images', l.id, images[l.id], {
        episodeFolder,
        subFolder: '03_Visual_Bible',
        fileName: buildRefAssetFilename(l.id, l.name, imageExt),
      });
    }

    for (const p of episode.stage03?.imagePrompts || []) {
      maybeQueue('images', p.imageId, images[p.imageId], {
        episodeFolder,
        subFolder: '03_Scene_Images',
        fileName: buildSceneImageFilename(
          orderMap.get(p.imageId) || 1,
          p.imageId,
          p.shotTitle,
          imageExt
        ),
      });
    }

    for (const th of episode.stage05?.thumbnailConcepts || []) {
      const key = `THUMB_${th.id}`;
      maybeQueue('images', key, images[key], {
        episodeFolder,
        subFolder: '05_Thumbnails',
        fileName: buildThumbnailFilename(th.id, th.conceptName, imageExt),
      });
    }

    const videos = episode.generatedAssets.videos || {};
    for (const clip of episode.animationPlan?.clips || []) {
      const dur = clip.durationSec <= 5 ? 4 : clip.durationSec <= 7 ? 6 : 8;
      maybeQueue('videos', clip.imageId, videos[clip.imageId], {
        episodeFolder,
        subFolder: '03b_Animation_Clips',
        fileName: buildAnimationClipFilename(
          orderMap.get(clip.imageId) || 1,
          clip.imageId,
          clip.shotTitle,
          dur
        ),
      });
    }

    const audio = episode.generatedAssets.audio || {};
    for (const sc of episode.stage02?.scenes || []) {
      maybeQueue('audio', sc.sceneId, audio[sc.sceneId], {
        episodeFolder,
        subFolder: '04_Voiceover_Audio',
        fileName: `${sc.sceneId}_Narration.${config.audioFormat}`,
      });
    }

    if (queue.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const item of queue) {
        if (cancelled) break;
        try {
          const archived = await archiveKieAsset(item.asset.url!, item.saveMeta);
          if (!cancelled) {
            updateAssetRef.current(epId, item.kind, item.itemId, {
              ...item.asset,
              localPath: archived.localPath,
              fileName: archived.fileName,
              updatedAt: new Date().toISOString(),
            });
          }
        } catch {
          // Remote backup URL may have expired or server unavailable; keep silent backup url
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [episode, config]);
}

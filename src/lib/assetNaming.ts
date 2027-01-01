import type { Episode } from '../types/studio';

export type AssetSubFolder =
  | '03_Visual_Bible'
  | '03_Scene_Images'
  | '03b_Animation_Clips'
  | '04_Voiceover_Audio'
  | '05_Thumbnails';

export interface AssetSaveMeta {
  episodeFolder: string;
  subFolder: AssetSubFolder;
  fileName: string;
}

export function getEpisodeFolder(episodeNumber: number): string {
  const num = Number.isFinite(episodeNumber) && episodeNumber > 0 ? Math.floor(episodeNumber) : 1;
  return `EP${String(num).padStart(2, '0')}`;
}

export function safeSlug(text: string, maxLen = 36): string {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return cleaned || 'asset';
}

export function safeIdSegment(id: string): string {
  return String(id || 'ITEM')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'ITEM';
}

export function sanitizeExt(ext?: string, fallback = 'png'): string {
  const clean = String(ext || fallback).toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean || fallback;
}

export function buildStyleRefFilename(ext = 'png'): string {
  return `STYLE_REF.${sanitizeExt(ext, 'png')}`;
}

export function buildRefAssetFilename(id: string, name: string, ext = 'png'): string {
  return `${safeIdSegment(id)}_${safeSlug(name, 28)}_REF.${sanitizeExt(ext, 'png')}`;
}

export function buildSceneImageFilename(
  order1Based: number,
  imageId: string,
  shotTitle: string,
  ext = 'png'
): string {
  const idx = String(Math.max(1, Math.floor(order1Based))).padStart(3, '0');
  return `${idx}_${safeIdSegment(imageId)}_${safeSlug(shotTitle, 32)}.${sanitizeExt(ext, 'png')}`;
}

export function buildAnimationClipFilename(
  order1Based: number,
  imageId: string,
  shotTitle: string,
  durationSec: number
): string {
  const idx = String(Math.max(1, Math.floor(order1Based))).padStart(3, '0');
  const sec = Math.max(1, Math.round(durationSec || 6));
  return `${idx}_${safeIdSegment(imageId)}_${safeSlug(shotTitle, 28)}_${sec}s.mp4`;
}

export function buildThumbnailFilename(id: string, conceptName: string, ext = 'png'): string {
  return `${safeIdSegment(id)}_${safeSlug(conceptName, 32)}.${sanitizeExt(ext, 'png')}`;
}

export function resolveSceneOrderMap(episode: Episode): Map<string, number> {
  const map = new Map<string, number>();
  const rows = episode.stage04?.placementRows || [];
  if (rows.length > 0) {
    rows.forEach((r, idx) => {
      if (r.imageId && !map.has(r.imageId)) {
        map.set(r.imageId, Number.isFinite(r.order) && r.order > 0 ? r.order : idx + 1);
      }
    });
  }
  const mainPrompts = (episode.stage03?.imagePrompts || []).filter((p) => !p.isReferenceOnly);
  let nextIdx = map.size + 1;
  mainPrompts.forEach((p, idx) => {
    if (p.imageId && !map.has(p.imageId)) {
      map.set(p.imageId, rows.length > 0 ? nextIdx++ : idx + 1);
    }
  });
  return map;
}

export function resolveSceneImageFilename(
  episode: Episode,
  imageId: string,
  shotTitle?: string,
  ext = 'png'
): string {
  const orderMap = resolveSceneOrderMap(episode);
  const prompt = (episode.stage03?.imagePrompts || []).find((p) => p.imageId === imageId);
  const order = orderMap.get(imageId) || 1;
  const title = shotTitle || prompt?.shotTitle || imageId;
  return buildSceneImageFilename(order, imageId, title, ext);
}

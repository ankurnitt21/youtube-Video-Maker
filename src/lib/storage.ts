import type { StudioWorkspace } from '../types/studio';
import { DEFAULT_CONFIG, DEFAULT_MODEL_PRESETS, DEFAULT_WORKSPACE } from './defaults';

const STORAGE_KEY = 'hinglish_doc_studio_workspace_v2';

export function normalizeWorkspace(raw: unknown): StudioWorkspace {
  if (!raw || typeof raw !== 'object') return DEFAULT_WORKSPACE;
  const parsed = raw as Partial<StudioWorkspace>;
  const savedPresets = parsed.config?.modelPresets;
  const mergedPresets = {
    tts: { ...DEFAULT_MODEL_PRESETS.tts, ...(savedPresets?.tts || {}) },
    image: { ...DEFAULT_MODEL_PRESETS.image, ...(savedPresets?.image || {}) },
    video: {
      activeModel: savedPresets?.video?.activeModel || DEFAULT_MODEL_PRESETS.video.activeModel,
      veo: { ...DEFAULT_MODEL_PRESETS.video.veo, ...(savedPresets?.video?.veo || {}) },
      grokImagine: { ...DEFAULT_MODEL_PRESETS.video.grokImagine, ...(savedPresets?.video?.grokImagine || {}) },
      grokPreview15: { ...DEFAULT_MODEL_PRESETS.video.grokPreview15, ...(savedPresets?.video?.grokPreview15 || {}) },
      museVideo: { ...DEFAULT_MODEL_PRESETS.video.museVideo, ...(savedPresets?.video?.museVideo || {}) },
    },
  };
  return {
    schemaVersion: 2,
    config: { ...DEFAULT_CONFIG, ...(parsed.config || {}), modelPresets: mergedPresets },
    episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
    activeEpisodeId:
      typeof parsed.activeEpisodeId === 'string' ? parsed.activeEpisodeId : null,
  };
}

export function loadWorkspace(): StudioWorkspace {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WORKSPACE;
    return normalizeWorkspace(JSON.parse(raw));
  } catch {
    return DEFAULT_WORKSPACE;
  }
}

export function saveWorkspace(workspace: StudioWorkspace): { ok: boolean; error?: string; bytesUsed: number } {
  const serialized = JSON.stringify(workspace);
  const bytesUsed = new Blob([serialized]).size;
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
    return { ok: true, bytesUsed };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Browser local storage quota exceeded. Export a JSON backup or remove large PDF attachments.';
    return { ok: false, error: msg, bytesUsed };
  }
}

export function getStorageUsageBytes(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || '';
    return new Blob([raw]).size;
  } catch {
    return 0;
  }
}

export function clearWorkspaceStorage(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

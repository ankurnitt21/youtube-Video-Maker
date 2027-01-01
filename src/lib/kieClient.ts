import type { GeneratedAssetItem, ModelPresets } from '../types/studio';
import type { AssetSaveMeta } from './assetNaming';

interface KieCreateResponse {
  taskId: string;
  provider: 'jobs' | 'veo';
  model: string;
}

interface KieStatusResponse {
  taskId: string;
  status: 'pending' | 'success' | 'fail';
  url?: string;
  urls?: string[];
  localPath?: string;
  fileName?: string;
  error?: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(text.slice(0, 200) || `HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(String(data.error || data.msg || `Request failed (${res.status})`));
  }
  return data as T;
}

export interface KiePricingRow {
  modelDescription: string;
  creditPrice: string;
  creditUnit: string;
  usdPrice: string;
  falPrice?: string;
  discountRate?: number | null;
}

export interface KieModelPricingInfo {
  id: string;
  label: string;
  category: string;
  endpoint: string;
  modelKey: string;
  requiredParams: string[];
  optionalParams: string[];
  notes: string;
  pricingRows: KiePricingRow[];
}

export interface KiePricingReport {
  fetchedAt: string;
  configured: boolean;
  creditBalance: number | null;
  creditError?: string;
  pricingError?: string;
  models: KieModelPricingInfo[];
}

export async function checkKieHealth(): Promise<boolean> {
  try {
    const res = await fetch('/api/kie/health', { cache: 'no-store' });
    const data = await parseJsonOrThrow<{ configured: boolean }>(res);
    return Boolean(data.configured);
  } catch {
    return false;
  }
}

export async function fetchKieLivePricing(): Promise<KiePricingReport> {
  const res = await fetch('/api/kie/pricing', { cache: 'no-store' });
  return parseJsonOrThrow<KiePricingReport>(res);
}

export async function startKieTts(
  presets: ModelPresets,
  text: string
): Promise<KieCreateResponse> {
  const res = await fetch('/api/kie/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      voice: presets.tts.voice,
      stability: presets.tts.stability,
      similarity_boost: presets.tts.similarity_boost,
    }),
  });
  return parseJsonOrThrow<KieCreateResponse>(res);
}

export async function startKieImage(
  presets: ModelPresets,
  prompt: string,
  images?: string[]
): Promise<KieCreateResponse> {
  const res = await fetch('/api/kie/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      aspect_ratio: presets.image.aspect_ratio,
      resolution: presets.image.resolution,
      output_format: presets.image.output_format,
      images: images || [],
    }),
  });
  return parseJsonOrThrow<KieCreateResponse>(res);
}

export async function startKieVideo(
  presets: ModelPresets,
  prompt: string,
  durationSec: number,
  imageUrls: string[]
): Promise<KieCreateResponse> {
  const res = await fetch('/api/kie/video', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      activeModel: presets.video.activeModel,
      prompt,
      duration: durationSec,
      imageUrls,
      presets: presets.video,
    }),
  });
  return parseJsonOrThrow<KieCreateResponse>(res);
}

export async function archiveKieAsset(
  url: string,
  saveMeta: AssetSaveMeta
): Promise<{ localPath: string; fileName: string }> {
  const res = await fetch('/api/kie/archive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      episodeFolder: saveMeta.episodeFolder,
      subFolder: saveMeta.subFolder,
      fileName: saveMeta.fileName,
    }),
  });
  return parseJsonOrThrow<{ localPath: string; fileName: string }>(res);
}

export async function pollKieStatus(
  taskId: string,
  provider: 'jobs' | 'veo',
  saveMeta?: AssetSaveMeta
): Promise<KieStatusResponse> {
  const params = new URLSearchParams({
    taskId,
    provider,
  });
  if (saveMeta) {
    params.set('episodeFolder', saveMeta.episodeFolder);
    params.set('subFolder', saveMeta.subFolder);
    params.set('fileName', saveMeta.fileName);
  }
  const res = await fetch(`/api/kie/status?${params.toString()}`, { cache: 'no-store' });
  return parseJsonOrThrow<KieStatusResponse>(res);
}

export async function runKieJobWithPolling(
  startFn: () => Promise<KieCreateResponse>,
  onUpdate: (asset: GeneratedAssetItem) => void,
  options?: { maxAttempts?: number; intervalMs?: number; saveMeta?: AssetSaveMeta }
): Promise<GeneratedAssetItem> {
  const maxAttempts = options?.maxAttempts ?? 90;
  const intervalMs = options?.intervalMs ?? 3500;
  const saveMeta = options?.saveMeta;
  const created = await startFn();
  const initial: GeneratedAssetItem = {
    taskId: created.taskId,
    provider: created.provider,
    status: 'pending',
    fileName: saveMeta?.fileName,
    model: created.model,
    updatedAt: new Date().toISOString(),
  };
  onUpdate(initial);

  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, i < 3 ? 2500 : intervalMs));
    try {
      const polled = await pollKieStatus(created.taskId, created.provider, saveMeta);
      if (polled.status === 'success' && polled.url) {
        const done: GeneratedAssetItem = {
          ...initial,
          status: 'success',
          url: polled.url,
          localPath: polled.localPath,
          fileName: polled.fileName || saveMeta?.fileName,
          updatedAt: new Date().toISOString(),
        };
        onUpdate(done);
        return done;
      }
      if (polled.status === 'fail') {
        const failed: GeneratedAssetItem = {
          ...initial,
          status: 'fail',
          error: polled.error || 'Task failed on Kie.ai.',
          updatedAt: new Date().toISOString(),
        };
        onUpdate(failed);
        return failed;
      }
    } catch {
      // transient poll error — keep retrying
    }
  }

  const timedOut: GeneratedAssetItem = {
    ...initial,
    status: 'pending',
    error: 'Still rendering on Kie.ai — click Check status again in a moment.',
    updatedAt: new Date().toISOString(),
  };
  onUpdate(timedOut);
  return timedOut;
}

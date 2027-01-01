import type { ChannelConfig, ModelPresets, VideoModelId } from '../types/studio';
import { DEFAULT_MODEL_PRESETS } from './defaults';

export const VIDEO_MODEL_LABELS: Record<VideoModelId, string> = {
  'veo-3.1-lite': 'Google Veo 3.1 Lite (veo3_lite)',
  'grok-imagine': 'grok-imagine/image-to-video',
  'grok-imagine-1.5-preview': 'grok-imagine-video-1-5-preview',
  'muse-video-2.0': 'muse/video-2-0',
};

export function resolveModelPresets(config: ChannelConfig): ModelPresets {
  const saved = config.modelPresets;
  return {
    tts: { ...DEFAULT_MODEL_PRESETS.tts, ...(saved?.tts || {}) },
    image: { ...DEFAULT_MODEL_PRESETS.image, ...(saved?.image || {}) },
    video: {
      activeModel: saved?.video?.activeModel || DEFAULT_MODEL_PRESETS.video.activeModel,
      veo: { ...DEFAULT_MODEL_PRESETS.video.veo, ...(saved?.video?.veo || {}) },
      grokImagine: { ...DEFAULT_MODEL_PRESETS.video.grokImagine, ...(saved?.video?.grokImagine || {}) },
      grokPreview15: { ...DEFAULT_MODEL_PRESETS.video.grokPreview15, ...(saved?.video?.grokPreview15 || {}) },
      museVideo: { ...DEFAULT_MODEL_PRESETS.video.museVideo, ...(saved?.video?.museVideo || {}) },
    },
  };
}

export function buildTtsJsonPayload(presets: ModelPresets, text: string): string {
  return JSON.stringify(
    {
      model: 'elevenlabs/text-to-speech-v4',
      input: {
        text,
        voice: presets.tts.voice,
        stability: presets.tts.stability,
        similarity_boost: presets.tts.similarity_boost,
      },
    },
    null,
    2
  );
}

export function buildImageJsonPayload(
  presets: ModelPresets,
  prompt: string,
  images?: string[]
): string {
  const safeImages = (images || []).filter((u) => /^https?:\/\//i.test(u.trim())).slice(0, 10);
  const input: Record<string, unknown> = {
    prompt,
    aspect_ratio: presets.image.aspect_ratio,
    resolution: presets.image.resolution === '4K' ? '2K' : presets.image.resolution,
    output_format: presets.image.output_format,
  };
  if (safeImages.length > 0) input.images = safeImages;
  return JSON.stringify(
    {
      model: 'muse/image-2-0',
      input,
    },
    null,
    2
  );
}

export function buildVideoJsonPayload(
  presets: ModelPresets,
  prompt: string,
  durationOverride?: number,
  imagePlaceholder = 'UPLOAD_STAGE03_IMAGE_URL_HERE'
): string {
  const model = presets.video.activeModel;

  if (model === 'grok-imagine') {
    const g = presets.video.grokImagine;
    return JSON.stringify(
      {
        model: 'grok-imagine/image-to-video',
        input: {
          image_urls: [imagePlaceholder],
          prompt,
          mode: g.mode,
          aspect_ratio: g.aspect_ratio,
          duration: durationOverride || g.duration,
          resolution: g.resolution,
          nsfw_checker: g.nsfw_checker,
        },
      },
      null,
      2
    );
  }

  if (model === 'grok-imagine-1.5-preview') {
    const g = presets.video.grokPreview15;
    return JSON.stringify(
      {
        model: 'grok-imagine-video-1-5-preview',
        input: {
          prompt,
          image_urls: [imagePlaceholder],
          aspect_ratio: g.aspect_ratio,
          resolution: g.resolution,
          enable_audio: g.enable_audio,
          duration: durationOverride || g.duration,
          nsfw_checker: g.nsfw_checker,
        },
      },
      null,
      2
    );
  }

  if (model === 'muse-video-2.0') {
    const m = presets.video.museVideo;
    const promptWithRef = prompt.includes('@Image1')
      ? prompt
      : `Use @Image1 as the exact starting frame. ${prompt}`;
    return JSON.stringify(
      {
        model: 'muse/video-2-0',
        input: {
          prompt: promptWithRef,
          reference_images: [imagePlaceholder],
          ratio: m.ratio,
          resolution: m.resolution,
          duration: durationOverride || m.duration,
        },
      },
      null,
      2
    );
  }

  // Default: Google Veo 3.1 Lite (/api/v1/veo/generate)
  const v = presets.video.veo;
  return JSON.stringify(
    {
      model: 'veo3_lite',
      prompt,
      aspect_ratio: v.ratio === '9:16' ? '9:16' : '16:9',
      imageUrls: [imagePlaceholder],
    },
    null,
    2
  );
}

# Stage 03b · Step 02 — Video Starting-Frame Wrapper (`muse/video-2-0`)

> **Trigger:** `/api/kie/video` when `activeModel === 'muse-video-2.0'` and a reference frame URL is supplied without `@Image1`
> **Inputs:** `RAW_PROMPT` (the animation clip's motion prompt)

## Prompt Template

Use @Image1 as the exact starting frame and preserve its 2D illustration style. {{RAW_PROMPT}}

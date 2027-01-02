# Prompts Library (`prompts/`)

All AI instructions, stage prompts, image style-anchor templates, and animation prompt wrappers live in this folder, organized by **Stage** and **Step**.

The backend reads these `.md` files **live from disk on every generation click**—any edits you save take effect immediately without restarting the server or rebuilding the app.

## Folder Map

- **`stage_01_research/`**
  - `step_01_research_and_blueprint.md` — Extracts Claim Ledger, Calculations, Gaps/Conflicts & Story Blueprint from uploaded Stage 00 PDFs/sources.
- **`stage_02_script/`**
  - `step_01_master_script.md` — Writes the Hindi/Hinglish Master Script using Stage 01 output (`storyBlueprint`, `claims`, `calculations`, `gapsAndConflicts`, `prohibitedClaims`). Raw PDFs are not re-sent here.
  - `step_02_retention_polish.md` — Runs the Story & Retention Polish Pass while keeping all numbers, dates, and Claim IDs locked.
- **`stage_03_visuals/`**
  - `step_01_visual_bible.md` — Generates Style Bible, Characters (`C01..`), and Locations/Props (`L01/P01..`).
  - `step_02_scene_image_prompts.md` — Generates scene-batched 16:9 image prompts (`S01_I01..`) per scene.
  - `step_03_style_anchor_frame.md` — Formats the `STYLE_REF` Master Style Anchor image prompt.
- **`stage_03b_animation/`**
  - `step_01_animation_plan_and_prompts.md` — Selects Hook/Middle/End clips, chooses `4s/6s/8s` duration, and writes Google Veo 3.1 Lite motion prompts.
  - `step_02_video_ref_frame_wrapper.md` — Wraps prompts with `@Image1` starting-frame anchoring for `muse/video-2-0`.
- **`stage_04_production/`**
  - `step_01_placement_and_davinci.md` — Generates Image Placement Sheet, Audio Delivery notes, Overlays, and DaVinci Resolve setup.
  - `step_02_music_and_ducking.md` — Generates per-scene Music (`USE`/`MINIMAL`/`OFF`), Suno/Lyria prompts, and Fairlight ducking presets.
- **`stage_05_publishing/`**
  - `step_01_youtube_packaging.md` — Generates Thumbnail concepts, Title options, Description, Chapters & Policy guardrails.
- **`stage_06_audit/`**
  - `step_01_editorial_audit.md` — Runs the independent Quality Director audit across all stages.

## Editing Rules

1. Keep the `## System Instruction` and `## User Prompt` (or `## Prompt Template`) headings intact.
2. Keep `{{PLACEHOLDER}}` names intact—the server substitutes live episode data into them at runtime.
3. Optional toggles use `{{#if FLAG_NAME}} ... {{/if}}` blocks; edit the text inside freely.
4. JSON output schemas stay safely validated in `server.ts`, so editing wording or tone rules here will never break JSON parsing.

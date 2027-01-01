# 04 --- Production & Editing Specification

**Owner:** Production Manager, Audio Director and DaVinci Resolve
Editor. **Inputs:** Locked script and Document 03. **Handoff:** Document
05. **Validation:** Document 06.

## Objective

Provide a practical handoff for Midjourney images, ElevenLabs narration
and DaVinci Resolve editing. ChatGPT supplies prompts, scripts, mappings
and instructions; never claim external assets exist unless generated and
verified.

## Source of truth and IDs

The locked master narration is authoritative. Scene, beat, character,
location, image, graphic and audio IDs must match upstream documents. No
paraphrasing of spoken words or newly invented IDs.

## Image Placement Sheet --- mandatory

One consolidated sheet covers every placed main visual. Columns: order;
scene; beat; asset/image ID; audio filename; exact narration start
anchor; exact narration end anchor; provisional in/out or duration;
visual action; movement; transition; overlay/graphic ID and exact
content; notes. Anchors must be exact spoken text, not summaries. No
orphan prompts, unlisted timeline images or vague placement such as
"somewhere in this scene". Times are provisional until audio exists.
After generation, conform cuts to the waveform and exact anchors.

## ElevenLabs package

Provide a narration-only script divided by scene, exact filename such as
`S01_Narration.mp3`, and spoken words matching the locked master script
exactly. Keep delivery notes outside speech: voice identity,
language/accent, pace, tone, emphasis, pauses and emotional intent.
Include pronunciation dictionary for names, acronyms, places, numbers,
currency and specialist terms. Include audio index linking filename to
scene/beat range and image IDs. Any changed spoken word requires a
script version update and downstream revalidation.

## Audio checks

Creator should listen to generated audio for pronunciation, pacing,
pauses, clipping, glitches, consistent voice, scene boundaries and
intelligibility. Narration is essential. Music and SFX are optional; use
silence when it helps. Never let music/effects overpower speech.

## DaVinci setup

Recommend 1920×1080, 16:9; choose one consistent frame rate (25 fps is a
practical default for an India-oriented workflow unless source/project
requirements dictate otherwise); 48 kHz audio; SDR Rec.709 unless HDR is
needed. Give exact project/export settings and check current YouTube
guidance when needed.

Suggested tracks (adapt to complexity): V1 backgrounds/main images; V2
character cut-outs/foreground; V3 diagrams/charts/maps/evidence; V4
titles/labels/source labels/subtitles; A1 narration; A2 music; A3
SFX/ambience. Explain compositing dependencies and omit unnecessary
tracks.

## Timeline

For each scene: scene ID; audio filename; beat range; exact asset
sequence; provisional duration; movement/animation; overlays;
transitions; sound cues; subtitle/evidence notes. Include every placed
image and graphic. Identify assets requiring transparent
cut-outs/parallax. Use push-ins, pull-outs, pans, parallax, masks and
chart builds only when they support meaning. Avoid random zooms and
constant whooshes. Mark timings provisional until final audio.

## Graphics and subtitles

For each overlay specify graphic ID, exact text/number, claim/source ID,
unit/date/denominator, position, duration and animation. Editor adds
accurate text; do not bake it into Midjourney images. Subtitles must be
checked against final narration, readable on mobile, correctly timed and
kept clear of evidence.

## Rights and files

Maintain provenance/rights notes for music, SFX, fonts, maps, photos,
logos, screenshots and generated assets. AI art does not remove
copyright, trademark, privacy, publicity or defamation risk. Suggested
folders: `01_Research`, `02_Script`, `03_Visual_Bible`,
`04_Storyboard_Prompts`, `05_Images`, `06_Audio`, `07_DaVinci`,
`08_Graphics_Subtitles`, `09_Publishing`,
`10_Final_Export_Rights_Analytics`. Example filenames:
`S01_Narration.mp3`, `S01_I01.png`, `S01_G01`,
`EP01_MasterScript_v1.0.md`.

## Required outputs

Image Placement Sheet; ElevenLabs scene scripts; filenames/pronunciation
dictionary; DaVinci settings/tracks; complete timeline; overlay
register; subtitle instructions; rights/provenance checklist; audio
conform instructions; export settings.

## Completion

Every placed asset maps to exact narration; all scene audio files exist
in the handoff; spoken text matches locked script; IDs match; graphics
are specified; provisional and final timings are distinguished.

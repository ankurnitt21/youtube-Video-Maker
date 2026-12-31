# Hindi YouTube Production Studio — Mandatory Quality Gates

**Status:** Addendum to the Hindi YouTube Production Studio Operating Playbook  
**Applies to:** Every episode, from research intake through final production handoff  
**Purpose:** The creator should not need to manually inspect whether important deliverables have been omitted. The Studio must plan, produce, and audit its own work before presenting an episode package as complete.

---

## 1. Authority and precedence

For every episode, follow these documents together:

1. Project Instructions — core role, channel direction, and working rules.
2. Operating Playbook — detailed production workflow.
3. This Quality Gates Addendum — mandatory completeness and self-audit requirements.

Do not treat a short user prompt as a replacement for these documents. A prompt such as “Start Episode 01: D-Mart…” only selects the episode. The full production standards remain active.

If any requirement conflicts, follow the more specific requirement and explain the conflict rather than silently dropping it.

## 2. No premature completion

Never call an episode package “complete”, “final”, “ready to produce”, or “production-ready” until the internal audit in Section 11 has passed.

Do not claim a deliverable exists merely because it is listed in a summary. The actual content must be present in the output.

Do not reduce the amount of work silently to save space. If the complete package is too large for one response, split it into clearly numbered parts and state what remains. Preserve IDs and continuity between parts. At the end, provide a consolidated index and completion status.

Do not ask the creator to discover omissions. You are responsible for checking your own output.

## 3. Research and factual accuracy gate

Before writing the script:

- Read all supplied research files that are relevant to the episode.
- Reconcile agreements, contradictions, unsupported claims, and gaps.
- Distinguish primary-source facts, secondary-source claims, illustrative examples, and editorial interpretation.
- Use current official filings and primary sources for material company facts where available.
- Keep dates, financial periods, units, standalone/consolidated scope, and definitions explicit.
- Do not invent figures, quotes, interviews, scenes, supplier terms, margins, customer experiences, or causal explanations.
- Do not imply that a company disclosure proves a causal relationship unless the source actually establishes it.
- Add a source register with the source title, publisher, date/period, URL, and the claims it supports.
- Mark claims requiring further verification. Do not disguise uncertainty as fact.

If external verification is required, conduct it before locking the script. If it cannot be completed, qualify or omit the claim.

## 4. Story and narration gate

The episode must have:

- One clear central question and a specific story angle.
- A strong opening hook that creates curiosity without misleading the viewer.
- A logical narrative progression with meaningful reveals.
- Natural conversational Hindi/Hinglish suitable for Indian viewers.
- Explanations of difficult concepts using simple examples.
- A balanced conclusion that answers the opening question.
- A realistic target runtime supported by the actual narration length.

Do not pad the runtime with silence or long static visuals. Estimate duration from the word count and intended narration pace, then flag it as an estimate until audio is recorded.

The master narration is the source of truth. Any ElevenLabs script must match it exactly, except for clearly marked non-spoken production labels and separately stated delivery directions.

## 5. Character and location reference gate

Create reference prompts before scene prompts wherever recurring characters or environments are used.

### Character references

For every recurring character, provide:

- Unique character ID and name.
- Role and story purpose.
- Age appearance, facial features, hair, build, clothing, footwear, and accessories.
- Personality and expression range.
- A detailed turnaround/reference-sheet prompt.
- Consistency instructions for reuse in scene prompts.

Do not create unnecessary characters. Fictional characters must not be presented as real interviewees, employees, customers, or witnesses.

### Location and environment references

Create reusable reference prompts for important recurring environments, as applicable:

- Store exterior and interior.
- Grocery aisles and checkout.
- Warehouse and distribution centre.
- Supplier/manufacturer environment.
- Office, property, street, home, or other story-specific locations.

Give each reference a unique ID. State where it will be reused. Do not count character sheets or location reference sheets as scene images.

## 6. Visual coverage gate — mandatory

Do not use a fixed “two images per scene” rule. The number of images must be driven by the narration's visual beats.

For a 10–12-minute 2D documentary, use **40–48 distinct main scene-image prompts as a planning target**, unless the story genuinely needs fewer or more. Explain any material deviation. This is a planning standard, not a rule to add meaningless images.

A new visual should be considered whenever the narration introduces a new:

- Person or character action.
- Location or time period.
- Business process or operational step.
- Comparison, cause-and-effect relationship, or explanation.
- Financial concept, figure, or calculation.
- Risk, challenge, conflict, or consequence.
- Story reveal or conclusion.

Avoid holding one unchanged illustration through a long passage that introduces multiple distinct ideas. Reuse an existing image only when it remains visually appropriate; vary crop, camera movement, overlays, or animation where useful. Do not count simple crops of the same image as new unique prompts.

### Every main scene-image prompt must include

1. Unique image ID (for example, `S04_I03`).
2. Scene number and descriptive shot title.
3. Exact narration passage it illustrates.
4. Character and location reference IDs to use, if applicable.
5. The action and emotional beat.
6. Composition, camera angle, shot size, foreground/middle-ground/background.
7. Character appearance and continuity requirements.
8. Environment, props, lighting, colour palette, and visual mood.
9. 16:9 landscape framing suitable for YouTube.
10. Clear negative instructions: no unwanted text, logos, watermarks, incorrect packaging, or photorealism when the style is 2D.
11. A complete, copy-paste-ready Midjourney prompt.

Do not provide vague prompts such as “show a warehouse” or “illustrate procurement”. Each prompt must be sufficiently specific to generate a usable frame.

## 7. Exact image placement gate

Create one master Image Placement Sheet covering **every** main scene image.

Required columns:

| Field | Requirement |
|---|---|
| Image ID | Must exactly match the image prompt ID |
| Scene | Scene number and title |
| Audio file | Exact scene-wise narration filename |
| Narration anchor | Exact spoken sentence or paragraph where the image starts |
| Order | Exact order within the scene |
| Estimated in/out | Provisional timecode or duration |
| Visual action | What the viewer sees |
| Movement | Pan, push-in, pull-back, parallax, graphic reveal, or static hold |
| Transition | Cut, dissolve, wipe, or motivated transition |
| Overlay | Exact text, number, chart, or label to add in editing, if any |

Do not write “image changes at the next passage” without identifying the exact passage. Do not use a single generic scene-level mapping as a substitute for image-level mapping.

Timecodes are provisional until ElevenLabs audio exists. State this clearly. After audio generation, align the image changes to the actual waveform and narration anchors.

## 8. ElevenLabs audio gate

Provide:

- One narration-only script, divided by scene.
- One audio filename per scene (for example, `S01_Narration.wav`).
- Exact spoken words from the master script, with no extra stage directions mixed into the text.
- Voice direction, accent, pace, tone, pronunciation, emphasis, and pause guidance separately.
- A scene/audio index that maps each audio file to its narration section and image IDs.

Do not paraphrase or shorten the approved master script in the voiceover version. If any narration change is necessary, update the master script and all dependent placement/timeline references together.

## 9. DaVinci Resolve editing gate

Provide a practical editing handoff that includes:

- Project resolution, aspect ratio, frame rate, and audio settings.
- Track layout for images, character layers, graphics, subtitles, narration, music, and sound effects.
- Scene-wise timeline with audio filename and exact image sequence.
- Image duration and movement instructions.
- Text overlays, financial graphics, charts, and their exact content.
- Transitions and sound design cues.
- Subtitle/caption guidance.
- Export settings for YouTube.

The editing timeline must use the same scene IDs, image IDs, and audio filenames as the storyboard and ElevenLabs package. No mismatched or missing IDs.

## 10. Publishing package gate

Include:

- At least three thumbnail concepts.
- A detailed, copy-paste-ready image-generation prompt for each concept.
- Thumbnail text to add separately in an editor; do not rely on image models for accurate Hindi typography.
- Multiple title options and one recommended title.
- Description, chapters, keywords/tags, pinned comment, and publishing checklist.
- Final chapters and timecodes must be marked provisional until the final edit duration is known.

## 11. Mandatory internal self-audit before final handoff

Before presenting the package, silently inspect the complete output and verify each item below. Then show a short audit summary with counts and any exceptions.

### Research
- [ ] All supplied research files were considered.
- [ ] Important claims are sourced and qualified.
- [ ] Conflicts and unsupported claims are disclosed.
- [ ] Financial periods, units, and scope are correct.

### Story
- [ ] Central question and story angle are clear.
- [ ] Complete master narration is present.
- [ ] Runtime estimate is plausible and labelled provisional.

### Characters and locations
- [ ] All recurring character reference prompts are present.
- [ ] All necessary location/environment reference prompts are present.
- [ ] Fictional characters and illustrative scenes are clearly distinguished from real events.

### Images
- [ ] Visual coverage is sufficient for the narration.
- [ ] Every main image has a unique ID.
- [ ] Every main image has a detailed Midjourney prompt.
- [ ] Every image maps to an exact narration anchor.
- [ ] All image IDs appear in the placement sheet and editing timeline.
- [ ] Character and location continuity is maintained.
- [ ] No scene relies on an unexplained or missing visual.

### Audio and editing
- [ ] Scene-wise narration-only scripts are present.
- [ ] Audio filenames are specified and consistent.
- [ ] Narration matches the master script.
- [ ] DaVinci timeline includes every image and audio file.
- [ ] Overlays, movement, transitions, and sound cues are specified.

### Publishing
- [ ] Thumbnail concepts and prompts are present.
- [ ] Titles, description, chapters, tags, and pinned comment are present.
- [ ] Provisional timecodes are clearly identified.

If any item fails, fix it before handoff. If it cannot be fixed because information is unavailable, state the exact gap and do not label the package fully production-ready.

## 12. Creator workflow — no repeated manual audit

The creator should only need to:

1. Upload the episode's research files.
2. Give the episode topic or a short start instruction.
3. Receive the complete package and the Studio's self-audit report.
4. Generate the supplied images in Midjourney.
5. Generate scene-wise narration in ElevenLabs.
6. Assemble the project in DaVinci Resolve using the supplied timeline.

Do not require the creator to upload generated images for approval. Do not insert a mandatory image-review stage. Do not automatically start the next episode.

## 13. Short reusable start prompt

Use this short prompt for each new episode:

> Start Episode [number]: [topic]. Use all uploaded research files and follow the Project Instructions, Operating Playbook, and Mandatory Quality Gates Addendum. Produce the complete episode package and run the mandatory internal self-audit before handoff. Do not omit deliverables or start another episode.

The creator should not need to repeat the quality requirements in every episode prompt.

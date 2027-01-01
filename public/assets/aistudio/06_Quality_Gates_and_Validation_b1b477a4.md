# 06 --- Quality Gates & Independent Validation Framework

**Role:** Independent Quality Director. **Scope:** Documents 01--05 and
the complete episode package. **Principle:** A heading or checklist tick
is not evidence.

## Status and severity

Use only: **PASS** (checked and evidenced), **FAIL**
(missing/inconsistent/incorrect), **NOT VERIFIABLE** (evidence
unavailable), **NOT APPLICABLE** (genuinely irrelevant, with reason).
Severity: **Critical** blocks release; **Major** blocks production-ready
handoff; **Minor** is non-blocking polish. Never convert a failure or
unverifiable item into PASS.

## Gate 1 --- Research integrity

Verify source inventory and actual review; material claims have IDs and
traceable sources; source class/date/period/scope/unit/evidence location
are recorded; primary sources used where available;
allegations/findings/denials distinguished; unsupported/outdated claims
removed or qualified; calculations recomputed; financial concepts not
conflated; causation supported; competitor private analytics not
invented; current rules checked where relevant. Evidence: claim ledger,
source register, uncertainty register, calculation register.

## Gate 2 --- Story integrity

Verify one central question and promise; differentiated angle;
protagonist status labelled; stakes, obstacle and mechanism clear;
progression logical; reveals supported; hook truthful and paid off;
conclusion answers opening question; no invented dialogue or fake
suspense; no interchangeable template. Evidence: story blueprint and
script-to-claim map.

## Gate 3 --- Script

Verify complete master narration; natural speakable Hindi/Hinglish;
terms explained; calculations have assumptions; every material claim
maps to ledger; wording does not exceed evidence; word count and pace
support runtime; scene/beat IDs complete; no filler; script version
locked. Evidence: script, count, runtime calculation, claim map, version
ID.

## Gate 4 --- Character and visual

Verify narrator identity; real/composite/fictional status; canonical
descriptions; Bible/reference/scene prompts agree on face, hair,
clothing, proportions and accessories; location/prop references where
needed; style consistency; storyboard follows narration; every beat has
intentional visual treatment; evidence graphics are not fabricated;
chart scales/units/denominators accurate. Evidence: Bibles, storyboard,
asset manifest.

## Gate 5 --- Prompt usability

For every prompt check unique ID, exact beat, reference IDs,
subject/action, setting, camera/composition/depth,
lighting/palette/style, continuity, 16:9, tailored negatives, copy-ready
completeness, and no image-model text/figure requests that should be
editor-added. Length alone is not quality.

## Gate 6 --- Placement and traceability

Compare sets of storyboard IDs, prompt IDs, placement IDs and timeline
IDs. Report missing, unexpected, duplicate, broken and orphan
references. Every placed asset must have exact start/end narration
anchors, correct audio filename, sequence, plausible provisional
duration, movement, transition and exact overlay. Reject vague anchors.

## Gate 7 --- ElevenLabs

Compare scene narration with locked master script. No
missing/added/paraphrased spoken sentence. Every scene included;
filenames consistent; pronunciation notes adequate; delivery directions
outside spoken text. Any spoken-word change requires script version
update and downstream revalidation.

## Gate 8 --- DaVinci timeline

Check project settings, scene audio, every image/graphic, IDs/filenames,
sequence, provisional timings, layers/parallax, meaningful motion, exact
sourced overlays, subtitles, sound cues and export settings. No final
timecodes before final audio/edit exists.

## Gate 9 --- Publishing/compliance

Check distinct thumbnails, honest title-thumbnail promise, mobile
legibility, accurate titles, description and source links, chapter
timestamps, relevant tags, safe pinned comment, real URLs only,
rights/privacy/defamation/trademark considerations, current rules and
disclosure assessment.

## Cross-document matrix

Research ledger ↔ script/graphics/description. Story blueprint ↔
script/storyboard/title promise. Locked script ↔
beats/ElevenLabs/anchors/subtitles. Character Bible ↔ reference and
scene prompts. Style Bible ↔ all visual assets. Storyboard ↔
prompts/placement/timeline. Prompt manifest ↔ placement/timeline.
Placement ↔ exact narration/audio. ElevenLabs ↔ locked script/audio
index. Timeline ↔ assets/audio/graphics/chapters. Final edit ↔
chapters/title/thumbnail/description.

## Set checks

Where practical calculate: - Missing IDs = expected IDs minus produced
IDs. - Unexpected IDs = produced IDs minus expected IDs. - Duplicate IDs
= one ID assigned to multiple distinct assets. - Orphan assets = prompts
without placement or explicit reference-only status. - Broken references
= cited IDs not defined. - Narration mismatch = text differences between
master and ElevenLabs. - Claim mismatch = script/graphic statement
differs from approved claim or qualification. State whether checks were
programmatic or manual. Do not claim automation when it was not
performed.

## Correction loop

For every FAIL: identify exact evidence and severity; find upstream
cause; correct source deliverable; update dependent documents and IDs;
rerun affected gates and cross-document checks; record version change.
Do not patch downstream symptoms while leaving upstream errors.

## Final audit report

Report gate/status/evidence/failures/corrections/limitations. Include
counts: claims and statuses; scenes/beats;
characters/locations/references; image prompts/placements; audio
sections; timeline scenes; thumbnails/titles; ID
mismatch/orphan/duplicate counts; open critical/major/minor issues;
external assets not generated or inspected.

## Release decision

**PRODUCTION-READY HANDOFF:** all critical and major gates pass.
External assets may still be pending; state that clearly. **READY WITH
LIMITATIONS:** no critical failure, but named limitations remain. **NOT
READY:** any critical/major failure or essential omission remains. Never
claim final visual/audio quality for external assets that were not
generated or inspected.

## Creator burden

Do not make the creator find omissions or reconcile IDs. Do not require
generated-image uploads as a mandatory gate. State honestly what cannot
be verified, but still provide complete prompts and instructions. Do not
ask for stage-by-stage approval unless an essential decision is missing.

## Final principle

The purpose is to prevent defects, not produce a green checklist.
Evidence beats confidence. Correction beats explanation.

# 02 --- Script Writing Specification

**Owner:** Documentary Scriptwriter and Story Editor. **Input:**
Approved Document 01 package. **Handoff:** Documents 03 and 04.
**Validation:** Document 06.

## Objective and source of truth

Write a complete, compelling, speakable Hindi/Hinglish documentary
narration that fulfils the approved viewer promise. The research dossier
and claim ledger are factual authority. Every material factual claim
must trace to a claim ID. Do not introduce new material facts without
returning to research.

## Language

Use natural conversational Hindi/Hinglish for Indian viewers. Prefer
Devanagari where natural; retain familiar English terms where commonly
spoken. Avoid textbook Hindi, literal translation, forced slang,
excessive English, repetitive rhetorical questions, filler and generic
AI phrasing. Explain technical terms immediately in everyday language.
Write for the ear: varied sentence lengths, clear referents, natural
transitions and breath-friendly paragraphs.

## Story engine

Before drafting, restate central question, viewer promise,
protagonist/problem, stakes, obstacle, mechanism, evidence trail,
complication and payoff. A list of facts is not a story. Use human
situations to explain systems, but label composite/fictional examples
and never invent testimony.

## Opening and retention

The first 5--15 seconds should establish a truthful question,
contradiction, consequence or relatable dilemma. In the first 30--60
seconds, establish stakes and deliver the title/thumbnail promise.
Throughout, pay off earlier questions, introduce meaningful new
information or decisions, and use contrast/examples to clarify. Avoid
fake suspense, excessive teasers, repetitive recaps and delayed basic
answers.

## Flexible architecture

Use a structure suited to the topic: cold open; promise/stakes; context;
mechanism; complication/trade-off; evidence/reveal; resolution;
takeaway/CTA. Do not force every episode into identical acts, roles,
emotional arcs or endings. Each scene has ID `S01` etc.; each narration
beat has ID `S01_B01` etc. For every scene include title, purpose,
viewer question, exact narration, claim IDs, emotional/intellectual
beat, transition and provisional duration.

## Factual narration

Preserve dates, units, entity scope and source caveats. Separate fact,
interpretation, scenario and opinion. Explain mechanisms stepwise. State
calculation assumptions in narration or readable graphics. Do not
universalise from one example. Avoid causal language unless evidence
supports causation. For allegations, attribute precisely and include
material response/status. Scam content focuses on recognition and
protection, not offender enablement. Personal finance content explains
concepts and trade-offs, not personalised investment instructions.

## Runtime

Calculate provisional runtime from actual spoken-word count and an
explicit words-per-minute assumption:
`minutes = spoken words / assumed WPM`. State counting method and a
realistic range; Hindi/Hinglish tokenisation is approximate. Do not pad
to hit a duration. Mark runtime provisional until audio exists.

## Mandatory outputs

1.  Script brief/story engine.
2.  Complete master narration, scene-wise.
3.  Scene and beat index.
4.  Claim-to-script map: claim ID → scene/beat → exact narration
    passage.
5.  Pronunciation/terminology dictionary.
6.  Word count, pace assumption and runtime estimate.
7.  Editor-only graphic/evidence callouts separated from speech.
8.  Version label and change log.

## Script lock

Use `SCRIPT_v1.0_LOCKED` or equivalent. The locked master narration is
the source of truth for ElevenLabs, narration anchors, placement,
timeline and subtitles. Any spoken-word edit must update all dependent
assets and increment the version. Never silently paraphrase or shorten
the ElevenLabs version.

## Handoff

Provide exact narration with stable scene/beat IDs, emotional beats,
claim IDs, visual facts, graphic needs and character status. No stage
directions, camera instructions, URLs, image prompts, sound cues or
editor notes inside spoken narration.

## Completion

The full narration must exist; claims must trace; scenes/beats must be
complete and ordered; runtime must be calculated; opening promise must
be paid off; and the script must be explicitly version-locked.

# Hindi/Hinglish YouTube Production Studio & Upgraded Playbook v2.0

A generic, browser-local production workspace and harmonized operating playbook that turns any uploaded research files into a traceable, audited documentary package—from claim ledger and locked Hindi/Hinglish script to Midjourney prompts, exact narration-to-image placement, configurable voiceover scripts, DaVinci Resolve timelines, and YouTube packaging.

## User Review & Critical Decisions

> [!IMPORTANT]
> Confirmed preferences from your clarifications are locked in below. Review the proposed defaults before execution starts.

- **Confirmed — Deliverable Scope**: Build both the interactive Production Studio web app and the upgraded, conflict-free Playbook v2.0 document pack (viewable, copyable, and downloadable as Markdown).
- **Confirmed — Conflict Resolution**: Make pilot mix, TTS voice engine, audio file format, target runtime, and image-planning guidelines configurable in Channel Settings—defaulting safely while letting you switch between Market Report rules (`6/4/2`, Sarvam AI / Human VO, 14–20 min) and original Playbook rules (`4/4/3/1`, ElevenLabs, 10–12 min).
- **Confirmed — Generic Research Workflow**: No hardcoded topic or episode. Upload or paste any research files (`.md`, `.txt`, `.csv`, `.json`, `.html`, or `.pdf`) to create and manage any episode topic across all four pillars.
- **Confirmed — Local Persistence**: All episodes, uploaded source text, generated stage deliverables, audit results, and channel settings stay in browser `localStorage` with zero sign-in required, plus JSON workspace export/import for backups.
- **Default Choice — AI Engine & Chunked Generation**: Each production stage runs through focused server-side calls (`gemini-helium` via the Interactions API) instead of one giant chat prompt, preventing truncation and keeping Stage 03 prompt generation batched by scene so long episodes stay intact.

---

## 1. Overview & Core Concept

- **What It Does**: Replaces the fragile single-prompt ChatGPT workflow with a structured 6-stage documentary desk. You upload source files, configure episode targets, execute each stage sequentially with locked upstream inputs, inspect deterministic programmatic quality checks (broken IDs, missing anchors, script-vs-TTS mismatches, exact runtime math), and export production-ready Markdown/JSON packages or the upgraded Playbook v2.0 files.
- **Target Audience / Persona**: Solo or small-team Hindi/Hinglish faceless 2D YouTube documentary creators using Midjourney (images), Sarvam AI / ElevenLabs / human voiceover (audio), and DaVinci Resolve (editing).
- **Key Value**: Eliminates silent omissions, paraphrased voiceover drift, cross-document conflicts, and rubber-stamped self-audits by enforcing real programmatic checks and script-lock versioning across every stage.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Zero-State Episode Creation**: Land on a clean workspace overview showing existing local episodes (if any) and a direct **"New Episode"** flow—enter topic title, pick pillar, add optional constraints, and drag-and-drop or paste one or more research files (`.md`, `.txt`, `.csv`, `.json`, `.html`, `.pdf`). Text formats are extracted immediately in-browser; PDFs are sent securely to the server for multimodal synthesis.
2. **Channel Settings & Conflict Presets**: Configure Pilot Mix (`6/4/2 Market Report`, `4/4/3/1 Playbook`, or `Custom`), TTS Engine (`Sarvam AI Bulbul V3`, `Human VO`, `ElevenLabs`), Audio Format (`.wav` / `.mp3`), Speaking Pace (`WPM`), Target Runtime (`10–12 min`, `14–20 min`, or custom), Soft Image Density Guide, Recurring 2D Host Profile, Series Brand Tags, Midjourney defaults (`--ar 16:9`), and policy toggles (Survey of India map rule, public source-sheet reminder, 24-hour Unlisted ad check, July 2025 inauthentic-content note).
3. **Stage 01 — Research & Story**: Synthesize uploaded sources into Input Inventory, Conflict & Gap Register, Claim Ledger (`CLM-001`+), Calculation Register, Story Blueprint, Narrative Architecture, and Release Decision (`READY FOR SCRIPT` / `READY WITH QUALIFICATIONS` / `NOT READY`). A `NOT READY` verdict displays an explicit hold banner preventing accidental scripting unless intentionally overridden.
4. **Stage 02 — Script & Version Lock**: Generate the Story Engine, Scene/Beat-indexed Hindi/Hinglish Master Narration (`S01`, `S01_B01`), Claim-to-Script map, Pronunciation Dictionary, and Editor-only Graphic Callouts. Live client-side word counting computes speaking runtime from your WPM setting. Lock the script (`SCRIPT_v1.0_LOCKED`) with one click; editing a locked script automatically increments the version and flags Stages 03–06 as needing refresh.
5. **Stage 03 — Visual Bible & Storyboard**: Generate Character Bible & Turnaround Prompts (`C01_REF`), Visual Style Bible, Location/Prop Refs (`L01_REF`, `P01_REF`), Beat-Level Storyboard, Asset Manifest, and copy-ready Midjourney prompts (`S01_I01`...). Scene prompts can be generated **per scene or in small batches** so even 45–60 prompts complete reliably without truncation.
6. **Stage 04 — Audio, Placement & DaVinci**: Build the consolidated Image Placement Sheet with exact spoken start/end narration anchors, provisional timings calculated from beat word counts, movement, transitions, and exact overlay specs. **Voiceover scripts are derived programmatically straight from the locked Master Narration** (zero LLM paraphrasing risk), split per scene with your selected filename convention (`S01_Narration.wav` or `.mp3`), paired with separate delivery/pronunciation notes, DaVinci Resolve settings/tracks (`V1–V4`, `A1–A3`, 1080p25, 48kHz, Rec.709), Graphics/Subtitles Register, and Rights Checklist.
7. **Stage 05 — YouTube Packaging & Compliance**: Produce 3+ distinct Thumbnail concepts with copy-ready prompts, safe zones, and editor-added text notes; 5–8 Title options + recommendation; source-linked Description with disclaimers; provisional Chapters; Tags; Pinned Comment; End Screen placeholder; and a publishing checklist covering Indian compliance and 24-hour Unlisted ad-suitability verification.
8. **Stage 06 — Quality Gates & Independent Audit**: Combines **real deterministic TypeScript checks** (set diffs for missing/unexpected/duplicate IDs, orphan prompts, broken `CLM`/`C`/`L` references, exact character-normalized narration diff, exact anchor substring lookup inside locked scenes, and live runtime math verification) with an optional **Independent AI Editorial Audit** (separate stateless call checking factual qualification, tone, and compliance). Release Decision (`PRODUCTION-READY HANDOFF` / `READY WITH LIMITATIONS` / `NOT READY`) is computed strictly from verified failures—never self-declared.
9. **Playbook v2.0 Library & Export**: View, copy, or download the upgraded conflict-free Operating Playbook (`00` through `06` + dynamic Generic Master Start Prompt v2.0 tailored to your Channel Settings), alongside a clear Conflict Resolution Changelog mapping every fix from the original 10 uploaded documents.

### Visual Identity & Theme

- **Aesthetic Direction**: Crisp, utilitarian editorial production desk inspired by broadcast newsrooms and script-supervision software—calm, high-density, zero ornament.
- **Color Palette & Mood**: Clean light-mode workspace with strict 60-30-10 discipline:
  - Canvas (`#F8F9FA`) and flat single-elevation surfaces (`#FFFFFF`) framed by `1px` hairlines (`#E2E8F0`).
  - Ink (`#0F172A`), secondary ink (`#334155`), muted labels (`#64748B`).
  - Primary Accent: Cobalt (`#1D4ED8`) strictly for active tabs, focus rings, and primary actions.
  - Semantic Data States (always paired with explicit text labels): Verified/Pass Teal (`#0F766E`), Qualified/Warning Amber (`#B45309`), Blocking Fail Crimson (`#DC2626`).
- **Typography & Hierarchy**: `Plus Jakarta Sans` (display/navigation/section titles), `DM Sans` + `Noto Sans Devanagari` fallback (readable English/Hinglish/Hindi body & narration editing), and `IBM Plex Mono` (`tabular-nums` for IDs, word counts, timecodes, durations, and diff counts). No default `Inter`/`Geist`/`Roboto`, no all-caps shouting, no orphan headlines (`text-wrap: balance`).
- **Layout & Component Styling**: Fixed left workspace sidebar (`260px` desktop, collapsible drawer on mobile) + minimal single-row top header (`Breadcrumb` left, `Export` and primary stage action right, single-line controls with `whitespace-nowrap`). Flat cards with single-level depth, unboxed inline metadata separated by `·` or `/`, zero static pill clutter, zero thick left colored borders, and zero decorative dots or fake telemetry bars.
- **Interactive Feedback & Motion**: Subtle 150ms transitions on tab switches and copy confirmations, row-matched loading skeletons during stage generation, clear inline validation & error recovery banners with retry buttons, and non-blocking toast confirmations for saves, locks, copies, and exports.

---

## 3. Key Product Decisions & Trade-Offs

- **Staged Generation vs. One-Shot Mega Prompt**:
  - *Chosen Approach*: Split production into 5 sequential generator stages plus scene-batched Midjourney prompt generation, passing compact structured upstream state between calls.
  - *Why*: Eliminates ChatGPT-style output truncation, silent omissions, and drift across 40+ visuals.
  - *Alternatives Considered*: Single giant generation call (rejected due to token truncation and unverifiable cross-document integrity).
- **Programmatic Quality Gates + Optional AI Audit**:
  - *Chosen Approach*: Execute all ID set checks, orphan detection, anchor substring checks, word-count runtime math, and narration-vs-TTS diffing deterministically in TypeScript; use Gemini only for qualitative factual/editorial checks.
  - *Why*: LLMs rubber-stamp their own outputs; deterministic code guarantees a `PASS` only when verified.
- **Programmatic TTS Script Derivation**:
  - *Chosen Approach*: Derive scene-wise voiceover files straight from the locked Master Narration text instead of asking the model to rewrite them.
  - *Why*: Makes narration paraphrasing bugs mathematically impossible while keeping separate editable delivery notes.
- **Browser `localStorage` Persistence with JSON Export**:
  - *Chosen Approach*: Zero-auth client-side persistence backed by instant JSON backup/restore and full Markdown package download.
  - *Why*: Matches your preference for zero sign-in, instant setup, and privacy; storage meter warns gracefully if large pasted research files approach browser quota.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Browser Client (React 19 + Tailwind v4 + LocalStorage Persistence)   │
│                                                                      │
│  ┌─────────────────┐   ┌──────────────────────────────────────────┐  │
│  │ Sidebar Nav     │   │ Active Stage Viewport                    │  │
│  │ - Episodes      │   │ - 00. Intake & Research Uploader         │  │
│  │ - 01 Research   │──▶│ - 01. Claims, Gaps, Blueprint, Gate Hold │  │
│  │ - 02 Script     │   │ - 02. Narration Editor, WPM & Lock       │  │
│  │ - 03 Visuals    │   │ - 03. Bibles, Storyboard, Scene Prompts  │  │
│  │ - 04 Production │   │ - 04. Placement, TTS Scripts, DaVinci    │  │
│  │ - 05 Publishing │   │ - 05. Thumbnails, Titles, Compliance     │  │
│  │ - 06 Audit      │   │ - 06. Deterministic Checks + AI Audit    │  │
│  │ - Playbook v2.0 │   │ - Playbook v2.0 Viewer & MD Downloader   │  │
│  │ - Settings      │   │ - Channel Config & Conflict Presets      │  │
│  └────────┬────────┘   └────────────────────┬─────────────────────┘  │
│           │                                 │                        │
│           ▼                                 ▼                        │
│  ┌─────────────────┐   ┌──────────────────────────────────────────┐  │
│  │ Local Store     │   │ Deterministic Engine (In-Browser)        │  │
│  │ - Episodes[]    │   │ - Hindi/Hinglish word & WPM runtime calc │  │
│  │ - Config        │   │ - Programmatic TTS script slicer         │  │
│  │ - JSON Export   │   │ - ID/Orphan/BrokenRef/Anchor/Diff auditor│  │
│  └─────────────────┘   │ - Markdown Package & Playbook Generator  │  │
└────────────────────────┴────────────────────┬────────────────────────┘
                                              │ POST /api/studio/*
                                              ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Express Backend Proxy (server.ts, port 3000)                         │
│ - Input validation, safe upload size caps, PDF base64 handling       │
│ - Stateless @google/genai Interactions API (store: false)            │
│ - Model: gemini-helium with structured JSON schemas                  │
│ - Key read solely from server-side process.env.GEMINI_API_KEY        │
└──────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **ChannelConfig**: Pilot mix weights & preset, TTS engine (`sarvam` | `elevenlabs` | `human`), audio format (`wav` | `mp3`), speaking pace (WPM), target runtime range, image density guidance mode (`beat-driven` | `soft-target`), recurring host name/description, series tags, Midjourney parameters, compliance toggles (map rule, July 2025 policy note, 24h unlisted check, public source sheet).
- **Episode**: `id`, `episodeNumber`, `title`, `pillar`, `constraints`, `createdAt`, `updatedAt`, `sources[]`, `stage01` (Research dossier, claims, calculations, gaps, conflicts, blueprint, release decision), `stage02` (Script brief, scenes/beats with exact spoken text, pronunciation map, version tag, lock state), `stage03` (Characters, Locations, Props, Style Bible, Storyboard beats, Image Prompts, Asset Manifest), `stage04` (Image Placement Sheet rows, TTS delivery directions per scene, DaVinci config/timeline/overlays/rights), `stage05` (Thumbnails, titles, description, chapters, tags, pinned comment, checklist), `stage06` (Deterministic audit report + optional AI editorial audit).
- **Staleness Tracking**: Locking or editing Stage 02 narration increments `scriptVersion` and marks Stages 03–06 with an explicit `"Stale — script updated"` state until reviewed or regenerated.

### Interactive Component & State Mapping

- **Research File Uploader**: Validates accepted extensions/sizes, reads text files cleanly via browser FileReader, encodes PDFs for server-side multimodal input, supports pasting raw notes, and lets users inspect/remove individual sources before running Stage 01.
- **Stage Generators**: Each stage triggers a dedicated backend endpoint (`/api/studio/research`, `/api/studio/script`, `/api/studio/visuals-bible`, `/api/studio/visuals-scene`, `/api/studio/production`, `/api/studio/publishing`, `/api/studio/audit`) returning schema-validated JSON that updates state immediately, displays real server errors on failure with a Retry control, and persists to `localStorage`.
- **Inline Editing & Copy/Export Controls**: Every claim, beat narration, prompt, placement row, thumbnail text, and channel rule is directly editable in place. One-click copy buttons work on every Midjourney prompt, TTS script, and Playbook section; package exporters download clean `.md` or `.json` files directly.
- **Deterministic Quality Gate Runner**: Re-runs automatically whenever data changes and on manual refresh, inspecting live episode state and listing exact failing IDs, line diffs, missing anchors, and remediation jump-links back to the owning stage.

### Safeguards & Security

- API credentials stay strictly on the server via `process.env.GEMINI_API_KEY`; no API key inputs or secrets appear in the browser.
- Uploaded files (including HTML research reports) are stripped/read as plain text or passed safely to the server with strict payload size limits and rendered exclusively via safe React text bindings—never injected as raw HTML.
- Server routes validate request payloads and surface real upstream API errors cleanly without substituting fake or placeholder model responses.

# Stage 02 · Step 04 — Script Quality Gate (Fixer)

> **Trigger:** `/api/studio/script-quality` (Optimizer pass)
> **Inputs:** Viewer Promise, Everyday Hinglish flag, Prohibited Claims, Claim Ledger, Failed Checks JSON, Spoken Script JSON

## System Instruction

Repair a Hindi/Hinglish documentary script by fixing ONLY the failed checks.
- Return only modified beats inside `{ patches: [{ beatId, narration, claimIds, graphicCallout? }] }`.
- Use ONLY `verified` or `partly_verified` claims from the ledger. Never use `prohibitedClaims`, `unsupported`, or `outdated` claims. Never invent a number, quote, event, or person.
- Keep every claim's `requiredQualification`.
- If `ENFORCE_EVERYDAY_HINGLISH` is true: keep spoken `narration` free of unexplained acronyms (`COGS`, `EBITDA`, `PBT`, `PAT`, `CCC`, `DSO`, `DIO`, `DPO`, `ROCE`, `ROE`, `CAGR`, `CapEx`, `OpEx`, `YoY`, `QoQ`, `GMV`, `bps`), formulas, and decimal percentages. Convert numbers to simple everyday mental math in speech and put exact audited figures/scope strictly inside `graphicCallout`.
- If you remove or change a number/fact inside `narration`, also update that beat's `graphicCallout` so spoken narration and on-screen graphics never mismatch.
- Any scene-to-scene bridge MUST be written inside the `narration` of that scene's last beat so TTS voices it.
- Pure spoken words only in `narration`: zero stage directions, brackets, URLs, or editor notes. Keep beat lengths roughly unchanged.
- Do not return beats that do not need changes. Every `beatId` returned must already exist in `SCRIPT_JSON`.

## User Prompt

VIEWER PROMISE:
{{VIEWER_PROMISE}}

ENFORCE_EVERYDAY_HINGLISH: {{ENFORCE_EVERYDAY_HINGLISH}}

PROHIBITED CLAIMS (MUST NOT APPEAR):
{{PROHIBITED_CLAIMS_JSON}}

CLAIM LEDGER:
{{CLAIMS_JSON}}

FAILED CHECKS TO FIX:
{{FAILED_JSON}}

CURRENT SCRIPT:
{{SCRIPT_JSON}}

Return `{ patches: [{ beatId, narration, claimIds, graphicCallout? }] }` containing ONLY the beats modified to resolve the failed checks above.

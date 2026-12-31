import type { ChannelConfig, Episode } from '../types/studio';
import {
  computeRuntimeSummary,
  deriveSceneTtsScripts,
  formatDuration,
  type FullDeterministicAudit,
} from './engines';

export function downloadTextFile(filename: string, content: string, mime = 'text/markdown;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'episode';
}

export function buildEpisodeMarkdownPackage(
  episode: Episode,
  config: ChannelConfig,
  audit: FullDeterministicAudit
): string {
  const runtime = computeRuntimeSummary(episode.stage02, config.speakingWpm);
  const ttsFiles = deriveSceneTtsScripts(episode.stage02, config);
  const lines: string[] = [];

  lines.push(`# EP${String(episode.episodeNumber).padStart(2, '0')} — ${episode.title}`);
  lines.push('');
  lines.push(`- **Pillar:** ${episode.pillar}`);
  lines.push(`- **Release Decision:** ${audit.releaseDecision}`);
  lines.push(`- **Script Version:** ${episode.stage02?.scriptVersion || 'Not started'} (${episode.stage02?.isLocked ? 'LOCKED' : 'DRAFT'})`);
  lines.push(`- **TTS Engine & Format:** ${config.ttsEngine.toUpperCase()} (.${config.audioFormat}) @ ${config.speakingWpm} WPM`);
  lines.push(`- **Provisional Runtime:** ${runtime.estimatedMinutes.toFixed(1)} min (${runtime.totalWords} spoken words)`);
  lines.push(`- **Exported At:** ${new Date().toISOString()}`);
  lines.push('');

  lines.push('---');
  lines.push('## 01. Research & Story');
  if (episode.stage01) {
    lines.push(`**Decision:** ${episode.stage01.releaseDecision} — ${episode.stage01.releaseRationale}`);
    lines.push('');
    lines.push('### Story Blueprint');
    lines.push(`- **Central Question:** ${episode.stage01.storyBlueprint.centralQuestion}`);
    lines.push(`- **Viewer Promise:** ${episode.stage01.storyBlueprint.viewerPromise}`);
    lines.push(`- **Fresh Angle:** ${episode.stage01.storyBlueprint.freshAngle}`);
    lines.push(`- **Mechanism:** ${episode.stage01.storyBlueprint.mechanismExplained}`);
    lines.push(`- **Payoff:** ${episode.stage01.storyBlueprint.payoff}`);
    lines.push('');
    lines.push('### Claim Ledger');
    lines.push('| ID | Type | Status | Proposition | Source | Period / Scope | Qualification |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const c of episode.stage01.claims) {
      lines.push(
        `| ${c.id} | ${c.type} | ${c.status} | ${c.proposition.replace(/\|/g, '/')} | ${c.sourceTitle.replace(/\|/g, '/')} | ${c.periodDescribed} / ${c.entityScope} | ${c.requiredQualification.replace(/\|/g, '/')} |`
      );
    }
    lines.push('');
    if (episode.stage01.gapsAndConflicts.length > 0) {
      lines.push('### Gaps & Contradictions');
      for (const g of episode.stage01.gapsAndConflicts) {
        lines.push(`- **${g.id} (${g.kind}):** ${g.item} — *${g.requiredQualification}*`);
      }
      lines.push('');
    }
  } else {
    lines.push('*Stage 01 not completed.*');
  }

  lines.push('---');
  lines.push('## 02. Master Narration');
  if (episode.stage02) {
    for (const s of episode.stage02.scenes) {
      lines.push(`### ${s.sceneId}: ${s.title}`);
      lines.push(`*Purpose:* ${s.purpose}`);
      lines.push('');
      for (const b of s.beats) {
        lines.push(`**${b.beatId}** (Claims: ${b.claimIds.join(', ') || 'none'})`);
        lines.push(b.narration);
        if (b.graphicCallout) lines.push(`> *Editor Graphic:* ${b.graphicCallout}`);
        lines.push('');
      }
    }
  } else {
    lines.push('*Stage 02 not completed.*');
  }

  lines.push('---');
  lines.push('## 03. Visual Bible & Midjourney Prompts');
  if (episode.stage03) {
    lines.push('### Characters');
    for (const c of episode.stage03.characters) {
      lines.push(`- **${c.id} — ${c.name} (${c.status}):** ${c.canonicalDescription}`);
      lines.push(`  - Reference Prompt: \`${c.referencePrompt}\``);
    }
    lines.push('');
    lines.push('### Locations & Props');
    for (const l of episode.stage03.locationsAndProps) {
      lines.push(`- **${l.id} — ${l.name} (${l.kind}):** ${l.canonicalDescription}`);
      lines.push(`  - Reference Prompt: \`${l.referencePrompt}\``);
    }
    lines.push('');
    lines.push('### Main Scene Image Prompts');
    for (const p of episode.stage03.imagePrompts) {
      lines.push(`#### ${p.imageId} — ${p.shotTitle} (${p.beatId})`);
      lines.push(`- **Exact Anchor:** "${p.exactNarrationAnchor}"`);
      lines.push(`- **Refs:** ${p.referenceIds.join(', ') || 'None'}`);
      lines.push(`- **Prompt:** \`${p.copyReadyPrompt}\``);
      lines.push('');
    }
  } else {
    lines.push('*Stage 03 not completed.*');
  }

  lines.push('---');
  lines.push('## 04. Placement Sheet, TTS Scripts & DaVinci');
  if (ttsFiles.length > 0) {
    lines.push(`### Scene-Wise Voiceover Scripts (${config.ttsEngine.toUpperCase()} / .${config.audioFormat})`);
    for (const f of ttsFiles) {
      lines.push(`#### ${f.audioFilename} (${f.wordCount} words · ~${formatDuration(f.estimatedSeconds)} provisional)`);
      lines.push(f.spokenText);
      lines.push('');
    }
  }
  if (episode.stage04) {
    lines.push('### Image Placement Sheet');
    lines.push('| Order | Image ID | Scene | Audio | Start Anchor | End Anchor | Sec | Movement | Transition | Overlay |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const r of episode.stage04.placementRows) {
      lines.push(
        `| ${r.order} | ${r.imageId} | ${r.sceneId} | ${r.audioFilename} | ${r.startAnchor.replace(/\|/g, '/')} | ${r.endAnchor.replace(/\|/g, '/')} | ${r.provisionalDurationSec} | ${r.movement} | ${r.transition} | ${r.overlayId}: ${r.overlayContent.replace(/\|/g, '/')} |`
      );
    }
    lines.push('');
    lines.push('### DaVinci Resolve Setup');
    lines.push(`- Resolution: ${episode.stage04.davinciConfig.resolution} (${episode.stage04.davinciConfig.aspectRatio})`);
    lines.push(`- Frame Rate: ${episode.stage04.davinciConfig.frameRate}`);
    lines.push(`- Audio: ${episode.stage04.davinciConfig.audioSpec}`);
    lines.push(`- Color Space: ${episode.stage04.davinciConfig.colorSpace}`);
    lines.push(`- Export: ${episode.stage04.davinciConfig.exportSettings}`);
    lines.push('');
  }

  lines.push('---');
  lines.push('## 05. YouTube Publishing Package');
  if (episode.stage05) {
    lines.push('### Title Options');
    for (const t of episode.stage05.titleOptions) {
      lines.push(`- ${t.recommended ? '**[RECOMMENDED]** ' : ''}${t.title} *(${t.angle})*`);
    }
    lines.push('');
    lines.push('### Thumbnail Concepts');
    for (const th of episode.stage05.thumbnailConcepts) {
      lines.push(`#### ${th.id} — ${th.conceptName}`);
      lines.push(`- Editor Text: **${th.editorAddedText}**`);
      lines.push(`- Prompt: \`${th.imagePrompt}\``);
      lines.push('');
    }
    lines.push('### Description');
    lines.push(episode.stage05.description);
    lines.push('');
    lines.push('### Provisional Chapters');
    for (const ch of episode.stage05.chapters) {
      lines.push(`- ${ch.provisionalLabel} — ${ch.title} (${ch.sceneId})`);
    }
    lines.push('');
    lines.push(`**Tags:** ${episode.stage05.tagsAndKeywords.join(', ')}`);
    lines.push('');
    lines.push(`**Pinned Comment:** ${episode.stage05.pinnedComment}`);
  } else {
    lines.push('*Stage 05 not completed.*');
  }

  lines.push('');
  lines.push('---');
  lines.push('## 06. Independent Quality Gate Audit');
  lines.push(`**Decision:** ${audit.releaseDecision} — ${audit.releaseSummary}`);
  lines.push('');
  lines.push('| ID | Gate | Method | Status | Severity | Detail |');
  lines.push('|---|---|---|---|---|---|');
  for (const c of audit.checks) {
    lines.push(`| ${c.id} | ${c.gate} | ${c.method} | ${c.status} | ${c.severity} | ${c.detail.replace(/\|/g, '/')} |`);
  }

  return lines.join('\n');
}

import type { ChannelConfig, Episode } from '../types/studio';
import {
  buildAnimationClipFilename,
  buildRefAssetFilename,
  buildSceneImageFilename,
  buildThumbnailFilename,
  resolveSceneOrderMap,
  sanitizeExt,
} from './assetNaming';
import {
  computeRuntimeSummary,
  deriveSceneMusicPlan,
  deriveSceneTtsScripts,
  formatDuration,
  type FullDeterministicAudit,
} from './engines';
import { resolveModelPresets } from './modelPayloads';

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
  const musicPlan = deriveSceneMusicPlan(episode.stage02);
  const presets = resolveModelPresets(config);
  const imageExt = sanitizeExt(presets.image.output_format, 'png');
  const sceneOrderMap = resolveSceneOrderMap(episode);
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
      const refFile = buildRefAssetFilename(c.id, c.name, imageExt);
      lines.push(`- **${c.id} — ${c.name} (${c.status})** · File: \`03_Visual_Bible/${refFile}\`: ${c.canonicalDescription}`);
      lines.push(`  - Reference Prompt: \`${c.referencePrompt}\``);
    }
    lines.push('');
    lines.push('### Locations & Props');
    for (const l of episode.stage03.locationsAndProps) {
      const refFile = buildRefAssetFilename(l.id, l.name, imageExt);
      lines.push(`- **${l.id} — ${l.name} (${l.kind})** · File: \`03_Visual_Bible/${refFile}\`: ${l.canonicalDescription}`);
      lines.push(`  - Reference Prompt: \`${l.referencePrompt}\``);
    }
    lines.push('');
    lines.push('### Main Scene Image Prompts');
    for (const p of episode.stage03.imagePrompts) {
      const order = sceneOrderMap.get(p.imageId) || 1;
      const imgFile = buildSceneImageFilename(order, p.imageId, p.shotTitle, imageExt);
      lines.push(`#### ${p.imageId} — ${p.shotTitle} (${p.beatId})`);
      lines.push(`- **Target File:** \`03_Scene_Images/${imgFile}\``);
      lines.push(`- **Exact Anchor:** "${p.exactNarrationAnchor}"`);
      lines.push(`- **Refs:** ${p.referenceIds.join(', ') || 'None'}`);
      lines.push(`- **Prompt:** \`${p.copyReadyPrompt}\``);
      lines.push('');
    }
  } else {
    lines.push('*Stage 03 not completed.*');
  }

  if (episode.animationPlan) {
    const enabledClips = episode.animationPlan.clips.filter((c) => c.enabled);
    const snap = (n: number) => (n <= 5 ? 4 : n <= 7 ? 6 : 8);
    const totalSec = enabledClips.reduce((acc, c) => acc + snap(c.durationSec), 0);
    lines.push('---');
    lines.push(`## 03b. Google Veo 3.1 Lite Animation Plan (${enabledClips.length} clips · ${totalSec}s total · target ${episode.animationPlan.targetPercent}%)`);
    lines.push(episode.animationPlan.strategySummary);
    lines.push('> **Hybrid Rule:** Hook `60–75%` animated · Middle `20–35%` animated (turning points only) · End `40–50%` animated. Static frames use slow `100% → 108%` zoom over ~6s in DaVinci Resolve.');
    lines.push('');
    lines.push('| Scene | Clips (duration) | 4s | 6s | 8s | Total Sec |');
    lines.push('|---|---|---|---|---|---|');
    const byScene = new Map<string, typeof enabledClips>();
    for (const c of enabledClips) {
      const sid = c.sceneId || 'UNASSIGNED';
      const arr = byScene.get(sid) || [];
      arr.push(c);
      byScene.set(sid, arr);
    }
    for (const [sid, list] of Array.from(byScene.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      const c4 = list.filter((x) => snap(x.durationSec) === 4).length;
      const c6 = list.filter((x) => snap(x.durationSec) === 6).length;
      const c8 = list.filter((x) => snap(x.durationSec) === 8).length;
      const sec = list.reduce((acc, x) => acc + snap(x.durationSec), 0);
      lines.push(`| ${sid} | ${list.map((x) => `${x.imageId} (${snap(x.durationSec)}s)`).join(', ')} | ${c4} | ${c6} | ${c8} | ${sec}s |`);
    }
    lines.push('');
    for (const c of enabledClips) {
      const dur = snap(c.durationSec);
      const secTag = c.videoSection ? ` · ${c.videoSection.toUpperCase()}` : '';
      const order = sceneOrderMap.get(c.imageId) || 1;
      const vidFile = buildAnimationClipFilename(order, c.imageId, c.shotTitle, dur);
      lines.push(`### ${c.sceneId || ''}${secTag} · ${c.imageId} — ${c.shotTitle} (${dur}s · ${c.priority.toUpperCase()})`);
      lines.push(`- **Target Clip File:** \`03b_Animation_Clips/${vidFile}\``);
      if (c.durationReason) lines.push(`- **Why ${dur}s:** ${c.durationReason}`);
      lines.push(`- **Why animate:** ${c.selectionReason}`);
      lines.push(`- **Camera:** ${c.cameraMovement}`);
      lines.push(`- **Movement:** ${c.subjectMotion}`);
      lines.push(`- **Google Veo 3.1 Lite Prompt (${dur}s · mute clip audio in DaVinci):** \`${c.klingPrompt}\``);
      lines.push(`- **Negative:** ${c.negativeMotion}`);
      lines.push('');
    }
  }

  lines.push('---');
  lines.push('## 04. Placement Sheet, TTS Scripts & DaVinci');
  if (ttsFiles.length > 0) {
    lines.push(`### Scene-Wise Voiceover Scripts (${config.ttsEngine.toUpperCase()} / .${config.audioFormat})`);
    if (config.ttsEngine === 'elevenlabs') {
      lines.push(
        '> **ElevenLabs V4 Presets:** Model `elevenlabs/text-to-speech-v4` · Voice `Darian` (alt: `Caleb` / `Wyatt`) · Stability `0.42` · Similarity `0.75` · Language `hi` (or `Auto`) · Pan `0` (Center) · Audio Effects `Off`'
      );
      lines.push('');
    }
    for (const f of ttsFiles) {
      lines.push(`#### ${f.audioFilename} (${f.wordCount} words · ~${formatDuration(f.estimatedSeconds)} provisional)`);
      lines.push(config.ttsEngine === 'elevenlabs' ? f.elevenLabsV4Text : f.spokenText);
      lines.push('');
    }
  }
  const activeMusicPlan = episode.musicPlan?.cues?.length ? episode.musicPlan.cues : musicPlan;
  if (activeMusicPlan.length > 0) {
    lines.push(
      episode.musicPlan
        ? '### Scene-Wise Music & Automatic Ducking Plan (AI-Generated · A2 under A1 Voiceover)'
        : '### Scene-Wise Music & Automatic Ducking Plan (Quick Estimate · A2 under A1 Voiceover)'
    );
    if (episode.musicPlan?.overallAudioStrategy) {
      lines.push(episode.musicPlan.overallAudioStrategy);
      lines.push(
        `> **DaVinci Fairlight Ducking Preset:** A1 Send → A2 Listen · Threshold \`${episode.musicPlan.duckingPreset.sidechainThresholdDb}\` · Ratio \`${episode.musicPlan.duckingPreset.ratio}\` · Release \`${episode.musicPlan.duckingPreset.releaseMs} ms\``
      );
      lines.push('');
    }
    lines.push('| Scene | Use | Mood / Track | While Speaking | On Pause | Fade | Reason | Prompt |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const m of activeMusicPlan) {
      lines.push(
        `| ${m.sceneId} | ${m.useMusic} | ${m.moodLabel} (${m.trackSlot}) | ${m.speakingDb} | ${m.pauseDb} | ${m.fadeSpec} | ${m.reason.replace(/\|/g, '/')} | ${(m.musicPrompt || '—').replace(/\|/g, '/')} |`
      );
    }
    lines.push('');
  }
  if (episode.stage04) {
    const promptMap = new Map((episode.stage03?.imagePrompts || []).map((p) => [p.imageId, p]));
    const animMap = new Map(
      (episode.animationPlan?.clips || []).filter((c) => c.enabled).map((c) => [c.imageId, c])
    );
    const snap = (n: number) => (n <= 5 ? 4 : n <= 7 ? 6 : 8);
    lines.push('### Image Placement Sheet');
    lines.push('| Order | Image ID | Image File | Video File (03b) | Scene | Audio | Start Anchor | End Anchor | Sec | Movement | Transition | Overlay |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of episode.stage04.placementRows) {
      const prompt = promptMap.get(r.imageId);
      const anim = animMap.get(r.imageId);
      const shotTitle = prompt?.shotTitle || anim?.shotTitle || r.imageId;
      const imgFile = buildSceneImageFilename(r.order, r.imageId, shotTitle, imageExt);
      const vidFile = anim ? buildAnimationClipFilename(r.order, r.imageId, shotTitle, snap(anim.durationSec)) : '—';
      lines.push(
        `| ${r.order} | ${r.imageId} | ${imgFile} | ${vidFile} | ${r.sceneId} | ${r.audioFilename} | ${r.startAnchor.replace(/\|/g, '/')} | ${r.endAnchor.replace(/\|/g, '/')} | ${r.provisionalDurationSec} | ${r.movement} | ${r.transition} | ${r.overlayId}: ${r.overlayContent.replace(/\|/g, '/')} |`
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
      const thFile = buildThumbnailFilename(th.id, th.conceptName, imageExt);
      lines.push(`#### ${th.id} — ${th.conceptName}`);
      lines.push(`- Target File: \`05_Thumbnails/${thFile}\``);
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

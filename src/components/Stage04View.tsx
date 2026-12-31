import { ArrowRight, Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { ChannelConfig, Episode, Stage04Data } from '../types/studio';
import { deriveSceneTtsScripts, formatDuration } from '../lib/engines';
import { downloadTextFile } from '../lib/exporter';
import { CopyButton } from './CopyButton';

interface Stage04ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  onRunStage04: () => void;
  onUpdateStage04: (next: Stage04Data) => void;
  onGoStage05: () => void;
}

export function Stage04View({
  episode,
  config,
  isBusy,
  onRunStage04,
  onUpdateStage04,
  onGoStage05,
}: Stage04ViewProps) {
  const [tab, setTab] = useState<'placement' | 'tts' | 'davinci' | 'overlays'>('placement');
  const data = episode.stage04;
  const ttsFiles = deriveSceneTtsScripts(episode.stage02, config);

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 04 · Audio, Placement & DaVinci</div>
        <h2 className="text-lg font-semibold text-slate-900">Build exact Placement Sheet & Editing Handoff</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Places every Stage 03 image ID with verbatim start/end narration anchors, builds your DaVinci Resolve spec ({config.defaultFrameRate} fps, 1080p, 48 kHz), and slices zero-drift {config.ttsEngine.toUpperCase()} (<span className="font-mono">.{config.audioFormat}</span>) scripts straight from your Master Narration.
        </p>
        <button
          type="button"
          disabled={!episode.stage03 || episode.stage03.imagePrompts.length === 0 || isBusy}
          onClick={onRunStage04}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Building timeline...' : 'Generate Production Handoff'}</span>
        </button>
        {(!episode.stage03 || episode.stage03.imagePrompts.length === 0) && (
          <p className="text-xs text-[#B45309]">Generate at least one scene of Stage 03 prompts first.</p>
        )}
      </div>
    );
  }

  const isStale = Boolean(episode.stage02) && data.sourceScriptVersion !== episode.stage02?.scriptVersion;

  const toggleRight = (idx: number) => {
    onUpdateStage04({
      ...data,
      rightsChecklist: data.rightsChecklist.map((r, i) => (i === idx ? { ...r, checked: !r.checked } : r)),
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 04 · {config.ttsEngine.toUpperCase()} (.{config.audioFormat})
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Placement Sheet, Voiceover & DaVinci
          </h1>
          <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 tabular-nums">
            <span>{data.placementRows.length} placed visuals</span>
            <span className="text-slate-300">·</span>
            <span>{ttsFiles.length} zero-drift TTS scripts</span>
            <span className="text-slate-300">·</span>
            <span>{data.overlays.length} overlays</span>
            {isStale && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-[#B45309] font-semibold">Stale vs {episode.stage02?.scriptVersion}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunStage04}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Re-run Stage 04</span>
          </button>
          <button
            type="button"
            onClick={onGoStage05}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <span>Publishing Pack</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(
          [
            ['placement', `Placement Sheet (${data.placementRows.length})`],
            ['tts', `Voiceover Scripts (${ttsFiles.length})`],
            ['davinci', 'DaVinci Setup'],
            ['overlays', `Overlays & Rights (${data.overlays.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              tab === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'placement' && (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">Consolidated Image Placement Sheet</span>
            <span className="text-slate-500">Timings are provisional until final audio waveforms exist.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-3 text-right">#</th>
                  <th className="py-2.5 px-3">Image ID</th>
                  <th className="py-2.5 px-3">Audio file</th>
                  <th className="py-2.5 px-3">Start anchor</th>
                  <th className="py-2.5 px-3">End anchor</th>
                  <th className="py-2.5 px-3 text-right">Sec</th>
                  <th className="py-2.5 px-3">Motion / Transition</th>
                  <th className="py-2.5 px-3">Overlay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {data.placementRows.map((row) => (
                  <tr key={`${row.order}-${row.imageId}`} className="hover:bg-slate-50/50">
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500">{row.order}</td>
                    <td className="py-3 px-3 font-mono font-medium text-[#1D4ED8] whitespace-nowrap">
                      {row.imageId}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{row.audioFilename}</td>
                    <td className="py-3 px-3 text-slate-800 min-w-[160px]">“{row.startAnchor}”</td>
                    <td className="py-3 px-3 text-slate-800 min-w-[160px]">“{row.endAnchor}”</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {row.provisionalDurationSec}s
                    </td>
                    <td className="py-3 px-3 text-slate-600 min-w-[130px]">
                      <div>{row.movement}</div>
                      <div className="text-[11px] text-slate-400">{row.transition}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-600 min-w-[160px]">
                      <div className="font-mono text-[11px] text-slate-500">{row.overlayId}</div>
                      <div>{row.overlayContent}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'tts' && (
        <div className="space-y-4">
          <div className="px-4 py-3 bg-[#F0FDFA] border border-[#99F6E4] rounded-md text-xs text-[#115E59]">
            Zero-drift guarantee: spoken text below is sliced directly from your Master Script ({episode.stage02?.scriptVersion}) in code — never paraphrased by an AI call.
          </div>
          {ttsFiles.map((file) => {
            const delivery = data.audioDeliveries.find((d) => d.sceneId === file.sceneId);
            return (
              <div key={file.sceneId} className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 font-mono">
                      {file.audioFilename}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {file.sceneTitle} · {file.wordCount} words · ~{formatDuration(file.estimatedSeconds)} provisional
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <CopyButton text={file.spokenText} label="Copy spoken text" />
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          `${file.sceneId}_TTS_Script.txt`,
                          file.spokenText,
                          'text/plain;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>.txt</span>
                    </button>
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded text-sm text-slate-900 leading-relaxed whitespace-pre-wrap">
                  {file.spokenText}
                </div>

                {delivery && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px] text-slate-600 pt-1">
                    <div>
                      <span className="font-medium text-slate-500">Tone / Pace:</span> {delivery.toneAndEmotion} ({delivery.pace})
                    </div>
                    <div>
                      <span className="font-medium text-slate-500">Emphasis / Pauses:</span> {delivery.emphasisAndPauses}
                    </div>
                    <div>
                      <span className="font-medium text-slate-500">Pronunciation:</span> {delivery.pronunciationNotes}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'davinci' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-md p-6 space-y-3 text-xs">
            <h2 className="text-sm font-semibold text-slate-900">Project & Export Settings</h2>
            {[
              ['Resolution', data.davinciConfig.resolution],
              ['Aspect ratio', data.davinciConfig.aspectRatio],
              ['Frame rate', data.davinciConfig.frameRate],
              ['Audio spec', data.davinciConfig.audioSpec],
              ['Color space', data.davinciConfig.colorSpace],
              ['Export preset', data.davinciConfig.exportSettings],
            ].map(([k, v]) => (
              <div key={k} className="flex items-start justify-between gap-4 py-1.5 border-b border-slate-100 last:border-0">
                <span className="text-slate-500">{k}</span>
                <span className="font-mono text-slate-900 text-right">{v}</span>
              </div>
            ))}
            <div className="pt-3">
              <div className="text-[11px] font-medium text-slate-500">Subtitle instructions</div>
              <p className="mt-1 text-slate-700 leading-relaxed">{data.subtitleInstructions}</p>
            </div>
            <div className="pt-2">
              <div className="text-[11px] font-medium text-slate-500">Audio conform notes</div>
              <p className="mt-1 text-slate-700 leading-relaxed">{data.audioConformInstructions}</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Timeline Track Layout
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2 px-4">Track</th>
                  <th className="py-2 px-4">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.davinciConfig.tracks.map((t, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{t.track}</td>
                    <td className="py-2.5 px-4 text-slate-700">{t.purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'overlays' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Graphics & Evidence Overlays (Editor-Added)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-2 px-4">ID</th>
                    <th className="py-2 px-4">Scene</th>
                    <th className="py-2 px-4">Exact text / value</th>
                    <th className="py-2 px-4">Source / Claim</th>
                    <th className="py-2 px-4">Unit / Date / Scope</th>
                    <th className="py-2 px-4">Position / Anim</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.overlays.map((o) => (
                    <tr key={o.graphicId}>
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{o.graphicId}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{o.sceneId}</td>
                      <td className="py-2.5 px-4 text-slate-800">{o.exactText}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{o.claimOrSourceId}</td>
                      <td className="py-2.5 px-4 text-slate-600">{o.unitDateDenominator}</td>
                      <td className="py-2.5 px-4 text-slate-600">{o.position} · {o.animation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Rights & Provenance Checklist</h2>
            {data.rightsChecklist.map((r, idx) => (
              <label key={idx} className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={r.checked}
                  onChange={() => toggleRight(idx)}
                  className="mt-0.5 rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>
                  <strong className="text-slate-900">{r.assetType}:</strong> {r.requirement}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

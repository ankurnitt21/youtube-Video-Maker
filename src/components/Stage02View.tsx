import { AlertTriangle, ArrowRight, CheckCircle2, Lock, RefreshCw, ShieldCheck, Unlock } from 'lucide-react';
import { useState } from 'react';
import type { ChannelConfig, Episode, Stage02Data } from '../types/studio';
import { computeRuntimeSummary, countSpokenWords, formatDuration, incrementScriptVersion } from '../lib/engines';
import { CopyButton } from './CopyButton';

interface Stage02ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  onRunStage02: () => void;
  onRunRetentionPass: (customFeedback: string) => void;
  onRunQualityGate: () => void;
  onUpdateStage02: (next: Stage02Data) => void;
  onGoStage03: () => void;
}

export function Stage02View({
  episode,
  config,
  isBusy,
  onRunStage02,
  onRunRetentionPass,
  onRunQualityGate,
  onUpdateStage02,
  onGoStage03,
}: Stage02ViewProps) {
  const [showPronunciation, setShowPronunciation] = useState(false);
  const [showPolishPanel, setShowPolishPanel] = useState(false);
  const [polishFeedback, setPolishFeedback] = useState('');
  const data = episode.stage02;

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 02 · Script Writing & Version Lock</div>
        <h2 className="text-lg font-semibold text-slate-900">Generate Hindi/Hinglish Master Script</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Writes pure speakable narration organized by Scene (`S01`) and Beat (`S01_B01`) targeting ~60% storytelling, ~25% explanation, and ~15% evidence/caveats — with human-first numbers, recurring thread, varied scene modes, and explicit scope labels.
        </p>
        <button
          type="button"
          disabled={!episode.stage01 || isBusy}
          onClick={onRunStage02}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Writing narration...' : 'Generate Master Script'}</span>
        </button>
        {!episode.stage01 && (
          <p className="text-xs text-[#B45309]">Complete Stage 01 Research & Story first.</p>
        )}
      </div>
    );
  }

  const runtime = computeRuntimeSummary(data, config.speakingWpm);

  const handleToggleLock = () => {
    const nextLocked = !data.isLocked;
    const nextVer = incrementScriptVersion(data.scriptVersion, nextLocked);
    onUpdateStage02({
      ...data,
      isLocked: nextLocked,
      scriptVersion: nextVer,
      lockedAt: nextLocked ? new Date().toISOString() : undefined,
      changeLog: [
        {
          version: nextVer,
          date: new Date().toISOString(),
          note: nextLocked ? 'Master narration locked as source of truth.' : 'Unlocked for revision — downstream stages marked stale.',
        },
        ...(data.changeLog || []),
      ],
    });
  };

  const handleBeatEdit = (sceneId: string, beatId: string, narration: string) => {
    const wasLocked = data.isLocked;
    const nextVer = wasLocked ? incrementScriptVersion(data.scriptVersion, false) : data.scriptVersion;
    onUpdateStage02({
      ...data,
      isLocked: false,
      scriptVersion: nextVer,
      scenes: data.scenes.map((s) =>
        s.sceneId !== sceneId
          ? s
          : {
              ...s,
              beats: s.beats.map((b) => (b.beatId === beatId ? { ...b, narration } : b)),
            }
      ),
      changeLog: wasLocked
        ? [
            {
              version: nextVer,
              date: new Date().toISOString(),
              note: `Edited ${beatId}; auto-unlocked and incremented version.`,
            },
            ...(data.changeLog || []),
          ]
        : data.changeLog,
    });
  };

  const handleTransitionEdit = (sceneId: string, transition: string) => {
    onUpdateStage02({
      ...data,
      scenes: data.scenes.map((s) => (s.sceneId === sceneId ? { ...s, transition } : s)),
    });
  };

  const fullNarrationText = data.scenes
    .map((s) => `## ${s.sceneId}: ${s.title}\n\n${s.beats.map((b) => b.narration).join('\n\n')}`)
    .join('\n\n---\n\n');

  const inTarget =
    runtime.estimatedMinutes >= config.targetMinMinutes * 0.85 &&
    runtime.estimatedMinutes <= config.targetMaxMinutes * 1.15;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 02 · {data.scriptVersion}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Master Hindi/Hinglish Narration
          </h1>
          <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
            <span className={data.isLocked ? 'text-[#0F766E] font-semibold' : 'text-[#B45309] font-semibold'}>
              {data.isLocked ? 'LOCKED' : 'DRAFT'}
            </span>
            <span className="text-slate-300">·</span>
            <span>{runtime.totalWords} spoken words</span>
            <span className="text-slate-300">·</span>
            <span className={inTarget ? 'text-slate-700' : 'text-[#B45309]'}>
              ~{runtime.estimatedMinutes.toFixed(1)} min provisional ({runtime.rangeMinMinutes.toFixed(1)}–{runtime.rangeMaxMinutes.toFixed(1)} min @ {config.speakingWpm} WPM)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <CopyButton text={fullNarrationText} label="Copy script" />
          <button
            type="button"
            onClick={() => setShowPolishPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap cursor-pointer"
          >
            <span>Story & Retention Pass</span>
          </button>
          <button
            type="button"
            disabled={!episode.stage01 || isBusy}
            onClick={onRunQualityGate}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1] whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{isBusy ? 'Checking...' : 'Run Quality Gate'}</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunStage02}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Regenerate</span>
          </button>
          <button
            type="button"
            onClick={handleToggleLock}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border whitespace-nowrap cursor-pointer ${
              data.isLocked
                ? 'border-[#0F766E] text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]'
                : 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {data.isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            <span>{data.isLocked ? 'Unlock Script' : 'Lock Script'}</span>
          </button>
          <button
            type="button"
            onClick={onGoStage03}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <span>Visuals & Prompts</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Story & Retention Polish Pass Drawer */}
      {showPolishPanel && (
        <div className="bg-white border border-[#93C5FD] rounded-md p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Storytelling & Retention Pass (Facts Locked)</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Rewrites narration toward 60% storytelling / 25% explanation / 15% evidence while keeping every number, date, claim ID, and scene ID intact — run this before generating Midjourney images.
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onRunRetentionPass(polishFeedback);
                setShowPolishPanel(false);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
              <span>{isBusy ? 'Polishing...' : 'Apply Retention Pass'}</span>
            </button>
          </div>
          <textarea
            rows={3}
            value={polishFeedback}
            onChange={(e) => setPolishFeedback(e.target.value)}
            placeholder="Optional review notes (e.g., Keep the recurring everyday example active through middle scenes, lead with relatable context before numbers, strengthen scene-to-scene hooks, label scope clearly)..."
            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-slate-50/50 focus:bg-white focus:border-[#1D4ED8]"
          />
        </div>
      )}

      {data.retentionPassNotes && data.retentionPassNotes.length > 0 && (
        <div className="bg-[#F0FDFA] border border-[#99F6E4] rounded-md p-4 space-y-1.5 text-xs text-[#115E59]">
          <div className="font-semibold">Latest Retention Pass Improvements</div>
          <ul className="list-disc pl-5 space-y-0.5">
            {data.retentionPassNotes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Script Quality Gate Report */}
      {data.qualityReport && (
        <div
          className={`bg-white border rounded-md overflow-hidden ${
            data.qualityReport.needsReview ? 'border-[#FECACA]' : 'border-[#99F6E4]'
          }`}
        >
          <div
            className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${
              data.qualityReport.needsReview
                ? 'bg-[#FEF2F2] border-[#FECACA]'
                : 'bg-[#F0FDFA] border-[#99F6E4]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              {data.qualityReport.needsReview ? (
                <AlertTriangle className="w-4 h-4 text-[#991B1B] shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />
              )}
              <span className="text-sm font-semibold text-slate-900">Quality Gate Report</span>
              <span
                className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                  data.qualityReport.needsReview
                    ? 'bg-white border-[#FCA5A5] text-[#991B1B]'
                    : 'bg-white border-[#5EEAD4] text-[#0F766E]'
                }`}
              >
                {data.qualityReport.needsReview ? 'Needs Review' : 'Pass'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-700">
              <span>Rounds: {data.qualityReport.rounds}</span>
              <span className="text-slate-300">·</span>
              <span className={data.qualityReport.blockers > 0 ? 'text-[#991B1B] font-semibold' : 'text-slate-700'}>
                Blockers: {data.qualityReport.blockers}
              </span>
              <span className="text-slate-300">·</span>
              <span className={data.qualityReport.minors > 2 ? 'text-[#B45309] font-semibold' : 'text-slate-700'}>
                Minors: {data.qualityReport.minors}
              </span>
              {data.qualityReport.checkedAt && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-500">
                    {new Date(data.qualityReport.checkedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </>
              )}
            </div>
          </div>

          {data.qualityReport.failed.length === 0 ? (
            <div className="px-5 py-4 text-xs text-[#115E59]">
              All 4 blocker checks and 10 minor checks passed with zero issues. Review the script below and lock it when ready for Stage 03.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-2 px-4 whitespace-nowrap">Check</th>
                    <th className="py-2 px-4 whitespace-nowrap">Severity</th>
                    <th className="py-2 px-4 whitespace-nowrap">Beat</th>
                    <th className="py-2 px-4">Quote</th>
                    <th className="py-2 px-4">Fix</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.qualityReport.failed.map((item, idx) => (
                    <tr key={`${item.check}-${item.beatId}-${idx}`} className="align-top">
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {item.check}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[11px] font-semibold rounded ${
                            item.severity === 'blocker'
                              ? 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
                              : 'bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]'
                          }`}
                        >
                          {item.severity === 'blocker' ? 'Blocker' : 'Minor'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                        {item.beatId || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 max-w-xs">
                        {item.quote ? <span className="italic">&ldquo;{item.quote}&rdquo;</span> : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 max-w-md">{item.fix || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Story Engine Summary */}
      <div className="bg-white border border-slate-200 rounded-md p-5 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
        <div>
          <div className="text-[11px] font-medium text-slate-500">Central question</div>
          <p className="mt-1 text-slate-800 leading-relaxed">{data.storyEngine.centralQuestion}</p>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Recurring human thread</div>
          <p className="mt-1 text-slate-800 leading-relaxed">
            {data.recurringThread || data.storyEngine.protagonistProblem}
          </p>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Mechanism</div>
          <p className="mt-1 text-slate-800 leading-relaxed">{data.storyEngine.mechanism}</p>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Payoff</div>
          <p className="mt-1 text-slate-800 leading-relaxed">{data.storyEngine.payoff}</p>
        </div>
      </div>

      {/* Toggle Pronunciation Dictionary */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowPronunciation((v) => !v)}
          className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          {showPronunciation ? 'Hide' : 'Show'} Pronunciation Dictionary ({data.pronunciationDictionary.length})
        </button>
        <span className="text-[11px] text-slate-500">
          Polish storytelling before running Stage 03 so you don&apos;t regenerate Midjourney images later.
        </span>
      </div>

      {showPronunciation && (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="py-2 px-4">Term</th>
                <th className="py-2 px-4">Pronunciation cue</th>
                <th className="py-2 px-4">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.pronunciationDictionary.map((p, i) => (
                <tr key={i}>
                  <td className="py-2 px-4 font-mono font-medium text-slate-900">{p.term}</td>
                  <td className="py-2 px-4 text-slate-800">{p.pronunciation}</td>
                  <td className="py-2 px-4 text-slate-500">{p.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Scene & Beat Editor */}
      <div className="space-y-5">
        {data.scenes.map((scene) => {
          const stat = runtime.sceneStats.find((s) => s.sceneId === scene.sceneId);
          return (
            <div key={scene.sceneId} className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    <span className="font-mono text-slate-500 mr-2">{scene.sceneId}</span>
                    {scene.title}
                  </h2>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                    <span>{scene.purpose}</span>
                    {scene.storytellingMode && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-slate-600">mode: {scene.storytellingMode}</span>
                      </>
                    )}
                    {scene.scopeLabel && scene.scopeLabel !== 'not_applicable' && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-[#1D4ED8]">scope: {scene.scopeLabel}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-600">
                  {stat?.words || 0} words · ~{formatDuration(stat?.seconds || 0)}
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {scene.beats.map((beat) => (
                  <div key={beat.beatId} className="p-5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">{beat.beatId}</span>
                        <span>·</span>
                        <span>{beat.emotionalBeat}</span>
                        <span>·</span>
                        <span className="font-mono">
                          Claims: {beat.claimIds.length > 0 ? beat.claimIds.join(', ') : 'none'}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums">{countSpokenWords(beat.narration)} w</span>
                    </div>

                    <textarea
                      rows={Math.max(3, Math.ceil(beat.narration.length / 110))}
                      value={beat.narration}
                      onChange={(e) => handleBeatEdit(scene.sceneId, beat.beatId, e.target.value)}
                      className="w-full px-3 py-2.5 text-sm leading-relaxed text-slate-900 bg-white border border-slate-200 rounded-md focus:border-[#1D4ED8]"
                    />

                    {(beat.visualNeed || beat.graphicCallout) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] text-slate-600 pt-1">
                        <div>
                          <span className="font-medium text-slate-500">Visual need:</span> {beat.visualNeed}
                        </div>
                        <div>
                          <span className="font-medium text-slate-500">Editor graphic / scope note:</span>{' '}
                          {beat.graphicCallout || 'None'}
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {/* Scene Bridge Hook Editor */}
                <div className="px-5 py-3 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                  <span className="font-medium text-slate-500 whitespace-nowrap shrink-0">
                    Transition hook →
                  </span>
                  <input
                    type="text"
                    value={scene.transition}
                    onChange={(e) => handleTransitionEdit(scene.sceneId, e.target.value)}
                    placeholder="Spark curiosity for the next scene..."
                    className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { Download, RefreshCw, ShieldCheck } from 'lucide-react';
import type { ChannelConfig, Episode, StudioView } from '../types/studio';
import { runDeterministicAudit } from '../lib/engines';

interface Stage06ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  onRunAiAudit: () => void;
  onExportMarkdown: () => void;
  onJumpToStage: (view: StudioView) => void;
}

export function Stage06View({
  episode,
  config,
  isBusy,
  onRunAiAudit,
  onExportMarkdown,
  onJumpToStage,
}: Stage06ViewProps) {
  const audit = runDeterministicAudit(episode, config);

  const decisionColor =
    audit.releaseDecision === 'PRODUCTION-READY HANDOFF'
      ? 'text-[#0F766E]'
      : audit.releaseDecision === 'READY WITH LIMITATIONS'
        ? 'text-[#B45309]'
        : 'text-[#DC2626]';

  const statusTone = (status: string) => {
    if (status === 'PASS') return 'text-[#0F766E] font-semibold';
    if (status === 'FAIL') return 'text-[#DC2626] font-semibold';
    return 'text-[#B45309] font-medium';
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 06 · Independent Quality Gates
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Verification & Release Decision
          </h1>
          <div className="mt-1 text-xs flex flex-wrap items-center gap-2">
            <span className={`font-semibold ${decisionColor}`}>{audit.releaseDecision}</span>
            <span className="text-slate-300">·</span>
            <span className="text-slate-600">{audit.releaseSummary}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!episode.stage01 || !episode.stage02 || isBusy}
            onClick={onRunAiAudit}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>{isBusy ? 'Auditing...' : 'Run Independent AI Review'}</span>
          </button>
          <button
            type="button"
            onClick={onExportMarkdown}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Full Package (.md)</span>
          </button>
        </div>
      </div>

      {/* Exact Audit Counts */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        {[
          ['Claims', `${audit.counts.verifiedClaims}/${audit.counts.claims} verified`],
          ['Scenes / Beats', `${audit.counts.scenes} / ${audit.counts.beats}`],
          ['Prompts / Placed', `${audit.counts.imagePrompts} / ${audit.counts.placementRows}`],
          ['Missing / Unexp.', `${audit.counts.missingPlacementIds} / ${audit.counts.unexpectedPlacementIds}`],
          ['Dup. / Broken Refs', `${audit.counts.duplicateIds} / ${audit.counts.brokenRefs}`],
          ['Anchor Mismatch', `${audit.counts.anchorMismatches}`],
        ].map(([label, val]) => (
          <div key={label} className="bg-white border border-slate-200 rounded-md p-3.5">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">{val}</div>
          </div>
        ))}
      </div>

      {episode.stage06?.aiAuditSummary && (
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
            <span>Independent AI Editorial Review Summary</span>
            {episode.stage06.lastAiAuditAt && (
              <span className="font-mono font-normal text-[11px] text-slate-400">
                {new Date(episode.stage06.lastAiAuditAt).toLocaleString()}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">{episode.stage06.aiAuditSummary}</p>
        </div>
      )}

      {/* Detailed Check Matrix */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-900">Gate Checks ({audit.checks.length})</span>
          <span className="text-slate-500 tabular-nums">
            Open: {audit.counts.criticalFails} Critical · {audit.counts.majorFails} Major · {audit.counts.minorFails} Minor
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="py-2.5 px-4">ID</th>
                <th className="py-2.5 px-4">Gate</th>
                <th className="py-2.5 px-4">Method</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Severity</th>
                <th className="py-2.5 px-4">Check & Evidence</th>
                <th className="py-2.5 px-4 text-right">Fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {audit.checks.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/50">
                  <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">{c.id}</td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{c.gate}</td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {c.method === 'programmatic' ? 'code' : 'ai_review'}
                  </td>
                  <td className={`py-3 px-4 whitespace-nowrap ${statusTone(c.status)}`}>{c.status}</td>
                  <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{c.severity}</td>
                  <td className="py-3 px-4 min-w-[260px]">
                    <div className="font-medium text-slate-900">{c.name}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{c.detail}</div>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {c.targetStage && c.status === 'FAIL' && (
                      <button
                        type="button"
                        onClick={() => onJumpToStage(c.targetStage!)}
                        className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                      >
                        Open
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

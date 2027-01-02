import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ChannelConfig,
  Episode,
  StudioView,
  UploadComplianceAction,
} from '../types/studio';
import { runDeterministicAudit } from '../lib/engines';
import { CopyButton } from './CopyButton';

interface Stage06ViewProps {
  episode: Episode;
  config: ChannelConfig;
  isBusy: boolean;
  onRunAiAudit: () => void;
  onRunUploadCompliance: () => void;
  onExportMarkdown: () => void;
  onJumpToStage: (view: StudioView) => void;
}

const WHERE_LABELS: Record<UploadComplianceAction['whereToAct'], string> = {
  youtube_studio: 'YouTube Studio',
  description: 'Description',
  pinned_comment: 'Pinned Comment',
  davinci_edit: 'DaVinci Edit',
  backup_folder: 'Backup Folder',
};

const WHERE_CLASSES: Record<UploadComplianceAction['whereToAct'], string> = {
  youtube_studio: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  description: 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]',
  pinned_comment: 'bg-slate-100 text-slate-700 border-slate-200',
  davinci_edit: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
  backup_folder: 'bg-slate-50 text-slate-700 border-slate-300',
};

export function Stage06View({
  episode,
  config,
  isBusy,
  onRunAiAudit,
  onRunUploadCompliance,
  onExportMarkdown,
  onJumpToStage,
}: Stage06ViewProps) {
  const [checkedBackup, setCheckedBackup] = useState<Record<string, boolean>>({});
  const audit = runDeterministicAudit(episode, config);
  const compliance = episode.stage06?.uploadCompliance;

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

  const toggleBackupItem = (key: string) => {
    setCheckedBackup((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const complianceHeaderStyle =
    compliance?.overallStatus === 'READY'
      ? {
          wrap: 'border-[#99F6E4]',
          bar: 'bg-[#F0FDFA] border-[#99F6E4]',
          badge: 'bg-white border-[#5EEAD4] text-[#0F766E]',
          label: 'READY',
          icon: <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />,
        }
      : compliance?.overallStatus === 'HIGH_RISK'
        ? {
            wrap: 'border-[#FECACA]',
            bar: 'bg-[#FEF2F2] border-[#FECACA]',
            badge: 'bg-white border-[#FCA5A5] text-[#991B1B]',
            label: 'HIGH RISK',
            icon: <ShieldAlert className="w-4 h-4 text-[#991B1B] shrink-0" />,
          }
        : {
            wrap: 'border-[#FDE68A]',
            bar: 'bg-[#FFFBEB] border-[#FDE68A]',
            badge: 'bg-white border-[#FCD34D] text-[#B45309]',
            label: 'ACTION REQUIRED',
            icon: <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />,
          };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 06 · Independent Quality Gates
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Verification &amp; Release Decision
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
            onClick={onRunUploadCompliance}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>
              {isBusy
                ? 'Checking...'
                : compliance
                  ? 'Regenerate Upload & Compliance Sheet'
                  : 'Generate Upload & Compliance Sheet'}
            </span>
          </button>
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
          [
            'Missing / Unexp.',
            `${audit.counts.missingPlacementIds} / ${audit.counts.unexpectedPlacementIds}`,
          ],
          ['Dup. / Broken Refs', `${audit.counts.duplicateIds} / ${audit.counts.brokenRefs}`],
          ['Anchor Mismatch', `${audit.counts.anchorMismatches}`],
        ].map(([label, val]) => (
          <div key={label} className="bg-white border border-slate-200 rounded-md p-3.5">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
              {val}
            </div>
          </div>
        ))}
      </div>

      {/* YouTube Upload & Compliance Sheet */}
      {compliance && (
        <div className={`bg-white border rounded-md overflow-hidden ${complianceHeaderStyle.wrap}`}>
          <div
            className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${complianceHeaderStyle.bar}`}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              {complianceHeaderStyle.icon}
              <h2 className="text-sm font-semibold text-slate-900">
                YouTube Upload &amp; Compliance Sheet
              </h2>
              <span
                className={`px-2 py-0.5 text-[11px] font-semibold font-mono rounded border ${complianceHeaderStyle.badge}`}
              >
                {complianceHeaderStyle.label}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {new Date(compliance.generatedAt).toLocaleString()}
            </span>
          </div>

          <div className="p-5 space-y-6">
            <p className="text-xs text-slate-700 leading-relaxed">{compliance.summary}</p>

            {/* YouTube Studio Settings Mini-Table */}
            {compliance.studioSettings.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900">YouTube Studio Settings</h3>
                <div className="border border-slate-200 rounded-md overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                        <th className="py-2 px-4 whitespace-nowrap">Setting</th>
                        <th className="py-2 px-4 whitespace-nowrap">Set To</th>
                        <th className="py-2 px-4">Why</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 align-top">
                      {compliance.studioSettings.map((s, idx) => (
                        <tr key={`${s.setting}-${idx}`}>
                          <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                            {s.setting}
                          </td>
                          <td className="py-2.5 px-4 font-mono font-semibold text-[#1D4ED8] whitespace-nowrap">
                            {s.recommendedValue}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 leading-relaxed">
                            {s.reason}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Episode-Specific Action List */}
            {compliance.actions.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900">
                  Episode-Specific Actions ({compliance.actions.length})
                </h3>
                <div className="space-y-2">
                  {compliance.actions.map((act, idx) => {
                    const statusBadge =
                      act.status === 'action_required'
                        ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                        : act.status === 'safe'
                          ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                          : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
                    const whereBadge =
                      WHERE_CLASSES[act.whereToAct] || 'bg-slate-100 text-slate-700 border-slate-200';
                    const whereLabel = WHERE_LABELS[act.whereToAct] || act.whereToAct;

                    return (
                      <div
                        key={`${act.category}-${act.exactReference}-${idx}`}
                        className="p-3.5 border border-slate-200 rounded-md bg-slate-50/40 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${whereBadge}`}
                            >
                              {whereLabel}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border uppercase ${statusBadge}`}
                            >
                              {act.status.replace('_', ' ')}
                            </span>
                            <span className="font-semibold text-slate-900">{act.item}</span>
                          </div>
                          {act.exactReference && (
                            <span className="font-mono text-[11px] text-slate-600 bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                              {act.exactReference}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-medium">
                          {act.category}
                        </div>
                        <p className="text-slate-700 leading-relaxed">{act.instruction}</p>
                        {act.copyText && (
                          <div className="mt-1.5 p-2.5 bg-white border border-slate-200 rounded flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <pre className="text-[11px] font-mono text-slate-800 whitespace-pre-wrap leading-relaxed flex-1">
                              {act.copyText}
                            </pre>
                            <div className="shrink-0">
                              <CopyButton text={act.copyText} label="Copy" />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Copy-Ready Description Disclosure Block */}
            {compliance.copyReadyDisclosureBlock && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Copy-Ready Description Disclosure Block
                  </h3>
                  <CopyButton text={compliance.copyReadyDisclosureBlock} label="Copy block" />
                </div>
                <pre className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {compliance.copyReadyDisclosureBlock}
                </pre>
              </div>
            )}

            {/* Evidence Backup Folder Checklist */}
            {compliance.backupChecklist.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900">
                  Evidence Backup Folder Checklist
                </h3>
                <div className="p-4 border border-slate-200 rounded-md bg-white space-y-2">
                  {compliance.backupChecklist.map((entry, idx) => {
                    const key = `${episode.id}:${compliance.generatedAt}:${idx}`;
                    return (
                      <label
                        key={key}
                        className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(checkedBackup[key])}
                          onChange={() => toggleBackupItem(key)}
                          className="mt-0.5 rounded border-slate-300 text-[#1D4ED8]"
                        />
                        <span className={checkedBackup[key] ? 'line-through text-slate-400' : ''}>
                          {entry}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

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
            Open: {audit.counts.criticalFails} Critical · {audit.counts.majorFails} Major ·{' '}
            {audit.counts.minorFails} Minor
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
                <th className="py-2.5 px-4">Check &amp; Evidence</th>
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
                  <td className={`py-3 px-4 whitespace-nowrap ${statusTone(c.status)}`}>
                    {c.status}
                  </td>
                  <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{c.severity}</td>
                  <td className="py-3 px-4 min-w-[260px]">
                    <div className="font-medium text-slate-900">{c.name}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      {c.detail}
                    </div>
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

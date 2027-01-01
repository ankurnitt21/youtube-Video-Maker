import { AlertTriangle, ArrowRight, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { ClaimStatus, Episode, ResearchReleaseDecision, Stage01Data } from '../types/studio';

interface Stage01ViewProps {
  episode: Episode;
  isBusy: boolean;
  onRunStage01: () => void;
  onUpdateStage01: (next: Stage01Data) => void;
  onGoStage02: () => void;
}

export function Stage01View({
  episode,
  isBusy,
  onRunStage01,
  onUpdateStage01,
  onGoStage02,
}: Stage01ViewProps) {
  const [tab, setTab] = useState<'claims' | 'blueprint' | 'gaps' | 'sources'>('claims');
  const data = episode.stage01;

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 01 · Research & Story</div>
        <h2 className="text-lg font-semibold text-slate-900">Synthesize research before scripting</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Reads every source uploaded in Step 00 to build a traceable Claim Ledger, Calculation Register, Gap/Conflict Register, and Story Blueprint.
        </p>
        <button
          type="button"
          disabled={episode.sources.length === 0 || isBusy}
          onClick={onRunStage01}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Synthesizing sources...' : 'Run Stage 01 Synthesis'}</span>
        </button>
        {episode.sources.length === 0 && (
          <p className="text-xs text-[#B45309]">Attach at least one research file in Step 00 first.</p>
        )}
      </div>
    );
  }

  const updateClaimStatus = (id: string, status: ClaimStatus) => {
    onUpdateStage01({
      ...data,
      claims: data.claims.map((c) => (c.id === id ? { ...c, status } : c)),
    });
  };

  const updateDecision = (releaseDecision: ResearchReleaseDecision) => {
    onUpdateStage01({ ...data, releaseDecision });
  };

  const isHeld = data.releaseDecision === 'NOT READY' && !data.overrideNotReady;

  const decisionTone =
    data.releaseDecision === 'READY FOR SCRIPT'
      ? 'text-[#0F766E]'
      : data.releaseDecision === 'READY WITH QUALIFICATIONS'
        ? 'text-[#B45309]'
        : 'text-[#DC2626]';

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 01 · Research & Story
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Claim Ledger & Story Blueprint
          </h1>
          <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`font-semibold ${decisionTone}`}>{data.releaseDecision}</span>
            <span className="text-slate-300">·</span>
            <span className="tabular-nums">{data.claims.length} claims</span>
            <span className="text-slate-300">·</span>
            <span className="tabular-nums">{data.gapsAndConflicts.length} gaps/conflicts</span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunStage01}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>{isBusy ? 'Re-running...' : 'Re-run Stage 01'}</span>
          </button>
          <button
            type="button"
            disabled={isHeld}
            onClick={onGoStage02}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
          >
            <span>Proceed to Script</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Hard-Stop Gate Banner */}
      {data.releaseDecision === 'NOT READY' && (
        <div className="p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#991B1B]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Hard-Stop Research Gate: NOT READY</div>
              <p className="mt-0.5">{data.releaseRationale}</p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#991B1B] font-medium whitespace-nowrap shrink-0 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(data.overrideNotReady)}
              onChange={(e) => onUpdateStage01({ ...data, overrideNotReady: e.target.checked })}
              className="rounded border-red-300"
            />
            <span>Override hold</span>
          </label>
        </div>
      )}

      {/* Segmented Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(
          [
            ['claims', `Claims (${data.claims.length})`],
            ['blueprint', 'Story Blueprint'],
            ['gaps', `Gaps & Calc (${data.gapsAndConflicts.length + data.calculations.length})`],
            ['sources', `Sources (${data.sourceRegister.length})`],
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

      {tab === 'claims' && (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-slate-900">Claim Ledger</span>
            <label className="flex items-center gap-2 text-slate-600">
              <span>Release decision:</span>
              <select
                value={data.releaseDecision}
                onChange={(e) => updateDecision(e.target.value as ResearchReleaseDecision)}
                className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
              >
                <option value="READY FOR SCRIPT">READY FOR SCRIPT</option>
                <option value="READY WITH QUALIFICATIONS">READY WITH QUALIFICATIONS</option>
                <option value="NOT READY">NOT READY</option>
              </select>
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-4">ID</th>
                  <th className="py-2.5 px-4">Proposition</th>
                  <th className="py-2.5 px-4">Type / Class</th>
                  <th className="py-2.5 px-4">Period / Scope / Unit</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Required Qualification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.claims.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/50 align-top">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                      {c.id}
                    </td>
                    <td className="py-3 px-4 text-slate-800 min-w-[240px]">
                      <div>{c.proposition}</div>
                      <div className="text-[11px] text-slate-500 mt-1">
                        {c.sourceTitle} · {c.evidenceLocation}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      <div>{c.type}</div>
                      <div className="text-[11px] text-slate-400">{c.sourceClass}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 min-w-[160px]">
                      <div>{c.periodDescribed}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.entityScope} · {c.unitDenominator}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <select
                        value={c.status}
                        onChange={(e) => updateClaimStatus(c.id, e.target.value as ClaimStatus)}
                        className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                      >
                        <option value="verified">verified</option>
                        <option value="partly_verified">partly_verified</option>
                        <option value="disputed">disputed</option>
                        <option value="unsupported">unsupported</option>
                        <option value="outdated">outdated</option>
                        <option value="not_checked">not_checked</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-slate-600 min-w-[180px]">{c.requiredQualification}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'blueprint' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Story Blueprint</h2>
            {[
              ['Central question', data.storyBlueprint.centralQuestion],
              ['Viewer promise', data.storyBlueprint.viewerPromise],
              ['Fresh angle & novelty', `${data.storyBlueprint.freshAngle} — ${data.storyBlueprint.noveltyEvidence}`],
              [`Human entry point (${data.storyBlueprint.protagonistStatus})`, data.storyBlueprint.humanEntryPoint],
              ['Goal, stakes & obstacle', data.storyBlueprint.goalStakesObstacle],
              ['System / mechanism', data.storyBlueprint.mechanismExplained],
              ['Payoff', data.storyBlueprint.payoff],
              ['Concrete takeaway', data.storyBlueprint.viewerTakeaway],
              ['Risks & compliance', data.storyBlueprint.risks],
            ].map(([label, val]) => (
              <div key={label}>
                <div className="text-[11px] font-medium text-slate-500">{label}</div>
                <p className="text-xs text-slate-800 mt-0.5 leading-relaxed">{val}</p>
              </div>
            ))}
          </div>

          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-md p-6 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Narrative Architecture & Turning Points</h2>
              <p className="text-xs text-slate-700 leading-relaxed">{data.storyBlueprint.narrativeArchitecture}</p>
              <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-800">
                {data.storyBlueprint.turningPoints.map((tp, i) => (
                  <li key={i}>{tp}</li>
                ))}
              </ol>
              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                Evidence trail claim IDs:{' '}
                <span className="font-mono text-slate-700">
                  {data.storyBlueprint.evidenceTrailClaimIds.join(', ') || 'None'}
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-6 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">Prohibited / Excluded Claims</h2>
              {data.prohibitedClaims.length === 0 ? (
                <p className="text-xs text-slate-500">None logged.</p>
              ) : (
                <ul className="list-disc pl-5 space-y-1 text-xs text-[#991B1B]">
                  {data.prohibitedClaims.map((pc, i) => (
                    <li key={i}>{pc}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'gaps' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Gaps, Contradictions & Uncertainties
            </div>
            {data.gapsAndConflicts.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No gaps or contradictions logged.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.gapsAndConflicts.map((g) => (
                  <div key={g.id} className="p-4 text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{g.id}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-[#B45309]">{g.kind}</span>
                      <span className="text-slate-400">·</span>
                      <span className={g.canProceed ? 'text-[#0F766E]' : 'text-[#DC2626]'}>
                        {g.canProceed ? 'Can proceed with caveat' : 'Blocking gap'}
                      </span>
                    </div>
                    <div className="font-medium text-slate-900">{g.item}</div>
                    <div className="text-slate-600">{g.whyItMatters}</div>
                    <div className="text-slate-500">
                      Resolution: {g.resolutionMethod} · Qualification: {g.requiredQualification}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Calculation Register
            </div>
            {data.calculations.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No calculations recorded.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.calculations.map((calc) => (
                  <div key={calc.id} className="p-4 text-xs space-y-1">
                    <div className="font-semibold text-slate-900">
                      <span className="font-mono mr-2">{calc.id}</span>
                      {calc.title}
                      {calc.isIllustrative && (
                        <span className="ml-2 font-normal text-[#B45309]">Illustrative example</span>
                      )}
                    </div>
                    <div className="font-mono text-slate-700">Formula: {calc.formula}</div>
                    <div className="text-slate-600">
                      Inputs: {calc.inputs} → Result: <strong className="text-slate-900">{calc.result}</strong> ({calc.scopePeriodUnit})
                    </div>
                    <div className="text-slate-500">Assumptions: {calc.assumptions} · Source: {calc.sourceRef}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'sources' && (
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
          <div className="text-xs text-slate-600 leading-relaxed">{data.researchDossierSummary}</div>
          <div className="overflow-x-auto border-t border-slate-100 pt-3">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2 px-3">Title</th>
                  <th className="py-2 px-3">Publisher</th>
                  <th className="py-2 px-3">Class</th>
                  <th className="py-2 px-3">Date / Period</th>
                  <th className="py-2 px-3">Claims</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.sourceRegister.map((s, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{s.title}</td>
                    <td className="py-2.5 px-3 text-slate-600">{s.publisher}</td>
                    <td className="py-2.5 px-3 text-slate-600">{s.sourceClass}</td>
                    <td className="py-2.5 px-3 text-slate-600">{s.dateOrPeriod}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">
                      {s.supportedClaimIds.join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

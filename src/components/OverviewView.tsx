import { useRef, useState } from 'react';
import { ArrowRight, Download, FolderArchive, Plus, Trash2, Upload } from 'lucide-react';
import type { ChannelConfig, Episode, Pillar } from '../types/studio';
import { PILLARS } from '../lib/defaults';
import { runDeterministicAudit } from '../lib/engines';

interface OverviewViewProps {
  config: ChannelConfig;
  episodes: Episode[];
  hasGeminiKey: boolean | null;
  onCreateEpisode: (input: {
    episodeNumber: number;
    title: string;
    pillar: Pillar;
    targetAudienceProblem: string;
    dateRangeCutoff: string;
    entityScope: string;
    constraints: string;
  }) => void;
  onOpenEpisode: (id: string, view?: 'intake' | 'stage01') => void;
  onDeleteEpisode: (id: string) => void;
  onExportWorkspaceJson: () => void;
  onDownloadAllAssetsZip: () => void;
  onImportWorkspaceJson: (file: File) => void;
  onOpenPlaybook: () => void;
  onOpenSettings: () => void;
}

export function OverviewView({
  config,
  episodes,
  hasGeminiKey,
  onCreateEpisode,
  onOpenEpisode,
  onDeleteEpisode,
  onExportWorkspaceJson,
  onDownloadAllAssetsZip,
  onImportWorkspaceJson,
  onOpenPlaybook,
  onOpenSettings,
}: OverviewViewProps) {
  const nextNum = episodes.reduce((m, e) => Math.max(m, e.episodeNumber), 0) + 1;
  const [showForm, setShowForm] = useState(episodes.length === 0);
  const [episodeNumber, setEpisodeNumber] = useState(nextNum);
  const [title, setTitle] = useState('');
  const [pillar, setPillar] = useState<Pillar>('Personal Finance & Money Stories');
  const [targetAudienceProblem, setTargetAudienceProblem] = useState('');
  const [dateRangeCutoff, setDateRangeCutoff] = useState('');
  const [entityScope, setEntityScope] = useState('');
  const [constraints, setConstraints] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onCreateEpisode({
      episodeNumber,
      title,
      pillar,
      targetAudienceProblem,
      dateRangeCutoff,
      entityScope,
      constraints,
    });
    setTitle('');
    setTargetAudienceProblem('');
    setDateRangeCutoff('');
    setEntityScope('');
    setConstraints('');
    setShowForm(false);
    setEpisodeNumber(episodeNumber + 1);
  };

  const mix = config.pilotMix;
  const ttsLabel =
    config.ttsEngine === 'sarvam'
      ? 'Sarvam AI (Bulbul V3)'
      : config.ttsEngine === 'human'
        ? 'Human Voiceover'
        : 'ElevenLabs';

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900">
            Production Desk
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Upload any research files to run a generic, evidence-backed Hindi/Hinglish 2D documentary workflow with locked narration, verbatim image anchors, and real programmatic quality gates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportWorkspaceJson(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={onDownloadAllAssetsZip}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#1D4ED8]/30 bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Download all saved images, clips, audio, and thumbnails from generated_assets/"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>Download Media (.zip)</span>
          </button>
          <button
            type="button"
            onClick={onExportWorkspaceJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Backup JSON</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEpisodeNumber(nextNum);
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Episode</span>
          </button>
        </div>
      </div>

      {hasGeminiKey === false && (
        <div className="px-4 py-3 bg-[#FFFBEB] border border-[#FCD34D] rounded-md text-xs text-[#92400E]">
          Server-side AI key is not currently configured. Local editing, file intake, programmatic audits, exports, and Playbook v2.0 work normally; configure <span className="font-mono">GEMINI_API_KEY</span> in Settings &gt; Secrets to run AI stage generation.
        </div>
      )}

      {/* Active Config Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Pilot mix (12 videos)</div>
          <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
            {mix.personalFinance} / {mix.business} / {mix.scams} / {mix.economicHistory}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Finance · Business · Scams · History</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Voiceover & format</div>
          <div className="mt-1 text-base font-semibold text-slate-900">{ttsLabel}</div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            .{config.audioFormat} · {config.speakingWpm} WPM
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Target runtime</div>
          <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
            {config.targetMinMinutes}–{config.targetMaxMinutes} min
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {Math.round(config.targetMinMinutes * config.speakingWpm)}–
            {Math.round(config.targetMaxMinutes * config.speakingWpm)} spoken words
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500">Active standards</div>
            <div className="mt-1 text-base font-semibold text-slate-900">Playbook v2.0</div>
          </div>
          <div className="mt-2 flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={onOpenPlaybook}
              className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
            >
              Open Playbook
            </button>
            <span className="text-slate-300">/</span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
            >
              Configure
            </button>
          </div>
        </div>
      </div>

      {/* Create New Episode Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-md p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Create New Episode</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Any topic works — you will upload your research files in Step 00 right after creating it.
              </p>
            </div>
            {episodes.length > 0 && (
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <label className="md:col-span-2 block">
              <span className="block text-xs font-medium text-slate-700 mb-1">Episode #</span>
              <input
                type="number"
                min={1}
                value={episodeNumber}
                onChange={(e) => setEpisodeNumber(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white font-mono tabular-nums focus:border-[#1D4ED8]"
              />
            </label>
            <label className="md:col-span-6 block">
              <span className="block text-xs font-medium text-slate-700 mb-1">Episode topic / working title</span>
              <input
                type="text"
                required
                placeholder="e.g., How a company sustains low retail pricing"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
            <label className="md:col-span-4 block">
              <span className="block text-xs font-medium text-slate-700 mb-1">Content pillar</span>
              <select
                value={pillar}
                onChange={(e) => setPillar(e.target.value as Pillar)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              >
                {PILLARS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block">
              <span className="block text-xs font-medium text-slate-700 mb-1">Date / FY cutoff (optional)</span>
              <input
                type="text"
                placeholder="e.g., Through FY26 annual filings"
                value={dateRangeCutoff}
                onChange={(e) => setDateRangeCutoff(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-700 mb-1">Entity scope (optional)</span>
              <input
                type="text"
                placeholder="e.g., Consolidated vs. Standalone"
                value={entityScope}
                onChange={(e) => setEntityScope(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-700 mb-1">Viewer question / problem (optional)</span>
              <input
                type="text"
                placeholder="What everyday puzzle should this answer?"
                value={targetAudienceProblem}
                onChange={(e) => setTargetAudienceProblem(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
          </div>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">Constraints / angle notes (optional)</span>
            <textarea
              rows={2}
              placeholder="e.g., Focus on mechanism and trade-offs, avoid speculation, keep illustrative math clearly labeled."
              value={constraints}
              onChange={(e) => setConstraints(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer"
            >
              <span>Create & Upload Research Files</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      )}

      {/* Episode Directory Table */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Episodes</h2>
          <span className="text-xs text-slate-500 tabular-nums">{episodes.length} stored locally</span>
        </div>

        {episodes.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800">No episodes created yet</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Use the form above to start any episode topic, then upload your Markdown, text, HTML, CSV, or PDF research files.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-5 font-medium">Episode</th>
                  <th className="py-2.5 px-4 font-medium">Pillar</th>
                  <th className="py-2.5 px-4 font-medium text-right">Files</th>
                  <th className="py-2.5 px-4 font-medium text-right">Claims</th>
                  <th className="py-2.5 px-4 font-medium text-right">Words</th>
                  <th className="py-2.5 px-4 font-medium text-right">Prompts</th>
                  <th className="py-2.5 px-4 font-medium">Audit status</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {episodes.map((ep) => {
                  const audit = runDeterministicAudit(ep, config);
                  const tone =
                    audit.releaseDecision === 'PRODUCTION-READY HANDOFF'
                      ? 'text-[#0F766E]'
                      : audit.releaseDecision === 'READY WITH LIMITATIONS'
                        ? 'text-[#B45309]'
                        : 'text-[#DC2626]';
                  return (
                    <tr key={ep.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-5">
                        <button
                          type="button"
                          onClick={() => onOpenEpisode(ep.id, ep.sources.length === 0 ? 'intake' : 'stage01')}
                          className="text-left font-medium text-slate-900 hover:text-[#1D4ED8] cursor-pointer"
                        >
                          <span className="font-mono text-slate-500 mr-1.5">
                            EP{String(ep.episodeNumber).padStart(2, '0')}
                          </span>
                          {ep.title}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{ep.pillar}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {ep.sources.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {audit.counts.claims}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {audit.counts.spokenWords}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {audit.counts.imagePrompts}
                      </td>
                      <td className={`py-3 px-4 font-medium ${tone}`}>{audit.releaseDecision}</td>
                      <td className="py-3 px-5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenEpisode(ep.id, 'intake')}
                            className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteEpisode(ep.id)}
                            className="text-slate-400 hover:text-[#DC2626] p-1 cursor-pointer"
                            aria-label={`Delete episode ${ep.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

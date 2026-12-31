import { Download } from 'lucide-react';
import { useState } from 'react';
import type { ChannelConfig } from '../types/studio';
import { buildPlaybookDocs, CONFLICT_CHANGELOG } from '../lib/playbook';
import { downloadTextFile } from '../lib/exporter';
import { CopyButton } from './CopyButton';

interface PlaybookViewProps {
  config: ChannelConfig;
  onOpenSettings: () => void;
}

export function PlaybookView({ config, onOpenSettings }: PlaybookViewProps) {
  const docs = buildPlaybookDocs(config);
  const [activeTab, setActiveTab] = useState<'changelog' | string>('changelog');

  const activeDoc = docs.find((d) => d.id === activeTab);

  const handleDownloadAll = () => {
    const bundle = [
      '# Hindi/Hinglish YouTube Production Studio — Complete Playbook v2.0',
      '',
      '## Conflict Resolution Changelog (v1.0 → v2.0)',
      '| Area | Original Docs Conflict | Upgraded v2.0 Rule | Why It Matters |',
      '|---|---|---|---|',
      ...CONFLICT_CHANGELOG.map(
        (r) =>
          `| ${r.area} | ${r.originalDocs.replace(/\|/g, '/')} | ${r.upgradedRule.replace(/\|/g, '/')} | ${r.whyItMatters.replace(/\|/g, '/')} |`
      ),
      '',
      ...docs.flatMap((d) => ['---', `<!-- FILE: ${d.filename} -->`, d.content, '']),
    ].join('\n');
    downloadTextFile('Hindi_YouTube_Studio_Playbook_v2.0_Bundle.md', bundle);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Upgraded Playbook v2.0
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Harmonizes all 10 uploaded documents into one conflict-free operating system, dynamically reflecting your active Channel Settings (pilot mix, TTS engine, audio extension, WPM, runtime, and host).
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            Edit Active Rules
          </button>
          <button
            type="button"
            onClick={handleDownloadAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Full Bundle (.md)</span>
          </button>
        </div>
      </div>

      {/* Document Tabs */}
      <div className="flex flex-wrap gap-1.5 pb-1">
        <button
          type="button"
          onClick={() => setActiveTab('changelog')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'changelog'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          Conflict Changelog
        </button>
        {docs.map((doc) => (
          <button
            key={doc.id}
            type="button"
            onClick={() => setActiveTab(doc.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === doc.id
                ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#1D4ED8]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {doc.title}
          </button>
        ))}
      </div>

      {activeTab === 'changelog' && (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Contradictions & Gaps Resolved From Your Original 10 Files
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-5">Area</th>
                  <th className="py-2.5 px-4">Original conflict / gap</th>
                  <th className="py-2.5 px-4">Upgraded Playbook v2.0 rule</th>
                  <th className="py-2.5 px-5">Impact</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {CONFLICT_CHANGELOG.map((row) => (
                  <tr key={row.area} className="hover:bg-slate-50/50">
                    <td className="py-3.5 px-5 font-semibold text-slate-900 whitespace-nowrap">{row.area}</td>
                    <td className="py-3.5 px-4 text-slate-600 min-w-[220px] leading-relaxed">{row.originalDocs}</td>
                    <td className="py-3.5 px-4 text-slate-900 font-medium min-w-[220px] leading-relaxed">
                      {row.upgradedRule}
                    </td>
                    <td className="py-3.5 px-5 text-slate-600 min-w-[180px] leading-relaxed">{row.whyItMatters}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeDoc && (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-mono text-slate-500">{activeDoc.filename}</div>
              <h2 className="text-base font-semibold text-slate-900">{activeDoc.title}</h2>
              <p className="text-xs text-slate-600 mt-0.5">{activeDoc.summary}</p>
            </div>
            <div className="flex items-center gap-2">
              <CopyButton text={activeDoc.content} label="Copy Markdown" />
              <button
                type="button"
                onClick={() => downloadTextFile(activeDoc.filename, activeDoc.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .md</span>
              </button>
            </div>
          </div>
          <pre className="p-6 text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed overflow-x-auto bg-slate-50/40">
            {activeDoc.content}
          </pre>
        </div>
      )}
    </div>
  );
}

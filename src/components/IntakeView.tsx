import { useRef, useState } from 'react';
import { ArrowRight, FileText, Plus, Trash2, Upload } from 'lucide-react';
import type { Episode, Pillar, ResearchSource } from '../types/studio';
import { PILLARS } from '../lib/defaults';
import { formatBytes } from '../lib/storage';

interface IntakeViewProps {
  episode: Episode;
  onUpdateEpisode: (patch: Partial<Episode>) => void;
  onRunStage01: () => void;
  onGoStage01: () => void;
  isBusy: boolean;
}

function detectFileType(name: string): ResearchSource['fileType'] {
  const lower = name.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.pdf')) return 'pdf';
  return 'txt';
}

function stripHtmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

export function IntakeView({
  episode,
  onUpdateEpisode,
  onRunStage01,
  onGoStage01,
  isBusy,
}: IntakeViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const processFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError('');
    const added: ResearchSource[] = [];

    for (const file of Array.from(fileList)) {
      const fType = detectFileType(file.name);
      if (file.size > 12 * 1024 * 1024) {
        setUploadError(`Skipped ${file.name}: exceeds 12 MB limit.`);
        continue;
      }

      if (fType === 'pdf') {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || '');
            resolve(res.includes(',') ? res.split(',')[1] : res);
          };
          reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
          reader.readAsDataURL(file);
        });
        added.push({
          id: `SRC-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          title: file.name.replace(/\.[^.]+$/, ''),
          fileName: file.name,
          fileType: 'pdf',
          sizeBytes: file.size,
          textContent: `[PDF attached for multimodal server synthesis: ${file.name}, ${formatBytes(file.size)}]`,
          pdfBase64: base64,
          role: 'Uploaded research PDF',
          dateVersion: new Date().toISOString().slice(0, 10),
          reviewStatus: 'read',
          limitations: 'Stored in browser memory/localStorage — watch quota for very large PDFs.',
          addedAt: new Date().toISOString(),
        });
      } else {
        const raw = await file.text();
        const textContent = fType === 'html' ? stripHtmlToPlainText(raw) : raw;
        added.push({
          id: `SRC-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          title: file.name.replace(/\.[^.]+$/, ''),
          fileName: file.name,
          fileType: fType,
          sizeBytes: file.size,
          textContent: textContent.slice(0, 200_000),
          role: 'Uploaded research report',
          dateVersion: new Date().toISOString().slice(0, 10),
          reviewStatus: textContent.trim().length > 0 ? 'read' : 'unreadable',
          limitations:
            textContent.length > 200_000
              ? 'Truncated to first 200,000 characters for safe local storage.'
              : fType === 'html'
                ? 'HTML tags stripped safely to plain text.'
                : '',
          addedAt: new Date().toISOString(),
        });
      }
    }

    if (added.length > 0) {
      onUpdateEpisode({
        sources: [...episode.sources, ...added],
      });
    }
  };

  const handleAddPaste = () => {
    if (!pasteText.trim()) return;
    const item: ResearchSource = {
      id: `SRC-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      title: pasteTitle.trim() || `Research note ${episode.sources.length + 1}`,
      fileName: 'pasted_note.txt',
      fileType: 'paste',
      sizeBytes: new Blob([pasteText]).size,
      textContent: pasteText.trim(),
      role: 'Pasted research text',
      dateVersion: new Date().toISOString().slice(0, 10),
      reviewStatus: 'read',
      limitations: '',
      addedAt: new Date().toISOString(),
    };
    onUpdateEpisode({ sources: [...episode.sources, item] });
    setPasteTitle('');
    setPasteText('');
  };

  const removeSource = (id: string) => {
    onUpdateEpisode({ sources: episode.sources.filter((s) => s.id !== id) });
  };

  const updateSourceRole = (id: string, role: string) => {
    onUpdateEpisode({
      sources: episode.sources.map((s) => (s.id === id ? { ...s, role } : s)),
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs text-slate-500 font-mono">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Step 00
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Intake & Research Files
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Upload any research reports, filings, notes, HTML reports, CSVs, or PDFs. Stage 01 synthesizes strictly from what you attach here.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {episode.stage01 && (
            <button
              type="button"
              onClick={onGoStage01}
              className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              View Stage 01
            </button>
          )}
          <button
            type="button"
            disabled={episode.sources.length === 0 || isBusy}
            onClick={onRunStage01}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
          >
            <span>{isBusy ? 'Synthesizing...' : 'Run Stage 01 Research'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Episode Brief */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Episode Scope & Constraints</h2>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <label className="md:col-span-7 block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Topic / working title</span>
            <input
              type="text"
              value={episode.title}
              onChange={(e) => onUpdateEpisode({ title: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
          <label className="md:col-span-5 block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Pillar</span>
            <select
              value={episode.pillar}
              onChange={(e) => onUpdateEpisode({ pillar: e.target.value as Pillar })}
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
            <span className="block text-xs font-medium text-slate-600 mb-1">Geography</span>
            <input
              type="text"
              value={episode.geography}
              onChange={(e) => onUpdateEpisode({ geography: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Date / FY cutoff</span>
            <input
              type="text"
              placeholder="e.g., Latest verified FY"
              value={episode.dateRangeCutoff}
              onChange={(e) => onUpdateEpisode({ dateRangeCutoff: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Entity scope</span>
            <input
              type="text"
              placeholder="e.g., Consolidated vs. Standalone"
              value={episode.entityScope}
              onChange={(e) => onUpdateEpisode({ entityScope: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
        </div>

        <label className="block">
          <span className="block text-xs font-medium text-slate-600 mb-1">Creative / factual constraints</span>
          <textarea
            rows={2}
            value={episode.constraints}
            onChange={(e) => onUpdateEpisode({ constraints: e.target.value })}
            placeholder="Any specific angle, caveats, or items to avoid..."
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
          />
        </label>
      </div>

      {/* Upload Dropzone + Paste Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void processFiles(e.dataTransfer.files);
          }}
          className={`bg-white border border-dashed rounded-md p-6 flex flex-col items-center justify-center text-center transition-colors ${
            isDragging ? 'border-[#1D4ED8] bg-[#EFF6FF]/40' : 'border-slate-300'
          }`}
        >
          <Upload className="w-6 h-6 text-slate-400 mb-2" />
          <p className="text-sm font-medium text-slate-900">Drop research files here</p>
          <p className="text-xs text-slate-500 mt-1 max-w-xs">
            Supports Markdown, Text, CSV, JSON, HTML (safely stripped to text), and PDF files up to 12 MB each.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 px-4 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            Choose files
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".md,.markdown,.txt,.csv,.json,.html,.htm,.pdf"
            className="hidden"
            onChange={(e) => {
              void processFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {uploadError && <p className="mt-3 text-xs text-[#DC2626]">{uploadError}</p>}
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Or paste research text</h2>
            <button
              type="button"
              onClick={handleAddPaste}
              disabled={!pasteText.trim()}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add note</span>
            </button>
          </div>
          <input
            type="text"
            placeholder="Source title (e.g., Annual Report Summary FY26)"
            value={pasteTitle}
            onChange={(e) => setPasteTitle(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
          />
          <textarea
            rows={5}
            placeholder="Paste raw report text, filings excerpts, or research notes here..."
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            className="flex-1 w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8] font-mono"
          />
        </div>
      </div>

      {/* Attached Sources Table */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Attached research sources</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {episode.sources.length} source(s)
          </span>
        </div>

        {episode.sources.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500">
            No files attached yet. Upload one or more research reports to unlock Stage 01 synthesis.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 px-5">Source</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4 text-right">Size</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {episode.sources.map((src) => (
                  <tr key={src.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <div>
                          <div className="font-medium text-slate-900">{src.title}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{src.fileName}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600 uppercase">{src.fileType}</td>
                    <td className="py-3 px-4">
                      <input
                        type="text"
                        value={src.role}
                        onChange={(e) => updateSourceRole(src.id, e.target.value)}
                        className="w-full max-w-[200px] px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                      />
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatBytes(src.sizeBytes)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          src.reviewStatus === 'read' ? 'text-[#0F766E] font-medium' : 'text-[#B45309] font-medium'
                        }
                      >
                        {src.reviewStatus}
                      </span>
                      {src.limitations && (
                        <div className="text-[11px] text-slate-500 mt-0.5 max-w-xs">{src.limitations}</div>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => removeSource(src.id)}
                        className="text-slate-400 hover:text-[#DC2626] p-1 cursor-pointer"
                        aria-label={`Remove ${src.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

import { ArrowRight, RefreshCw } from 'lucide-react';
import type { Episode, Stage05Data } from '../types/studio';
import { CopyButton } from './CopyButton';

interface Stage05ViewProps {
  episode: Episode;
  isBusy: boolean;
  onRunStage05: () => void;
  onUpdateStage05: (next: Stage05Data) => void;
  onGoStage06: () => void;
}

export function Stage05View({
  episode,
  isBusy,
  onRunStage05,
  onUpdateStage05,
  onGoStage06,
}: Stage05ViewProps) {
  const data = episode.stage05;

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
        <div className="text-xs font-mono text-slate-500">Stage 05 · YouTube Publishing & Packaging</div>
        <h2 className="text-lg font-semibold text-slate-900">Package the episode honestly</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Generates 3+ distinct thumbnail concepts with copy-ready prompts, 5–8 title options, source-linked description, provisional chapters, tags, pinned comment, and compliance checklist.
        </p>
        <button
          type="button"
          disabled={!episode.stage02 || !episode.stage01 || isBusy}
          onClick={onRunStage05}
          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          <span>{isBusy ? 'Generating packaging...' : 'Generate Publishing Pack'}</span>
        </button>
      </div>
    );
  }

  const toggleCheck = (idx: number) => {
    onUpdateStage05({
      ...data,
      publishingChecklist: data.publishingChecklist.map((item, i) =>
        i === idx ? { ...item, checked: !item.checked } : item
      ),
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono text-slate-500">
            EP{String(episode.episodeNumber).padStart(2, '0')} · Stage 05 · Publishing Pack
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
            Thumbnails, Titles & Upload Compliance
          </h1>
          <div className="mt-1 text-xs text-slate-600">
            {data.thumbnailConcepts.length} thumbnail concepts · {data.titleOptions.length} titles · chapters marked provisional
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onRunStage05}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Regenerate</span>
          </button>
          <button
            type="button"
            onClick={onGoStage06}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            <span>Run Quality Gates</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Title Options */}
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Title Options
        </div>
        <div className="divide-y divide-slate-100">
          {data.titleOptions.map((t, i) => (
            <div key={i} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-medium text-slate-900">
                  {t.recommended && (
                    <span className="text-[#0F766E] font-semibold mr-2">Recommended ·</span>
                  )}
                  {t.title}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">{t.angle}</div>
              </div>
              <CopyButton text={t.title} label="Copy" />
            </div>
          ))}
        </div>
      </section>

      {/* Thumbnails */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Thumbnail Concepts</h2>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {data.thumbnailConcepts.map((th) => (
            <div key={th.id} className="bg-white border border-slate-200 rounded-md p-5 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-slate-500">{th.id}</div>
                  <div className="text-sm font-semibold text-slate-900">{th.conceptName}</div>
                </div>
                <CopyButton text={th.imagePrompt} label="Copy prompt" />
              </div>

              <div className="text-xs space-y-1 text-slate-700">
                <div><span className="text-slate-500">Editor text:</span> <strong className="text-slate-900">{th.editorAddedText}</strong></div>
                <div><span className="text-slate-500">Pairs with:</span> {th.complementaryTitle}</div>
                <div><span className="text-slate-500">Angle:</span> {th.curiosityAngle}</div>
                <div><span className="text-slate-500">Safe zone:</span> {th.safeAreaNote}</div>
              </div>

              <pre className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-700 whitespace-pre-wrap mt-auto">
                {th.imagePrompt}
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* Description, Chapters, Tags */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-md p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Description</h2>
            <CopyButton text={data.description} label="Copy description" />
          </div>
          <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50 border border-slate-200 rounded p-3.5">
            {data.description}
          </div>
          <div className="text-xs text-slate-700 pt-2">
            <span className="font-semibold text-slate-900">Pinned comment:</span> {data.pinnedComment}
          </div>
          <div className="text-xs text-slate-600">
            <span className="font-medium text-slate-900">End screen:</span> {data.endScreenRecommendation}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Provisional Chapters</h2>
            <ul className="space-y-1.5 text-xs">
              {data.chapters.map((ch, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="font-mono text-slate-500 whitespace-nowrap">{ch.provisionalLabel}</span>
                  <span className="text-slate-800">{ch.title}</span>
                  <span className="text-slate-400 font-mono text-[11px]">({ch.sceneId})</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Tags & Keywords</h2>
              <CopyButton text={data.tagsAndKeywords.join(', ')} label="Copy tags" />
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">{data.tagsAndKeywords.join(' · ')}</p>
          </div>
        </div>
      </div>

      {/* Compliance & Upload Checklist */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Compliance Notes & Upload Checklist</h2>
        <p className="text-xs text-slate-700 leading-relaxed">{data.complianceNotes}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
          {data.publishingChecklist.map((c, idx) => (
            <label key={idx} className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={c.checked}
                onChange={() => toggleCheck(idx)}
                className="mt-0.5 rounded border-slate-300 text-[#1D4ED8]"
              />
              <span>{c.item}</span>
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}

import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { AudioFormat, ChannelConfig, ImageDensityMode, PilotPreset, TtsEngine } from '../types/studio';
import { DEFAULT_CONFIG, PILOT_PRESETS } from '../lib/defaults';

interface SettingsViewProps {
  config: ChannelConfig;
  onChangeConfig: (next: ChannelConfig) => void;
  onNotify: (msg: string) => void;
}

export function SettingsView({ config, onChangeConfig, onNotify }: SettingsViewProps) {
  const [seriesInput, setSeriesInput] = useState(config.seriesTags.join(', '));

  const update = (patch: Partial<ChannelConfig>) => {
    onChangeConfig({ ...config, ...patch });
  };

  const applyPreset = (preset: PilotPreset) => {
    if (preset === 'custom') {
      update({ pilotPreset: 'custom' });
      return;
    }
    const chosen = PILOT_PRESETS[preset];
    update({
      pilotPreset: preset,
      pilotMix: { ...chosen.mix },
    });
    onNotify(`Pilot mix switched to ${chosen.label}`);
  };

  const totalPilot =
    config.pilotMix.personalFinance +
    config.pilotMix.business +
    config.pilotMix.scams +
    config.pilotMix.economicHistory;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Channel Settings</h1>
          <p className="text-sm text-slate-600 mt-1">
            Resolve every conflict between your original Playbook docs and Market Report in one place. All AI stages, programmatic audits, and Playbook v2.0 exports read these defaults live.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onChangeConfig(DEFAULT_CONFIG);
            setSeriesInput(DEFAULT_CONFIG.seriesTags.join(', '));
            onNotify('Reset channel settings to recommended defaults');
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset defaults</span>
        </button>
      </div>

      {/* Identity */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Channel Identity</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Studio / channel name</span>
            <input
              type="text"
              value={config.channelName}
              onChange={(e) => update({ channelName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Series brand tags (comma separated)</span>
            <input
              type="text"
              value={seriesInput}
              onChange={(e) => {
                setSeriesInput(e.target.value);
                update({
                  seriesTags: e.target.value
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean),
                });
              }}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
        </div>
        <label className="block">
          <span className="block text-xs font-medium text-slate-600 mb-1">Channel promise</span>
          <textarea
            rows={2}
            value={config.channelPromise}
            onChange={(e) => update({ channelPromise: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
          />
        </label>
      </section>

      {/* Pilot Mix Conflict Resolution */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">12-Video Pilot Mix</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Harmonizes original Playbook (4/4/3/1) vs. Market Report (6/4/2).
            </p>
          </div>
          <span className={`font-mono text-xs tabular-nums ${totalPilot === 12 ? 'text-[#0F766E]' : 'text-[#B45309]'}`}>
            Total: {totalPilot} videos
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(['market_report_6_4_2', 'playbook_4_4_3_1', 'custom'] as PilotPreset[]).map((key) => {
            const p = PILOT_PRESETS[key];
            const active = config.pilotPreset === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                className={`text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">{p.label}</div>
                <div className="text-[11px] text-slate-600 mt-1">{p.description}</div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          {(
            [
              ['personalFinance', 'Personal Finance'],
              ['business', 'Business Docs'],
              ['scams', 'Scam Protection'],
              ['economicHistory', 'Economic History'],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="block">
              <span className="block text-xs text-slate-600 mb-1">{label}</span>
              <input
                type="number"
                min={0}
                max={20}
                value={config.pilotMix[field]}
                onChange={(e) =>
                  update({
                    pilotPreset: 'custom',
                    pilotMix: {
                      ...config.pilotMix,
                      [field]: Math.max(0, Number(e.target.value) || 0),
                    },
                  })
                }
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Voiceover, Audio Format & Runtime */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Voiceover Engine, Format & Runtime</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">TTS / voiceover engine</span>
            <select
              value={config.ttsEngine}
              onChange={(e) => update({ ttsEngine: e.target.value as TtsEngine })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            >
              <option value="sarvam">Sarvam AI (Bulbul V3) — Hinglish native</option>
              <option value="human">Human Voiceover</option>
              <option value="elevenlabs">ElevenLabs</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Audio filename extension</span>
            <select
              value={config.audioFormat}
              onChange={(e) => update({ audioFormat: e.target.value as AudioFormat })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            >
              <option value="wav">.wav (uncompressed master)</option>
              <option value="mp3">.mp3 (lightweight draft)</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Speaking pace (WPM)</span>
            <input
              type="number"
              min={90}
              max={210}
              value={config.speakingWpm}
              onChange={(e) => update({ speakingWpm: Math.max(90, Math.min(210, Number(e.target.value) || 140)) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Target min runtime (min)</span>
            <input
              type="number"
              min={3}
              max={45}
              value={config.targetMinMinutes}
              onChange={(e) => update({ targetMinMinutes: Math.max(3, Number(e.target.value) || 10) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Target max runtime (min)</span>
            <input
              type="number"
              min={config.targetMinMinutes}
              max={60}
              value={config.targetMaxMinutes}
              onChange={(e) => update({ targetMaxMinutes: Math.max(config.targetMinMinutes, Number(e.target.value) || 18) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">DaVinci frame rate</span>
            <select
              value={config.defaultFrameRate}
              onChange={(e) => update({ defaultFrameRate: Number(e.target.value) || 25 })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            >
              <option value={25}>25 fps (India default)</option>
              <option value={24}>24 fps (cinematic)</option>
              <option value={30}>30 fps</option>
            </select>
          </label>
        </div>
      </section>

      {/* Visuals & Host */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Visuals, Image Density & Recurring 2D Host</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Image coverage mode</span>
            <select
              value={config.imageDensityMode}
              onChange={(e) => update({ imageDensityMode: e.target.value as ImageDensityMode })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            >
              <option value="beat_driven">Strictly beat-driven (no quota)</option>
              <option value="soft_target">Beat-driven + soft planning range</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">Midjourney parameter suffix</span>
            <input
              type="text"
              value={config.midjourneyParams}
              onChange={(e) => update({ midjourneyParams: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            />
            <span className="block text-[11px] text-slate-500 mt-1">
              Editable starting default — verify your active model version &amp; style on Stage 03&apos;s 5-prompt pilot test before batching all scenes.
            </span>
          </label>
        </div>

        {config.imageDensityMode === 'soft_target' && (
          <div className="grid grid-cols-2 gap-4 max-w-sm">
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">Soft min images</span>
              <input
                type="number"
                min={5}
                value={config.softImageMin}
                onChange={(e) => update({ softImageMin: Math.max(5, Number(e.target.value) || 35) })}
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-white"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">Soft max images</span>
              <input
                type="number"
                min={config.softImageMin}
                value={config.softImageMax}
                onChange={(e) => update({ softImageMax: Math.max(config.softImageMin, Number(e.target.value) || 55) })}
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md bg-white"
              />
            </label>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 space-y-3">
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={config.enableRecurringHost}
              onChange={(e) => update({ enableRecurringHost: e.target.checked })}
              className="rounded border-slate-300 text-[#1D4ED8]"
            />
            <span>Enable recurring 2D host character (helps lift subscriber conversion)</span>
          </label>
          {config.enableRecurringHost && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <label className="md:col-span-1 block">
                <span className="block text-xs text-slate-600 mb-1">Host label</span>
                <input
                  type="text"
                  value={config.hostName}
                  onChange={(e) => update({ hostName: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
                />
              </label>
              <label className="md:col-span-2 block">
                <span className="block text-xs text-slate-600 mb-1">Canonical description</span>
                <input
                  type="text"
                  value={config.hostDescription}
                  onChange={(e) => update({ hostDescription: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
                />
              </label>
            </div>
          )}
        </div>
      </section>

      {/* Policy & Compliance Guards */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Storytelling, India & YouTube Policy Guardrails</h2>
        {(
          [
            ['enforceEverydayHinglish', 'Middle-class simple language in narration (no spoken acronyms, formulas, or decimal % — use ₹100 everyday math & curiosity hooks)'],
            ['enforceSurveyOfIndiaMaps', 'Require Survey of India compliant borders on any India map'],
            ['enforcePublicSourceSheet', 'Include public source-sheet link reminder in episode descriptions'],
            ['enforceUnlisted24hCheck', 'Require 24-hour Unlisted upload check for ad-suitability clearance'],
            ['enforceInauthenticContentRule', 'Check YouTube July 2025 inauthentic-content monetization rules'],
            ['allowAiSyntheticDisclosureReview', 'Include stylized 2D synthetic-content disclosure review in publishing'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={config[key]}
              onChange={(e) => update({ [key]: e.target.checked })}
              className="rounded border-slate-300 text-[#1D4ED8]"
            />
            <span>{label}</span>
          </label>
        ))}
      </section>
    </div>
  );
}

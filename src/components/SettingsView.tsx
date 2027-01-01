import { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import type {
  AudioFormat,
  ChannelConfig,
  ImageDensityMode,
  ModelPresets,
  PilotPreset,
  TtsEngine,
  VideoModelId,
} from '../types/studio';
import { DEFAULT_CONFIG, PILOT_PRESETS } from '../lib/defaults';
import {
  buildImageJsonPayload,
  buildTtsJsonPayload,
  buildVideoJsonPayload,
  resolveModelPresets,
  VIDEO_MODEL_LABELS,
} from '../lib/modelPayloads';
import { fetchKieLivePricing, type KiePricingReport } from '../lib/kieClient';
import { CopyButton } from './CopyButton';

interface SettingsViewProps {
  config: ChannelConfig;
  hasGeminiKey: boolean | null;
  kieConfigured: boolean | null;
  onRefreshKieHealth: () => void;
  onChangeConfig: (next: ChannelConfig) => void;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  config,
  hasGeminiKey,
  kieConfigured,
  onRefreshKieHealth,
  onChangeConfig,
  onNotify,
}: SettingsViewProps) {
  const [seriesInput, setSeriesInput] = useState(config.seriesTags.join(', '));
  const [pricingReport, setPricingReport] = useState<KiePricingReport | null>(null);
  const [loadingPricing, setLoadingPricing] = useState(false);
  const [pricingFetchErr, setPricingFetchErr] = useState('');

  const loadLivePricing = async (showToast = false) => {
    setLoadingPricing(true);
    setPricingFetchErr('');
    try {
      const report = await fetchKieLivePricing();
      setPricingReport(report);
      if (showToast) {
        onNotify(
          report.creditBalance !== null
            ? `Live pricing synced · ${report.creditBalance} credits available`
            : 'Live Kie.ai pricing synced'
        );
      }
    } catch (err) {
      setPricingFetchErr(err instanceof Error ? err.message : 'Failed to fetch live pricing.');
      if (showToast) onNotify('Could not fetch live pricing');
    } finally {
      setLoadingPricing(false);
    }
  };

  useEffect(() => {
    void loadLivePricing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (patch: Partial<ChannelConfig>) => {
    onChangeConfig({ ...config, ...patch });
  };

  const presets: ModelPresets = resolveModelPresets(config);
  const updatePresets = (next: ModelPresets) => update({ modelPresets: next });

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

      {/* Server & Local .env Key Status */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Server &amp; Local .env API Key Status</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              For security, API keys are never typed or stored in browser UI — they are read strictly on the backend server from your <span className="font-mono">.env</span> file (local) or Secrets.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onRefreshKieHealth();
              void loadLivePricing(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingPricing ? 'animate-spin' : ''}`} />
            <span>Re-check .env Keys</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
            <div>
              <div className="font-mono font-semibold text-slate-900">GEMINI_API_KEY</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Stages 01–06 AI scripts, prompts &amp; audit</div>
            </div>
            <span
              className={`font-mono text-[11px] font-semibold ${
                hasGeminiKey === true
                  ? 'text-[#0F766E]'
                  : hasGeminiKey === false
                    ? 'text-[#B45309]'
                    : 'text-slate-400'
              }`}
            >
              {hasGeminiKey === true ? 'Configured' : hasGeminiKey === false ? 'Missing in .env' : 'Checking…'}
            </span>
          </div>
          <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
            <div>
              <div className="font-mono font-semibold text-slate-900">KIE_API_KEY</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Muse 2.0 images, Veo/Grok video &amp; ElevenLabs V4 TTS</div>
            </div>
            <span
              className={`font-mono text-[11px] font-semibold ${
                kieConfigured === true
                  ? 'text-[#0F766E]'
                  : kieConfigured === false
                    ? 'text-[#B45309]'
                    : 'text-slate-400'
              }`}
            >
              {kieConfigured === true ? 'Configured' : kieConfigured === false ? 'Missing in .env' : 'Checking…'}
            </span>
          </div>
        </div>

        <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-700">
              Local <span className="font-mono">.env</span> setup (see <span className="font-mono">LOCAL_SETUP.md</span> for full steps)
            </span>
            <CopyButton
              text={'GEMINI_API_KEY="your_google_gemini_api_key"\nKIE_API_KEY="your_kie_ai_api_key"\nPORT=3000'}
              label="Copy .env template"
            />
          </div>
          <pre className="text-[11px] font-mono text-slate-700 whitespace-pre-wrap leading-relaxed">
{`GEMINI_API_KEY="your_google_gemini_api_key"
KIE_API_KEY="your_kie_ai_api_key"
PORT=3000`}
          </pre>
        </div>
      </section>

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
            <span className="block text-xs font-medium text-slate-600 mb-1">Image prompt parameter suffix (optional · Muse 2.0 / Midjourney)</span>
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

      {/* AI Model Controller (Kie.ai Presets) */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">AI Model Controller (Kie.ai Parameter Presets)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure your default parameters for Voiceover, Image, and Video models. Used by live Generate and Copy JSON buttons in Stage 03, Stage 03b, Stage 04, and Stage 05.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              {kieConfigured === true ? (
                <span className="font-medium text-[#0F766E]">
                  KIE_API_KEY configured on server — live Generate buttons active.
                </span>
              ) : kieConfigured === false ? (
                <span className="font-medium text-[#B45309]">
                  Add <span className="font-mono">KIE_API_KEY</span> in AI Studio Secrets to enable live Generate buttons.
                </span>
              ) : (
                <span className="text-slate-500">Checking server secret status…</span>
              )}
              {pricingReport?.creditBalance !== null && pricingReport?.creditBalance !== undefined && (
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  Balance: {pricingReport.creditBalance} credits
                </span>
              )}
              {pricingReport?.fetchedAt && (
                <span className="text-[11px] text-slate-400 font-mono">
                  Live fetched: {new Date(pricingReport.fetchedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            {(pricingFetchErr || pricingReport?.pricingError || pricingReport?.creditError) && (
              <div className="mt-1.5 text-[11px] text-[#991B1B]">
                {pricingFetchErr || pricingReport?.pricingError || pricingReport?.creditError}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={loadingPricing}
            onClick={() => {
              onRefreshKieHealth();
              void loadLivePricing(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingPricing ? 'animate-spin' : ''}`} />
            <span>{loadingPricing ? 'Fetching live...' : 'Check Status & Live Pricing'}</span>
          </button>
        </div>

        {/* Consolidated Live Pricing & API Parameters Table */}
        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Live Pricing &amp; API Parameters (All 6 Configured Models)
            </span>
            <span className="text-[11px] text-slate-500">
              Fetched live at runtime from Kie.ai — zero hardcoded prices.
            </span>
          </div>
          {loadingPricing && !pricingReport ? (
            <div className="p-6 text-xs text-slate-500 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
              <span>Fetching live pricing and credit balance from Kie.ai…</span>
            </div>
          ) : pricingReport?.models?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 px-4">Model &amp; Category</th>
                    <th className="py-2.5 px-3">Endpoint &amp; Model Key</th>
                    <th className="py-2.5 px-3">API Parameters (Req / Opt)</th>
                    <th className="py-2.5 px-4">Live Pricing (Credits / USD / Unit)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {pricingReport.models.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/40">
                      <td className="py-3 px-4 min-w-[170px]">
                        <div className="font-semibold text-slate-900">{m.label}</div>
                        <div className="text-[11px] text-slate-500">{m.category}</div>
                        <div className="text-[10px] text-slate-400 mt-1 leading-snug">{m.notes}</div>
                      </td>
                      <td className="py-3 px-3 min-w-[180px] font-mono text-[11px] space-y-1">
                        <div className="text-slate-700 break-all">{m.endpoint}</div>
                        <div className="text-[#1D4ED8] font-medium break-all">{m.modelKey}</div>
                      </td>
                      <td className="py-3 px-3 min-w-[220px] text-[11px] space-y-1">
                        <div>
                          <span className="font-semibold text-slate-700">Req:</span>{' '}
                          <span className="font-mono text-slate-800">{m.requiredParams.join(', ')}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-slate-700">Opt:</span>{' '}
                          <span className="font-mono text-slate-600">{m.optionalParams.join(', ')}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 min-w-[260px]">
                        {m.pricingRows.length === 0 ? (
                          <span className="text-[11px] text-slate-400">No live pricing rows returned.</span>
                        ) : (
                          <div className="space-y-1.5">
                            {m.pricingRows.map((row, idx) => (
                              <div
                                key={`${m.id}-${idx}`}
                                className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11px] pb-1 border-b border-slate-100 last:border-0 last:pb-0"
                              >
                                <span className="text-slate-700 truncate max-w-[220px]" title={row.modelDescription}>
                                  {row.modelDescription}
                                </span>
                                <span className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                                  <strong>{row.creditPrice}</strong> cr (${row.usdPrice}) {row.creditUnit}
                                  {row.discountRate !== null && row.discountRate !== undefined && row.discountRate > 0 && (
                                    <span className="ml-1 text-[#0F766E]">-{row.discountRate}%</span>
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-4 text-xs text-slate-500">
              Click &ldquo;Check Status &amp; Live Pricing&rdquo; to load live pricing and API parameters from Kie.ai.
            </div>
          )}
        </div>

        {/* TTS Preset */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900">Voiceover · ElevenLabs V4</div>
              <div className="text-[11px] font-mono text-slate-500">{presets.tts.model}</div>
            </div>
            <CopyButton
              text={buildTtsJsonPayload(presets, '[warmly] Sample narration line...')}
              label="Copy TTS JSON"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <label className="block sm:col-span-2">
              <span className="block text-slate-600 mb-1">Voice ID</span>
              <input
                type="text"
                value={presets.tts.voice}
                onChange={(e) =>
                  updatePresets({ ...presets, tts: { ...presets.tts, voice: e.target.value } })
                }
                className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
            <label className="block">
              <span className="block text-slate-600 mb-1">Stability (0–1)</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                value={presets.tts.stability}
                onChange={(e) =>
                  updatePresets({
                    ...presets,
                    tts: { ...presets.tts, stability: Math.max(0, Math.min(1, Number(e.target.value) || 0)) },
                  })
                }
                className="w-full px-3 py-1.5 font-mono tabular-nums text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
            <label className="block">
              <span className="block text-slate-600 mb-1">Similarity Boost (0–1)</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                value={presets.tts.similarity_boost}
                onChange={(e) =>
                  updatePresets({
                    ...presets,
                    tts: {
                      ...presets.tts,
                      similarity_boost: Math.max(0, Math.min(1, Number(e.target.value) || 0)),
                    },
                  })
                }
                className="w-full px-3 py-1.5 font-mono tabular-nums text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              />
            </label>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={presets.tts.audio_effects_enabled}
              onChange={(e) =>
                updatePresets({
                  ...presets,
                  tts: { ...presets.tts, audio_effects_enabled: e.target.checked },
                })
              }
              className="rounded border-slate-300 text-[#1D4ED8]"
            />
            <span>Enable audio effects (recommended: OFF for clean documentary voice)</span>
          </label>
        </div>

        {/* Image Preset */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900">Images · Muse 2.0</div>
              <div className="text-[11px] font-mono text-slate-500">{presets.image.model}</div>
            </div>
            <CopyButton
              text={buildImageJsonPayload(presets, 'Sample 2D documentary illustration prompt...')}
              label="Copy Image JSON"
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <label className="block">
              <span className="block text-slate-600 mb-1">Aspect Ratio</span>
              <select
                value={presets.image.aspect_ratio}
                onChange={(e) =>
                  updatePresets({
                    ...presets,
                    image: { ...presets.image, aspect_ratio: e.target.value as ModelPresets['image']['aspect_ratio'] },
                  })
                }
                className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              >
                <option value="16:9">16:9 (YouTube)</option>
                <option value="3:2">3:2</option>
                <option value="1:1">1:1</option>
                <option value="9:16">9:16 (Shorts)</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-slate-600 mb-1">Resolution</span>
              <select
                value={presets.image.resolution}
                onChange={(e) =>
                  updatePresets({
                    ...presets,
                    image: { ...presets.image, resolution: e.target.value as ModelPresets['image']['resolution'] },
                  })
                }
                className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              >
                <option value="1K">1K</option>
                <option value="2K">2K</option>
                <option value="4K">4K</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-slate-600 mb-1">Output Format</span>
              <select
                value={presets.image.output_format}
                onChange={(e) =>
                  updatePresets({
                    ...presets,
                    image: { ...presets.image, output_format: e.target.value as ModelPresets['image']['output_format'] },
                  })
                }
                className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
              >
                <option value="png">png</option>
                <option value="jpg">jpg</option>
                <option value="webp">webp</option>
              </select>
            </label>
            <label className="flex items-end pb-2 gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={presets.image.nsfw_checker}
                onChange={(e) =>
                  updatePresets({
                    ...presets,
                    image: { ...presets.image, nsfw_checker: e.target.checked },
                  })
                }
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span>NSFW Checker</span>
            </label>
          </div>
        </div>

        {/* Video / Animation Preset */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900">Video / Animation (All support Image Upload)</div>
              <div className="text-[11px] font-mono text-slate-500">
                Active: {VIDEO_MODEL_LABELS[presets.video.activeModel]}
              </div>
            </div>
            <CopyButton
              text={buildVideoJsonPayload(presets, 'Subtle 2D camera push-in...')}
              label="Copy Video JSON"
            />
          </div>

          <label className="block max-w-sm text-xs">
            <span className="block text-slate-600 mb-1">Active Video Model</span>
            <select
              value={presets.video.activeModel}
              onChange={(e) =>
                updatePresets({
                  ...presets,
                  video: { ...presets.video, activeModel: e.target.value as VideoModelId },
                })
              }
              className="w-full px-3 py-2 font-mono text-xs border border-slate-200 rounded-md bg-white focus:border-[#1D4ED8]"
            >
              {(Object.keys(VIDEO_MODEL_LABELS) as VideoModelId[]).map((id) => (
                <option key={id} value={id}>
                  {VIDEO_MODEL_LABELS[id]}
                </option>
              ))}
            </select>
          </label>

          {presets.video.activeModel === 'veo-3.1-lite' && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <label className="block">
                <span className="block text-slate-600 mb-1">Generation Type</span>
                <select
                  value={presets.video.veo.generationType}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        veo: {
                          ...presets.video.veo,
                          generationType: e.target.value as ModelPresets['video']['veo']['generationType'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="Image to Video">Image to Video</option>
                  <option value="Reference to Video">Reference to Video</option>
                  <option value="Text to Video">Text to Video</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Ratio</span>
                <select
                  value={presets.video.veo.ratio}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        veo: {
                          ...presets.video.veo,
                          ratio: e.target.value as ModelPresets['video']['veo']['ratio'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="16:9">16:9</option>
                  <option value="Auto">Auto</option>
                  <option value="9:16">9:16</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Resolution</span>
                <select
                  value={presets.video.veo.resolution}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        veo: {
                          ...presets.video.veo,
                          resolution: e.target.value as ModelPresets['video']['veo']['resolution'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                  <option value="4k">4k</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Default Duration</span>
                <select
                  value={presets.video.veo.defaultDuration}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        veo: {
                          ...presets.video.veo,
                          defaultDuration: Number(e.target.value) as 4 | 6 | 8,
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value={4}>4s</option>
                  <option value={6}>6s</option>
                  <option value={8}>8s</option>
                </select>
              </label>
            </div>
          )}

          {presets.video.activeModel === 'grok-imagine' && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <label className="block">
                <span className="block text-slate-600 mb-1">Mode</span>
                <select
                  value={presets.video.grokImagine.mode}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokImagine: {
                          ...presets.video.grokImagine,
                          mode: e.target.value as ModelPresets['video']['grokImagine']['mode'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="normal">normal</option>
                  <option value="fun">fun</option>
                  <option value="spicy">spicy</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Aspect Ratio</span>
                <select
                  value={presets.video.grokImagine.aspect_ratio}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokImagine: {
                          ...presets.video.grokImagine,
                          aspect_ratio: e.target.value as ModelPresets['video']['grokImagine']['aspect_ratio'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="16:9">16:9</option>
                  <option value="2:3">2:3</option>
                  <option value="1:1">1:1</option>
                  <option value="auto">auto</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Resolution</span>
                <select
                  value={presets.video.grokImagine.resolution}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokImagine: {
                          ...presets.video.grokImagine,
                          resolution: e.target.value as ModelPresets['video']['grokImagine']['resolution'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Duration (s)</span>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={presets.video.grokImagine.duration}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokImagine: {
                          ...presets.video.grokImagine,
                          duration: Math.max(2, Math.min(10, Number(e.target.value) || 6)),
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono tabular-nums text-xs border border-slate-200 rounded-md bg-white"
                />
              </label>
              <label className="flex items-end pb-2 gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presets.video.grokImagine.nsfw_checker}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokImagine: { ...presets.video.grokImagine, nsfw_checker: e.target.checked },
                      },
                    })
                  }
                  className="rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>NSFW</span>
              </label>
            </div>
          )}

          {presets.video.activeModel === 'grok-imagine-1.5-preview' && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <label className="block">
                <span className="block text-slate-600 mb-1">Aspect Ratio</span>
                <select
                  value={presets.video.grokPreview15.aspect_ratio}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokPreview15: {
                          ...presets.video.grokPreview15,
                          aspect_ratio: e.target.value as ModelPresets['video']['grokPreview15']['aspect_ratio'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="16:9">16:9</option>
                  <option value="auto">auto</option>
                  <option value="9:16">9:16</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Resolution</span>
                <select
                  value={presets.video.grokPreview15.resolution}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokPreview15: {
                          ...presets.video.grokPreview15,
                          resolution: e.target.value as ModelPresets['video']['grokPreview15']['resolution'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Duration (s)</span>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={presets.video.grokPreview15.duration}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokPreview15: {
                          ...presets.video.grokPreview15,
                          duration: Math.max(2, Math.min(10, Number(e.target.value) || 8)),
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono tabular-nums text-xs border border-slate-200 rounded-md bg-white"
                />
              </label>
              <label className="flex items-end pb-2 gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presets.video.grokPreview15.enable_audio}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokPreview15: {
                          ...presets.video.grokPreview15,
                          enable_audio: e.target.checked,
                        },
                      },
                    })
                  }
                  className="rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>Audio</span>
              </label>
              <label className="flex items-end pb-2 gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presets.video.grokPreview15.nsfw_checker}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        grokPreview15: {
                          ...presets.video.grokPreview15,
                          nsfw_checker: e.target.checked,
                        },
                      },
                    })
                  }
                  className="rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>NSFW</span>
              </label>
            </div>
          )}

          {presets.video.activeModel === 'muse-video-2.0' && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <label className="block">
                <span className="block text-slate-600 mb-1">Ratio</span>
                <select
                  value={presets.video.museVideo.ratio}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        museVideo: {
                          ...presets.video.museVideo,
                          ratio: e.target.value as ModelPresets['video']['museVideo']['ratio'],
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Resolution</span>
                <select
                  value={presets.video.museVideo.resolution}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        museVideo: {
                          ...presets.video.museVideo,
                          resolution: '720p',
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="720p">720p</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-slate-600 mb-1">Duration</span>
                <select
                  value={presets.video.museVideo.duration}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        museVideo: {
                          ...presets.video.museVideo,
                          duration: Number(e.target.value) as 5 | 10,
                        },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value={5}>5s</option>
                  <option value={10}>10s</option>
                </select>
              </label>
              <label className="flex items-end pb-2 gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presets.video.museVideo.nsfw_checker}
                  onChange={(e) =>
                    updatePresets({
                      ...presets,
                      video: {
                        ...presets.video,
                        museVideo: { ...presets.video.museVideo, nsfw_checker: e.target.checked },
                      },
                    })
                  }
                  className="rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>NSFW</span>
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

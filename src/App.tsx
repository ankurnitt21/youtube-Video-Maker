import { useEffect, useRef, useState } from 'react';
import { Download, FolderArchive, Menu, Plus } from 'lucide-react';
import type {
  AnimationPlanData,
  ChannelConfig,
  Episode,
  GeneratedAssetItem,
  MusicPlanData,
  Pillar,
  QualityGateReport,
  Stage01Data,
  Stage02Data,
  Stage03Data,
  Stage04Data,
  Stage05Data,
  Stage06Data,
  StudioView,
  StudioWorkspace,
  UploadComplianceReport,
} from './types/studio';
import { createNewEpisode, DEFAULT_WORKSPACE } from './lib/defaults';
import { loadWorkspace, normalizeWorkspace, saveWorkspace } from './lib/storage';
import { runDeterministicAudit } from './lib/engines';
import { checkKieHealth } from './lib/kieClient';
import { useAutoArchiveAssets } from './lib/useAutoArchiveAssets';
import { buildEpisodeMarkdownPackage, downloadTextFile, slugify } from './lib/exporter';
import { getEpisodeFolder } from './lib/assetNaming';
import { Sidebar } from './components/Sidebar';
import { OverviewView } from './components/OverviewView';
import { IntakeView } from './components/IntakeView';
import { SettingsView } from './components/SettingsView';
import { Stage01View } from './components/Stage01View';
import { Stage02View } from './components/Stage02View';
import { Stage03View } from './components/Stage03View';
import { AnimationView } from './components/AnimationView';
import { Stage04View } from './components/Stage04View';
import { Stage05View } from './components/Stage05View';
import { Stage06View } from './components/Stage06View';
import { PlaybookView } from './components/PlaybookView';

const VIEW_LABELS: Record<StudioView, string> = {
  overview: 'Episodes Desk',
  intake: '00. Intake & Files',
  stage01: '01. Research & Story',
  stage02: '02. Script & Lock',
  stage03: '03. Visuals & Prompts',
  animation: '03b. Animation (25%)',
  stage04: '04. Audio & DaVinci',
  stage05: '05. Publishing Pack',
  stage06: '06. Quality Gates',
  playbook: 'Playbook v2.0',
  settings: 'Channel Settings',
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({ error: 'Invalid server response.' }));
  if (!res.ok) {
    throw new Error(String(payload?.error || `Request failed (${res.status})`));
  }
  return payload as T;
}

export default function App() {
  const [workspace, setWorkspace] = useState<StudioWorkspace>(() => loadWorkspace());
  const [activeView, setActiveView] = useState<StudioView>('overview');
  const [storageBytes, setStorageBytes] = useState(0);
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean | null>(null);
  const [kieConfigured, setKieConfigured] = useState<boolean | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [toast, setToast] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const serverSyncReadyRef = useRef(false);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 2800);
  };

  useEffect(() => {
    const result = saveWorkspace(workspace);
    setStorageBytes(result.bytesUsed);
    if (!result.ok && result.error) {
      setErrorBanner(`Local storage warning: ${result.error}`);
    }
    if (!serverSyncReadyRef.current) return;
    const timer = window.setTimeout(() => {
      void fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(workspaceRef.current),
      }).catch(() => {
        // Ignore transient disk-sync errors; localStorage already saved
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [workspace]);

  const refreshKieHealth = async () => {
    const ok = await checkKieHealth();
    setKieConfigured(ok);
  };

  const refreshGeminiHealth = async () => {
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      const d = await r.json();
      setHasGeminiKey(Boolean(d?.hasGeminiKey));
    } catch {
      setHasGeminiKey(null);
    }
  };

  useEffect(() => {
    void refreshGeminiHealth();
    void refreshKieHealth();

    const maxUpdatedMs = (ws: StudioWorkspace): number =>
      ws.episodes.reduce((max, ep) => {
        const ts = Date.parse(ep.updatedAt || ep.createdAt || '');
        return Number.isFinite(ts) && ts > max ? ts : max;
      }, 0);

    const verifyAndPruneExpiredUrls = async (ws: StudioWorkspace) => {
      const checks: Array<{
        episodeId: string;
        episodeFolder: string;
        kind: 'images' | 'videos' | 'audio';
        itemId: string;
        fileName?: string;
        url: string;
      }> = [];
      for (const ep of ws.episodes) {
        const epFolder = getEpisodeFolder(ep.episodeNumber);
        const assets = ep.generatedAssets;
        if (!assets) continue;
        for (const kind of ['images', 'videos', 'audio'] as const) {
          const bucket = assets[kind];
          if (!bucket) continue;
          for (const [itemId, asset] of Object.entries(bucket)) {
            if (asset?.url && /^https?:\/\//i.test(asset.url.trim())) {
              checks.push({
                episodeId: ep.id,
                episodeFolder: epFolder,
                kind,
                itemId,
                fileName: asset.fileName,
                url: asset.url.trim(),
              });
            }
          }
        }
      }
      if (checks.length === 0) return;
      try {
        const res = await fetch('/api/assets/verify-urls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checks }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          expired?: Array<{
            episodeId?: string;
            kind: 'images' | 'videos' | 'audio';
            itemId: string;
          }>;
        };
        const expiredList = data.expired || [];
        if (expiredList.length === 0) return;

        const expiredMap = new Map<string, Set<string>>();
        for (const item of expiredList) {
          const key = `${item.episodeId || ''}:${item.kind}`;
          const set = expiredMap.get(key) || new Set<string>();
          set.add(item.itemId);
          expiredMap.set(key, set);
        }

        setWorkspace((prev) => ({
          ...prev,
          episodes: prev.episodes.map((ep) => {
            if (!ep.generatedAssets) return ep;
            let epChanged = false;
            const nextGen = { ...ep.generatedAssets };
            for (const kind of ['images', 'videos', 'audio'] as const) {
              const expSet = expiredMap.get(`${ep.id}:${kind}`);
              const bucket = nextGen[kind];
              if (!expSet || !bucket) continue;
              const nextBucket = { ...bucket };
              for (const itemId of expSet) {
                const cur = nextBucket[itemId];
                if (cur && cur.url) {
                  nextBucket[itemId] = { ...cur, url: undefined };
                  epChanged = true;
                }
              }
              if (epChanged) nextGen[kind] = nextBucket;
            }
            return epChanged ? { ...ep, generatedAssets: nextGen } : ep;
          }),
        }));
        notify(`Removed ${expiredList.length} expired remote URL(s); saved local files kept.`);
      } catch {
        // Ignore network errors during background URL verification
      }
    };

    (async () => {
      let activeWs = workspaceRef.current;
      try {
        const res = await fetch('/api/workspace', { cache: 'no-store' });
        const payload = (await res.json()) as { exists?: boolean; workspace?: unknown };
        const localWs = workspaceRef.current;
        if (payload?.exists && payload.workspace) {
          const diskWs = normalizeWorkspace(payload.workspace);
          const shouldLoadDisk =
            (localWs.episodes.length === 0 && diskWs.episodes.length > 0) ||
            (diskWs.episodes.length > 0 && maxUpdatedMs(diskWs) > maxUpdatedMs(localWs));
          if (shouldLoadDisk) {
            setWorkspace(diskWs);
            activeWs = diskWs;
          } else if (localWs.episodes.length > 0) {
            await fetch('/api/workspace', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(localWs),
            });
          }
        } else if (localWs.episodes.length > 0 || localWs.config.channelName) {
          await fetch('/api/workspace', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(localWs),
          });
        }
      } catch {
        // Offline / fallback to browser localStorage seamlessly
      } finally {
        serverSyncReadyRef.current = true;
        void verifyAndPruneExpiredUrls(activeWs);
      }
    })();
  }, []);

  const activeEpisode =
    workspace.episodes.find((e) => e.id === workspace.activeEpisodeId) ||
    workspace.episodes[0] ||
    null;

  const updateConfig = (config: ChannelConfig) => {
    setWorkspace((prev) => ({ ...prev, config }));
  };

  const updateActiveEpisode = (patch: Partial<Episode>) => {
    if (!activeEpisode) return;
    setWorkspace((prev) => ({
      ...prev,
      episodes: prev.episodes.map((ep) =>
        ep.id === activeEpisode.id
          ? { ...ep, ...patch, updatedAt: new Date().toISOString() }
          : ep
      ),
    }));
  };

  const updateGeneratedAsset = (
    episodeId: string,
    kind: 'images' | 'videos' | 'audio',
    itemId: string,
    asset: GeneratedAssetItem
  ) => {
    setWorkspace((prev) => ({
      ...prev,
      episodes: prev.episodes.map((ep) => {
        if (ep.id !== episodeId) return ep;
        const currentAssets = ep.generatedAssets || {};
        return {
          ...ep,
          updatedAt: new Date().toISOString(),
          generatedAssets: {
            ...currentAssets,
            [kind]: {
              ...(currentAssets[kind] || {}),
              [itemId]: asset,
            },
          },
        };
      }),
    }));
  };

  useAutoArchiveAssets(activeEpisode ?? undefined, workspace.config, updateGeneratedAsset);

  const handleCreateEpisode = (input: {
    episodeNumber: number;
    title: string;
    pillar: Pillar;
    targetAudienceProblem: string;
    dateRangeCutoff: string;
    entityScope: string;
    constraints: string;
  }) => {
    const ep = createNewEpisode(input);
    setWorkspace((prev) => ({
      ...prev,
      episodes: [ep, ...prev.episodes],
      activeEpisodeId: ep.id,
    }));
    setActiveView('intake');
    notify(`Created EP${String(ep.episodeNumber).padStart(2, '0')}`);
  };

  const handleDeleteEpisode = (id: string) => {
    setWorkspace((prev) => {
      const remaining = prev.episodes.filter((e) => e.id !== id);
      const nextActive =
        prev.activeEpisodeId === id ? remaining[0]?.id || null : prev.activeEpisodeId;
      return { ...prev, episodes: remaining, activeEpisodeId: nextActive };
    });
    if (activeEpisode?.id === id) setActiveView('overview');
    notify('Episode removed from local storage');
  };

  const handleExportWorkspaceJson = () => {
    downloadTextFile(
      `hinglish_studio_backup_${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(workspace, null, 2),
      'application/json;charset=utf-8'
    );
    notify('Exported workspace JSON backup');
  };

  const handleImportWorkspaceJson = async (file: File) => {
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as StudioWorkspace;
      if (!parsed || !Array.isArray(parsed.episodes) || !parsed.config) {
        throw new Error('Invalid Studio backup format.');
      }
      setWorkspace({
        ...DEFAULT_WORKSPACE,
        ...parsed,
        config: { ...DEFAULT_WORKSPACE.config, ...parsed.config },
      });
      notify(`Imported ${parsed.episodes.length} episode(s)`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to import JSON backup.');
    }
  };

  const handleExportActiveEpisodeMd = () => {
    if (!activeEpisode) return;
    const audit = runDeterministicAudit(activeEpisode, workspace.config);
    const md = buildEpisodeMarkdownPackage(activeEpisode, workspace.config, audit);
    downloadTextFile(
      `EP${String(activeEpisode.episodeNumber).padStart(2, '0')}_${slugify(activeEpisode.title)}.md`,
      md
    );
    notify('Downloaded full episode Markdown package');
  };

  const handleDownloadAssetsZip = async (episodeFolder?: string) => {
    try {
      const url = episodeFolder
        ? `/api/assets/zip?episodeFolder=${encodeURIComponent(episodeFolder)}`
        : '/api/assets/zip';
      const res = await fetch(url);
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'No saved media files found on server yet.');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = episodeFolder ? `generated_assets_${episodeFolder}.zip` : 'generated_assets.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      notify(
        episodeFolder
          ? `Downloaded generated_assets_${episodeFolder}.zip`
          : 'Downloaded generated_assets.zip'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to download media ZIP.');
    }
  };

  // --- Stage API Runners ---
  const runStage01 = async () => {
    if (!activeEpisode) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const stage01 = await postJson<Stage01Data>('/api/studio/research', {
        episode: activeEpisode,
        config: workspace.config,
        sources: activeEpisode.sources,
      });
      updateActiveEpisode({ stage01 });
      setActiveView('stage01');
      notify(`Stage 01 complete (${stage01.claims.length} claims)`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Stage 01 failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runStage02 = async () => {
    if (!activeEpisode?.stage01) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const draft = await postJson<Stage02Data>('/api/studio/script', {
        episode: activeEpisode,
        config: workspace.config,
        stage01: activeEpisode.stage01,
      });
      // Save draft immediately so a quality gate error never loses the generated script
      updateActiveEpisode({ stage02: draft });
      setActiveView('stage02');

      const { stage02, quality } = await postJson<{
        stage02: Stage02Data;
        quality: QualityGateReport;
      }>('/api/studio/script-quality', {
        stage01: activeEpisode.stage01,
        stage02: draft,
        config: workspace.config,
      });
      updateActiveEpisode({ stage02 });
      notify(
        quality.needsReview
          ? `Stage 02 ready — Quality Gate flagged ${quality.blockers} blocker(s), ${quality.minors} minor(s)`
          : `Stage 02 ready — Quality Gate passed (${stage02.scenes.length} scenes)`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Stage 02 failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runQualityGate = async () => {
    if (!activeEpisode?.stage01 || !activeEpisode?.stage02) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const { stage02, quality } = await postJson<{
        stage02: Stage02Data;
        quality: QualityGateReport;
      }>('/api/studio/script-quality', {
        stage01: activeEpisode.stage01,
        stage02: activeEpisode.stage02,
        config: workspace.config,
      });
      updateActiveEpisode({ stage02 });
      notify(
        quality.needsReview
          ? `Quality Gate: Needs Review (${quality.blockers} blocker, ${quality.minors} minor)`
          : `Quality Gate: Passed (${quality.rounds} fix round${quality.rounds === 1 ? '' : 's'})`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Quality gate failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runRetentionPass = async (customFeedback: string) => {
    if (!activeEpisode?.stage02) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const polished = await postJson<Stage02Data>('/api/studio/script-polish', {
        episode: activeEpisode,
        config: workspace.config,
        stage01: activeEpisode.stage01,
        stage02: activeEpisode.stage02,
        customFeedback,
      });
      updateActiveEpisode({ stage02: polished });
      notify(`Retention pass complete (${polished.scriptVersion})`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Retention pass failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runVisualBible = async () => {
    if (!activeEpisode?.stage02) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const stage03 = await postJson<Stage03Data>('/api/studio/visuals-bible', {
        episode: activeEpisode,
        config: workspace.config,
        stage02: activeEpisode.stage02,
      });
      updateActiveEpisode({ stage03 });
      setActiveView('stage03');
      notify('Visual Bible generated — now batch scenes for prompts');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Visual Bible generation failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runScenePrompts = async (sceneId: string) => {
    if (!activeEpisode?.stage02 || !activeEpisode?.stage03) return;
    const scene = activeEpisode.stage02.scenes.find((s) => s.sceneId === sceneId);
    if (!scene) return;
    setErrorBanner('');
    setIsBusy(true);
    setBusySceneId(sceneId);
    try {
      const res = await postJson<{ prompts: Stage03Data['imagePrompts'] }>('/api/studio/visuals-scene', {
        episode: activeEpisode,
        config: workspace.config,
        scene,
        styleBible: activeEpisode.stage03.styleBible,
        characters: activeEpisode.stage03.characters,
        locationsAndProps: activeEpisode.stage03.locationsAndProps,
      });
      setWorkspace((prev) => ({
        ...prev,
        episodes: prev.episodes.map((ep) => {
          if (ep.id !== activeEpisode.id || !ep.stage03) return ep;
          const others = ep.stage03.imagePrompts.filter((p) => p.sceneId !== sceneId);
          const merged = [...others, ...(res.prompts || [])].sort((a, b) =>
            a.imageId.localeCompare(b.imageId)
          );
          return {
            ...ep,
            updatedAt: new Date().toISOString(),
            stage03: {
              ...ep.stage03,
              sourceScriptVersion: ep.stage02?.scriptVersion || ep.stage03.sourceScriptVersion,
              imagePrompts: merged,
            },
          };
        }),
      }));
      notify(`${sceneId}: generated ${res.prompts?.length || 0} prompt(s)`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed generating ${sceneId}.`);
    } finally {
      setBusySceneId(null);
      setIsBusy(false);
    }
  };

  const runAllMissingScenes = async () => {
    if (!activeEpisode?.stage02 || !activeEpisode?.stage03) return;
    const missing = activeEpisode.stage02.scenes.filter(
      (s) => !activeEpisode.stage03!.imagePrompts.some((p) => p.sceneId === s.sceneId)
    );
    for (const s of missing) {
      // eslint-disable-next-line no-await-in-loop
      await runScenePrompts(s.sceneId);
    }
  };

  const runAnimationPlan = async (targetPercent: number) => {
    if (!activeEpisode?.stage03 || activeEpisode.stage03.imagePrompts.length === 0) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const animationPlan = await postJson<AnimationPlanData>('/api/studio/animation', {
        episode: activeEpisode,
        stage02: activeEpisode.stage02,
        stage03: activeEpisode.stage03,
        targetPercent,
      });
      updateActiveEpisode({ animationPlan });
      setActiveView('animation');
      notify(`Animation plan ready (${animationPlan.clips.length} Veo clips)`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Animation plan generation failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runMusicPlan = async () => {
    if (!activeEpisode?.stage02 || activeEpisode.stage02.scenes.length === 0) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const musicPlan = await postJson<MusicPlanData>('/api/studio/music', {
        episode: activeEpisode,
        stage02: activeEpisode.stage02,
        stage03: activeEpisode.stage03,
        animationPlan: activeEpisode.animationPlan,
      });
      updateActiveEpisode({ musicPlan });
      notify(`AI Music & Auto-dB plan ready (${musicPlan.cues.length} scenes)`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'AI music plan generation failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runStage04 = async () => {
    if (!activeEpisode?.stage02 || !activeEpisode?.stage03) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const stage04 = await postJson<Stage04Data>('/api/studio/production', {
        episode: activeEpisode,
        config: workspace.config,
        stage01: activeEpisode.stage01,
        stage02: activeEpisode.stage02,
        stage03: activeEpisode.stage03,
      });
      updateActiveEpisode({ stage04 });
      setActiveView('stage04');
      notify(`Stage 04 ready (${stage04.placementRows.length} placements)`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Stage 04 failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runStage05 = async () => {
    if (!activeEpisode?.stage01 || !activeEpisode?.stage02) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const stage05 = await postJson<Stage05Data>('/api/studio/publishing', {
        episode: activeEpisode,
        config: workspace.config,
        stage01: activeEpisode.stage01,
        stage02: activeEpisode.stage02,
        musicPlan: activeEpisode.musicPlan,
      });
      updateActiveEpisode({ stage05 });
      setActiveView('stage05');
      notify('Stage 05 publishing package generated');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Stage 05 failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runAiAudit = async () => {
    if (!activeEpisode) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const det = runDeterministicAudit(activeEpisode, workspace.config);
      const stage06 = await postJson<Stage06Data>('/api/studio/audit', {
        episode: activeEpisode,
        config: workspace.config,
        deterministicSummary: det.checks.filter((c) => c.method === 'programmatic'),
      });
      updateActiveEpisode({
        stage06: {
          ...stage06,
          uploadCompliance: activeEpisode.stage06?.uploadCompliance,
        },
      });
      notify('Independent AI editorial review completed');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'AI audit failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const runUploadCompliance = async () => {
    if (!activeEpisode?.stage01 || !activeEpisode?.stage02) return;
    setErrorBanner('');
    setIsBusy(true);
    try {
      const uploadCompliance = await postJson<UploadComplianceReport>(
        '/api/studio/upload-compliance',
        {
          episode: activeEpisode,
          config: workspace.config,
        }
      );
      const existing = activeEpisode.stage06 || { aiFindings: [] };
      updateActiveEpisode({
        stage06: {
          ...existing,
          uploadCompliance,
        },
      });
      notify(`Upload & Compliance Sheet ready (${uploadCompliance.overallStatus})`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Upload & Compliance check failed.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        episodes={workspace.episodes}
        activeEpisode={activeEpisode}
        onSelectEpisode={(id) => {
          setWorkspace((prev) => ({ ...prev, activeEpisodeId: id }));
          if (activeView === 'overview') setActiveView('intake');
        }}
        storageBytes={storageBytes}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="lg:pl-[264px] min-h-screen flex flex-col">
        {/* Clean Minimal Single-Row Top Bar */}
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-1.5 text-slate-600 hover:text-slate-900 lg:hidden cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs text-slate-500 flex items-center gap-2 min-w-0 truncate">
              <span className="font-medium text-slate-900 whitespace-nowrap">{VIEW_LABELS[activeView]}</span>
              {activeEpisode &&
                activeView !== 'overview' &&
                activeView !== 'playbook' &&
                activeView !== 'settings' && (
                  <>
                    <span className="text-slate-300">/</span>
                    <span className="truncate font-mono text-slate-600">
                      EP{String(activeEpisode.episodeNumber).padStart(2, '0')} · {activeEpisode.title}
                    </span>
                  </>
                )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeEpisode && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDownloadAssetsZip(getEpisodeFolder(activeEpisode.episodeNumber))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#1D4ED8]/30 bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap shrink-0 cursor-pointer"
                  title={`Download generated_assets/${getEpisodeFolder(activeEpisode.episodeNumber)}/ as ZIP`}
                >
                  <FolderArchive className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download Media (.zip)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportActiveEpisodeMd}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Export Episode</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setActiveView('overview')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Episodes</span>
            </button>
          </div>
        </header>

        {/* Error Alert */}
        {errorBanner && (
          <div className="mx-4 lg:mx-8 mt-4 px-4 py-3 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#991B1B] flex items-center justify-between gap-4">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner('')}
              className="font-semibold underline whitespace-nowrap cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active View */}
        <main className="flex-1 p-4 md:p-6 lg:p-8">
          {activeView === 'overview' && (
            <OverviewView
              config={workspace.config}
              episodes={workspace.episodes}
              hasGeminiKey={hasGeminiKey}
              onCreateEpisode={handleCreateEpisode}
              onOpenEpisode={(id, view = 'intake') => {
                setWorkspace((prev) => ({ ...prev, activeEpisodeId: id }));
                setActiveView(view);
              }}
              onDeleteEpisode={handleDeleteEpisode}
              onExportWorkspaceJson={handleExportWorkspaceJson}
              onDownloadAllAssetsZip={() => void handleDownloadAssetsZip()}
              onImportWorkspaceJson={(file) => void handleImportWorkspaceJson(file)}
              onOpenPlaybook={() => setActiveView('playbook')}
              onOpenSettings={() => setActiveView('settings')}
            />
          )}

          {activeView === 'intake' && activeEpisode && (
            <IntakeView
              episode={activeEpisode}
              onUpdateEpisode={updateActiveEpisode}
              onRunStage01={() => void runStage01()}
              onGoStage01={() => setActiveView('stage01')}
              isBusy={isBusy}
            />
          )}

          {activeView === 'stage01' && activeEpisode && (
            <Stage01View
              episode={activeEpisode}
              isBusy={isBusy}
              onRunStage01={() => void runStage01()}
              onUpdateStage01={(stage01) => updateActiveEpisode({ stage01 })}
              onGoStage02={() => setActiveView('stage02')}
            />
          )}

          {activeView === 'stage02' && activeEpisode && (
            <Stage02View
              episode={activeEpisode}
              config={workspace.config}
              isBusy={isBusy}
              onRunStage02={() => void runStage02()}
              onRunRetentionPass={(feedback) => void runRetentionPass(feedback)}
              onRunQualityGate={() => void runQualityGate()}
              onUpdateStage02={(stage02) => updateActiveEpisode({ stage02 })}
              onGoStage03={() => setActiveView('stage03')}
            />
          )}

          {activeView === 'stage03' && activeEpisode && (
            <Stage03View
              episode={activeEpisode}
              config={workspace.config}
              isBusy={isBusy}
              busySceneId={busySceneId}
              kieConfigured={kieConfigured}
              onRunBible={() => void runVisualBible()}
              onRunScenePrompts={(sceneId) => void runScenePrompts(sceneId)}
              onRunAllMissingScenes={() => void runAllMissingScenes()}
              onUpdateStage03={(stage03) => updateActiveEpisode({ stage03 })}
              onUpdateAsset={updateGeneratedAsset}
              onNotify={notify}
              onGoAnimation={() => setActiveView('animation')}
              onGoStage04={() => setActiveView('stage04')}
            />
          )}

          {activeView === 'animation' && activeEpisode && (
            <AnimationView
              episode={activeEpisode}
              config={workspace.config}
              isBusy={isBusy}
              kieConfigured={kieConfigured}
              onRunAnimationPlan={(pct) => void runAnimationPlan(pct)}
              onUpdateAnimationPlan={(animationPlan) => updateActiveEpisode({ animationPlan })}
              onUpdateAsset={updateGeneratedAsset}
              onNotify={notify}
              onGoStage04={() => setActiveView('stage04')}
            />
          )}

          {activeView === 'stage04' && activeEpisode && (
            <Stage04View
              episode={activeEpisode}
              config={workspace.config}
              isBusy={isBusy}
              kieConfigured={kieConfigured}
              onRunStage04={() => void runStage04()}
              onRunMusicPlan={() => void runMusicPlan()}
              onUpdateStage04={(stage04) => updateActiveEpisode({ stage04 })}
              onUpdateAsset={updateGeneratedAsset}
              onNotify={notify}
              onGoStage05={() => setActiveView('stage05')}
            />
          )}

          {activeView === 'stage05' && activeEpisode && (
            <Stage05View
              episode={activeEpisode}
              config={workspace.config}
              isBusy={isBusy}
              kieConfigured={kieConfigured}
              onRunStage05={() => void runStage05()}
              onUpdateStage05={(stage05) => updateActiveEpisode({ stage05 })}
              onUpdateAsset={updateGeneratedAsset}
              onNotify={notify}
              onGoStage06={() => setActiveView('stage06')}
            />
          )}

          {activeView === 'stage06' && activeEpisode && (
            <Stage06View
              episode={activeEpisode}
              config={workspace.config}
              isBusy={isBusy}
              onRunAiAudit={() => void runAiAudit()}
              onRunUploadCompliance={() => void runUploadCompliance()}
              onExportMarkdown={handleExportActiveEpisodeMd}
              onJumpToStage={setActiveView}
            />
          )}

          {activeView === 'playbook' && (
            <PlaybookView
              config={workspace.config}
              onOpenSettings={() => setActiveView('settings')}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              config={workspace.config}
              hasGeminiKey={hasGeminiKey}
              kieConfigured={kieConfigured}
              onRefreshKieHealth={() => {
                void refreshGeminiHealth();
                void refreshKieHealth();
              }}
              onChangeConfig={updateConfig}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Subtle Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-md shadow-md">
          {toast}
        </div>
      )}
    </div>
  );
}

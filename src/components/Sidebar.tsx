import {
  BookOpen,
  CheckCircle2,
  Clapperboard,
  FileSearch,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutDashboard,
  PenTool,
  Send,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Episode, StudioView } from '../types/studio';
import { formatBytes } from '../lib/storage';

interface SidebarProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  episodes: Episode[];
  activeEpisode: Episode | null;
  onSelectEpisode: (id: string) => void;
  storageBytes: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeView,
  onSelectView,
  episodes,
  activeEpisode,
  onSelectEpisode,
  storageBytes,
  isOpenMobile,
  onCloseMobile,
}: SidebarProps) {
  const nav = (view: StudioView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const scriptVer = activeEpisode?.stage02?.scriptVersion;
  const stageMeta = (key: StudioView): string => {
    if (!activeEpisode) return '';
    switch (key) {
      case 'intake':
        return activeEpisode.sources.length > 0 ? `${activeEpisode.sources.length} files` : 'Empty';
      case 'stage01':
        return activeEpisode.stage01
          ? activeEpisode.stage01.releaseDecision === 'NOT READY'
            ? 'Hold'
            : `${activeEpisode.stage01.claims.length} claims`
          : '';
      case 'stage02':
        return activeEpisode.stage02
          ? activeEpisode.stage02.isLocked
            ? 'Locked'
            : 'Draft'
          : '';
      case 'stage03':
        if (!activeEpisode.stage03) return '';
        if (scriptVer && activeEpisode.stage03.sourceScriptVersion !== scriptVer) return 'Stale';
        return `${activeEpisode.stage03.imagePrompts.length} imgs`;
      case 'animation':
        if (!activeEpisode.animationPlan) return '';
        if (scriptVer && activeEpisode.animationPlan.sourceScriptVersion !== scriptVer) return 'Stale';
        return `${activeEpisode.animationPlan.clips.filter((c) => c.enabled).length} clips`;
      case 'stage04':
        if (!activeEpisode.stage04) return '';
        if (scriptVer && activeEpisode.stage04.sourceScriptVersion !== scriptVer) return 'Stale';
        return `${activeEpisode.stage04.placementRows.length} rows`;
      case 'stage05':
        if (!activeEpisode.stage05) return '';
        if (scriptVer && activeEpisode.stage05.sourceScriptVersion !== scriptVer) return 'Stale';
        return `${activeEpisode.stage05.thumbnailConcepts.length} thumbs`;
      default:
        return '';
    }
  };

  const pipelineItems: Array<{ id: StudioView; label: string; icon: typeof FileSearch }> = [
    { id: 'intake', label: '00. Intake & Files', icon: FolderOpen },
    { id: 'stage01', label: '01. Research & Story', icon: FileSearch },
    { id: 'stage02', label: '02. Script & Lock', icon: PenTool },
    { id: 'stage03', label: '03. Visuals & Prompts', icon: ImageIcon },
    { id: 'animation', label: '03b. Animation (25%)', icon: Clapperboard },
    { id: 'stage04', label: '04. Audio & DaVinci', icon: Film },
    { id: 'stage05', label: '05. Publishing Pack', icon: Send },
    { id: 'stage06', label: '06. Quality Gates', icon: ShieldCheck },
  ];

  const metaTone = (val: string) => {
    if (val === 'Stale' || val === 'Hold') return 'text-[#B45309]';
    if (val === 'Locked') return 'text-[#0F766E]';
    return 'text-slate-400';
  };

  return (
    <>
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[264px] bg-white border-r border-slate-200 flex flex-col transition-transform duration-150 lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Zone */}
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => nav('overview')}
            className="text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Hinglish Studio
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className="p-1.5 text-slate-500 hover:text-slate-900 lg:hidden cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Episode Selector */}
        <div className="px-4 py-3 border-b border-slate-100">
          <div className="text-[11px] font-medium text-slate-500 mb-1.5">Active episode</div>
          {episodes.length === 0 ? (
            <button
              type="button"
              onClick={() => nav('overview')}
              className="w-full text-left px-2.5 py-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-md hover:border-slate-300 transition-colors cursor-pointer"
            >
              No episodes yet — create one
            </button>
          ) : (
            <select
              value={activeEpisode?.id || ''}
              onChange={(e) => onSelectEpisode(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-md focus:border-[#1D4ED8] focus:bg-white transition-colors"
            >
              {episodes.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  EP{String(ep.episodeNumber).padStart(2, '0')} — {ep.title}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Nav Scroll Area */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
          <div>
            <button
              type="button"
              onClick={() => nav('overview')}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeView === 'overview'
                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span>Episodes Desk</span>
            </button>
          </div>

          <div>
            <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-500">
              Episode pipeline
            </div>
            <div className="space-y-0.5">
              {pipelineItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                const meta = stageMeta(item.id);
                const disabled = !activeEpisode;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => nav(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      disabled
                        ? 'text-slate-300 cursor-not-allowed'
                        : active
                          ? 'bg-[#EFF6FF] text-[#1D4ED8] cursor-pointer'
                          : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {meta && (
                      <span className={`font-mono text-[10px] tabular-nums shrink-0 ${metaTone(meta)}`}>
                        {meta}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-500">
              System & standards
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => nav('playbook')}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeView === 'playbook'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Playbook v2.0</span>
              </button>
              <button
                type="button"
                onClick={() => nav('settings')}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeView === 'settings'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span>Channel Settings</span>
              </button>
            </div>
          </div>
        </nav>

        {/* Quiet Local Storage Summary */}
        <div className="px-4 py-3 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-1.5 truncate">
            <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>Local storage</span>
          </span>
          <span className="font-mono tabular-nums text-slate-600">{formatBytes(storageBytes)}</span>
        </div>
      </aside>
    </>
  );
}

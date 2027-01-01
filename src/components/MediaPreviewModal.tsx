import { Check, Copy, Download, X } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface PreviewMediaItem {
  kind: 'image' | 'video';
  src: string;
  remoteUrl?: string;
  title: string;
  fileName: string;
  storagePath?: string;
  subtitle?: string;
  savedOnServer?: boolean;
}

interface MediaPreviewModalProps {
  item: PreviewMediaItem | null;
  onClose: () => void;
}

export function MediaPreviewModal({ item, onClose }: MediaPreviewModalProps) {
  const [copiedName, setCopiedName] = useState(false);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;

  const copyFilename = async () => {
    try {
      await navigator.clipboard.writeText(item.fileName);
      setCopiedName(true);
      window.setTimeout(() => setCopiedName(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const downloadHref =
    item.savedOnServer && item.src.startsWith('/api/assets/')
      ? `${item.src}?download=1`
      : item.src;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      <div
        className="bg-white border border-slate-200 rounded-md max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">{item.title}</div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs mt-0.5">
              <span className="font-mono text-[#1D4ED8] font-medium">{item.fileName}</span>
              <button
                type="button"
                onClick={() => void copyFilename()}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {copiedName ? <Check className="w-3 h-3 text-[#0F766E]" /> : <Copy className="w-3 h-3" />}
                <span>{copiedName ? 'Copied' : 'Copy name'}</span>
              </button>
              {item.savedOnServer && (
                <span className="text-[11px] text-[#0F766E] font-medium">
                  · Saved on backend
                </span>
              )}
              {item.subtitle && (
                <span className="text-[11px] text-slate-500">· {item.subtitle}</span>
              )}
            </div>
            {item.storagePath && (
              <div className="text-[11px] text-slate-500 mt-0.5 break-all">
                <span>{item.savedOnServer ? 'Saved at:' : 'Target path:'}</span>{' '}
                <span className="font-mono text-slate-700">{item.storagePath}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={downloadHref}
              download={item.fileName}
              target={downloadHref.startsWith('/api/') ? undefined : '_blank'}
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              aria-label="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Media Viewport */}
        <div className="p-4 bg-slate-950 flex-1 overflow-auto flex items-center justify-center min-h-[280px]">
          {item.kind === 'video' ? (
            <video
              src={item.src}
              controls
              autoPlay
              playsInline
              className="max-h-[75vh] max-w-full rounded bg-black"
            />
          ) : (
            <img
              src={item.src}
              alt={item.title}
              className="max-h-[75vh] max-w-full object-contain rounded bg-slate-900"
            />
          )}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Loader2,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DownloadItem,
  DownloadStatus,
  ImportedMediaAsset,
  MediaOrigin,
  PromptItem,
  RuntimeEnvironment,
} from '../../types/domain';
import { formatBytes, formatShortTime } from '../../utils/ids';

interface DownloadsWorkspaceProps {
  downloads: DownloadItem[];
  importedAssets: ImportedMediaAsset[];
  prompts: PromptItem[];
  runtimeEnvironment: RuntimeEnvironment;
  onOpenDownload: (item: DownloadItem) => Promise<void>;
  onShowInFolder: (item: DownloadItem) => Promise<void>;
  onImportLocalMedia: (
    file: File,
    options?: { promptId?: string; sceneNumber?: number; notes?: string },
  ) => Promise<{ ok: boolean; asset?: ImportedMediaAsset; errors?: string[] }>;
  onUpdateImportedAssociation: (
    assetId: string,
    association: { promptId?: string; sceneNumber?: number; notes?: string },
  ) => Promise<void>;
  onRemoveImportedMedia: (assetId: string) => Promise<void>;
  onDownloadImportedMedia: (asset: ImportedMediaAsset) => Promise<void>;
  onLoadAssetPreviewUrl: (storageKey: string) => Promise<string | null>;
  onNavigateToQueue: () => void;
}

type MediaFilter = 'all' | 'image' | 'video' | 'imported';

function originLabel(origin?: MediaOrigin, simulated?: boolean): string {
  if (origin === 'imported') return 'Imported media';
  if (origin === 'simulated' || simulated) return 'Simulated output';
  return 'Generated output';
}

function DownloadStatusLabel({ status }: { status: DownloadStatus }) {
  const map: Record<
    DownloadStatus,
    { label: string; color: string; Icon: typeof CheckCircle2; spin?: boolean }
  > = {
    completed: { label: 'Completed', color: 'text-emerald-400', Icon: CheckCircle2 },
    simulated: { label: 'Simulated', color: 'text-teal-400', Icon: Info },
    in_progress: { label: 'Downloading', color: 'text-teal-400', Icon: Loader2, spin: true },
    queued: { label: 'Queued', color: 'text-[#9AA4B2]', Icon: Loader2 },
    failed: { label: 'Failed', color: 'text-red-400', Icon: XCircle },
    cancelled: { label: 'Cancelled', color: 'text-[#7C8799]', Icon: XCircle },
  };
  const info = map[status];
  const Icon = info.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap ${info.color}`}
    >
      <Icon
        className={`h-3.5 w-3.5 shrink-0 ${info.spin ? 'animate-spin' : ''}`}
        aria-hidden="true"
      />
      <span>{info.label}</span>
    </span>
  );
}

function ImportedMediaCard({
  asset,
  prompts,
  runtimeEnvironment,
  onLoadPreview,
  onUpdateAssociation,
  onRemove,
  onDownload,
}: {
  asset: ImportedMediaAsset;
  prompts: PromptItem[];
  runtimeEnvironment: RuntimeEnvironment;
  onLoadPreview: (storageKey: string) => Promise<string | null>;
  onUpdateAssociation: (
    assetId: string,
    association: { promptId?: string; sceneNumber?: number; notes?: string },
  ) => Promise<void>;
  onRemove: (assetId: string) => Promise<void>;
  onDownload: (asset: ImportedMediaAsset) => Promise<void>;
}) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void onLoadPreview(asset.storageKey).then((url) => {
      if (!cancelled) {
        setPreviewUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [asset.storageKey, onLoadPreview]);

  return (
    <article
      className="px-4 py-3 transition-colors hover:bg-[#13171D]"
      data-testid="imported-media-item"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="h-11 w-14 shrink-0 overflow-hidden rounded border border-[#262C36] bg-[#14181F]">
            {previewUrl ? (
              asset.mediaType === 'image' ? (
                <img src={previewUrl} alt={asset.name} className="h-full w-full object-cover" />
              ) : (
                <video
                  src={previewUrl}
                  muted
                  playsInline
                  preload="metadata"
                  className="h-full w-full object-cover"
                />
              )
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[#7C8799]">
                {asset.mediaType === 'image' ? (
                  <ImageIcon className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Film className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
            )}
          </div>

          <div className="min-w-0">
            <h3 className="truncate font-mono text-xs font-medium text-[#F1F5F9]">{asset.name}</h3>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#7D889A]">
              <span className="font-medium text-teal-400">Imported media</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{asset.mediaType}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatBytes(asset.sizeBytes)}</span>
              {asset.sceneNumber !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Scene {String(asset.sceneNumber).padStart(3, '0')}
                  </span>
                </>
              )}
            </div>
            {asset.promptTitle && (
              <p className="mt-0.5 truncate text-[11px] text-[#9AA4B2]">
                Linked prompt: {asset.promptTitle}
              </p>
            )}
          </div>
        </div>

        <span className="font-mono text-[10px] tabular-nums text-[#7C8799] shrink-0">
          {formatShortTime(asset.createdAt)}
        </span>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={`link-prompt-${asset.id}`} className="sr-only">
            Associate {asset.name} with prompt
          </label>
          <select
            id={`link-prompt-${asset.id}`}
            value={asset.promptId ?? ''}
            onChange={(e) =>
              void onUpdateAssociation(asset.id, {
                promptId: e.target.value || undefined,
                sceneNumber: asset.sceneNumber,
                notes: asset.notes,
              })
            }
            className="max-w-[180px] truncate rounded border border-[#262C36] bg-[#0E1014] px-2 py-1 text-[11px] text-[#C8D0DC] focus:border-teal-500 focus:outline-none"
          >
            <option value="">Unlinked prompt</option>
            {prompts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void onDownload(asset)}
            aria-label={`Export ${asset.name} via downloads`}
            title={
              runtimeEnvironment === 'chrome-extension'
                ? 'Save copy into Chrome Downloads project folder'
                : 'Chrome Downloads export requires Native Extension mode'
            }
            className="inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-[11px] text-[#9AA4B2] hover:bg-[#1E232C] hover:text-[#E6EAF0]"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>Export</span>
          </button>

          <button
            type="button"
            onClick={() => void onRemove(asset.id)}
            aria-label={`Remove imported media ${asset.name}`}
            className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function DownloadsWorkspace({
  downloads,
  importedAssets,
  prompts,
  runtimeEnvironment,
  onOpenDownload,
  onShowInFolder,
  onImportLocalMedia,
  onUpdateImportedAssociation,
  onRemoveImportedMedia,
  onDownloadImportedMedia,
  onLoadAssetPreviewUrl,
  onNavigateToQueue,
}: DownloadsWorkspaceProps) {
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importPanelOpen, setImportPanelOpen] = useState(false);
  const [selectedPromptId, setSelectedPromptId] = useState('');
  const [sceneNumberInput, setSceneNumberInput] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredDownloads = useMemo(() => {
    if (filter === 'imported') {
      return downloads.filter((item) => item.origin === 'imported');
    }
    if (filter === 'all') {
      return downloads;
    }
    return downloads.filter((item) => item.mediaType === filter);
  }, [downloads, filter]);

  const filteredImported = useMemo(() => {
    if (filter === 'all' || filter === 'imported') {
      return importedAssets;
    }
    return importedAssets.filter((asset) => asset.mediaType === filter);
  }, [importedAssets, filter]);

  const handleCopyPath = async (item: DownloadItem) => {
    try {
      await navigator.clipboard.writeText(item.relativePath);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1500);
    } catch {
      // Clipboard API may be restricted in headless contexts
    }
  };

  const handleFileSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setImportErrors([]);
    setImporting(true);
    try {
      const parsedScene =
        sceneNumberInput.trim().length > 0 ? Number(sceneNumberInput.trim()) : undefined;
      const result = await onImportLocalMedia(file, {
        promptId: selectedPromptId || undefined,
        sceneNumber: parsedScene,
      });
      if (!result.ok) {
        setImportErrors(result.errors ?? ['Unable to import selected file.']);
      } else {
        setSceneNumberInput('');
        setImportPanelOpen(false);
      }
    } finally {
      setImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const isEmpty = filteredDownloads.length === 0 && filteredImported.length === 0;

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 space-y-2.5 border-b border-[#232832] bg-[#12151A] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-[#F1F5F9]">Downloads & Media</h2>
            <p className="mt-0.5 text-[11px] text-[#8E98A8]">
              {runtimeEnvironment === 'development-preview'
                ? 'Local imports & simulated preview downloads'
                : 'Local imports & browser-confirmed downloads'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setImportErrors([]);
              setImportPanelOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-teal-500/40 bg-teal-500/10 px-2.5 py-1 text-[11px] font-medium text-teal-300 transition-colors hover:bg-teal-500/20"
          >
            <Upload className="h-3 w-3" aria-hidden="true" />
            <span>Import Media</span>
          </button>
        </div>

        <div
          className="inline-flex rounded-md border border-[#262C36] bg-[#0E1014] p-0.5"
          role="group"
          aria-label="Filter media and downloads"
        >
          {(['all', 'imported', 'image', 'video'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`whitespace-nowrap rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                filter === tab
                  ? 'bg-[#202630] text-[#F1F5F9]'
                  : 'text-[#8E98A8] hover:text-[#D1D7E0]'
              }`}
            >
              {tab === 'all'
                ? 'All'
                : tab === 'imported'
                  ? 'Imported'
                  : tab === 'image'
                    ? 'Images'
                    : 'Videos'}
            </button>
          ))}
        </div>
      </div>

      {importPanelOpen && (
        <section
          aria-label="Import local image or video"
          className="shrink-0 space-y-2.5 border-b border-[#232832] bg-[#141820] px-4 py-3"
          data-testid="manual-media-import-panel"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#F1F5F9]">
              Import Local Image or Video
            </span>
            <button
              type="button"
              onClick={() => setImportPanelOpen(false)}
              aria-label="Close import media panel"
              className="rounded p-0.5 text-[#8E98A8] hover:text-[#E6EAF0]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-[#8E98A8]">
            Store externally generated or local assets on-device in IndexedDB for organizing scenes
            without requiring an API key.
          </p>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label
                htmlFor="import-media-prompt"
                className="mb-1 block text-[10px] text-[#8E98A8]"
              >
                Associate with Prompt (optional)
              </label>
              <select
                id="import-media-prompt"
                value={selectedPromptId}
                onChange={(e) => setSelectedPromptId(e.target.value)}
                className="w-full rounded border border-[#262C36] bg-[#0E1014] px-2 py-1 text-[11px] text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
              >
                <option value="">None</option>
                {prompts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="import-media-scene" className="mb-1 block text-[10px] text-[#8E98A8]">
                Scene #
              </label>
              <input
                id="import-media-scene"
                type="number"
                min={1}
                max={9999}
                placeholder="e.g. 1"
                value={sceneNumberInput}
                onChange={(e) => setSceneNumberInput(e.target.value)}
                className="w-full rounded border border-[#262C36] bg-[#0E1014] px-2 py-1 font-mono text-[11px] tabular-nums text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="import-media-file-input" className="sr-only">
              Select image or video file to import
            </label>
            <input
              ref={fileInputRef}
              id="import-media-file-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime"
              disabled={importing}
              onChange={(e) => void handleFileSelection(e)}
              className="block w-full cursor-pointer text-[11px] text-[#A3AEBE] file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-teal-600 file:px-3 file:py-1 file:text-[11px] file:font-semibold file:text-white hover:file:bg-teal-500"
            />
            <p className="mt-1 text-[10px] text-[#6E788A]">
              PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, MOV · Max 25 MB · Stored locally
            </p>
          </div>

          {importErrors.length > 0 && (
            <div
              role="alert"
              className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300"
            >
              {importErrors.map((err, i) => (
                <p key={i}>{err}</p>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="flex-1 overflow-y-auto divide-y divide-[#1E232C]">
        {isEmpty ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
            <p className="text-sm font-medium text-[#D1D7E0]">No media or downloads yet</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8E98A8]">
              Import local images or videos manually, or run the generation queue to track organized
              downloads here.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setImportPanelOpen(true)}
                className="whitespace-nowrap rounded-md bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-500"
              >
                Import Local Media
              </button>
              <button
                type="button"
                onClick={onNavigateToQueue}
                className="whitespace-nowrap rounded-md border border-[#2C333F] bg-[#181C23] px-3 py-1.5 text-xs font-medium text-[#E6EAF0] hover:bg-[#222832]"
              >
                Open Queue
              </button>
            </div>
          </div>
        ) : (
          <>
            {filteredImported.map((asset) => (
              <ImportedMediaCard
                key={asset.id}
                asset={asset}
                prompts={prompts}
                runtimeEnvironment={runtimeEnvironment}
                onLoadPreview={onLoadAssetPreviewUrl}
                onUpdateAssociation={onUpdateImportedAssociation}
                onRemove={onRemoveImportedMedia}
                onDownload={onDownloadImportedMedia}
              />
            ))}

            {filteredDownloads.map((item) => {
              const canNativeOpen =
                !item.simulated &&
                item.status === 'completed' &&
                item.chromeDownloadId !== undefined;

              return (
                <article
                  key={item.id}
                  className="px-4 py-3 transition-colors hover:bg-[#13171D]"
                  data-testid="download-item"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#262C36] bg-[#161A21] text-[#8E98A8]">
                        {item.mediaType === 'image' ? (
                          <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Film className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate font-mono text-xs font-medium text-[#F1F5F9]">
                          {item.filename}
                        </h3>
                        <p
                          className="mt-0.5 truncate font-mono text-[10px] text-[#7C8799]"
                          title={item.relativePath}
                        >
                          {item.relativePath}
                        </p>
                      </div>
                    </div>
                    <DownloadStatusLabel status={item.status} />
                  </div>

                  {item.error && (
                    <p className="mt-2 rounded border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
                      {item.error}
                    </p>
                  )}

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7D889A]">
                      <span>{originLabel(item.origin, item.simulated)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{item.mediaType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatBytes(item.totalBytes ?? item.bytesReceived)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatShortTime(item.completedAt ?? item.createdAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleCopyPath(item)}
                        aria-label={`Copy path for ${item.filename}`}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-[11px] text-[#9AA4B2] hover:bg-[#1E232C] hover:text-[#E6EAF0]"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{copiedId === item.id ? 'Copied' : 'Copy Path'}</span>
                      </button>

                      {canNativeOpen && (
                        <>
                          <button
                            type="button"
                            onClick={() => void onOpenDownload(item)}
                            aria-label={`Open file ${item.filename}`}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-[11px] text-[#D1D7E0] hover:bg-[#1E232C]"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            <span>Open</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void onShowInFolder(item)}
                            aria-label={`Show ${item.filename} in folder`}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-[11px] text-[#D1D7E0] hover:bg-[#1E232C]"
                          >
                            <FolderOpen className="h-3 w-3" aria-hidden="true" />
                            <span>Folder</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

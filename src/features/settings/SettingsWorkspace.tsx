import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  ASPECT_RATIOS,
  GENERATION_MODES,
  MODE_LABELS,
  type AppSettings,
  type AspectRatio,
  type GenerationMode,
  type LogEntry,
  type ProviderCapabilityInfo,
  type ProviderId,
} from '../../types/domain';
import { buildDownloadRelativePath } from '../../utils/filenameTemplate';
import { formatShortTime } from '../../utils/ids';

interface SettingsWorkspaceProps {
  settings: AppSettings;
  capabilities: ProviderCapabilityInfo[];
  logs: LogEntry[];
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<{ ok: boolean; errors?: string[] }>;
  onClearLogs: () => Promise<void>;
  onClearLocalData: () => Promise<void>;
}

export function SettingsWorkspace({
  settings,
  capabilities,
  logs,
  onUpdateSettings,
  onClearLogs,
  onClearLocalData,
}: SettingsWorkspaceProps) {
  const [projectName, setProjectName] = useState(settings.projectName);
  const [downloadRootFolder, setDownloadRootFolder] = useState(settings.downloadRootFolder);
  const [filenameTemplate, setFilenameTemplate] = useState(settings.filenameTemplate);
  const [maxRetries, setMaxRetries] = useState(String(settings.maxRetries));
  const [retryDelayMs, setRetryDelayMs] = useState(String(settings.retryDelayMs));
  const [errors, setErrors] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const samplePath = useMemo(() => {
    return buildDownloadRelativePath({
      rootFolder: downloadRootFolder || 'Flow Automation',
      projectName: projectName || 'My Project',
      mediaType: settings.defaultMode === 'text-to-image' ? 'image' : 'video',
      mimeType: settings.defaultMode === 'text-to-image' ? 'image/png' : 'video/mp4',
      sceneNumber: 1,
      promptTitle: 'coastal dawn aerial',
      mode: settings.defaultMode,
      template: filenameTemplate || 'scene_{scene}',
    }).relativePath;
  }, [downloadRootFolder, filenameTemplate, projectName, settings.defaultMode]);

  const applyImmediate = async (partial: Partial<AppSettings>) => {
    setErrors([]);
    const res = await onUpdateSettings(partial);
    if (!res.ok) {
      setErrors(res.errors ?? ['Invalid setting value.']);
    }
  };

  const handleSaveTextSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrors([]);
    setSavedNotice(false);

    const parsedRetries = Number(maxRetries);
    const parsedDelay = Number(retryDelayMs);

    const res = await onUpdateSettings({
      projectName,
      downloadRootFolder,
      filenameTemplate,
      maxRetries: parsedRetries,
      retryDelayMs: parsedDelay,
    });

    if (!res.ok) {
      setErrors(res.errors ?? ['Unable to save settings.']);
      return;
    }

    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <div className="h-full overflow-y-auto divide-y divide-[#1E232C]">
      {/* Provider Selection */}
      <section className="space-y-3 p-4" aria-labelledby="settings-provider-heading">
        <div>
          <h2 id="settings-provider-heading" className="text-xs font-semibold text-[#F1F5F9]">
            Provider Selection
          </h2>
          <p className="mt-0.5 text-[11px] text-[#8E98A8]">
            Choose the active generation provider adapter. Only browser-verified capabilities are
            enabled for execution.
          </p>
        </div>

        <div>
          <label htmlFor="settings-provider-select" className="sr-only">
            Active generation provider
          </label>
          <select
            id="settings-provider-select"
            value={settings.activeProviderId}
            onChange={(e) =>
              void applyImmediate({ activeProviderId: e.target.value as ProviderId })
            }
            className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-2 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
          >
            <option value="mock">Mock Provider (Local Simulation & Testing)</option>
            <option value="google-flow">
              Google Flow (labs.google/fx/tools/flow — Pending Validation)
            </option>
          </select>
        </div>

        <div className="space-y-1.5 rounded-md border border-[#232832] bg-[#111419] p-3">
          <p className="text-[11px] font-medium text-[#C8D0DC]">Provider Capabilities</p>
          {capabilities.map((cap) => (
            <div key={cap.mode} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#A3AEBE]">{MODE_LABELS[cap.mode]}</span>
              <span
                className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${
                  cap.verified ? 'text-teal-400' : 'text-amber-400'
                }`}
              >
                {cap.verified ? (
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Clock className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{cap.verified ? 'Verified' : 'Pending validation'}</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Generation Defaults */}
      <section className="space-y-3 p-4" aria-labelledby="settings-defaults-heading">
        <h2 id="settings-defaults-heading" className="text-xs font-semibold text-[#F1F5F9]">
          Generation Defaults
        </h2>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor="settings-default-mode"
              className="mb-1 block text-[11px] text-[#8E98A8]"
            >
              Default Mode
            </label>
            <select
              id="settings-default-mode"
              value={settings.defaultMode}
              onChange={(e) =>
                void applyImmediate({ defaultMode: e.target.value as GenerationMode })
              }
              className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-2.5 py-1.5 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
            >
              {GENERATION_MODES.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-default-aspect"
              className="mb-1 block text-[11px] text-[#8E98A8]"
            >
              Default Aspect Ratio
            </label>
            <select
              id="settings-default-aspect"
              value={settings.defaultAspectRatio}
              onChange={(e) =>
                void applyImmediate({ defaultAspectRatio: e.target.value as AspectRatio })
              }
              className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-2.5 py-1.5 font-mono text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
            >
              {ASPECT_RATIOS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Download & Retry Preferences Form */}
      <form
        onSubmit={(e) => void handleSaveTextSettings(e)}
        className="space-y-4 p-4"
        aria-label="Download and retry preferences"
      >
        <div className="space-y-2.5">
          <h2 className="text-xs font-semibold text-[#F1F5F9]">Download Preferences</h2>

          <div>
            <label
              htmlFor="settings-project-name"
              className="mb-1 block text-[11px] text-[#8E98A8]"
            >
              Project Subdirectory
            </label>
            <input
              id="settings-project-name"
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-1.5 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="settings-root-folder"
                className="mb-1 block text-[11px] text-[#8E98A8]"
              >
                Root Folder
              </label>
              <input
                id="settings-root-folder"
                type="text"
                value={downloadRootFolder}
                onChange={(e) => setDownloadRootFolder(e.target.value)}
                className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-1.5 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-filename-template"
                className="mb-1 block text-[11px] text-[#8E98A8]"
              >
                Filename Template
              </label>
              <input
                id="settings-filename-template"
                type="text"
                value={filenameTemplate}
                onChange={(e) => setFilenameTemplate(e.target.value)}
                className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-1.5 font-mono text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
              />
            </div>
          </div>

          <p className="font-mono text-[10px] text-[#7D889A]">
            Preview: <span className="text-teal-400">{samplePath}</span>
          </p>
          <p className="text-[10px] text-[#6E788A]">
            Tokens: <code className="font-mono">{'{scene}'}</code>,{' '}
            <code className="font-mono">{'{title}'}</code>,{' '}
            <code className="font-mono">{'{mode}'}</code>,{' '}
            <code className="font-mono">{'{project}'}</code>,{' '}
            <code className="font-mono">{'{date}'}</code>
          </p>

          <label className="flex items-center gap-2 pt-1 text-xs text-[#D1D7E0]">
            <input
              type="checkbox"
              checked={settings.autoDownload}
              onChange={(e) => void applyImmediate({ autoDownload: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-[#39414E] bg-[#0E1014] accent-teal-500"
            />
            <span>Automatically download generated assets on completion</span>
          </label>
        </div>

        <div className="space-y-2.5 border-t border-[#1E232C] pt-4">
          <h2 className="text-xs font-semibold text-[#F1F5F9]">Retry Preferences</h2>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="settings-max-retries"
                className="mb-1 block text-[11px] text-[#8E98A8]"
              >
                Max Transient Retries (0–5)
              </label>
              <input
                id="settings-max-retries"
                type="number"
                min={0}
                max={5}
                value={maxRetries}
                onChange={(e) => setMaxRetries(e.target.value)}
                className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-1.5 font-mono text-xs tabular-nums text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-retry-delay"
                className="mb-1 block text-[11px] text-[#8E98A8]"
              >
                Retry Delay (ms)
              </label>
              <input
                id="settings-retry-delay"
                type="number"
                min={250}
                max={60000}
                step={250}
                value={retryDelayMs}
                onChange={(e) => setRetryDelayMs(e.target.value)}
                className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-1.5 font-mono text-xs tabular-nums text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {errors.length > 0 && (
          <div
            role="alert"
            className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300"
          >
            {errors.map((err, i) => (
              <p key={i}>{err}</p>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-teal-400">
            {savedNotice ? 'Preferences saved locally.' : ''}
          </span>
          <button
            type="submit"
            className="whitespace-nowrap rounded-md bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-500"
          >
            Save Preferences
          </button>
        </div>
      </form>

      {/* Diagnostic Settings */}
      <section className="space-y-3 p-4" aria-labelledby="settings-diagnostics-heading">
        <div className="flex items-center justify-between gap-2">
          <h2 id="settings-diagnostics-heading" className="text-xs font-semibold text-[#F1F5F9]">
            Local Diagnostics
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[#7C8799]">
            {logs.length} entries
          </span>
        </div>

        <label className="flex items-center gap-2 text-xs text-[#D1D7E0]">
          <input
            type="checkbox"
            checked={settings.diagnosticsEnabled}
            onChange={(e) => void applyImmediate({ diagnosticsEnabled: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-[#39414E] bg-[#0E1014] accent-teal-500"
          />
          <span>Record local execution diagnostics (stored on device only)</span>
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLogs((prev) => !prev)}
            className="whitespace-nowrap rounded-md border border-[#2C333F] bg-[#181C23] px-2.5 py-1 text-[11px] font-medium text-[#D1D7E0] hover:bg-[#222832]"
          >
            {showLogs ? 'Hide Local Logs' : 'Inspect Local Logs'}
          </button>
          <button
            type="button"
            disabled={logs.length === 0}
            onClick={() => void onClearLogs()}
            className="whitespace-nowrap rounded-md px-2 py-1 text-[11px] text-[#8E98A8] hover:bg-[#1C212A] hover:text-[#E6EAF0] disabled:opacity-35"
          >
            Clear Logs
          </button>
        </div>

        {showLogs && (
          <div className="max-h-44 overflow-y-auto rounded-md border border-[#232933] bg-[#0C0E12] p-2.5 font-mono text-[10px]">
            {logs.length === 0 ? (
              <p className="text-[#6E788A]">No diagnostic entries recorded.</p>
            ) : (
              <ul className="space-y-1">
                {[...logs].reverse().map((entry) => (
                  <li key={entry.id} className="flex items-start gap-2 leading-relaxed">
                    <span className="shrink-0 tabular-nums text-[#636E80]">
                      {formatShortTime(entry.timestamp)}
                    </span>
                    <span
                      className={`shrink-0 uppercase ${
                        entry.level === 'error'
                          ? 'text-red-400'
                          : entry.level === 'warn'
                            ? 'text-amber-400'
                            : 'text-teal-400'
                      }`}
                    >
                      {entry.level}
                    </span>
                    <span className="text-[#8E98A8]">[{entry.scope}]</span>
                    <span className="text-[#D1D7E0]">{entry.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Data Reset */}
      <section className="space-y-2.5 p-4" aria-labelledby="settings-reset-heading">
        <h2 id="settings-reset-heading" className="text-xs font-semibold text-[#F1F5F9]">
          Local Data Management
        </h2>
        <p className="text-[11px] leading-relaxed text-[#8E98A8]">
          All prompts, queue tasks, download records, and diagnostics remain stored strictly on this
          device. No account credentials or cookies are collected.
        </p>
        <button
          type="button"
          onClick={() => setConfirmClearOpen(true)}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Clear Local Data</span>
        </button>
      </section>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear All Local Data"
        description="This permanently removes all saved prompts, queue tasks, simulated/recorded download history, reference assets, and diagnostic logs from local storage. Settings will reset to defaults."
        confirmLabel="Clear Everything"
        destructive
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          setConfirmClearOpen(false);
          void onClearLocalData();
        }}
      />
    </div>
  );
}

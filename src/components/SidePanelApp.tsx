import { useEffect, useState } from 'react';
import { RefreshCw, Unplug, X } from 'lucide-react';
import { DownloadsWorkspace } from '../features/downloads/DownloadsWorkspace';
import { PromptsWorkspace } from '../features/prompts/PromptsWorkspace';
import { QueueWorkspace } from '../features/queue/QueueWorkspace';
import { SettingsWorkspace } from '../features/settings/SettingsWorkspace';
import { useFlowController, type FlowController } from '../hooks/useFlowController';
import type { WorkspaceSection } from '../types/domain';
import { Header } from './Header';

interface SidePanelAppProps {
  /** Optional externally owned controller (used by Development Preview workbench). */
  controller?: FlowController;
}

function SidePanelView({ controller }: { controller: FlowController }) {
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('prompts');

  useEffect(() => {
    if (!controller.feedbackBanner || controller.feedbackBanner.tone !== 'info') {
      return;
    }
    const timer = setTimeout(() => {
      controller.dismissFeedback();
    }, 4000);
    return () => clearTimeout(timer);
  }, [controller]);

  const handleSelectSection = (section: WorkspaceSection) => {
    if (controller.feedbackBanner?.tone === 'info') {
      controller.dismissFeedback();
    }
    setActiveSection(section);
  };

  const activeQueueCount = controller.queueTasks.filter(
    (t) => t.status !== 'completed' && t.status !== 'cancelled',
  ).length;

  const totalMediaCount = controller.downloads.length + controller.importedAssets.length;

  return (
    <div
      className="flex h-full w-full flex-col bg-[#0E1013] text-[#E6EAF0]"
      data-testid="flow-side-panel"
    >
      <Header
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        connection={controller.connection}
        onRefreshConnection={() => void controller.checkConnection()}
        runtimeEnvironment={controller.runtimeEnvironment}
        counts={{
          prompts: controller.prompts.length,
          queueActive: activeQueueCount,
          downloads: totalMediaCount,
        }}
      />

      {controller.backgroundStatus === 'disconnected' && (
        <div
          role="alert"
          data-testid="background-connection-error"
          className="flex items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-[11px] text-red-200"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Unplug className="h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
            <span className="truncate">
              Background connection error:{' '}
              {controller.backgroundError ?? 'Service worker unreachable.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void controller.reconnectBackground()}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-red-400/40 bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-100 hover:bg-red-500/25"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Reconnect</span>
          </button>
        </div>
      )}

      {controller.feedbackBanner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 border-b px-4 py-2 text-[11px] ${
            controller.feedbackBanner.tone === 'error'
              ? 'border-red-500/30 bg-red-500/10 text-red-200'
              : controller.feedbackBanner.tone === 'warning'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                : 'border-teal-500/30 bg-teal-500/10 text-teal-200'
          }`}
        >
          <span>{controller.feedbackBanner.message}</span>
          <button
            type="button"
            onClick={controller.dismissFeedback}
            aria-label="Dismiss notification"
            className="rounded p-0.5 opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-hidden">
        {!controller.hydrated ? (
          <div className="flex h-full items-center justify-center p-6 text-xs text-[#8E98A8]">
            Loading local workspace...
          </div>
        ) : activeSection === 'prompts' ? (
          <PromptsWorkspace
            prompts={controller.prompts}
            settings={controller.settings}
            capabilities={controller.capabilities}
            onAddPrompt={controller.addPrompt}
            onUpdatePrompt={controller.updatePrompt}
            onDuplicatePrompt={controller.duplicatePrompt}
            onDeletePrompt={controller.deletePrompt}
            onReorderPrompt={controller.reorderPrompt}
            onClearPrompts={controller.clearPrompts}
            onImportPrompts={controller.importPrompts}
            onStoreReferenceImage={controller.storeReferenceImage}
            onAddToQueue={controller.enqueuePrompts}
            onNavigateToQueue={() => setActiveSection('queue')}
          />
        ) : activeSection === 'queue' ? (
          <QueueWorkspace
            tasks={controller.queueTasks}
            engine={controller.queueEngine}
            onStart={controller.startQueue}
            onPause={controller.pauseQueue}
            onResume={controller.resumeQueue}
            onStop={controller.stopQueue}
            onRetryTask={controller.retryTask}
            onRemoveTask={controller.removeTask}
            onClearCompleted={controller.clearCompletedTasks}
            onReorderPendingTask={controller.reorderPendingTask}
            onNavigateToPrompts={() => setActiveSection('prompts')}
          />
        ) : activeSection === 'downloads' ? (
          <DownloadsWorkspace
            downloads={controller.downloads}
            importedAssets={controller.importedAssets}
            prompts={controller.prompts}
            runtimeEnvironment={controller.runtimeEnvironment}
            onOpenDownload={controller.openDownload}
            onShowInFolder={controller.showDownloadInFolder}
            onImportLocalMedia={controller.importLocalMedia}
            onUpdateImportedAssociation={controller.updateImportedMediaAssociation}
            onRemoveImportedMedia={controller.removeImportedMedia}
            onDownloadImportedMedia={controller.downloadImportedMedia}
            onLoadAssetPreviewUrl={controller.loadAssetPreviewUrl}
            onNavigateToQueue={() => setActiveSection('queue')}
          />
        ) : (
          <SettingsWorkspace
            settings={controller.settings}
            capabilities={controller.capabilities}
            logs={controller.logs}
            onUpdateSettings={controller.updateSettings}
            onClearLogs={controller.clearLogs}
            onClearLocalData={controller.clearLocalData}
          />
        )}
      </main>
    </div>
  );
}

function StandaloneSidePanelApp() {
  const controller = useFlowController();
  return <SidePanelView controller={controller} />;
}

export function SidePanelApp({ controller }: SidePanelAppProps) {
  if (controller) {
    return <SidePanelView controller={controller} />;
  }
  return <StandaloneSidePanelApp />;
}

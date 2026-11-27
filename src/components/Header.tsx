import { AlertCircle, CheckCircle2, RefreshCw, ShieldAlert, Unplug } from 'lucide-react';
import type {
  ProviderConnectionState,
  RuntimeEnvironment,
  WorkspaceSection,
} from '../types/domain';

interface HeaderProps {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  connection: ProviderConnectionState;
  onRefreshConnection: () => void;
  runtimeEnvironment: RuntimeEnvironment;
  counts: {
    prompts: number;
    queueActive: number;
    downloads: number;
  };
}

function ConnectionIndicator({
  connection,
  onRefresh,
}: {
  connection: ProviderConnectionState;
  onRefresh: () => void;
}) {
  const statusMap: Record<
    ProviderConnectionState['health'],
    { label: string; color: string; Icon: typeof CheckCircle2 }
  > = {
    connected: {
      label: connection.simulated ? 'Mock Connected' : 'Connected',
      color: 'text-teal-400',
      Icon: CheckCircle2,
    },
    disconnected: {
      label: 'Disconnected',
      color: 'text-red-400',
      Icon: Unplug,
    },
    auth_required: {
      label: 'Sign-In Required',
      color: 'text-amber-400',
      Icon: ShieldAlert,
    },
    unverified: {
      label: 'Pending Validation',
      color: 'text-amber-400',
      Icon: AlertCircle,
    },
    degraded: {
      label: 'Reload Tab',
      color: 'text-amber-400',
      Icon: AlertCircle,
    },
    checking: {
      label: 'Checking',
      color: 'text-[#8E98A8]',
      Icon: RefreshCw,
    },
  };

  const info = statusMap[connection.health];
  const Icon = info.Icon;

  return (
    <div className="flex items-center gap-2 shrink-0">
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${info.color}`}
        title={connection.message}
        data-testid="connection-status"
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{info.label}</span>
      </span>
      <button
        type="button"
        onClick={onRefresh}
        aria-label="Refresh provider connection status"
        title="Re-check provider connection"
        className="rounded p-1 text-[#8E98A8] transition-colors hover:bg-[#1C212A] hover:text-[#E6EAF0]"
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

const NAV_ITEMS: Array<{ id: WorkspaceSection; label: string }> = [
  { id: 'prompts', label: 'Prompts' },
  { id: 'queue', label: 'Queue' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'settings', label: 'Settings' },
];

export function Header({
  activeSection,
  onSelectSection,
  connection,
  onRefreshConnection,
  runtimeEnvironment,
  counts,
}: HeaderProps) {
  return (
    <header className="shrink-0 border-b border-[#232832] bg-[#12151A]">
      <div
        className="flex items-center justify-between gap-2 border-b border-[#232832] bg-[#171B22] px-4 py-1.5 text-[11px] text-[#A4B0C0]"
        data-testid={
          runtimeEnvironment === 'development-preview'
            ? 'dev-preview-indicator'
            : 'native-extension-indicator'
        }
      >
        <span className="font-medium text-teal-400 whitespace-nowrap">
          {runtimeEnvironment === 'development-preview'
            ? 'Development Preview'
            : 'Native Extension'}
        </span>
        <span className="truncate text-[#8E98A8]">
          {runtimeEnvironment === 'development-preview'
            ? connection.simulated
              ? 'Simulated Mock Provider · Browser preview mode'
              : 'Chrome Extension APIs inactive in preview'
            : connection.simulated
              ? 'Background worker active · Mock Provider'
              : 'Background worker active · Google Flow (Unverified)'}
        </span>
      </div>

      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="text-sm font-semibold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0">
          Flow Automation
        </span>
        <ConnectionIndicator connection={connection} onRefresh={onRefreshConnection} />
      </div>

      <nav aria-label="Primary workspace navigation" className="flex items-center gap-1 px-3">
        {NAV_ITEMS.map((item) => {
          const active = activeSection === item.id;
          const count =
            item.id === 'prompts'
              ? counts.prompts
              : item.id === 'queue'
                ? counts.queueActive
                : item.id === 'downloads'
                  ? counts.downloads
                  : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active ? 'text-[#F1F5F9]' : 'text-[#8E98A8] hover:text-[#D1D7E0]'
              }`}
            >
              <span>{item.label}</span>
              {count !== null && count > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#7C8799]">{count}</span>
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-[2px] rounded-t bg-teal-500"
                />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

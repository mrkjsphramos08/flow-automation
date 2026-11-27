import { useState } from 'react';
import { CheckCircle2, Clock, Lock, PanelRight, Maximize2 } from 'lucide-react';
import { useFlowController } from '../hooks/useFlowController';
import { GOOGLE_FLOW_INTEGRATION_STATUS } from '../providers/google-flow/capabilities';
import type { MockSimulationScenario } from '../providers/mock/adapter';
import { formatShortTime } from '../utils/ids';
import { SidePanelApp } from './SidePanelApp';

const SCENARIO_OPTIONS: Array<{
  id: MockSimulationScenario;
  label: string;
  description: string;
}> = [
  {
    id: 'normal',
    label: 'Normal Run',
    description: 'Sequential submission, progress polling, and simulated download confirmation.',
  },
  {
    id: 'transient-then-succeed',
    label: 'Transient Retry',
    description: 'Fails attempt 1 with recoverable timeout, then succeeds automatically on retry.',
  },
  {
    id: 'auth-required',
    label: 'Auth Required',
    description: 'Halts queue immediately and marks task Requires Attention for manual sign-in.',
  },
  {
    id: 'quota-exceeded',
    label: 'Quota Limit',
    description: 'Stops queue immediately when provider generation quota is exhausted.',
  },
  {
    id: 'safety-blocked',
    label: 'Safety Filter',
    description: 'Stops task as non-recoverable when provider safety policy rejects prompt.',
  },
  {
    id: 'disconnected',
    label: 'Disconnected',
    description: 'Simulates closed or unresponsive host tab connection loss.',
  },
  {
    id: 'permanent-failure',
    label: 'Exhaust Retries',
    description: 'Repeatedly times out until bounded retry limit marks task Failed.',
  },
];

const SPEED_OPTIONS = [
  { label: 'Fast (180ms)', value: 180 },
  { label: 'Standard (420ms)', value: 420 },
  { label: 'Slow (950ms)', value: 950 },
];

/**
 * AI Studio Development Preview workbench.
 *
 * Mounts the exact shared `<SidePanelApp />` docked on the right (Chrome side-panel geometry)
 * alongside a clean simulated browser tab environment for controlling the Mock Provider
 * and inspecting live validated messages. Excluded from the Chrome Extension build.
 */
export function PreviewWorkbench() {
  const controller = useFlowController();
  const [expandedSidePanel, setExpandedSidePanel] = useState(false);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0A0C0F] text-[#E6EAF0]">
      {/* Left Pane: Simulated Chrome Browser Tab (Desktop only unless panel expanded) */}
      {!expandedSidePanel && (
        <section
          aria-label="Development Preview Host Environment"
          className="hidden min-w-0 flex-1 flex-col border-r border-[#222731] bg-[#0B0D11] lg:flex"
        >
          {/* Simulated Browser Address Strip */}
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#20252F] bg-[#11141A] px-5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs text-[#8E98A8]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[#667184]" aria-hidden="true" />
              <span className="truncate font-mono text-[11px] text-[#C8D0DC]">
                https://labs.google/fx/tools/flow
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap text-[11px] text-teal-400">
                Simulated Browser Context
              </span>
            </div>

            <button
              type="button"
              onClick={() => setExpandedSidePanel(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2A303C] bg-[#171B22] px-2.5 py-1 text-[11px] font-medium text-[#C8D0DC] transition-colors hover:bg-[#202631]"
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>Expand Side Panel</span>
            </button>
          </div>

          {/* Host Harness Content */}
          <div className="flex-1 overflow-y-auto px-8 py-7">
            <div className="mx-auto max-w-2xl space-y-8">
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
                  Chrome Extension Development Preview
                </h1>
                <p className="mt-1.5 text-xs leading-relaxed text-[#8E98A8]">
                  The panel docked on the right runs the shared Flow Automation side panel UI and
                  persistent queue engine. Because AI Studio runs in a standard browser tab without
                  Chrome Extension APIs or an authenticated Google Flow session, use the controls
                  below to verify mock provider scenarios and message validation.
                </p>
              </div>

              {/* Mock Provider Scenario Controls */}
              <div className="space-y-3 border-t border-[#1D222B] pt-6">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-xs font-semibold text-[#F1F5F9]">Mock Provider Scenario</h2>
                    <p className="mt-0.5 text-[11px] text-[#8E98A8]">
                      Directly controls the deterministic Mock Provider adapter used by the queue
                      engine.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <label htmlFor="preview-speed-select" className="text-[11px] text-[#8E98A8]">
                      Step Speed
                    </label>
                    <select
                      id="preview-speed-select"
                      value={controller.mockConfig.stepDelayMs}
                      onChange={(e) =>
                        void controller.updateMockConfig({ stepDelayMs: Number(e.target.value) })
                      }
                      className="rounded-md border border-[#262C36] bg-[#12161C] px-2.5 py-1 font-mono text-[11px] text-[#E6EAF0]"
                    >
                      {SPEED_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div
                  className="grid grid-cols-2 gap-2 xl:grid-cols-3"
                  role="radiogroup"
                  aria-label="Mock provider simulation scenario"
                >
                  {SCENARIO_OPTIONS.map((option) => {
                    const active = controller.mockConfig.scenario === option.id;
                    const isBaseline = option.id === 'normal';
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => void controller.updateMockConfig({ scenario: option.id })}
                        className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                          isBaseline ? 'col-span-2 xl:col-span-3' : ''
                        } ${
                          active
                            ? 'border-teal-500/60 bg-teal-500/10 text-[#F1F5F9]'
                            : 'border-[#202631] bg-[#11151B] text-[#C8D0DC] hover:border-[#2E3645] hover:bg-[#151A22]'
                        }`}
                      >
                        <div className="text-xs font-medium">{option.label}</div>
                        <p className="mt-1 text-[11px] leading-snug text-[#8E98A8]">
                          {option.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Google Flow Phase 1 Verification Matrix */}
              <div className="space-y-3 border-t border-[#1D222B] pt-6">
                <div>
                  <h2 className="text-xs font-semibold text-[#F1F5F9]">
                    Google Flow Adapter Verification Status
                  </h2>
                  <p className="mt-0.5 text-[11px] text-[#8E98A8]">
                    Honest boundary between Phase 1 verified foundation code and live browser hooks
                    requiring local unpacked extension validation.
                  </p>
                </div>

                <div className="divide-y divide-[#1C212A] rounded-md border border-[#202631] bg-[#101318]">
                  {GOOGLE_FLOW_INTEGRATION_STATUS.map((item) => (
                    <div
                      key={item.area}
                      className="flex items-start justify-between gap-4 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#E6EAF0]">{item.area}</p>
                        <p className="mt-0.5 text-[11px] text-[#8E98A8]">{item.detail}</p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium ${
                          item.status === 'implemented_foundation'
                            ? 'text-teal-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {item.status === 'implemented_foundation' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {item.status === 'implemented_foundation'
                            ? 'Foundation Ready'
                            : 'Pending Validation'}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Validated Message Bus Trace */}
              <div className="space-y-2.5 border-t border-[#1D222B] pt-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[#F1F5F9]">
                    Validated Extension Message Bus
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-[#7C8799]">
                    {controller.messageTraces.length} events
                  </span>
                </div>

                <div className="max-h-40 overflow-y-auto rounded-md border border-[#202631] bg-[#0D1014] p-3 font-mono text-[11px]">
                  {controller.messageTraces.length === 0 ? (
                    <p className="text-[#667184]">
                      Perform actions in the side panel to observe validated extension messages.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {[...controller.messageTraces].reverse().map((trace) => (
                        <li key={trace.id} className="flex items-center gap-2.5">
                          <span className="tabular-nums text-[#636E80]">
                            {formatShortTime(trace.timestamp)}
                          </span>
                          <span className="text-teal-400">{trace.type}</span>
                          <span className="truncate text-[#9AA4B2]">{trace.summary}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Right Pane: Shared Chrome Extension Side Panel */}
      <aside
        aria-label="Flow Automation Side Panel"
        className={`flex h-full flex-col bg-[#0E1013] ${
          expandedSidePanel ? 'w-full' : 'w-full lg:w-[460px] xl:w-[480px]'
        }`}
      >
        {expandedSidePanel && (
          <div className="hidden shrink-0 items-center justify-end border-b border-[#232832] bg-[#11141A] px-4 py-2 lg:flex">
            <button
              type="button"
              onClick={() => setExpandedSidePanel(false)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2A303C] bg-[#171B22] px-2.5 py-1 text-[11px] font-medium text-[#C8D0DC] hover:bg-[#202631]"
            >
              <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dock Side Panel</span>
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          <SidePanelApp controller={controller} />
        </div>
      </aside>
    </div>
  );
}

import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  MODE_LABELS,
  STATUS_LABELS,
  type QueueEngineState,
  type QueueTask,
  type QueueTaskStatus,
} from '../../types/domain';
import { formatShortTime } from '../../utils/ids';

interface QueueWorkspaceProps {
  tasks: QueueTask[];
  engine: QueueEngineState;
  onStart: () => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onStop: () => Promise<void>;
  onRetryTask: (taskId: string) => Promise<void>;
  onRemoveTask: (taskId: string) => Promise<void>;
  onClearCompleted: () => Promise<void>;
  onReorderPendingTask: (taskId: string, direction: 'up' | 'down') => Promise<void>;
  onNavigateToPrompts: () => void;
}

function StatusLabel({ status }: { status: QueueTaskStatus }) {
  const styles: Record<QueueTaskStatus, { color: string; Icon: typeof Clock; spin?: boolean }> = {
    pending: { color: 'text-[#9AA4B2]', Icon: Clock },
    preparing: { color: 'text-teal-400', Icon: Loader2, spin: true },
    submitting: { color: 'text-teal-400', Icon: Loader2, spin: true },
    generating: { color: 'text-teal-400', Icon: Loader2, spin: true },
    downloading: { color: 'text-teal-400', Icon: Loader2, spin: true },
    completed: { color: 'text-emerald-400', Icon: CheckCircle2 },
    failed: { color: 'text-red-400', Icon: XCircle },
    paused: { color: 'text-amber-400', Icon: Pause },
    cancelled: { color: 'text-[#7C8799]', Icon: XCircle },
    requires_attention: { color: 'text-amber-400', Icon: AlertTriangle },
  };

  const entry = styles[status];
  const Icon = entry.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap ${entry.color}`}
    >
      <Icon
        className={`h-3.5 w-3.5 shrink-0 ${entry.spin ? 'animate-spin' : ''}`}
        aria-hidden="true"
      />
      <span>{STATUS_LABELS[status]}</span>
    </span>
  );
}

export function QueueWorkspace({
  tasks,
  engine,
  onStart,
  onPause,
  onResume,
  onStop,
  onRetryTask,
  onRemoveTask,
  onClearCompleted,
  onReorderPendingTask,
  onNavigateToPrompts,
}: QueueWorkspaceProps) {
  const [expandedIds, setExpandedIds] = useState<string[]>([]);

  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const runnableCount = tasks.filter(
    (t) =>
      t.status === 'pending' ||
      t.status === 'paused' ||
      t.status === 'preparing' ||
      t.status === 'submitting' ||
      t.status === 'generating' ||
      t.status === 'downloading',
  ).length;
  const totalCount = tasks.length;
  const overallPercent = totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100);

  const activeTask =
    tasks.find((t) => t.id === engine.activeTaskId) ??
    tasks.find(
      (t) =>
        t.status === 'preparing' ||
        t.status === 'submitting' ||
        t.status === 'generating' ||
        t.status === 'downloading',
    );

  const pendingTaskIds = tasks.filter((t) => t.status === 'pending').map((t) => t.id);

  const toggleExpand = (taskId: string) => {
    setExpandedIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId],
    );
  };

  return (
    <div className="flex h-full flex-col">
      {/* Queue Controls & Overall Progress */}
      <section
        aria-label="Queue controls and overall progress"
        className="shrink-0 space-y-3 border-b border-[#232832] bg-[#12151A] p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-[#F1F5F9]">Generation Queue</h2>
            <p className="mt-0.5 text-[11px] text-[#8E98A8]">
              Sequential execution ·{' '}
              <span className="font-mono tabular-nums text-[#C8D0DC]">
                {completedCount}/{totalCount}
              </span>{' '}
              completed
            </p>
          </div>
          <span
            className="font-mono text-xs tabular-nums font-semibold text-teal-400"
            data-testid="queue-progress-percent"
          >
            {overallPercent}%
          </span>
        </div>

        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E242D]"
          role="progressbar"
          aria-valuenow={overallPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Overall queue completion"
        >
          <div
            className="h-full bg-teal-500 transition-[width] duration-200"
            style={{ width: `${overallPercent}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5">
            {engine.status === 'running' ? (
              <button
                type="button"
                onClick={() => void onPause()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
              >
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pause</span>
              </button>
            ) : engine.status === 'paused' ? (
              <button
                type="button"
                disabled={runnableCount === 0}
                onClick={() => void onResume()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={runnableCount === 0}
                onClick={() => void onStart()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Start Queue</span>
              </button>
            )}

            <button
              type="button"
              disabled={engine.status === 'idle' && !activeTask}
              onClick={() => void onStop()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2C333F] bg-[#191D24] px-2.5 py-1.5 text-xs font-medium text-[#D1D7E0] transition-colors hover:bg-[#222832] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              <span>Stop</span>
            </button>
          </div>

          <button
            type="button"
            disabled={completedCount === 0}
            onClick={() => void onClearCompleted()}
            className="whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium text-[#8E98A8] transition-colors hover:bg-[#1C212A] hover:text-[#E6EAF0] disabled:cursor-not-allowed disabled:opacity-35"
          >
            Clear Completed
          </button>
        </div>

        {engine.lastPersistenceError && (
          <div
            role="alert"
            className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-200"
          >
            Queue paused safely after local storage error: {engine.lastPersistenceError}
          </div>
        )}
      </section>

      {/* Active Generation Task */}
      {activeTask && (
        <section
          aria-label="Active generation task"
          className="shrink-0 border-b border-[#232832] bg-[#141A20] px-4 py-3"
          data-testid="active-queue-task"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-teal-400">Active Task</span>
            <StatusLabel status={activeTask.status} />
          </div>
          <p className="mt-1 truncate text-xs font-semibold text-[#F1F5F9]">
            {activeTask.promptTitle}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#222934]">
              <div
                className="h-full bg-teal-500 transition-[width] duration-200"
                style={{ width: `${activeTask.progressPercent}%` }}
              />
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#A3AEBE]">
              {activeTask.progressPercent}%
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#7D889A]">
            <span className="font-mono tabular-nums">
              Scene {String(activeTask.sceneNumber).padStart(3, '0')}
            </span>
            <span aria-hidden="true">·</span>
            <span>{MODE_LABELS[activeTask.mode]}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Attempt {Math.max(1, activeTask.attemptCount)}/{activeTask.maxRetries + 1}
            </span>
          </div>
        </section>
      )}

      {/* Task List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1E232C]">
        {tasks.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
            <p className="text-sm font-medium text-[#D1D7E0]">Queue is empty</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8E98A8]">
              Select one or more prompts in the Prompts workspace and add them to start sequential
              processing.
            </p>
            <button
              type="button"
              onClick={onNavigateToPrompts}
              className="mt-4 whitespace-nowrap rounded-md border border-[#2C333F] bg-[#181C23] px-3 py-1.5 text-xs font-medium text-[#E6EAF0] hover:bg-[#222832]"
            >
              Go to Prompts
            </button>
          </div>
        ) : (
          tasks.map((task) => {
            const expanded = expandedIds.includes(task.id);
            const isPending = task.status === 'pending';
            const pendingIdx = pendingTaskIds.indexOf(task.id);
            const canRetry =
              task.status === 'failed' ||
              task.status === 'requires_attention' ||
              task.status === 'cancelled';
            const isRunningThisTask =
              engine.status === 'running' && engine.activeTaskId === task.id;

            return (
              <article
                key={task.id}
                className="px-4 py-3 transition-colors hover:bg-[#13171D]"
                data-testid={`queue-task-${task.status}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] tabular-nums text-[#7C8799]">
                        #{String(task.sceneNumber).padStart(3, '0')}
                      </span>
                      <h3 className="truncate text-xs font-semibold text-[#F1F5F9]">
                        {task.promptTitle}
                      </h3>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#7D889A]">
                      <span>{MODE_LABELS[task.mode]}</span>
                      {task.aspectRatio && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{task.aspectRatio}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{task.providerId === 'mock' ? 'Mock Provider' : 'Google Flow'}</span>
                    </div>
                  </div>

                  <StatusLabel status={task.status} />
                </div>

                {task.error && (
                  <div
                    role="alert"
                    className="mt-2 rounded-md border border-red-500/25 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-200"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-red-300">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="font-mono">{task.error.code}</span>
                      <span aria-hidden="true">·</span>
                      <span>{task.error.category.replace('_', ' ')}</span>
                    </div>
                    <p className="mt-1 text-red-200/90">{task.error.message}</p>
                  </div>
                )}

                {task.status === 'cancelled' && task.externalCancellationUnconfirmed && (
                  <p className="mt-2 rounded border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                    Stopped locally — external provider job cancellation was not confirmed.
                  </p>
                )}

                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => toggleExpand(task.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8E98A8] transition-colors hover:text-[#E6EAF0]"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Execution details ({task.events.length})</span>
                  </button>

                  <div className="flex items-center gap-1">
                    {isPending && (
                      <>
                        <button
                          type="button"
                          disabled={pendingIdx <= 0}
                          onClick={() => void onReorderPendingTask(task.id, 'up')}
                          aria-label={`Move queued task "${task.promptTitle}" up`}
                          className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-[#E6EAF0] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={pendingIdx === pendingTaskIds.length - 1}
                          onClick={() => void onReorderPendingTask(task.id, 'down')}
                          aria-label={`Move queued task "${task.promptTitle}" down`}
                          className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-[#E6EAF0] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                    {canRetry && (
                      <button
                        type="button"
                        onClick={() => void onRetryTask(task.id)}
                        aria-label={`Retry "${task.promptTitle}"`}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-teal-500/35 bg-teal-500/10 px-2 py-0.5 text-[11px] font-medium text-teal-300 hover:bg-teal-500/20"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Retry</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isRunningThisTask}
                      onClick={() => void onRemoveTask(task.id)}
                      aria-label={`Remove "${task.promptTitle}" from queue`}
                      className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-red-400 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="mt-2.5 space-y-2 rounded-md border border-[#232933] bg-[#0D1014] p-2.5 text-[11px]">
                    <p className="leading-relaxed text-[#A3AEBE]">{task.promptContent}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-[#7C8799]">
                      <span>Task: {task.id}</span>
                      <span>Project: {task.projectName}</span>
                      {task.externalJobId && <span>Job: {task.externalJobId}</span>}
                      <span>
                        Attempts: {task.attemptCount}/{task.maxRetries + 1}
                      </span>
                    </div>
                    <ol className="space-y-1 border-t border-[#1E242D] pt-2">
                      {task.events.map((ev, idx) => (
                        <li
                          key={`${ev.timestamp}-${idx}`}
                          className="flex items-start gap-2 font-mono text-[10px] leading-relaxed"
                        >
                          <span className="shrink-0 tabular-nums text-[#667184]">
                            {formatShortTime(ev.timestamp)}
                          </span>
                          <span className="shrink-0 text-teal-400/90">
                            {STATUS_LABELS[ev.status]}
                          </span>
                          <span className="text-[#B8C1CE]">{ev.message}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}

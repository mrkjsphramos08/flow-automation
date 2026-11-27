import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FileText,
  ImagePlus,
  ListPlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  ASPECT_RATIOS,
  MODE_LABELS,
  type AppSettings,
  type AspectRatio,
  type GenerationMode,
  type PromptItem,
  type ProviderCapabilityInfo,
  type ReferenceAsset,
} from '../../types/domain';
import type { PromptDraftInput } from '../../types/validation';
import { formatShortTime } from '../../utils/ids';
import { BatchImportModal } from './BatchImportModal';

interface PromptsWorkspaceProps {
  prompts: PromptItem[];
  settings: AppSettings;
  capabilities: ProviderCapabilityInfo[];
  onAddPrompt: (draft: PromptDraftInput) => Promise<{ ok: boolean; errors?: string[] }>;
  onUpdatePrompt: (
    id: string,
    draft: PromptDraftInput,
  ) => Promise<{ ok: boolean; errors?: string[] }>;
  onDuplicatePrompt: (id: string) => Promise<void>;
  onDeletePrompt: (id: string) => Promise<void>;
  onReorderPrompt: (id: string, direction: 'up' | 'down') => Promise<void>;
  onClearPrompts: () => Promise<void>;
  onImportPrompts: (
    rawText: string,
    format: 'txt' | 'csv',
  ) => Promise<{ importedCount: number; skippedCount: number; warnings: string[] }>;
  onStoreReferenceImage: (file: File) => Promise<ReferenceAsset>;
  onAddToQueue: (promptIds: string[]) => Promise<{ addedCount: number; skippedCount: number }>;
  onNavigateToQueue: () => void;
}

export function PromptsWorkspace({
  prompts,
  settings,
  capabilities,
  onAddPrompt,
  onUpdatePrompt,
  onDuplicatePrompt,
  onDeletePrompt,
  onReorderPrompt,
  onClearPrompts,
  onImportPrompts,
  onStoreReferenceImage,
  onAddToQueue,
  onNavigateToQueue,
}: PromptsWorkspaceProps) {
  const verifiedModes = capabilities.filter((c) => c.supported && c.verified);
  const preferredVerifiedMode = verifiedModes.some((c) => c.mode === settings.defaultMode)
    ? settings.defaultMode
    : (verifiedModes[0]?.mode ?? settings.defaultMode);
  const hasAnyVerifiedMode = verifiedModes.length > 0;

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [mode, setMode] = useState<GenerationMode>(preferredVerifiedMode);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(settings.defaultAspectRatio);
  const [referenceAsset, setReferenceAsset] = useState<ReferenceAsset | undefined>(undefined);
  const [formErrors, setFormErrors] = useState<string[]>([]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editMode, setEditMode] = useState<GenerationMode>('text-to-video');
  const [editAspect, setEditAspect] = useState<AspectRatio>('16:9');
  const [editErrors, setEditErrors] = useState<string[]>([]);

  const [importOpen, setImportOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const refInputRef = useRef<HTMLInputElement>(null);

  const isModeSelectable = (m: GenerationMode): boolean =>
    capabilities.some((cap) => cap.mode === m && cap.supported && cap.verified);

  const handleAttachRef = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const stored = await onStoreReferenceImage(file);
      setReferenceAsset(stored);
      setFormErrors([]);
    } catch (err) {
      setFormErrors([err instanceof Error ? err.message : 'Unable to read image file.']);
    }
    event.target.value = '';
  };

  const handleCreatePrompt = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormErrors([]);

    if (!isModeSelectable(mode)) {
      setFormErrors([
        `Generation mode "${MODE_LABELS[mode]}" is not yet verified for the active provider. Switch to Mock Provider in Settings to test locally.`,
      ]);
      return;
    }

    const res = await onAddPrompt({
      title: title || undefined,
      content,
      mode,
      aspectRatio,
      referenceAsset: mode === 'image-to-video' ? referenceAsset : undefined,
    });

    if (!res.ok) {
      setFormErrors(res.errors ?? ['Invalid prompt input.']);
      return;
    }

    setTitle('');
    setContent('');
    setReferenceAsset(undefined);
  };

  const beginEdit = (item: PromptItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditContent(item.content);
    setEditMode(item.mode);
    setEditAspect(item.aspectRatio ?? settings.defaultAspectRatio);
    setEditErrors([]);
  };

  const saveEdit = async (item: PromptItem) => {
    const res = await onUpdatePrompt(item.id, {
      title: editTitle,
      content: editContent,
      mode: editMode,
      aspectRatio: editAspect,
      referenceAsset: item.referenceAsset,
    });
    if (!res.ok) {
      setEditErrors(res.errors ?? ['Unable to save prompt changes.']);
      return;
    }
    setEditingId(null);
    setEditErrors([]);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleQueueSelectedOrAll = async () => {
    const ids = selectedIds.length > 0 ? selectedIds : prompts.map((p) => p.id);
    if (ids.length === 0) {
      return;
    }
    const res = await onAddToQueue(ids);
    if (res.addedCount > 0) {
      setSelectedIds([]);
      onNavigateToQueue();
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Prompt Composer */}
      <form
        onSubmit={(e) => void handleCreatePrompt(e)}
        className="shrink-0 space-y-2.5 border-b border-[#232832] bg-[#12151A] p-4"
        aria-label="Create new prompt"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[#D1D7E0]">New Prompt</h2>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2B323E] bg-[#181C23] px-2.5 py-1 text-[11px] font-medium text-[#C8D0DC] transition-colors hover:bg-[#212731]"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Batch Import</span>
          </button>
        </div>

        <div>
          <label htmlFor="prompt-title-input" className="sr-only">
            Prompt title (optional)
          </label>
          <input
            id="prompt-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Scene title (optional — derived automatically if blank)"
            maxLength={120}
            className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-1.5 text-xs text-[#E6EAF0] placeholder-[#5F697A] focus:border-teal-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="prompt-content-input" className="sr-only">
            Prompt content
          </label>
          <textarea
            id="prompt-content-input"
            rows={3}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              if (formErrors.length > 0) {
                setFormErrors([]);
              }
            }}
            placeholder="Describe subject, camera movement, lighting, and atmosphere..."
            className="w-full resize-none rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-2 text-xs leading-relaxed text-[#E6EAF0] placeholder-[#5F697A] focus:border-teal-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="prompt-mode-select" className="mb-1 block text-[11px] text-[#8E98A8]">
              Generation Mode
            </label>
            <select
              id="prompt-mode-select"
              value={mode}
              onChange={(e) => setMode(e.target.value as GenerationMode)}
              className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-2.5 py-1.5 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
            >
              {capabilities.map((cap) => (
                <option key={cap.mode} value={cap.mode} disabled={!cap.supported || !cap.verified}>
                  {MODE_LABELS[cap.mode]}
                  {!cap.verified ? ' (Pending)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="prompt-aspect-select" className="mb-1 block text-[11px] text-[#8E98A8]">
              Aspect Ratio
            </label>
            <select
              id="prompt-aspect-select"
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="w-full rounded-md border border-[#262C36] bg-[#0E1014] px-2.5 py-1.5 font-mono text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
            >
              {ASPECT_RATIOS.map((ratio) => (
                <option key={ratio} value={ratio}>
                  {ratio}
                </option>
              ))}
            </select>
          </div>
        </div>

        {mode === 'image-to-video' && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-[#262C36] bg-[#0E1014] px-3 py-2">
            <input
              ref={refInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleAttachRef(e)}
              className="sr-only"
              id="reference-image-upload"
            />
            {referenceAsset ? (
              <div className="flex min-w-0 items-center gap-2 text-xs text-[#D1D7E0]">
                <ImagePlus className="h-3.5 w-3.5 shrink-0 text-teal-400" aria-hidden="true" />
                <span className="truncate font-mono text-[11px]">{referenceAsset.name}</span>
              </div>
            ) : (
              <span className="text-[11px] text-[#8E98A8]">
                Reference image required for Image to Video
              </span>
            )}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => refInputRef.current?.click()}
                className="whitespace-nowrap rounded border border-[#2D3542] bg-[#181C23] px-2 py-1 text-[11px] font-medium text-[#D1D7E0] hover:bg-[#222832]"
              >
                {referenceAsset ? 'Replace' : 'Attach Image'}
              </button>
              {referenceAsset && (
                <button
                  type="button"
                  onClick={() => setReferenceAsset(undefined)}
                  aria-label="Remove reference image"
                  className="rounded p-1 text-[#8E98A8] hover:text-[#E6EAF0]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {!hasAnyVerifiedMode && (
          <p className="rounded-md border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200">
            Active provider ({settings.activeProviderId}) has no browser-verified generation modes
            yet. Switch to Mock Provider in Settings to test prompt queueing locally.
          </p>
        )}

        {formErrors.length > 0 && (
          <div
            role="alert"
            className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300"
          >
            {formErrors.map((err, idx) => (
              <p key={idx}>{err}</p>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end pt-0.5">
          <button
            type="submit"
            disabled={!hasAnyVerifiedMode}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Prompt</span>
          </button>
        </div>
      </form>

      {/* Prompt List Header Actions */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#232832] bg-[#0F1216] px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-[#9AA4B2]">
          <span className="font-medium text-[#E6EAF0]">Prompts</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {selectedIds.length > 0 ? `${selectedIds.length} selected` : `${prompts.length} total`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {prompts.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium text-[#8E98A8] transition-colors hover:bg-[#1B2029] hover:text-red-300"
            >
              Clear All
            </button>
          )}
          <button
            type="button"
            disabled={prompts.length === 0}
            onClick={() => void handleQueueSelectedOrAll()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-teal-500/40 bg-teal-500/10 px-2.5 py-1 text-[11px] font-semibold text-teal-300 transition-colors hover:bg-teal-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {selectedIds.length > 0 ? `Add Selected (${selectedIds.length})` : 'Add All to Queue'}
            </span>
          </button>
        </div>
      </div>

      {/* Editable Prompt List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1E232C]">
        {prompts.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
            <p className="text-sm font-medium text-[#D1D7E0]">No prompts yet</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8E98A8]">
              Write a prompt above or import a batch from a TXT or CSV file to build your sequential
              generation queue.
            </p>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2C333F] bg-[#181C23] px-3 py-1.5 text-xs font-medium text-[#E6EAF0] hover:bg-[#222832]"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Import TXT or CSV</span>
            </button>
          </div>
        ) : (
          prompts.map((item, idx) => {
            const isEditing = editingId === item.id;
            const isSelected = selectedIds.includes(item.id);

            return (
              <article
                key={item.id}
                className={`px-4 py-3 transition-colors ${
                  isSelected ? 'bg-[#151B22]' : 'hover:bg-[#13171D]'
                }`}
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <label htmlFor={`edit-title-${item.id}`} className="sr-only">
                      Edit prompt title
                    </label>
                    <input
                      id={`edit-title-${item.id}`}
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded border border-[#2B323E] bg-[#0D1014] px-2.5 py-1.5 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
                    />
                    <label htmlFor={`edit-content-${item.id}`} className="sr-only">
                      Edit prompt content
                    </label>
                    <textarea
                      id={`edit-content-${item.id}`}
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full resize-y rounded border border-[#2B323E] bg-[#0D1014] px-2.5 py-1.5 text-xs text-[#E6EAF0] focus:border-teal-500 focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Edit generation mode"
                        value={editMode}
                        onChange={(e) => setEditMode(e.target.value as GenerationMode)}
                        className="rounded border border-[#2B323E] bg-[#0D1014] px-2 py-1 text-xs text-[#E6EAF0]"
                      >
                        {capabilities.map((cap) => (
                          <option
                            key={cap.mode}
                            value={cap.mode}
                            disabled={!cap.supported || !cap.verified}
                          >
                            {MODE_LABELS[cap.mode]}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Edit aspect ratio"
                        value={editAspect}
                        onChange={(e) => setEditAspect(e.target.value as AspectRatio)}
                        className="rounded border border-[#2B323E] bg-[#0D1014] px-2 py-1 font-mono text-xs text-[#E6EAF0]"
                      >
                        {ASPECT_RATIOS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                    {editErrors.length > 0 && (
                      <p role="alert" className="text-[11px] text-red-400">
                        {editErrors.join(' ')}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded border border-[#2C333F] px-2.5 py-1 text-[11px] text-[#C8D0DC] hover:bg-[#1E242D]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEdit(item)}
                        className="rounded bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-500"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(item.id)}
                      aria-label={`Select "${item.title}"`}
                      className="mt-1 h-3.5 w-3.5 rounded border-[#39414E] bg-[#0E1014] accent-teal-500"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="truncate text-xs font-semibold text-[#F1F5F9]">
                          {item.title}
                        </h3>
                        <button
                          type="button"
                          onClick={() => void onAddToQueue([item.id])}
                          aria-label={`Queue "${item.title}"`}
                          title="Add to generation queue"
                          className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium text-teal-400 transition-colors hover:bg-teal-500/15"
                        >
                          Queue
                        </button>
                      </div>

                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#A3AEBE]">
                        {item.content}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#7D889A]">
                          <span>{MODE_LABELS[item.mode]}</span>
                          {item.aspectRatio && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{item.aspectRatio}</span>
                            </>
                          )}
                          {item.referenceAsset && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-[110px] font-mono">
                                {item.referenceAsset.name}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatShortTime(item.updatedAt)}
                          </span>
                        </div>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void onReorderPrompt(item.id, 'up')}
                            aria-label={`Move "${item.title}" up`}
                            className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-[#E6EAF0] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === prompts.length - 1}
                            onClick={() => void onReorderPrompt(item.id, 'down')}
                            aria-label={`Move "${item.title}" down`}
                            className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-[#E6EAF0] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => beginEdit(item)}
                            aria-label={`Edit "${item.title}"`}
                            className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-[#E6EAF0]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDuplicatePrompt(item.id)}
                            aria-label={`Duplicate "${item.title}"`}
                            className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-[#E6EAF0]"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeletePrompt(item.id)}
                            aria-label={`Delete "${item.title}"`}
                            className="rounded p-1 text-[#7D889A] hover:bg-[#1E232C] hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      <BatchImportModal
        open={importOpen}
        defaultMode={preferredVerifiedMode}
        defaultAspectRatio={settings.defaultAspectRatio}
        onImport={onImportPrompts}
        onClose={() => setImportOpen(false)}
      />

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear All Prompts"
        description={`Remove all ${prompts.length} prompt(s) from your local workspace? Existing tasks already added to the queue will not be deleted.`}
        confirmLabel="Clear Prompts"
        destructive
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          setConfirmClearOpen(false);
          setSelectedIds([]);
          void onClearPrompts();
        }}
      />
    </div>
  );
}

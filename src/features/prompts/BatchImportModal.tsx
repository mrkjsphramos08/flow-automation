import { useMemo, useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import type { AspectRatio, GenerationMode } from '../../types/domain';
import { importPromptsFromText } from '../../utils/promptParser';

interface BatchImportModalProps {
  open: boolean;
  defaultMode: GenerationMode;
  defaultAspectRatio: AspectRatio;
  onImport: (
    rawText: string,
    format: 'txt' | 'csv',
  ) => Promise<{ importedCount: number; skippedCount: number; warnings: string[] }>;
  onClose: () => void;
}

export function BatchImportModal({
  open,
  defaultMode,
  defaultAspectRatio,
  onImport,
  onClose,
}: BatchImportModalProps) {
  const [format, setFormat] = useState<'txt' | 'csv'>('txt');
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => {
    if (!rawText.trim()) {
      return null;
    }
    return importPromptsFromText(rawText, format, {
      mode: defaultMode,
      aspectRatio: defaultAspectRatio,
    });
  }, [rawText, format, defaultMode, defaultAspectRatio]);

  if (!open) {
    return null;
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.csv')) {
      setFormat('csv');
    } else {
      setFormat('txt');
    }
    setFileName(file.name);
    const content = await file.text();
    setRawText(content);
  };

  const handleConfirm = async () => {
    if (!preview || preview.prompts.length === 0) {
      return;
    }
    setSubmitting(true);
    try {
      await onImport(rawText, format);
      setRawText('');
      setFileName(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-import-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-lg border border-[#2A303B] bg-[#14171C] shadow-xl">
        <div className="flex items-center justify-between border-b border-[#232832] px-4 py-3">
          <h2 id="batch-import-title" className="text-sm font-semibold text-[#F1F5F9]">
            Batch Import Prompts
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch import dialog"
            className="rounded p-1 text-[#8E98A8] hover:bg-[#1E232C] hover:text-[#E6EAF0]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-md border border-[#262C36] bg-[#0F1216] p-0.5">
              <button
                type="button"
                onClick={() => setFormat('txt')}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  format === 'txt'
                    ? 'bg-[#202630] text-[#F1F5F9]'
                    : 'text-[#8E98A8] hover:text-[#D1D7E0]'
                }`}
              >
                Plain Text (TXT)
              </button>
              <button
                type="button"
                onClick={() => setFormat('csv')}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  format === 'csv'
                    ? 'bg-[#202630] text-[#F1F5F9]'
                    : 'text-[#8E98A8] hover:text-[#D1D7E0]'
                }`}
              >
                CSV Table
              </button>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
                id="batch-file-upload"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2C333F] bg-[#191D24] px-2.5 py-1.5 text-xs font-medium text-[#D1D7E0] transition-colors hover:bg-[#222731]"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Load File</span>
              </button>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[#8E98A8]">
            {format === 'txt'
              ? 'Enter one prompt per line. Optionally prefix a title with "Title | Prompt text". Lines starting with # are ignored.'
              : 'Columns supported: title, prompt, mode (text-to-image | text-to-video | image-to-video), aspect_ratio.'}
          </p>

          {fileName && (
            <p className="font-mono text-[11px] text-teal-400">Loaded file: {fileName}</p>
          )}

          <div>
            <label htmlFor="batch-import-textarea" className="sr-only">
              Paste prompts to import
            </label>
            <textarea
              id="batch-import-textarea"
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={
                format === 'txt'
                  ? 'Opening Shot | Wide sunrise view across alpine valley\nClose-up of steam rising from ceramic mug on dark wood'
                  : 'title,prompt,mode,aspect_ratio\n"Scene 1","Wide sunrise view across alpine valley",text-to-video,16:9\n"Scene 2","Minimalist architectural concrete interior",text-to-image,4:3'
              }
              className="w-full resize-y rounded-md border border-[#282E38] bg-[#0D1014] px-3 py-2 font-mono text-xs text-[#E6EAF0] placeholder-[#586274] focus:border-teal-500 focus:outline-none"
            />
          </div>

          {preview && (
            <div className="space-y-1.5 rounded-md border border-[#242A34] bg-[#0F1216] p-3 text-xs">
              <div className="flex items-center justify-between text-[#D1D7E0]">
                <span>Parsed prompts ready to import</span>
                <span className="font-mono tabular-nums font-semibold text-teal-400">
                  {preview.prompts.length}
                </span>
              </div>
              {preview.skippedCount > 0 && (
                <p className="text-[11px] text-amber-400">
                  Skipped {preview.skippedCount} invalid or empty row(s).
                </p>
              )}
              {preview.warnings.length > 0 && (
                <ul className="max-h-24 space-y-1 overflow-y-auto text-[11px] text-[#9AA4B2]">
                  {preview.warnings.slice(0, 5).map((warn, idx) => (
                    <li key={idx}>• {warn}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#232832] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="whitespace-nowrap rounded-md border border-[#2C333F] bg-[#191D24] px-3 py-1.5 text-xs font-medium text-[#D1D7E0] hover:bg-[#222731]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!preview || preview.prompts.length === 0 || submitting}
            onClick={() => void handleConfirm()}
            className="whitespace-nowrap rounded-md bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {preview && preview.prompts.length > 0
              ? `Import ${preview.prompts.length} Prompt${preview.prompts.length === 1 ? '' : 's'}`
              : 'Import Prompts'}
          </button>
        </div>
      </div>
    </div>
  );
}

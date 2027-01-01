import { useRef, useState } from 'react';
import { AlertCircle, FileSpreadsheet, Loader2, ShieldCheck, UploadCloud } from 'lucide-react';
import { formatFileSize, getFileExtension } from '../lib/format';

interface UploadDropzoneProps {
  maxUploadMb: number;
  isBusy: boolean;
  busyLabel?: string;
  errorMessage: string | null;
  onError: (message: string | null) => void;
  onFileAccepted: (file: File) => void;
}

const ALLOWED_EXTENSIONS = ['.csv', '.xlsx', '.pdf'];

export function UploadDropzone({
  maxUploadMb,
  isBusy,
  busyLabel = 'Reading your file...',
  errorMessage,
  onError,
  onFileAccepted,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const validateAndAccept = (file: File | undefined) => {
    if (!file || isBusy) return;
    onError(null);

    const ext = getFileExtension(file.name);
    if (ext === '.xls') {
      onError(
        'Older Excel (.xls) files are not supported yet. Please save your file as .xlsx or .csv and try again.'
      );
      return;
    }
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      onError(
        `This file type (${ext || 'unknown'}) is not supported. Please upload a .csv, .xlsx, or .pdf file.`
      );
      return;
    }
    if (file.size === 0) {
      onError('This file is empty (0 bytes). Please choose a file that contains data.');
      return;
    }
    const maxBytes = maxUploadMb * 1024 * 1024;
    if (file.size > maxBytes) {
      onError(
        `This file is ${formatFileSize(file.size)}, which is larger than the ${maxUploadMb} MB limit. Please upload a smaller file.`
      );
      return;
    }

    onFileAccepted(file);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isBusy) setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    validateAndAccept(file);
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    validateAndAccept(file);
    // Reset input so choosing the same file again still triggers onChange
    event.target.value = '';
  };

  return (
    <div className="space-y-4">
      <div
        role="button"
        tabIndex={0}
        onClick={() => !isBusy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-label="Upload a CSV or Excel file"
        className={`relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:focus:ring-offset-slate-950 ${
          isBusy
            ? 'cursor-wait border-indigo-300 bg-indigo-50/60 dark:border-indigo-700 dark:bg-indigo-950/30'
            : isDragging
              ? 'border-indigo-500 bg-indigo-50 dark:border-indigo-400 dark:bg-indigo-500/10'
              : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/80 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-indigo-500 dark:hover:bg-slate-900/80'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.xlsx,.pdf"
          onChange={handleInputChange}
          className="hidden"
          disabled={isBusy}
          data-testid="file-upload-input"
        />

        <div
          className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl ${
            isDragging
              ? 'bg-indigo-600 text-white'
              : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400'
          }`}
        >
          {isBusy ? (
            <Loader2 className="h-7 w-7 animate-spin" />
          ) : (
            <UploadCloud className="h-7 w-7" />
          )}
        </div>

        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          {isBusy ? busyLabel : 'Drop your file here, or click to browse'}
        </h2>
        <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
          Works with any table — CSV files, Excel spreadsheets, or text-based PDFs with tables.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-700 dark:bg-slate-800">
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            .csv, .xlsx, and .pdf
          </span>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-700 dark:bg-slate-800">
            Up to {maxUploadMb} MB
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-700 dark:bg-slate-800">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            Original file never changed
          </span>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="flex-1 leading-relaxed">{errorMessage}</div>
        </div>
      )}
    </div>
  );
}

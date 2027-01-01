import { useState } from 'react';
import { FileSpreadsheet, Loader2, X } from 'lucide-react';
import type { ExcelSheetInfo } from '../types/dataset';
import { formatFileSize, formatNumber } from '../lib/format';

interface SheetSelectorProps {
  filename: string;
  fileSizeBytes: number;
  sheets: ExcelSheetInfo[];
  isSubmitting: boolean;
  onConfirm: (sheetName: string) => void;
  onCancel: () => void;
}

export function SheetSelector({
  filename,
  fileSizeBytes,
  sheets,
  isSubmitting,
  onConfirm,
  onCancel,
}: SheetSelectorProps) {
  const firstNonEmpty = sheets.find((sheet) => !sheet.is_empty)?.name ?? '';
  const [selected, setSelected] = useState<string>(firstNonEmpty);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Choose a sheet to import
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {filename} ({formatFileSize(fileSizeBytes)}) has {sheets.length}{' '}
              {sheets.length === 1 ? 'sheet' : 'sheets'}. Pick the one you want to preview.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          aria-label="Cancel sheet selection"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
        {sheets.map((sheet) => {
          const isSelected = selected === sheet.name;
          return (
            <label
              key={sheet.name}
              className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3.5 transition-colors ${
                sheet.is_empty
                  ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-800/40'
                  : isSelected
                    ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-500/10'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <input
                  type="radio"
                  name="excel-sheet"
                  value={sheet.name}
                  checked={isSelected}
                  disabled={sheet.is_empty || isSubmitting}
                  onChange={() => setSelected(sheet.name)}
                  className="mt-0.5 h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                    {sheet.name}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {sheet.is_empty
                      ? 'Empty sheet'
                      : `${formatNumber(sheet.row_count)} ${sheet.row_count === 1 ? 'row' : 'rows'} · ${formatNumber(sheet.column_count)} ${sheet.column_count === 1 ? 'column' : 'columns'}`}
                  </div>
                </div>
              </div>
              {sheet.is_empty && (
                <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  Empty
                </span>
              )}
            </label>
          );
        })}
      </div>

      {!firstNonEmpty && (
        <p className="mt-4 text-sm text-rose-600 dark:text-rose-400">
          Every sheet in this workbook appears to be empty. Please upload a file that contains data.
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => selected && onConfirm(selected)}
          disabled={!selected || isSubmitting}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {isSubmitting ? 'Importing sheet...' : 'Use selected sheet'}
        </button>
      </div>
    </div>
  );
}
